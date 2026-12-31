import { DurableObject } from 'cloudflare:workers';
import type { ClientAction, NetMessage, RoomState } from '../src/types/game';
import { createRoomState, createSeat } from '../src/game/rules';
import { createRollCommitment } from '../src/game/fairDice';
import { applyRoomDeadlines, cloneState, findPlayerSeat, processRoomAction, roomDeadline } from '../src/game/roomEngine';
import { nextHost, stateMessage } from '../src/net/sync';
import { cleanConfig, cleanProfile, readAction } from './inputs';
import { routeRoom, type RoomEnv } from './route';

export default { fetch: routeRoom };

interface SavedRoom {
  state: RoomState;
  seeds: Map<number, string>;
  keys: Map<string, string>;
  expires: number;
}
interface Connection {
  code: string;
  clientId?: string;
  since: number;
  count: number;
}

const EMPTY_TTL = 5 * 60_000;
const IDLE_TTL = 2 * 60 * 60_000;
const MAX_CONNECTIONS = 32;
const info = (ws: WebSocket): Connection | null => ws.deserializeAttachment();

function send(ws: WebSocket, message: NetMessage) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}

export class LudoRoom extends DurableObject<RoomEnv> {
  private room?: SavedRoom;
  private timer?: ReturnType<typeof setTimeout>;
  private scheduled?: number;
  private queue: Promise<void> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: RoomEnv) {
    super(ctx, env);
    // Heartbeats are answered at the edge without waking this DO or billing duration.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      this.room = await ctx.storage.get<SavedRoom>('room');
    });
  }

  // Lightweight per-DO serializer so dice draws, storage writes and alarms
  // stay strictly ordered without blocking the DO input gate globally.
  private runExclusive(work: () => Promise<void>): Promise<void> {
    const task = this.queue.then(work, work);
    this.queue = task.catch(() => {});
    return task;
  }

  fetch(request: Request): Response {
    if (this.ctx.getWebSockets().length >= MAX_CONNECTIONS) {
      return new Response('Room full', { status: 429 });
    }
    const [client, server] = Object.values(new WebSocketPair());
    const code = new URL(request.url).pathname.split('/').pop()!;
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ code, since: Date.now(), count: 0 });
    return new Response(null, { status: 101, webSocket: client });
  }

  private members() {
    return this.ctx.getWebSockets().filter(ws => ws.readyState === WebSocket.OPEN && info(ws)?.clientId);
  }

  private broadcast(message: NetMessage) {
    const encoded = JSON.stringify(message);
    for (const peer of this.members()) {
      try { peer.send(encoded); } catch { peer.close(1011, 'Reconnect'); }
    }
  }

  // A durable alarm survives hibernation/eviction. Short auto-play beats (<2s)
  // also get a high-resolution in-memory timer so moves fire right on time.
  private async schedule() {
    if (!this.room) return;
    const { state, expires } = this.room;
    const due = Math.min(expires, roomDeadline(state));
    if (due === this.scheduled) return;
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.scheduled = due;
    const delay = due - Date.now();
    if (delay < 2000) {
      this.timer = setTimeout(() => {
        void this.runExclusive(() => this.tick());
      }, Math.max(0, delay));
    }
    await this.ctx.storage.setAlarm(due + (delay < 2000 ? 1000 : 0));
  }

  private async publish(next: RoomState, full = false) {
    const room = this.room!;
    const previous = room.state;
    const members = this.members();
    const present = new Set(members.map(ws => info(ws)?.clientId));
    if (!present.has(next.hostClientId)) {
      const replacement = nextHost(next, id => present.has(id));
      if (replacement) next.hostClientId = replacement;
    }
    for (const id of room.keys.keys()) {
      if (!findPlayerSeat(next, id) && !next.spectators.some(s => s.clientId === id)) {
        room.keys.delete(id);
      }
    }
    next.version = previous.version + 1;
    next.serverNowMs = Date.now();
    room.state = next;
    room.expires = next.serverNowMs + (members.length ? IDLE_TTL : EMPTY_TTL);
    await Promise.all([this.ctx.storage.put('room', room), this.schedule()]);
    this.broadcast(stateMessage(full ? null : previous, next));
  }

  private async tick() {
    const room = this.room;
    if (!room) return;
    const now = Date.now();
    if (now >= room.expires) {
      for (const ws of this.ctx.getWebSockets()) ws.close(4004, 'Room expired');
      if (this.timer !== undefined) {
        clearTimeout(this.timer);
        this.timer = undefined;
      }
      this.room = undefined;
      this.scheduled = undefined;
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      return;
    }
    if (now >= roomDeadline(room.state)) {
      await this.publish(applyRoomDeadlines(room.state, now));
    } else {
      await this.schedule();
    }
  }

  alarm() {
    return this.runExclusive(async () => {
      this.scheduled = undefined;
      await this.tick();
    });
  }

  private async apply(ws: WebSocket, action: ClientAction) {
    const room = this.room!;
    let change: { state: RoomState; full?: boolean } | undefined;
    await processRoomAction(action, {
      current: () => room.state,
      remote: true,
      seeds: room.seeds,
      busy: new Set(),
      reply: msg => send(ws, msg),
      notice: (message, tone) => {
        const targetClientId = info(ws)?.clientId;
        if (targetClientId && tone === 'warn') send(ws, { kind: 'REJECT', message, targetClientId });
      },
      react: reaction => this.broadcast({ kind: 'REACTION', reaction }),
      commit: (state, full) => { change = { state, full }; },
    });
    if (change) await this.publish(change.state, change.full);
  }

  webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    return this.runExclusive(async () => {
      const conn = info(ws);
      if (typeof data !== 'string' || data.length > 4096 || !conn) return ws.close(4000, 'Invalid message');
      const now = Date.now();
      if (now - conn.since >= 1000) {
        conn.since = now;
        conn.count = 0;
      }
      if (++conn.count > 16) return ws.close(4008, 'Too many messages');
      ws.serializeAttachment(conn);
      let msg;
      try { msg = JSON.parse(data); } catch { return ws.close(4000, 'Invalid request'); }

      if (this.room && now >= Math.min(this.room.expires, roomDeadline(this.room.state))) {
        await this.tick();
      }

      if (!conn.clientId) {
        if (msg?.kind !== 'JOIN') return ws.close(4000, 'Join required');
        const profile = cleanProfile(msg.profile);
        if (!profile || typeof msg.key !== 'string' || !/^[0-9a-f]{48}$/.test(msg.key)) {
          return ws.close(4000, 'Invalid profile');
        }
        const { clientId } = profile;
        const key = this.room?.keys.get(clientId);
        if (key && key !== msg.key) return ws.close(4003, 'Session mismatch');
        if (this.room && msg.create && !key) return ws.close(4009, 'Room code already in use');
        if (!this.room) {
          if (!msg.create) return ws.close(4004, 'Room not found');
          const config = cleanConfig(msg.create);
          if (!config) return ws.close(4000, 'Invalid game settings');
          const { seed, commitHash } = await createRollCommitment();
          const state = createRoomState(conn.code, clientId, config, [commitHash], Date.now());
          this.room = { state, seeds: new Map([[0, seed]]), keys: new Map(), expires: Date.now() + IDLE_TTL };
        }
        const room = this.room;
        if (!key && room.keys.size >= MAX_CONNECTIONS) return ws.close(4008, 'Room full');
        for (const old of this.members()) {
          if (info(old)?.clientId === clientId) {
            old.serializeAttachment(null);
            old.close(4001, 'Session continued in another window');
          }
        }
        conn.clientId = clientId;
        ws.serializeAttachment(conn);
        room.keys.set(clientId, msg.key);
        if (!room.state.boards[0].seats.some(Boolean) && room.state.version === 1) {
          const next = cloneState(room.state);
          const b = next.boards[0];
          b.seats[0] = createSeat(0, b.seatsPerBoard, b.tokensPerPlayer, profile, Date.now());
          await this.publish(next, true);
        } else {
          await this.apply(ws, { type: 'HELLO', profile, wantsSpectate: msg.spectate === true });
        }
        return;
      }

      const room = this.room;
      if (!room) return ws.close(4004, 'Room expired');
      if (msg?.kind === 'SYNC') {
        return send(ws, { kind: 'STATE', state: { ...room.state, serverNowMs: Date.now() } });
      }
      if (msg?.kind !== 'ACTION') return;
      const action = readAction(msg.action, room.state, conn.clientId);
      if (!action) return;
      if (action.type === 'LEAVE_ROOM') {
        await this.disconnect(ws, true);
        ws.close(1000, 'Left');
      } else {
        await this.apply(ws, action);
      }
    });
  }

  private async disconnect(ws: WebSocket, voluntary: boolean) {
    const id = info(ws)?.clientId;
    if (!id || !this.room) return;
    ws.serializeAttachment(null);
    const before = this.room.state;
    await this.apply(ws, { type: 'LEAVE_ROOM', clientId: id, voluntary });
    // Avoid a redundant SQLite write + broadcast if the seat was already offline.
    if (before === this.room.state) {
      const found = findPlayerSeat(before, id);
      if (found?.seat.connected) {
        const next = cloneState(before);
        const updated = findPlayerSeat(next, id);
        if (updated) updated.seat.connected = false;
        await this.publish(next);
      }
    }
  }

  webSocketClose(ws: WebSocket) {
    // Finish a peer-initiated close promptly on runtimes that leave it pending.
    if (ws.readyState === WebSocket.CLOSING) ws.close(1000);
    return this.runExclusive(() => this.disconnect(ws, false));
  }

  webSocketError(ws: WebSocket) {
    return this.runExclusive(() => this.disconnect(ws, false));
  }
}
