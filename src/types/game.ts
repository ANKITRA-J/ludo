export type SeatCapacity = 2 | 4 | 6 | 8;
export type BoardCount = 1 | 2 | 3 | 4;
export type TokenCount = 2 | 4;
export type TurnTimerSeconds = 15 | 20 | 30;
export type RoomPhase = 'lobby' | 'playing' | 'finished';
export type TurnPhase = 'await_roll' | 'await_move' | 'finished';
export type DiceMode = 'classic' | 'balanced';
export type RollAssist = 'base' | 'crossing';

export interface PlayerProfile {
  clientId: string;
  name: string;
  emoji: string;
}

export interface RoomConfig {
  boardCount: BoardCount;
  seatsPerBoard: SeatCapacity;
  tokensPerPlayer: TokenCount;
  turnTimerSec: TurnTimerSeconds;
  allowThreeSixesPenalty: boolean;
  /** Rooms created before Balanced dice use Classic odds. */
  diceMode?: DiceMode;
}

export interface BoardSeat {
  seatIndex: number; // 0..seatsPerBoard-1
  colorIndex: number; // maps into PLAYER_COLORS (evenly spaced on 2P!)
  clientId: string;
  name: string;
  emoji: string;
  /** Progress for each token: -1 = yard, 0..(totalTrack-2) = main track, (totalTrack-1)..(winProgress-1) = home lane, winProgress = finished */
  tokens: number[];
  /** Number of missed tries (timer expired without acting). Kick unlocks strictly when >= 2. */
  missedTurns: number;
  /** Client IDs of active players currently voting to kick this seat. */
  kickVotes?: string[];
  /** Total turns taken manually or missed */
  totalMissed: number;
  /** Whether player has taken at least one manual action in their current absence check */
  status: 'active' | 'finished' | 'kicked' | 'left';
  finishRank: number | null;
  captures: number;
  sixesRolled: number;
  baseMisses: number;
  startCrossed: boolean;
  joinedAt: number;
  connected: boolean;
  disconnectedAtMs?: number | null;
}

export interface DiceRollRecord {
  boardId: number;
  rollSeq: number;
  seatIndex: number;
  rollerName: string;
  assist?: RollAssist;
  value: number;
  commitHash: string;
  hostSeed: string;
  clientNonce: string;
  timestamp: number;
}

export interface LastMoveInfo {
  moveSeq: number;
  seatIndex: number;
  tokenIndex: number;
  fromProgress: number;
  toProgress: number;
  diceValue: number;
  autoPlayed: boolean;
  reason?: 'only_move' | 'identical_position';
  captured: Array<{ seatIndex: number; tokenIndex: number; fromProgress: number }>;
  reachedHome: boolean;
  bonusTurn: boolean;
  timestamp: number;
}

export interface BoardEvent {
  id: number;
  text: string;
  tone: 'info' | 'good' | 'danger' | 'warn' | 'gold';
  seatIndex?: number;
  timestamp: number;
}

export interface BoardState {
  boardId: number; // 0..boardCount-1
  label: string;
  seatsPerBoard: SeatCapacity;
  tokensPerPlayer: TokenCount;
  status: 'waiting' | 'playing' | 'finished';
  seats: Array<BoardSeat | null>;
  turnSeatIndex: number;
  turnPhase: TurnPhase;
  diceValue: number | null;
  rollSeq: number;
  moveSeq: number;
  consecutiveSixes: number;
  /** When the current turn expires (host epoch ms) */
  turnDeadlineMs: number;
  /** Commitment to the host seed for the next roll on this board. */
  nextCommitHash: string;
  /** Per-seat face counts for the whole match. Older hosts only send recent proofs. */
  rollCounts?: number[][];
  /** Previous roll reveal history (kept capped at last 80 rolls for fast sync) */
  fairnessLog: DiceRollRecord[];
  lastMove: LastMoveInfo | null;
  finishOrder: number[]; // seatIndices in order
  events: BoardEvent[];
  nextEventId: number;
  /** Valid token indices the active seat can legally move right now */
  legalMoves: number[];
  /** Whether a single distinct playable position triggered an imminent auto-play */
  autoPlayPendingAtMs: number | null;
  autoPlayTokenIndex: number | null;
  autoPlayReason: 'only_move' | 'identical_position' | null;
  /** Pending no-move auto-pass timestamp */
  noMovePassAtMs: number | null;
  winnerSeatIndex: number | null;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface SpectatorEntry {
  clientId: string;
  name: string;
  emoji: string;
  joinedAt: number;
  connected: boolean;
}

export interface ChatMessage {
  id: string;
  kind: 'chat' | 'system';
  revealAfterRoll?: string;
  senderClientId?: string;
  senderName: string;
  senderEmoji: string;
  colorIndex?: number;
  isSpectator?: boolean;
  text: string;
  timestamp: number;
}

export interface RoomState {
  roomCode: string;
  version: number;
  hostClientId: string;
  hostEpoch?: number;
  // A lone survivor yields to a reachable host until another member acknowledges it.
  provisionalHost?: { previousId: string; previousVersion: number };
  phase: RoomPhase;
  config: RoomConfig;
  boards: BoardState[];
  spectators: SpectatorEntry[];
  chat: ChatMessage[];
  createdAt: number;
  serverNowMs: number;
  matchNumber: number;
}

export interface ReactionMessage {
  id: string;
  boardId: number;
  emoji: string;
  senderName: string;
  senderEmoji: string;
  isSpectator?: boolean;
  senderClientId?: string;
  xSeed?: number; // Older WebRTC clients expect a numeric horizontal position.
  timestamp: number;
}

// Client -> Host intents
export type ClientAction =
  | { type: 'HELLO'; compactUpdates?: boolean; profile: PlayerProfile; wantsSpectate?: boolean; preferBoardId?: number; preferSeatIndex?: number }
  | { type: 'CLAIM_SEAT'; profile: PlayerProfile; boardId: number; seatIndex: number }
  | { type: 'BECOME_SPECTATOR'; clientId: string }
  | { type: 'UPDATE_CONFIG'; clientId: string; config: Partial<RoomConfig> }
  | { type: 'START_MATCH'; clientId: string }
  | { type: 'ROLL_DICE'; turnId: string; clientId: string; boardId: number; clientNonce: string }
  | { type: 'MOVE_TOKEN'; turnId: string; clientId: string; boardId: number; tokenIndex: number }
  | { type: 'KICK_PLAYER'; clientId: string; boardId: number; targetSeatIndex: number; vote?: 'add' | 'remove' }
  | { type: 'REMATCH'; clientId: string }
  | { type: 'REACTION'; reaction: ReactionMessage }
  | { type: 'CHAT'; message: ChatMessage }
  | { type: 'LEAVE_ROOM'; clientId: string; voluntary: boolean };

// Host <-> Peer envelopes
export type NetMessage =
  | { kind: 'STATE'; state: RoomState }
  // A full board position, with only the new chat, event and roll records.
  | { kind: 'UPDATE'; baseVersion: number; state: RoomState }
  | { kind: 'ACTION'; action: ClientAction }
  | { kind: 'REACTION'; reaction: ReactionMessage }
  | { kind: 'CHAT'; message: ChatMessage }
  | { kind: 'HOST_HANDOFF'; state: RoomState; nextHostClientId: string }
  | { kind: 'PING'; compactUpdates?: boolean; hostClientId?: string; clientId: string; t: number; version?: number }
  | { kind: 'PONG'; targetClientId?: string; t: number; serverNowMs: number }
  | { kind: 'REJECT'; targetClientId: string; message: string };
