import type {
  BoardSeat,
  BoardState,
  DiceMode,
  RollAssist,
  RoomConfig,
  RoomState,
  SeatCapacity,
  TokenCount,
} from '../types/game';
import { getBoardGeometry, getGlobalTrackIndex } from './boardGeometry.ts';
import { getSeatColorIndex } from './colors.ts';

export const ROLL_DURATION_MS = 500;
// A forced move needs only a beat after landing. Identical pawns still
// need a selection window, including time for a tap to reach the host.
export const AUTO_PLAY_DELAY_MS = ROLL_DURATION_MS + 120;
export const AUTO_STACK_DELAY_MS = ROLL_DURATION_MS + 700;
export const AUTO_OPEN_FROM_BASE_DELAY_MS = ROLL_DURATION_MS + 1100;
export const NO_MOVE_PASS_DELAY_MS = ROLL_DURATION_MS + 240;
export const MAX_FAIRNESS_LOG = 80;
export const BASE_ROLL_LIMIT = 6;
export const MAX_CHAT_HISTORY = 80;
export const MAX_BOARD_EVENTS = 24;
export const MISSES_TO_UNLOCK_KICK = 2;
export const DISCONNECT_AUTO_REMOVE_MISSES = 3;

export function defaultPlayerName(seatIndex: number): string {
  return `Player ${seatIndex + 1}`;
}

export function createEmptyBoard(
  boardId: number,
  seatsPerBoard: SeatCapacity,
  tokensPerPlayer: TokenCount,
  nextCommitHash: string,
): BoardState {
  const label = '';
  return {
    boardId,
    label,
    seatsPerBoard,
    tokensPerPlayer,
    status: 'waiting',
    seats: Array.from({ length: seatsPerBoard }, () => null),
    turnSeatIndex: 0,
    turnPhase: 'await_roll',
    diceValue: null,
    rollSeq: 0,
    moveSeq: 0,
    consecutiveSixes: 0,
    turnDeadlineMs: 0,
    nextCommitHash,
    rollCounts: Array.from({ length: seatsPerBoard }, () => [0, 0, 0, 0, 0, 0]),
    fairnessLog: [],
    lastMove: null,
    finishOrder: [],
    events: [],
    nextEventId: 1,
    legalMoves: [],
    autoPlayPendingAtMs: null,
    autoPlayTokenIndex: null,
    autoPlayReason: null,
    noMovePassAtMs: null,
    winnerSeatIndex: null,
    startedAt: null,
    finishedAt: null,
  };
}

export function createRoomState(
  roomCode: string,
  hostClientId: string,
  config: RoomConfig,
  commitHashes: string[],
  now: number,
): RoomState {
  const boards = Array.from({ length: config.boardCount }, (_, i) =>
    createEmptyBoard(i, config.seatsPerBoard, config.tokensPerPlayer, commitHashes[i] ?? ''),
  );
  return {
    roomCode,
    version: 1,
    hostClientId,
    phase: 'lobby',
    config,
    boards,
    spectators: [],
    chat: [],
    createdAt: now,
    serverNowMs: now,
    matchNumber: 1,
  };
}

export function rollId(state: RoomState, board: BoardState): string {
  return `${state.matchNumber}:${board.boardId}:${board.rollSeq}`;
}

export function pushChatSystem(state: RoomState, text: string, now: number, rolledBoard?: BoardState): void {
  state.chat.push({
    id: `sys_${now}_${Math.random().toString(36).slice(2, 6)}`,
    kind: 'system',
    ...(rolledBoard && { revealAfterRoll: rollId(state, rolledBoard) }),
    senderName: 'System',
    senderEmoji: '•',
    text,
    timestamp: now,
  });
  if (state.chat.length > MAX_CHAT_HISTORY) {
    state.chat = state.chat.slice(-MAX_CHAT_HISTORY);
  }
}

export function createSeat(
  seatIndex: number,
  seatsPerBoard: SeatCapacity,
  tokensPerPlayer: TokenCount,
  profile: { clientId: string; name: string; emoji: string },
  now: number,
): BoardSeat {
  return {
    seatIndex,
    colorIndex: getSeatColorIndex(seatsPerBoard, seatIndex),
    clientId: profile.clientId,
    name: profile.name.trim().slice(0, 18) || defaultPlayerName(seatIndex),
    emoji: profile.emoji || '😀',
    tokens: Array.from({ length: tokensPerPlayer }, () => -1),
    missedTurns: 0,
    totalMissed: 0,
    status: 'active',
    finishRank: null,
    captures: 0,
    sixesRolled: 0,
    baseMisses: 0,
    startCrossed: false,
    joinedAt: now,
    connected: true,
    disconnectedAtMs: null,
  };
}

