import type { BoardSeat, ClientAction, NetMessage, PlayerProfile, ReactionMessage, RoomConfig, RoomState } from '../types/game';
import { isCurrentTurn } from '../net/sync.ts';
import { pickRandomEmoji } from './colors.ts';
import {
  DISCONNECT_AUTO_REMOVE_MISSES,
  MAX_CHAT_HISTORY,
  MAX_FAIRNESS_LOG,
  advanceTurn,
  applyDiceRollToBoard,
  applyKickVoteToBoard,
  applyPlayerLeaveToBoard,
  moveInRoom,
  applyTurnTimeoutToBoard,
  canKickSeat,
  checkRoomCompletion,
  createEmptyBoard,
  createSeat,
  defaultPlayerName,
  pruneKickVotes,
  pushBoardEvent,
  pushChatSystem,
  rollAssist,
} from './rules.ts';
import {
  computeFairDieRoll,
  createRollCommitment,
} from './fairDice.ts';

// Both transports use the same rules. Only the authority owns unrevealed seeds.
interface RoomAuthority {
  current: () => RoomState | null;
  seeds: Map<number, string>;
  busy: Set<number>;
  remote: boolean;
  seen?: (id: string, now: number) => void;
  compact?: (id: string) => void;
  chat?: () => void;
  react: (reaction: ReactionMessage) => void;
  notice: (text: string, tone: 'warn' | 'good') => void;
  reply: (msg: NetMessage) => void;
  commit: (next: RoomState, full?: boolean) => void;
}

export function cloneState(s: RoomState): RoomState {
  // Game rules mutate seats and append records, never edit past records.
  return {
    ...s,
    chat: s.chat.slice(),
    spectators: s.spectators.map(sp => ({ ...sp })),
    boards: s.boards.map(board => ({
      ...board,
      seats: board.seats.map(seat => seat && ({
        ...seat,
        tokens: seat.tokens.slice(),
        ...(seat.kickVotes ? { kickVotes: seat.kickVotes.slice() } : {}),
      })),
      events: board.events.slice(),
      fairnessLog: board.fairnessLog.slice(),
      finishOrder: board.finishOrder.slice(),
      legalMoves: board.legalMoves.slice(),
    })),
  };
}

export function findPlayerSeat(
  state: RoomState,
  clientId: string,
): { boardId: number; seat: BoardSeat } | null {
  for (const board of state.boards) {
    for (const seat of board.seats) {
      if (seat && seat.clientId === clientId) {
        return { boardId: board.boardId, seat };
      }
    }
  }
  return null;
}

function findFirstOpenSeat(state: RoomState): { boardId: number; seatIndex: number } | null {
  for (const board of state.boards) {
    for (let i = 0; i < board.seatsPerBoard; i++) {
      if (!board.seats[i]) return { boardId: board.boardId, seatIndex: i };
    }
  }
  return null;
}

export function roomDeadline(roomState: RoomState): number {
  return Math.min(...roomState.boards.map(board => board.status === 'playing'
      ? board.autoPlayPendingAtMs ?? board.noMovePassAtMs ?? board.turnDeadlineMs : Infinity));
}

export function applyRoomDeadlines(roomState: RoomState, now: number): RoomState {
  const next = cloneState(roomState);
  const seconds = next.config.turnTimerSec;
  for (const board of next.boards) {
    if (board.status !== 'playing') continue;
    const seat = board.seats[board.turnSeatIndex];
    if (board.autoPlayPendingAtMs !== null && board.autoPlayTokenIndex !== null && now >= board.autoPlayPendingAtMs) {
      moveInRoom(next, board, board.autoPlayTokenIndex, now, true);
      for (const extra of pruneKickVotes(board, seconds, now)) {
        pushChatSystem(next, `${extra.seat.emoji} ${extra.seat.name} was kicked (vote ${extra.count}/${extra.required})`, now);
      }
    } else if (board.noMovePassAtMs !== null && now >= board.noMovePassAtMs) {
      advanceTurn(board, seconds, now);
    } else if (now >= board.turnDeadlineMs && applyTurnTimeoutToBoard(board, seconds, now)) {
      if (seat && !seat.connected && seat.status === 'active' &&
          seat.missedTurns >= DISCONNECT_AUTO_REMOVE_MISSES) {
        applyPlayerLeaveToBoard(board, seat.seatIndex, 'disconnected', seconds, now);
        pushChatSystem(next, `${seat.emoji} ${seat.name} removed (connection lost)`, now);
        for (const extra of pruneKickVotes(board, seconds, now)) {
          pushChatSystem(next, `${extra.seat.emoji} ${extra.seat.name} was kicked (vote ${extra.count}/${extra.required})`, now);
        }
      }
    }
  }
  checkRoomCompletion(next);
  return next;
}

