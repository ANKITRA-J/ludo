import type { BoardSeat, BoardState, ClientAction, NetMessage, RoomState, SpectatorEntry } from '../types/game';
import { MAX_BOARD_EVENTS, MAX_CHAT_HISTORY, MAX_FAIRNESS_LOG } from '../game/rules.ts';

type Snapshot = Extract<NetMessage, { kind: 'STATE' | 'UPDATE' }>;
type TurnAction = Extract<ClientAction, { type: 'ROLL_DICE' | 'MOVE_TOKEN' }>;

// Room version alone is too strict (chat can change it) and a roll sequence
// alone is too loose (timeouts can cycle back to the same player).
export function turnId(state: RoomState, board: BoardState): string {
  return [state.matchNumber, board.rollSeq, board.turnDeadlineMs].join(':');
}

export function isCurrentTurn(state: RoomState, action: TurnAction): boolean {
  const board = state.boards[action.boardId];
  const seat = board?.seats[board.turnSeatIndex];
  return state.phase === 'playing' && board?.status === 'playing' &&
    seat?.status === 'active' && seat.clientId === action.clientId &&
    board.turnPhase === (action.type === 'ROLL_DICE' ? 'await_roll' : 'await_move') &&
    turnId(state, board) === action.turnId;
}

function added<T extends { id: string | number }>(before: T[], after: T[]): T[] {
  const last = before.at(-1);
  return last ? after.slice(after.findIndex(item => item.id === last.id) + 1) : after;
}

// Changes during play are append-only for these three capped histories. Send
// positions in full, so the receiver never has to simulate or infer a move.
export function stateMessage(previous: RoomState | null, next: RoomState): Snapshot {
  if (!previous || previous.phase !== 'playing' || previous.matchNumber !== next.matchNumber ||
      previous.hostClientId !== next.hostClientId || previous.version + 1 !== next.version) {
    return { kind: 'STATE', state: next };
  }
  const boards = next.boards.map((board, i) => {
    const before = previous.boards[i];
    return {
      ...board,
      events: added(before.events, board.events),
      fairnessLog: board.fairnessLog.filter(record => record.rollSeq > before.rollSeq),
    };
  });
  return {
    kind: 'UPDATE',
    baseVersion: previous.version,
    state: { ...next, boards, chat: added(previous.chat, next.chat) },
  };
}

function append<T>(history: T[], tail: T[], limit: number): T[] {
  return tail.length ? history.concat(tail).slice(-limit) : history;
}

// A missing base requires a fresh snapshot. Never merge a patch across a
// rematch, a host migration, or a gap in the sequence.
export function mergeUpdate(local: RoomState | null, msg: Extract<Snapshot, { kind: 'UPDATE' }>): RoomState | null {
  const next = msg.state;
  if (!local || local.roomCode !== next.roomCode || local.createdAt !== next.createdAt ||
      local.version !== msg.baseVersion || next.version !== local.version + 1 ||
      local.hostClientId !== next.hostClientId || local.matchNumber !== next.matchNumber ||
      local.boards.length !== next.boards.length) return null;
  return {
    ...next,
    chat: append(local.chat, next.chat, MAX_CHAT_HISTORY),
    boards: next.boards.map((board, i) => ({
      ...board,
      events: append(local.boards[i].events, board.events, MAX_BOARD_EVENTS),
      fairnessLog: append(local.boards[i].fairnessLog, board.fairnessLog, MAX_FAIRNESS_LOG),
    })),
  };
}

export const HOST_TIMEOUT_MS = 7000;
export const SOLO_RECOVERY_MS = 16000;

export function newerState(local: RoomState | null, next: RoomState, hostIsLive = false): boolean {
  if (!local) return true;
  if (next.roomCode !== local.roomCode || next.createdAt !== local.createdAt) return false;
  const epoch = (next.hostEpoch ?? 0) - (local.hostEpoch ?? 0);
  if (local.hostClientId !== next.hostClientId) {
    // A network partition can look exactly like every other player leaving.
    // A lone peer cannot replace an established, responsive room on reconnect.
    if (!local.provisionalHost && next.provisionalHost && hostIsLive) return false;
    if (local.provisionalHost && !next.provisionalHost) {
      if (epoch >= 0) return true;
      // Only the previous host can reclaim its epoch, and only from a
      // snapshot at least as recent as the takeover point.
      return epoch === -1 && next.hostClientId === local.provisionalHost.previousId &&
        next.version >= local.provisionalHost.previousVersion;
    }
  }
  if (epoch !== 0) return epoch > 0;
  if (next.version !== local.version) return next.version > local.version;
  return next.hostClientId < local.hostClientId;
}

export function nextHost(state: RoomState, eligible: (clientId: string) => boolean = () => true) {
  const candidates: Array<BoardSeat | SpectatorEntry> = [...state.spectators];
  for (const board of state.boards) {
    for (const seat of board.seats) {
      if (seat && seat.status !== 'left' && seat.status !== 'kicked') candidates.push(seat);
    }
  }
  return candidates.filter(c => c.clientId !== state.hostClientId && c.connected && eligible(c.clientId))
    .sort((a, b) => a.joinedAt - b.joinedAt || a.clientId.localeCompare(b.clientId))[0]?.clientId;
}

export function recoveryMode(
  state: RoomState, myId: string, now: number, heartbeat: number,
  lastSeen: ReadonlyMap<string, number>, online: boolean,
): 'normal' | 'provisional' | null {
  const silence = now - heartbeat;
  if (!online || silence <= HOST_TIMEOUT_MS) return null;
  const livePeer = (id: string) => id !== myId && now - (lastSeen.get(id) ?? -Infinity) < 6000;
  if (nextHost(state, id => id === myId || livePeer(id)) !== myId) return null;
  if (!nextHost(state, id => id !== myId) || nextHost(state, livePeer)) return 'normal';
  // Everyone else still appears connected in the last snapshot, but nobody
  // is pinging. Give the other peers an extra grace period before continuing.
  return silence >= SOLO_RECOVERY_MS ? 'provisional' : null;
}

// Host deadlines are wall-clock times. Preserve remaining durations when the
// newly elected peer has a different clock.
export function rebaseDeadlines(state: RoomState, clockOffsetMs: number) {
  for (const board of state.boards) {
    if (board.status !== 'playing') continue;
    board.turnDeadlineMs -= clockOffsetMs;
    if (board.autoPlayPendingAtMs !== null) board.autoPlayPendingAtMs -= clockOffsetMs;
    if (board.noMovePassAtMs !== null) board.noMovePassAtMs -= clockOffsetMs;
  }
}