export function pushBoardEvent(
  board: BoardState,
  text: string,
  tone: 'info' | 'good' | 'danger' | 'warn' | 'gold',
  now: number,
  seatIndex?: number,
): void {
  board.events.push({
    id: board.nextEventId++,
    text,
    tone,
    seatIndex,
    timestamp: now,
  });
  if (board.events.length > MAX_BOARD_EVENTS) {
    board.events = board.events.slice(-MAX_BOARD_EVENTS);
  }
}

export function getLegalTokenMoves(
  board: BoardState,
  seatIndex: number,
  diceValue: number,
): number[] {
  const seat = board.seats[seatIndex];
  if (!seat || seat.status !== 'active') return [];
  const geom = getBoardGeometry(board.seatsPerBoard);
  const legal: number[] = [];

  for (let i = 0; i < seat.tokens.length; i++) {
    const p = seat.tokens[i];
    if (p >= geom.winProgress) continue; // already finished
    if (p === -1) {
      if (diceValue === 6) legal.push(i);
      continue;
    }
    const nextP = p + diceValue;
    if (nextP <= geom.winProgress) {
      legal.push(i);
    }
  }
  return legal;
}

/**
 * Determine whether the active player has only 1 distinct playable position!
 * Examples:
 * - Only 1 token can legally move -> auto-play ('only_move').
 * - Multiple tokens can move, e.g., 2 tokens in the home yard on a 6, OR 2 tokens stacked on the exact same square ->
 *   moving any of them produces the exact same playable board state -> auto-play ('identical_position')!
 */
export function detectSinglePlayablePosition(
  board: BoardState,
  seatIndex: number,
  legalMoves: number[],
): { tokenIndex: number; reason: 'only_move' | 'identical_position' } | null {
  if (legalMoves.length === 0) return null;
  if (legalMoves.length === 1) {
    return { tokenIndex: legalMoves[0], reason: 'only_move' };
  }
  const seat = board.seats[seatIndex];
  if (!seat) return null;
  const distinctPositions = new Set(legalMoves.map((idx) => seat.tokens[idx]));
  if (distinctPositions.size === 1) {
    // Pick the lowest-index token deterministically
    return { tokenIndex: legalMoves[0], reason: 'identical_position' };
  }
  return null;
}

/** Find next active seat clockwise on this board */
export function findNextActiveSeat(board: BoardState, fromSeatIndex: number): number | null {
  const total = board.seatsPerBoard;
  for (let offset = 1; offset <= total; offset++) {
    const idx = (fromSeatIndex + offset) % total;
    const seat = board.seats[idx];
    if (seat && seat.status === 'active') return idx;
  }
  return null;
}

/** Active, currently connected seats allowed to vote to kick the given target seat. */
export function getKickVoters(board: BoardState, targetSeatIndex: number): BoardSeat[] {
  return board.seats.filter(
    (s): s is BoardSeat =>
      s !== null && s.status === 'active' && s.connected && s.seatIndex !== targetSeatIndex,
  );
}

/** At least 75% of available active opponents (1/1 in 2P, 2/2 in 3P, 3/3 in 4P, 3/4 in 5P, 4/5 in 6P, 5/6 in 7P, 6/7 in 8P). */
export function getKickVoteStatus(
  board: BoardState,
  targetSeatIndex: number,
): { votes: string[]; count: number; required: number; totalVoters: number } {
  const target = board.seats[targetSeatIndex];
  const voters = getKickVoters(board, targetSeatIndex);
  const voterIds = new Set(voters.map((v) => v.clientId));
  const rawVotes = target?.kickVotes ?? [];
  const votes = Array.from(new Set(rawVotes.filter((id) => voterIds.has(id))));
  const totalVoters = voters.length;
  const required = Math.max(1, Math.ceil(totalVoters * 0.75));
  return { votes, count: votes.length, required, totalVoters };
}

