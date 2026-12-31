import type { ClientAction, NetMessage, PlayerProfile, RoomConfig, RoomState } from '../types/game';
import { generateSeed } from '../game/fairDice';
import { mergeUpdate } from './sync';

const roomOrigin = import.meta.env.VITE_ROOM_SERVER as string | undefined;

interface Options {
  code: string;
  profile: PlayerProfile;
  create?: RoomConfig;
  spectate?: boolean;
  receive: (state: RoomState, offset: number) => void;
  reaction: (r: Extract<NetMessage, { kind: 'REACTION' }>['reaction']) => void;
  warning: (text: string) => void;
  status: (state: 'connecting' | 'reconnecting' | 'connected') => void;
  failed: (text: string) => void;
}

// Private per-tab resume key so page refreshes reclaim the same seat safely.
// Only the public clientId appears on the board.
function reconnectKey(code: string) {
  const name = 'loduking_resume_' + code;
  const fresh = generateSeed(24);
  try {
    const existing = sessionStorage.getItem(name);
    if (existing) return existing;
    sessionStorage.setItem(name, fresh);
  } catch { /* A storage-restricted tab can still reconnect until reloaded. */ }
  return fresh;
}

export function connectCloudRoom(opts: Options) {
  const url = new URL('/api/rooms/' + opts.code, roomOrigin || window.location.origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const key = reconnectKey(opts.code);
  let socket: WebSocket;
  let state: RoomState | null = null;
  let stopped = false;
  let ready = false;
  let retries = 0;
  let lastReceived = 0;
  let offset = 0;
  let retryTimer = 0;
  let timeout = 0;

  const connect = () => {
    if (stopped) return;
    opts.status(state ? 'reconnecting' : 'connecting');
    const ws = socket = new WebSocket(url);
    timeout = window.setTimeout(() => ws.close(), 9000);
    ws.onopen = () => {
      if (stopped || socket !== ws) return;
      ws.send(JSON.stringify({
        kind: 'JOIN',
        profile: opts.profile,
        key,
        spectate: opts.spectate,
        create: state ? undefined : opts.create,
      }));
    };
    ws.onmessage = ({ data }) => {
      if (stopped || socket !== ws) return;
      lastReceived = Date.now();
      if (data === 'pong') return;
      let msg: NetMessage;
      try {
        msg = JSON.parse(data) as NetMessage;
      } catch {
        return;
      }
      if (msg.kind === 'REACTION') return opts.reaction(msg.reaction);
      if (msg.kind === 'REJECT') return opts.warning(msg.message);
      if (msg.kind !== 'STATE' && msg.kind !== 'UPDATE') return;
      const next = msg.kind === 'STATE' ? msg.state : mergeUpdate(state, msg);
      if (!next) {
        ws.send('{"kind":"SYNC"}');
        return;
      }
      if (!ready) {
        window.clearTimeout(timeout);
        retries = 0;
        ready = true;
        offset = next.serverNowMs - lastReceived;
        opts.status('connected');
      }
      state = next;
      opts.receive(next, offset);
    };
    ws.onclose = (event) => {
      if (stopped || socket !== ws) return;
      window.clearTimeout(timeout);
      ready = false;
      if (event.code >= 4000 || (!state && retries >= 3)) {
        stop();
        opts.failed(event.reason || 'Room unavailable. Try again.');
        return;
      }
      opts.status('reconnecting');
      retryTimer = window.setTimeout(
        connect,
        Math.min(5000, 250 * 2 ** retries++) + Math.random() * 180,
      );
    };
  };

  const ping = () => {
    if (stopped) return;
    if (socket.readyState === WebSocket.CLOSED && !retryTimer) {
      connect();
      return;
    }
    if (!ready || socket.readyState !== WebSocket.OPEN) return;
    if (Date.now() - lastReceived > 55_000) socket.close();
    else socket.send('ping');
  };
  const onVisible = () => {
    if (!document.hidden) ping();
  };
  const heartbeat = window.setInterval(ping, 25_000);
  window.addEventListener('online', ping);
  window.addEventListener('pageshow', ping);
  document.addEventListener('visibilitychange', onVisible);

  function stop(voluntary = false) {
    stopped = true;
    window.clearTimeout(retryTimer);
    window.clearTimeout(timeout);
    window.clearInterval(heartbeat);
    window.removeEventListener('online', ping);
    window.removeEventListener('pageshow', ping);
    document.removeEventListener('visibilitychange', onVisible);
    if (voluntary && ready && socket.readyState === WebSocket.OPEN) {
      socket.send('{"kind":"ACTION","action":{"type":"LEAVE_ROOM"}}');
    }
    socket.close();
  }

  connect();
  return {
    stop,
    action(action: ClientAction) {
      // Never buffer a stale roll or move across a reconnect or turn change.
      if (ready && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ kind: 'ACTION', action }));
      } else {
        opts.warning('Reconnecting… Try again in a moment.');
      }
    },
  };
}
