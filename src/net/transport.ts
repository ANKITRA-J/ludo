import type { Room } from 'trystero';
import type { NetMessage } from '../types/game';

const APP_ID = 'loduking-p2p-v1';

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export interface TransportCallbacks {
  onMessage: (msg: NetMessage, peerId: string, from: string) => void;
  onPeerJoin: (peerId: string) => void;
  onStatusChange: (status: 'connecting' | 'connected' | 'reconnecting') => void;
}

interface Envelope {
  id: string;
  from: string;
  to?: string;
  payload: NetMessage;
}

/**
 * Serverless WebRTC Transport for LoduKing
 * - Uses Trystero (decentralized Nostr relays + multi-hop scale() topology) so zero paid server is required!
 * - Also mirrors messages on BroadcastChannel for instant zero-latency sync between tabs on the same browser.
 * - Deduplicates envelopes by unique message ID so messages are delivered strictly once.
 */
export class RoomTransport {
  private room: Room | null = null;
  private sendFn: ((data: string, target?: string) => Promise<void>) | null = null;
  private bc: BroadcastChannel | null = null;
  private seenIds = new Set<string>();
  private seenOrder: string[] = [];
  private peerCount = 0;
  private destroyed = false;
  private msgSeq = 0;
  private readonly roomCode: string;
  private readonly clientId: string;
  private readonly callbacks: TransportCallbacks;

  constructor(roomCode: string, clientId: string, callbacks: TransportCallbacks) {
    this.roomCode = roomCode.toUpperCase();
    this.clientId = clientId;
    this.callbacks = callbacks;
  }

  public start(): void {
    if (this.destroyed) return;
    this.callbacks.onStatusChange('connecting');

    // 1. Local same-origin BroadcastChannel accelerator (zero-latency multi-tab)
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.bc = new BroadcastChannel(`loduking:${this.roomCode}`);
        this.bc.onmessage = (ev: MessageEvent<string>) => {
          if (typeof ev.data !== 'string') return;
          this.handleRaw(ev.data, `bc:${this.roomCode}`);
        };
      } catch {
        // ignore if unsupported
      }
    }

    void this.connectWebRTC();
  }

  private async connectWebRTC(): Promise<void> {
    try {
      const { joinRoom, scale } = await import('trystero');
      if (this.destroyed) return;
      const room = joinRoom(
        {
          appId: APP_ID,
          rtcConfig: {
            iceServers: DEFAULT_ICE_SERVERS,
            iceCandidatePoolSize: 4,
          },
          use: [scale({ maxDirectPeers: 8 })],
          relayConfig: {
            redundancy: 4,
          },
        },
        `room-${this.roomCode}`,
      );

      this.room = room;
      const action = room.makeAction<string>('lk-v1');
      this.sendFn = (data: string, target?: string) =>
        action.send(data, target ? { target } : undefined);

      action.onMessage((data, ctx) => {
        if (typeof data !== 'string') return;
        this.handleRaw(data, ctx.peerId);
      });

      room.onPeerJoin(({ peerId }) => {
        if (this.destroyed) return;
        this.peerCount += 1;
        this.callbacks.onStatusChange('connected');
        this.callbacks.onPeerJoin(peerId);
      });

      room.onPeerLeave(() => {
        if (this.destroyed) return;
        this.peerCount = Math.max(0, this.peerCount - 1);

      });

      room.ready
        .then(() => {
          if (!this.destroyed) {
            this.callbacks.onStatusChange('connected');
          }
        })
        .catch(() => {
          if (!this.destroyed) {
            this.callbacks.onStatusChange('reconnecting');
          }
        });

      room.onError((err) => {
        if (this.destroyed) return;
        if (err.code === 'relay-failed' && !this.peerCount) {
          this.callbacks.onStatusChange('reconnecting');
        }
      });
    } catch {
      if (!this.destroyed) this.callbacks.onStatusChange('reconnecting');
    }
  }

  public broadcast(payload: NetMessage): void {
    if (this.destroyed) return;
    const envelope: Envelope = {
      id: `${this.clientId}_${Date.now().toString(36)}_${++this.msgSeq}`,
      from: this.clientId,
      payload,
    };
    this.markSeen(envelope.id);
    const raw = JSON.stringify(envelope);

    try {
      this.bc?.postMessage(raw);
    } catch {
      // ignore
    }
    try {
      void this.sendFn?.(raw).catch(() => {});
    } catch {
      // ignore
    }
  }

  public sendToPeer(payload: NetMessage, peerId: string): void {
    if (this.destroyed) return;
    const envelope: Envelope = {
      id: `${this.clientId}_${Date.now().toString(36)}_${++this.msgSeq}`,
      from: this.clientId,
      to: peerId.startsWith('bc:') ? peerId.slice(3) : undefined,
      payload,
    };
    this.markSeen(envelope.id);
    const raw = JSON.stringify(envelope);
    if (peerId.startsWith('bc:')) {
      try {
        this.bc?.postMessage(raw);
      } catch {
        // ignore
      }
      return;
    }
    try {
      void this.sendFn?.(raw, peerId).catch(() => {});
    } catch {
      // ignore
    }
  }

  public destroy(): void {
    this.destroyed = true;
    try {
      this.bc?.close();
    } catch {
      // ignore
    }
    this.bc = null;
    try {
      void this.room?.leave().catch(() => {});
    } catch {
      // ignore
    }
    this.room = null;
    this.sendFn = null;
  }

  private markSeen(id: string): boolean {
    if (this.seenIds.has(id)) return false;
    this.seenIds.add(id);
    this.seenOrder.push(id);
    if (this.seenOrder.length > 600) {
      const oldest = this.seenOrder.shift();
      if (oldest) this.seenIds.delete(oldest);
    }
    return true;
  }

  private handleRaw(raw: string, peerId: string): void {
    if (this.destroyed) return;
    let parsed: Envelope;
    try {
      parsed = JSON.parse(raw) as Envelope;
    } catch {
      return;
    }
    if (!parsed || typeof parsed.id !== 'string' || !parsed.payload) return;
    if (typeof parsed.from !== 'string' || parsed.from === this.clientId ||
        (parsed.to && parsed.to !== this.clientId)) return;
    if (!this.markSeen(parsed.id)) return;
    const origin = peerId.startsWith('bc:') ? `bc:${parsed.from}` : peerId;
    this.callbacks.onMessage(parsed.payload, origin, parsed.from);
  }
}