/** Strict kick permission check: ONLY allowed if target missed >= 2 tries */
export function canKickSeat(
  state: RoomState,
  board: BoardState,
  actorClientId: string,
  targetSeatIndex: number,
): { allowed: boolean; reason?: string } {
  if (state.phase !== 'playing' || board.status !== 'playing') {
    return { allowed: false, reason: 'Match is not active.' };
  }
  const target = board.seats[targetSeatIndex];
  if (!target) return { allowed: false, reason: 'Seat is empty.' };
  if (target.status !== 'active') return { allowed: false, reason: 'Player is no longer active.' };
  if (target.clientId === actorClientId) return { allowed: false, reason: 'Cannot kick yourself.' };

  // Must be an active, connected player on this board (spectators and finished players cannot vote).
  const actorIsPlayer = board.seats.some(
    (s) => s !== null && s.clientId === actorClientId && s.status === 'active' && s.connected,
  );
  if (!actorIsPlayer) {
    return { allowed: false, reason: 'Only available players on this board can vote to kick.' };
  }

  // CORE USER RULE: Kick button ONLY works after missing 2 tries!
  if (target.missedTurns < MISSES_TO_UNLOCK_KICK) {
    return {
      allowed: false,
      reason: `Wait until player misses ${MISSES_TO_UNLOCK_KICK} tries (${target.missedTurns}/${MISSES_TO_UNLOCK_KICK}).`,
    };
  }
  return { allowed: true };
}

/** Helper to check if a seat has any active opponent tokens blocking/safe on a global index */
export function resolveCaptures(
  board: BoardState,
  movingSeatIndex: number,
  newProgress: number,
): Array<{ seatIndex: number; tokenIndex: number; fromProgress: number }> {
  const geom = getBoardGeometry(board.seatsPerBoard);
  const trackIdx = getGlobalTrackIndex(geom, movingSeatIndex, newProgress);
  if (trackIdx === null) return [];
  // Safe star or starting square -> no capture
  if (geom.safeIndices.has(trackIdx)) return [];

  const captured: Array<{ seatIndex: number; tokenIndex: number; fromProgress: number }> = [];
  for (let otherSeatIdx = 0; otherSeatIdx < board.seats.length; otherSeatIdx++) {
    if (otherSeatIdx === movingSeatIndex) continue;
    const other = board.seats[otherSeatIdx];
    if (!other || other.status !== 'active') continue;

    // Count enemy tokens sharing this cell — 2+ same-color tokens form a classic safe pair (jodi)
    const matchingTokens: number[] = [];
    for (let ti = 0; ti < other.tokens.length; ti++) {
      const oppTrack = getGlobalTrackIndex(geom, otherSeatIdx, other.tokens[ti]);
      if (oppTrack === trackIdx) {
        matchingTokens.push(ti);
      }
    }
    if (matchingTokens.length === 1) {
      const ti = matchingTokens[0];
      captured.push({ seatIndex: otherSeatIdx, tokenIndex: ti, fromProgress: other.tokens[ti] });
    }
  }
  return captured;
}

export function checkBoardCompletion(board: BoardState, now: number): void {
  if (board.status !== 'playing') return;
  const activeSeats = board.seats.filter((s): s is BoardSeat => s !== null && s.status === 'active');
  const finishedSeats = board.seats.filter((s): s is BoardSeat => s !== null && s.status === 'finished');

  if (activeSeats.length <= 1) {
    if (activeSeats.length === 1) {
      const last = activeSeats[0];
      if (finishedSeats.length === 0) {
        last.status = 'finished';
        last.finishRank = 1;
        board.finishOrder.push(last.seatIndex);
      } else {
        last.status = 'finished';
        last.finishRank = board.finishOrder.length + 1;
        board.finishOrder.push(last.seatIndex);
      }
    }
    board.status = 'finished';
    board.turnPhase = 'finished';
    board.legalMoves = [];
    board.autoPlayPendingAtMs = null;
    board.autoPlayTokenIndex = null;
    board.noMovePassAtMs = null;
    board.winnerSeatIndex = board.finishOrder[0] ?? null;
    board.finishedAt = now;
    if (board.winnerSeatIndex !== null) {
      const w = board.seats[board.winnerSeatIndex];
      if (w) pushBoardEvent(board, `${w.emoji} ${w.name} is the LoduKing!`, 'gold', now, w.seatIndex);
    }
  }
}