export async function processRoomAction(action: ClientAction, ctx: RoomAuthority): Promise<void> {
  const current = ctx.current();
  if (!current) return;
  const now = Date.now();

  if (action.type === 'REACTION') {
    ctx.react(action.reaction);
    return;
  }

  if (action.type === 'CHAT') {
    const next = { ...current, chat: current.chat.slice() };
    const cleanText = action.message.text.trim().slice(0, 180);
    if (!cleanText) return;
    next.chat.push({ ...action.message, text: cleanText });
    if (next.chat.length > MAX_CHAT_HISTORY) {
      next.chat = next.chat.slice(-MAX_CHAT_HISTORY);
    }
    if (action.message.senderClientId !== current.hostClientId) {
      ctx.chat?.();
    }
    ctx.commit(next);
    return;
  }

  if (action.type === 'LEAVE_ROOM') {
    const next = cloneState(current);
    if (next.phase === 'lobby') {
      let removedName: string | null = null;
      for (const b of next.boards) {
        for (let i = 0; i < b.seats.length; i++) {
          if (b.seats[i]?.clientId === action.clientId) {
            removedName = b.seats[i]!.name;
            b.seats[i] = null;
          }
        }
      }
      next.spectators = next.spectators.filter((sp) => sp.clientId !== action.clientId);
      if (removedName) pushChatSystem(next, `${removedName} left the room`, now);
      ctx.commit(next);
      return;
    }
    if (next.phase === 'finished') {
      const found = findPlayerSeat(next, action.clientId);
      if (found) found.seat.connected = false;
      next.spectators = next.spectators.filter(sp => sp.clientId !== action.clientId);
      ctx.commit(next);
      return;
    }
    if (next.phase === 'playing') {
      const found = findPlayerSeat(next, action.clientId);
      if (found && found.seat.status === 'active') {
        const b = next.boards[found.boardId];
        if (action.voluntary) {
          applyPlayerLeaveToBoard(b, found.seat.seatIndex, 'left', next.config.turnTimerSec, now);
          pushChatSystem(next, `${found.seat.emoji} ${found.seat.name} left the match`, now);
          ctx.notice(`${found.seat.emoji} ${found.seat.name} left the match`, 'warn');
          for (const extra of pruneKickVotes(b, next.config.turnTimerSec, now)) {
            pushChatSystem(next, `${extra.seat.emoji} ${extra.seat.name} was kicked (vote ${extra.count}/${extra.required})`, now);
          }
          checkRoomCompletion(next);
        } else if (found.seat.connected) {
          found.seat.connected = false;
          found.seat.disconnectedAtMs = now;
          pushChatSystem(next, `${found.seat.emoji} ${found.seat.name} disconnected`, now);
          ctx.notice(`${found.seat.emoji} ${found.seat.name} disconnected`, 'warn');
        }
        ctx.commit(next);
      } else {
        const spec = next.spectators.find((sp) => sp.clientId === action.clientId);
        if (spec) {
          next.spectators = next.spectators.filter((sp) => sp.clientId !== action.clientId);
          if (action.voluntary) {
            pushChatSystem(next, `👁 ${spec.name} stopped watching`, now);
          }
          ctx.commit(next);
        }
      }
    }
    return;
  }

  // Track last seen for sender
  const actorId =
    action.type === 'HELLO' || action.type === 'CLAIM_SEAT'
      ? action.profile.clientId
      : action.clientId;
  ctx.seen?.(actorId, now);

  switch (action.type) {
    case 'HELLO': {
      const next = cloneState(current);
      const { profile: p, wantsSpectate, preferBoardId, preferSeatIndex } = action;
      if (action.compactUpdates) ctx.compact?.(p.clientId);
      const rawName = p.name.trim().slice(0, 18);
      const cleanEmoji = p.emoji || '😀';

      const existing = findPlayerSeat(next, p.clientId);
      // Multiple transports can deliver the join handshake at the same time.
      // A repeated hello only needs a snapshot for its sender.
      const seated = existing?.seat;
      const spectator = next.spectators.find(sp => sp.clientId === p.clientId);
      if (ctx.remote && ((seated?.connected && seated.status === 'active') || spectator?.connected)) {
        ctx.reply({ kind: 'STATE', state: { ...current, serverNowMs: now } });
        return;
      }
      if (existing) {
        // If a player previously left voluntarily or was kicked mid-match, keep them watching live instead of resurrecting tokens!
        if (next.phase === 'playing' && (existing.seat.status === 'left' || existing.seat.status === 'kicked')) {
          if (!next.spectators.some((sp) => sp.clientId === p.clientId)) {
            next.spectators.push({
              clientId: p.clientId,
              name: existing.seat.name,
              emoji: existing.seat.emoji,
              joinedAt: now,
              connected: true,
            });
            pushChatSystem(next, `👁 ${existing.seat.name} rejoined as spectator`, now);
          }
          ctx.commit(next, true);
          return;
        }
        const wasOffline = !existing.seat.connected;
        existing.seat.connected = true;
        existing.seat.disconnectedAtMs = null;
        existing.seat.name = rawName || defaultPlayerName(existing.seat.seatIndex);
        existing.seat.emoji = cleanEmoji;
        if (wasOffline && next.phase === 'playing') {
          pushChatSystem(next, `${existing.seat.emoji} ${existing.seat.name} reconnected`, now);
          ctx.notice(`${existing.seat.emoji} ${existing.seat.name} reconnected`, 'good');
        }
        ctx.commit(next, true);
        return;
      }

      if (spectator) {
        spectator.connected = true;
        spectator.name = rawName || 'Spectator';
        spectator.emoji = cleanEmoji;
        ctx.commit(next, true);
        return;
      }

      // Auto-assign open seat if in lobby and not explicitly spectating
      if (!wantsSpectate && next.phase === 'lobby') {
        let target: { boardId: number; seatIndex: number } | null = null;
        if (
          preferBoardId !== undefined &&
          preferSeatIndex !== undefined &&
          next.boards[preferBoardId] &&
          Number.isInteger(preferSeatIndex) && preferSeatIndex >= 0 &&
          preferSeatIndex < next.boards[preferBoardId].seatsPerBoard &&
          !next.boards[preferBoardId].seats[preferSeatIndex]
        ) {
          target = { boardId: preferBoardId, seatIndex: preferSeatIndex };
        } else {
          target = findFirstOpenSeat(next);
        }
        if (target) {
          const board = next.boards[target.boardId];
          const usedEmojis = new Set<string>();
          for (const s of board.seats) {
            if (s) usedEmojis.add(s.emoji);
          }
          const assignedEmoji = usedEmojis.has(cleanEmoji)
            ? pickRandomEmoji(usedEmojis)
            : cleanEmoji;
          board.seats[target.seatIndex] = createSeat(
            target.seatIndex,
            board.seatsPerBoard,
            board.tokensPerPlayer,
            {
              clientId: p.clientId,
              name: p.name.trim().slice(0, 18) || defaultPlayerName(target.seatIndex),
              emoji: assignedEmoji,
            },
            now,
          );
          pushChatSystem(
            next,
            `${assignedEmoji} ${board.seats[target.seatIndex]!.name} joined`,
            now,
          );
          ctx.commit(next, true);
          return;
        }
      }

      // Seats full or match already underway -> enter as Spectator!
      const specName = rawName || `Spectator ${next.spectators.length + 1}`;
      next.spectators.push({
        clientId: p.clientId,
        name: specName,
        emoji: cleanEmoji,
        joinedAt: now,
        connected: true,
      });
      pushChatSystem(next, `👁 ${specName} is watching`, now);
      ctx.commit(next, true);
      return;
    }

    case 'CLAIM_SEAT': {
      if (current.phase !== 'lobby') {
        if (ctx.remote) {
          ctx.reply(
            { kind: 'REJECT', targetClientId: action.profile.clientId, message: 'Match already started.' },
          );
        }
        return;
      }
      const next = cloneState(current);
      const board = next.boards[action.boardId];
      if (!board || action.seatIndex < 0 || action.seatIndex >= board.seatsPerBoard) return;
      const occupying = board.seats[action.seatIndex];
      if (occupying && occupying.clientId !== action.profile.clientId) {
        if (ctx.remote) {
          ctx.reply(
            { kind: 'REJECT', targetClientId: action.profile.clientId, message: 'That seat was just taken!' },
          );
        }
        return;
      }

      // Clear old seat or spectator slot
      for (const b of next.boards) {
        for (let i = 0; i < b.seats.length; i++) {
          if (b.seats[i]?.clientId === action.profile.clientId) b.seats[i] = null;
        }
      }
      next.spectators = next.spectators.filter((s) => s.clientId !== action.profile.clientId);

      board.seats[action.seatIndex] = createSeat(
        action.seatIndex,
        board.seatsPerBoard,
        board.tokensPerPlayer,
        action.profile,
        now,
      );
      ctx.commit(next);
      return;
    }

    case 'BECOME_SPECTATOR': {
      if (current.phase !== 'lobby') return;
      const next = cloneState(current);
      let removedProfile: PlayerProfile | null = null;
      for (const b of next.boards) {
        for (let i = 0; i < b.seats.length; i++) {
          const s = b.seats[i];
          if (s && s.clientId === action.clientId) {
            removedProfile = { clientId: s.clientId, name: s.name, emoji: s.emoji };
            b.seats[i] = null;
          }
        }
      }
      if (!next.spectators.some((s) => s.clientId === action.clientId)) {
        next.spectators.push({
          clientId: action.clientId,
          name: removedProfile?.name ?? 'Spectator',
          emoji: removedProfile?.emoji ?? '👁',
          joinedAt: now,
          connected: true,
        });
      }
      ctx.commit(next);
      return;
    }

    case 'UPDATE_CONFIG': {
      if (current.phase !== 'lobby' || action.clientId !== current.hostClientId) return;
      const next = cloneState(current);
      const merged: RoomConfig = { ...next.config, ...action.config };
      if (merged.boardCount === current.config.boardCount && merged.seatsPerBoard === current.config.seatsPerBoard) {
        // Timer and token changes must not move players out of their chosen corners.
        next.config = merged;
        for (const board of next.boards) {
          board.tokensPerPlayer = merged.tokensPerPlayer;
          for (const seat of board.seats) {
            if (seat) seat.tokens = Array(merged.tokensPerPlayer).fill(-1);
          }
        }
        ctx.commit(next);
        return;
      }

      // Collect all seated players so nobody gets dropped during resize
      const existingPlayers: Array<{ clientId: string; name: string; emoji: string; joinedAt: number }> = [];
      for (const b of next.boards) {
        for (const s of b.seats) {
          if (s) {
            existingPlayers.push({
              clientId: s.clientId,
              name: s.name,
              emoji: s.emoji,
              joinedAt: s.joinedAt,
            });
          }
        }
      }

      const newTotalSeats = merged.boardCount * merged.seatsPerBoard;
      if (existingPlayers.length > newTotalSeats) {
        ctx.notice(`Need at least ${existingPlayers.length} seats for current players.`, 'warn');
        return;
      }

      const newBoards = [];
      for (let i = 0; i < merged.boardCount; i++) {
        let hash = next.boards[i]?.nextCommitHash;
        if (!hash) {
          const pair = await createRollCommitment();
          if (current !== ctx.current()) return;
          ctx.seeds.set(i, pair.seed);
          hash = pair.commitHash;
        }
        newBoards.push(createEmptyBoard(i, merged.seatsPerBoard, merged.tokensPerPlayer, hash));
      }

      // Re-seat everyone cleanly preserving board/seat order
      existingPlayers.sort((a, b) => a.joinedAt - b.joinedAt);
      let idx = 0;
      for (const p of existingPlayers) {
        const bIdx = Math.floor(idx / merged.seatsPerBoard);
        const sIdx = idx % merged.seatsPerBoard;
        newBoards[bIdx].seats[sIdx] = createSeat(
          sIdx,
          merged.seatsPerBoard,
          merged.tokensPerPlayer,
          p,
          p.joinedAt,
        );
        idx += 1;
      }

      next.config = merged;
      next.boards = newBoards;
      ctx.commit(next);
      return;
    }

    case 'START_MATCH': {
      if (current.phase !== 'lobby' || action.clientId !== current.hostClientId) return;
      const next = cloneState(current);
      const playableBoards = next.boards.filter(
        (b) => b.seats.filter((s) => s !== null).length >= 2,
      );
      if (playableBoards.length === 0) {
        ctx.notice('Seat at least 2 players on a board to start!', 'warn');
        return;
      }

      next.phase = 'playing';
      for (const board of next.boards) {
        const occupied = board.seats.filter((s): s is BoardSeat => s !== null);
        if (occupied.length >= 2) {
          board.status = 'playing';
          board.turnSeatIndex = occupied[0].seatIndex;
          board.turnPhase = 'await_roll';
          board.diceValue = null;
          board.startedAt = now;
          board.turnDeadlineMs = now + next.config.turnTimerSec * 1000;
          pushBoardEvent(
            board,
            `Match started! ${occupied[0].emoji} ${occupied[0].name} rolls first.`,
            'gold',
            now,
            occupied[0].seatIndex,
          );
          pushChatSystem(
            next,
            `Match started — ${occupied[0].emoji} ${occupied[0].name} goes first`,
            now,
          );
        } else {
          board.status = 'finished';
          board.turnPhase = 'finished';
        }
      }
      ctx.commit(next);
      return;
    }

    case 'ROLL_DICE': {
      if (!isCurrentTurn(current, action)) return;
      if (ctx.busy.has(action.boardId)) return;
      const board = current.boards[action.boardId];
      if (now >= board.turnDeadlineMs) return;
      const activeSeat = board.seats[board.turnSeatIndex];
      if (!activeSeat || activeSeat.status !== 'active' || activeSeat.clientId !== action.clientId) return;

      ctx.busy.add(action.boardId);
      try {
        const currentSeed = ctx.seeds.get(action.boardId);
        if (!currentSeed) return;
        const commitHashBefore = board.nextCommitHash;
        const nextRollSeq = board.rollSeq + 1;
        const assist = rollAssist(board, current.config.diceMode);

        const [nextCommit, diceValue] = await Promise.all([
          createRollCommitment(),
          computeFairDieRoll(currentSeed, action.clientNonce, nextRollSeq, activeSeat.seatIndex, assist),
        ]);

        // Publish the new seed only if this exact roll is still valid.
        const fresh = ctx.current();
        if (!fresh || current.createdAt !== fresh.createdAt ||
            !isCurrentTurn(fresh, action) || fresh.boards[action.boardId].nextCommitHash !== commitHashBefore) return;
        const next = cloneState(fresh);
        const nb = next.boards[action.boardId];
        if (!nb || nb.status !== 'playing' || nb.turnPhase !== 'await_roll') return;
        const ns = nb.seats[nb.turnSeatIndex];
        if (!ns || ns.clientId !== action.clientId) return;

        // Player acted manually -> reset consecutive missed tries and clear any kick votes!
        ns.missedTurns = 0;
        ns.kickVotes = undefined;

        nb.fairnessLog.push({
          boardId: action.boardId,
          rollSeq: nextRollSeq,
          seatIndex: ns.seatIndex,
          rollerName: ns.name,
          assist,
          value: diceValue,
          commitHash: commitHashBefore,
          hostSeed: currentSeed,
          clientNonce: action.clientNonce,
          timestamp: Date.now(),
        });
        if (nb.fairnessLog.length > MAX_FAIRNESS_LOG) {
          nb.fairnessLog = nb.fairnessLog.slice(-MAX_FAIRNESS_LOG);
        }
        ctx.seeds.set(action.boardId, nextCommit.seed);
        nb.nextCommitHash = nextCommit.commitHash;

        applyDiceRollToBoard(
          nb,
          ns.seatIndex,
          diceValue,
          next.config.turnTimerSec,
          next.config.allowThreeSixesPenalty,
          Date.now(),
        );
        if (diceValue === 6) {
          pushChatSystem(next, `${ns.emoji} ${ns.name} rolled a 6`, Date.now(), nb);
        } else if (nb.noMovePassAtMs !== null) {
          pushChatSystem(next, `${ns.emoji} ${ns.name} rolled ${diceValue} (no move)`, Date.now(), nb);
        }
        ctx.commit(next);
      } catch {
        ctx.notice('Roll failed. Please try again.', 'warn');
      } finally {
        ctx.busy.delete(action.boardId);
      }
      return;
    }

    case 'MOVE_TOKEN': {
      if (!isCurrentTurn(current, action)) return;
      const next = cloneState(current);
      const board = next.boards[action.boardId];
      if (now >= board.turnDeadlineMs) return;
      if (!moveInRoom(next, board, action.tokenIndex, now, false)) return;
      for (const extra of pruneKickVotes(board, next.config.turnTimerSec, now)) {
        pushChatSystem(next, `${extra.seat.emoji} ${extra.seat.name} was kicked (vote ${extra.count}/${extra.required})`, now);
      }
      checkRoomCompletion(next);
      ctx.commit(next);
      return;
    }

    case 'KICK_PLAYER': {
      const board = current.boards[action.boardId];
      if (!board) return;
      const check = canKickSeat(current, board, action.clientId, action.targetSeatIndex);
      if (!check.allowed) {
        if (actorId === current.hostClientId) {
          ctx.notice(check.reason ?? 'Cannot kick right now.', 'warn');
        } else if (ctx.remote) {
          ctx.reply(
            { kind: 'REJECT', targetClientId: action.clientId, message: check.reason ?? 'Cannot kick right now.' },
          );
        }
        return;
      }

      const next = cloneState(current);
      const nb = next.boards[action.boardId];
      const actorSeat = nb.seats.find((s) => s && s.clientId === action.clientId);
      const targetSeat = nb.seats[action.targetSeatIndex];
      if (!actorSeat || !targetSeat) return;
      const result = applyKickVoteToBoard(
        nb,
        action.targetSeatIndex,
        action.clientId,
        actorSeat.name,
        action.vote ?? 'add',
        next.config.turnTimerSec,
        now,
      );
      if (!result.changed) return;
      if (result.kicked) {
        pushChatSystem(
          next,
          `${targetSeat.emoji} ${targetSeat.name} was kicked (vote ${result.count}/${result.required})`,
          now,
        );
        for (const extra of result.cascadeKicked) {
          pushChatSystem(next, `${extra.seat.emoji} ${extra.seat.name} was kicked (vote ${extra.count}/${extra.required})`, now);
        }
      } else if (result.withdrew) {
        pushChatSystem(
          next,
          `${actorSeat.emoji} ${actorSeat.name} cancelled kick vote for ${targetSeat.emoji} ${targetSeat.name} (${result.count}/${result.required})`,
          now,
        );
      } else {
        pushChatSystem(
          next,
          `${actorSeat.emoji} ${actorSeat.name} voted to kick ${targetSeat.emoji} ${targetSeat.name} (${result.count}/${result.required})`,
          now,
        );
      }
      checkRoomCompletion(next);
      ctx.commit(next);
      return;
    }

    case 'REMATCH': {
      if (current.phase !== 'finished' || action.clientId !== current.hostClientId) return;
      const pairs = await Promise.all(current.boards.map(() => createRollCommitment()));
      const freshState = ctx.current();
      if (freshState?.phase !== 'finished' || freshState.createdAt !== current.createdAt ||
          freshState.matchNumber !== current.matchNumber) return;
      const next = cloneState(freshState);
      next.phase = 'lobby';
      next.matchNumber += 1;
      for (const b of next.boards) {
        const pair = pairs[b.boardId];
        ctx.seeds.set(b.boardId, pair.seed);
        const preservedSeats = b.seats.map((s) => {
          // Drop players who left or stayed offline so no ghost players enter the rematch lobby
          if (!s || s.status === 'left' || s.status === 'kicked' || !s.connected) return null;
          return {
            ...s,
            tokens: Array.from({ length: b.tokensPerPlayer }, () => -1),
            missedTurns: 0,
            kickVotes: undefined,
            totalMissed: 0,
            status: 'active' as const,
            finishRank: null,
            captures: 0,
            sixesRolled: 0,
            baseMisses: 0,
            startCrossed: false,
            disconnectedAtMs: null,
          };
        });
        const fresh = createEmptyBoard(b.boardId, b.seatsPerBoard, b.tokensPerPlayer, pair.commitHash);
        fresh.seats = preservedSeats;
        next.boards[b.boardId] = fresh;
      }
      ctx.commit(next);
      return;
    }
  }
}