export function checkRoomCompletion(state: RoomState): void {
  if (state.phase !== 'playing') return;
  const anyStillPlaying = state.boards.some((b) => b.status === 'playing');
  if (!anyStillPlaying) {
    state.phase = 'finished';
  }
}

export function advanceTurn(
  board: BoardState,
  turnTimerSec: number,
  now: number,
  fromSeatIndex = board.turnSeatIndex,
): void {
  const nextSeat = findNextActiveSeat(board, fromSeatIndex);
  if (nextSeat === null) {
    checkBoardCompletion(board, now);
    return;
  }
  board.turnSeatIndex = nextSeat;
  board.turnPhase = 'await_roll';
  board.diceValue = null;
  board.consecutiveSixes = 0;
  board.legalMoves = [];
  board.autoPlayPendingAtMs = null;
  board.autoPlayTokenIndex = null;
  board.autoPlayReason = null;
  board.noMovePassAtMs = null;
  board.turnDeadlineMs = now + turnTimerSec * 1000;
}

function waitingInBase(board: BoardState, seat: BoardSeat): boolean {
  const { winProgress } = getBoardGeometry(board.seatsPerBoard);
  return seat.tokens.includes(-1) && seat.tokens.every(p => p === -1 || p === winProgress);
}

// Decide the odds from the position before drawing the roll. A crossing
// lasts until that player's next roll, even if other players move first.
export function rollAssist(board: BoardState, mode?: DiceMode): RollAssist | undefined {
  const seat = board.seats[board.turnSeatIndex];
  if (mode !== 'balanced' || !seat || !seat.tokens.includes(-1)) return;
  if (seat.baseMisses >= BASE_ROLL_LIMIT - 1 && waitingInBase(board, seat)) return 'base';
  if (seat.startCrossed) return 'crossing';
}

export function applyDiceRollToBoard(
  board: BoardState,
  seatIndex: number,
  diceValue: number,
  turnTimerSec: number,
  allowThreeSixesPenalty: boolean,
  now: number,
): void {
  const seat = board.seats[seatIndex];
  if (!seat || seat.status !== 'active') return;

  board.diceValue = diceValue;
  board.rollSeq += 1;
  seat.startCrossed = false;
  seat.baseMisses = diceValue !== 6 && waitingInBase(board, seat) ? (seat.baseMisses ?? 0) + 1 : 0;
  // Copy on write so a roll cannot change an earlier room snapshot. Count
  // passes and third sixes as rolls too, before either can return early.
  if (board.rollCounts) {
    board.rollCounts = board.rollCounts.map((counts, i) => i === seatIndex
      ? counts.map((count, face) => face + 1 === diceValue ? count + 1 : count)
      : counts);
  }
  board.legalMoves = [];
  board.autoPlayPendingAtMs = null;
  board.autoPlayTokenIndex = null;
  board.autoPlayReason = null;
  board.noMovePassAtMs = null;

  if (diceValue === 6) {
    seat.sixesRolled += 1;
    board.consecutiveSixes += 1;
    if (allowThreeSixesPenalty && board.consecutiveSixes >= 3) {
      pushBoardEvent(board, `${seat.emoji} ${seat.name} rolled three 6s — turn skipped!`, 'warn', now, seatIndex);
      board.turnPhase = 'await_move';
      board.noMovePassAtMs = now + NO_MOVE_PASS_DELAY_MS;
      board.turnDeadlineMs = now + turnTimerSec * 1000;
      return;
    }
  } else {
    board.consecutiveSixes = 0;
  }

  const legal = getLegalTokenMoves(board, seatIndex, diceValue);
  board.legalMoves = legal;
  board.turnPhase = 'await_move';
  board.turnDeadlineMs = now + turnTimerSec * 1000;

  if (legal.length === 0) {
    pushBoardEvent(board, `${seat.emoji} ${seat.name} rolled ${diceValue} — no moves`, 'info', now, seatIndex);
    board.noMovePassAtMs = now + NO_MOVE_PASS_DELAY_MS;
    return;
  }

  const auto = detectSinglePlayablePosition(board, seatIndex, legal);
  if (auto) {
    const isOpeningFromBase = seat.tokens[auto.tokenIndex] === -1;
    board.autoPlayTokenIndex = auto.tokenIndex;
    board.autoPlayReason = auto.reason;
    const delay = legal.length === 1 ? AUTO_PLAY_DELAY_MS
      : isOpeningFromBase ? AUTO_OPEN_FROM_BASE_DELAY_MS : AUTO_STACK_DELAY_MS;
    board.autoPlayPendingAtMs = now + delay;
  }
}

export function applyTokenMoveToBoard(
  board: BoardState,
  seatIndex: number,
  tokenIndex: number,
  turnTimerSec: number,
  now: number,
  autoPlayed: boolean,
  autoReason?: 'only_move' | 'identical_position',
): boolean {
  if (board.status !== 'playing' || board.turnPhase !== 'await_move') return false;
  if (board.turnSeatIndex !== seatIndex || board.diceValue === null) return false;
  const seat = board.seats[seatIndex];
  if (!seat || seat.status !== 'active') return false;
  if (!board.legalMoves.includes(tokenIndex)) return false;

  const geom = getBoardGeometry(board.seatsPerBoard);
  const diceValue = board.diceValue;
  const fromProgress = seat.tokens[tokenIndex];
  const toProgress = fromProgress === -1 ? 0 : fromProgress + diceValue;
  if (toProgress > geom.winProgress) return false;

  seat.tokens[tokenIndex] = toProgress;
  board.moveSeq += 1;

  // Only newly traversed track squares count, including the landing tile.
  // A start is safe, so a crossing can help without ever causing a capture.
  for (let p = fromProgress + 1; p <= toProgress; p++) {
    const tile = getGlobalTrackIndex(geom, seatIndex, p);
    if (tile === null) break;
    const owner = geom.startIndexBySeat.indexOf(tile);
    const other = board.seats[owner];
    if (owner !== seatIndex && other?.status === 'active' && other.tokens.includes(-1)) {
      other.startCrossed = true;
    }
  }

  // Check captures
  const captured = resolveCaptures(board, seatIndex, toProgress);
  if (captured.length > 0) {
    for (const c of captured) {
      const victim = board.seats[c.seatIndex];
      if (victim) {
        victim.tokens[c.tokenIndex] = -1;
        seat.captures += 1;
        pushBoardEvent(
          board,
          `${seat.emoji} ${seat.name} knocked out ${victim.emoji} ${victim.name}!`,
          'danger',
          now,
          seatIndex,
        );
      }
    }
  }

  const reachedHome = toProgress === geom.winProgress;
  if (reachedHome) {
    pushBoardEvent(board, `${seat.emoji} ${seat.name} brought a token Home!`, 'gold', now, seatIndex);
  }

  // Check if player finished all tokens
  const allFinished = seat.tokens.every((t) => t >= geom.winProgress);
  if (allFinished) {
    seat.status = 'finished';
    seat.finishRank = board.finishOrder.length + 1;
    board.finishOrder.push(seatIndex);
    pushBoardEvent(
      board,
      `${seat.emoji} ${seat.name} finished #${seat.finishRank}!`,
      'gold',
      now,
      seatIndex,
    );
  }

  const bonusTurn = !allFinished && (diceValue === 6 || captured.length > 0 || reachedHome);
  board.lastMove = {
    moveSeq: board.moveSeq,
    seatIndex,
    tokenIndex,
    fromProgress,
    toProgress,
    diceValue,
    autoPlayed,
    reason: autoReason,
    captured,
    reachedHome,
    bonusTurn,
    timestamp: now,
  };

  if (autoPlayed) {
    const label = autoReason === 'identical_position' ? 'auto-played (same spot)' : 'auto-played (only move)';
    pushBoardEvent(board, `${seat.emoji} ${seat.name} ${label}`, 'good', now, seatIndex);
  }

  // Clear pending auto / legal
  board.legalMoves = [];
  board.autoPlayPendingAtMs = null;
  board.autoPlayTokenIndex = null;
  board.autoPlayReason = null;
  board.noMovePassAtMs = null;

  checkBoardCompletion(board, now);
  if (board.status === 'playing') {
    if (bonusTurn) {
      // Bonus roll! Keep turnSeatIndex on same player
      board.turnPhase = 'await_roll';
      board.diceValue = null;
      if (diceValue !== 6) board.consecutiveSixes = 0;
      board.turnDeadlineMs = now + turnTimerSec * 1000;
    } else {
      advanceTurn(board, turnTimerSec, now, seatIndex);
    }
  }
  return true;
}

/** Keep manual and timed moves on the same path, including their visible history. */
export function moveInRoom(
  state: RoomState,
  board: BoardState,
  tokenIndex: number,
  now: number,
  automatic: boolean,
): boolean {
  const seat = board.seats[board.turnSeatIndex];
  if (!seat || !applyTokenMoveToBoard(board, board.turnSeatIndex, tokenIndex, state.config.turnTimerSec,
    now, automatic, automatic ? board.autoPlayReason ?? 'only_move' : undefined)) return false;
  if (!automatic) {
    seat.missedTurns = 0;
    seat.kickVotes = undefined;
  }
  for (const capture of board.lastMove?.captured ?? []) {
    const victim = board.seats[capture.seatIndex];
    if (victim) pushChatSystem(state, `${seat.emoji} ${seat.name} sent ${victim.emoji} ${victim.name}’s piece back to base`, now);
  }
  if (board.lastMove?.reachedHome) pushChatSystem(state, `${seat.emoji} ${seat.name} reached home!`, now);
  return true;
}

export function applyTurnTimeoutToBoard(
  board: BoardState,
  turnTimerSec: number,
  now: number,
): boolean {
  if (board.status !== 'playing') return false;
  // Don't penalize a player during a brief auto-play / no-move beat
  if (board.autoPlayPendingAtMs !== null || board.noMovePassAtMs !== null) return false;
  const seat = board.seats[board.turnSeatIndex];
  if (!seat || seat.status !== 'active') {
    advanceTurn(board, turnTimerSec, now);
    return true;
  }

  seat.missedTurns += 1;
  seat.totalMissed += 1;

  if (seat.missedTurns === MISSES_TO_UNLOCK_KICK) {
    pushBoardEvent(
      board,
      `${seat.emoji} ${seat.name} missed try ${seat.missedTurns}/2 — Kick unlocked!`,
      'danger',
      now,
      seat.seatIndex,
    );
  } else {
    pushBoardEvent(
      board,
      `${seat.emoji} ${seat.name} missed try ${seat.missedTurns}/${MISSES_TO_UNLOCK_KICK}`,
      'warn',
      now,
      seat.seatIndex,
    );
  }

  advanceTurn(board, turnTimerSec, now, seat.seatIndex);
  return true;
}

export function applyKickToBoard(
  board: BoardState,
  targetSeatIndex: number,
  actorName: string,
  turnTimerSec: number,
  now: number,
): boolean {
  const target = board.seats[targetSeatIndex];
  if (!target || target.status !== 'active') return false;
  if (target.missedTurns < MISSES_TO_UNLOCK_KICK) return false;

  const wasTheirTurn = board.turnSeatIndex === targetSeatIndex;
  target.status = 'kicked';
  target.kickVotes = undefined;
  target.tokens = target.tokens.map(() => -1);
  pushBoardEvent(
    board,
    `${target.emoji} ${target.name} was kicked by ${actorName} (missed ${target.missedTurns} tries)`,
    'danger',
    now,
    targetSeatIndex,
  );

  checkBoardCompletion(board, now);
  if (board.status === 'playing' && wasTheirTurn) {
    advanceTurn(board, turnTimerSec, now, targetSeatIndex);
  }
  return true;
}

/** Drop invalid/departed voters and execute any kick vote that now satisfies majority. */
export function pruneKickVotes(
  board: BoardState,
  turnTimerSec: number,
  now: number,
): Array<{ seat: BoardSeat; count: number; required: number }> {
  const kicked: Array<{ seat: BoardSeat; count: number; required: number }> = [];
  if (board.status !== 'playing') {
    for (const s of board.seats) {
      if (s?.kickVotes) s.kickVotes = undefined;
    }
    return kicked;
  }

  let progressed = true;
  while (progressed && board.status === 'playing') {
    progressed = false;
    for (const seat of board.seats) {
      if (!seat) continue;
      if (seat.status !== 'active' || seat.missedTurns < MISSES_TO_UNLOCK_KICK) {
        if (seat.kickVotes) seat.kickVotes = undefined;
        continue;
      }
      if (!seat.kickVotes?.length) continue;
      const status = getKickVoteStatus(board, seat.seatIndex);
      seat.kickVotes = status.votes.length ? status.votes : undefined;
      if (status.count >= status.required) {
        if (applyKickToBoard(board, seat.seatIndex, `vote (${status.count}/${status.required})`, turnTimerSec, now)) {
          kicked.push({ seat, count: status.count, required: status.required });
          progressed = true;
          break;
        }
      }
    }
  }
  return kicked;
}

/** Register or withdraw a vote to kick an absent seat; kicks once majority agrees. */
export function applyKickVoteToBoard(
  board: BoardState,
  targetSeatIndex: number,
  actorClientId: string,
  actorName: string,
  vote: 'add' | 'remove',
  turnTimerSec: number,
  now: number,
): {
  changed: boolean;
  kicked: boolean;
  withdrew: boolean;
  count: number;
  required: number;
  cascadeKicked: Array<{ seat: BoardSeat; count: number; required: number }>;
} {
  const target = board.seats[targetSeatIndex];
  const empty = { changed: false, kicked: false, withdrew: false, count: 0, required: 1, cascadeKicked: [] };
  if (!target || target.status !== 'active') return empty;
  if (target.missedTurns < MISSES_TO_UNLOCK_KICK) return empty;
  const voters = getKickVoters(board, targetSeatIndex);
  if (!voters.some((v) => v.clientId === actorClientId)) return empty;

  const before = getKickVoteStatus(board, targetSeatIndex);
  const alreadyVoted = before.votes.includes(actorClientId);

  if (vote === 'remove') {
    if (!alreadyVoted) return { ...empty, count: before.count, required: before.required };
    const nextVotes = before.votes.filter((id) => id !== actorClientId);
    target.kickVotes = nextVotes.length ? nextVotes : undefined;
    pushBoardEvent(
      board,
      `${actorName} cancelled kick vote for ${target.emoji} ${target.name} (${nextVotes.length}/${before.required})`,
      'info',
      now,
      targetSeatIndex,
    );
    return {
      changed: true,
      kicked: false,
      withdrew: true,
      count: nextVotes.length,
      required: before.required,
      cascadeKicked: [],
    };
  }

  if (alreadyVoted) return { ...empty, count: before.count, required: before.required };
  const nextVotes = [...before.votes, actorClientId];
  target.kickVotes = nextVotes;

  if (nextVotes.length >= before.required) {
    const ok = applyKickToBoard(
      board,
      targetSeatIndex,
      `vote (${nextVotes.length}/${before.required})`,
      turnTimerSec,
      now,
    );
    if (!ok) return empty;
    const cascadeKicked = pruneKickVotes(board, turnTimerSec, now);
    return {
      changed: true,
      kicked: true,
      withdrew: false,
      count: nextVotes.length,
      required: before.required,
      cascadeKicked,
    };
  }

  pushBoardEvent(
    board,
    `${actorName} voted to kick ${target.emoji} ${target.name} (${nextVotes.length}/${before.required})`,
    'warn',
    now,
    targetSeatIndex,
  );
  return {
    changed: true,
    kicked: false,
    withdrew: false,
    count: nextVotes.length,
    required: before.required,
    cascadeKicked: [],
  };
}

/** Cleanly remove a player who voluntarily left mid-match or stayed disconnected past the grace window */
export function applyPlayerLeaveToBoard(
  board: BoardState,
  seatIndex: number,
  reason: 'left' | 'disconnected',
  turnTimerSec: number,
  now: number,
): boolean {
  const target = board.seats[seatIndex];
  if (!target || target.status !== 'active') return false;

  const wasTheirTurn = board.turnSeatIndex === seatIndex;
  target.status = 'left';
  target.kickVotes = undefined;
  target.connected = false;
  target.tokens = target.tokens.map(() => -1);
  const msg =
    reason === 'left'
      ? `${target.emoji} ${target.name} left the match`
      : `${target.emoji} ${target.name} removed (connection lost)`;
  pushBoardEvent(board, msg, 'warn', now, seatIndex);

  checkBoardCompletion(board, now);
  if (board.status === 'playing' && wasTheirTurn) {
    advanceTurn(board, turnTimerSec, now, seatIndex);
  }
  return true;
}
