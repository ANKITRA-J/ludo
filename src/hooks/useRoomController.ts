import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BoardSeat,
  ChatMessage,
  ClientAction,
  NetMessage,
  PlayerProfile,
  ReactionMessage,
  RoomConfig,
  RoomState,
} from '../types/game';
import {
  DISCONNECT_AUTO_REMOVE_MISSES,
  MAX_CHAT_HISTORY,
  MAX_FAIRNESS_LOG,
  advanceTurn,
  applyDiceRollToBoard,
  applyKickToBoard,
  applyPlayerLeaveToBoard,
  moveInRoom,
  applyTurnTimeoutToBoard,
  canKickSeat,
  checkRoomCompletion,
  createEmptyBoard,
  createRoomState,
  createSeat,
  defaultPlayerName,
  pushBoardEvent,
  pushChatSystem,
  rollAssist,
} from '../game/rules';
import {
  computeFairDieRoll,
  createRollCommitment,
  generateSeed,
} from '../game/fairDice';
import { getOrCreateClientId, loadSavedProfile, pickRandomEmoji, saveProfile } from '../game/colors';
import { generateRoomCode, normalizeRoomCode, readRoomCodeFromUrl, setRoomCodeInUrl } from '../net/roomUrl';
import {
  HOST_TIMEOUT_MS, isCurrentTurn, mergeUpdate, newerState, nextHost,
  rebaseDeadlines, recoveryMode, stateMessage, turnId,
} from '../net/sync';
import { RoomTransport } from '../net/transport';
import { sfx } from '../audio/sfx';

export interface ToastNotice {
  id: number;
  text: string;
  tone: 'info' | 'good' | 'warn' | 'danger' | 'gold';
}

export type ConnectionState = 'idle' | 'connecting' | 'connected' | 'reconnecting';

function cloneState(s: RoomState): RoomState {
  // Game rules mutate seats and append records, never edit past records.
  return {
    ...s,
    chat: s.chat.slice(),
    spectators: s.spectators.map(sp => ({ ...sp })),
    boards: s.boards.map(board => ({
      ...board,
      seats: board.seats.map(seat => seat && ({ ...seat, tokens: seat.tokens.slice() })),
      events: board.events.slice(),
      fairnessLog: board.fairnessLog.slice(),
      finishOrder: board.finishOrder.slice(),
      legalMoves: board.legalMoves.slice(),
    })),
  };
}

function findPlayerSeat(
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

export function useRoomController() {
  const [clientId] = useState(getOrCreateClientId);
  const clientIdRef = useRef(clientId);
  const [profile, setProfileState] = useState<PlayerProfile>(() => {
    const saved = loadSavedProfile();
    return { clientId: clientIdRef.current, name: saved.name, emoji: saved.emoji };
  });

  const [pendingRoomCode, setPendingRoomCode] = useState<string | null>(() => readRoomCodeFromUrl());
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>('idle');
  const [waitingForHost, setWaitingForHost] = useState(false);
  const [joinTimedOut, setJoinTimedOut] = useState(false);
  const [activeBoardId, setActiveBoardId] = useState(0);
  const [viewAllBoards, setViewAllBoards] = useState(false);
  const [reactions, setReactions] = useState<ReactionMessage[]>([]);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [muted, setMuted] = useState(() => sfx.isMuted());

  const transportRef = useRef<RoomTransport | null>(null);
  // Updated synchronously by network callbacks, never by a deferred render.
  const roomStateRef = useRef<RoomState | null>(null);
  const isHostRef = useRef(false);
  const hostSeedsRef = useRef<Map<number, string>>(new Map());
  const lastHostHeartbeatRef = useRef<number>(Date.now());
  const lastSeenByClientRef = useRef<Map<string, number>>(new Map());
  const compactPeers = useRef(new Set<string>());
  const wantsSpectateRef = useRef(false);
  const clockRef = useRef(0);
  const migratingRef = useRef<RoomState | null>(null);
  const pendingActionRef = useRef<ClientAction | null>(null);
  const reactionIds = useRef(new Set<string>());
  const toastSeqRef = useRef(0);
  const profileRef = useRef<PlayerProfile>(profile);
  const rollBusyRef = useRef<Set<number>>(new Set());
  const prevBoardSnapRef = useRef<Map<number, { moveSeq: number; turnSeat: number; status: string }>>(new Map());

  const pushToast = useCallback((text: string, tone: ToastNotice['tone'] = 'info') => {
    const id = ++toastSeqRef.current;
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  const updateProfile = useCallback((name: string, emoji: string) => {
    const cleanName = name.slice(0, 18);
    const next: PlayerProfile = { clientId: clientIdRef.current, name: cleanName, emoji };
    setProfileState(next);
    profileRef.current = next;
    saveProfile(cleanName, emoji);
  }, []);

  const toggleMute = useCallback(() => {
    setMuted(sfx.toggleMute());
  }, []);

  const addReactionLocal = useCallback((reaction: ReactionMessage) => {
    if (reactionIds.current.has(reaction.id)) return;
    reactionIds.current.add(reaction.id);
    sfx.playReaction();
    setReactions((prev) => [...prev.slice(-18), reaction]);
    window.setTimeout(() => {
      reactionIds.current.delete(reaction.id);
      setReactions((prev) => prev.filter((r) => r.id !== reaction.id));
    }, 2500);
  }, []);

  // Commit & broadcast state (host only) — also triggers local audio/effects so the HOST hears dice, hops, captures & dings!
  const observeRef = useRef<(s: RoomState) => void>(() => {});
  const commitHostState = useCallback((next: RoomState, full = false) => {
    const previous = roomStateRef.current;
    if (!isHostRef.current || next.hostClientId !== clientIdRef.current ||
        !previous || next.createdAt !== previous.createdAt || next.version < previous.version) return;
    const now = Date.now();
    next.version += 1;
    next.serverNowMs = now;
    roomStateRef.current = next;
    setRoomState(next);
    setClockOffsetMs(0);
    observeRef.current(next);
    const supported = (p: { clientId: string } | null) =>
      !p || p.clientId === clientIdRef.current || compactPeers.current.has(p.clientId);
    const compact = !full && next.boards.every(b => b.seats.every(supported)) && next.spectators.every(supported);
    transportRef.current?.broadcast(stateMessage(compact ? previous : null, next));
  }, []);

  const ensureHostSeed = useCallback(async (boardId: number): Promise<{ seed: string; commitHash: string }> => {
    const pair = await createRollCommitment();
    hostSeedsRef.current.set(boardId, pair.seed);
    return pair;
  }, []);

  // Handle host-side ClientAction
  const processHostAction = useCallback(
    async (action: ClientAction, senderPeerId?: string) => {
      const current = roomStateRef.current;
      if (!current || !isHostRef.current) return;
      const now = Date.now();

      if (action.type === 'REACTION') {
        addReactionLocal(action.reaction);
        transportRef.current?.broadcast({ kind: 'REACTION', reaction: action.reaction });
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
        if (action.message.senderClientId !== clientIdRef.current) {
          sfx.playChatPop();
        }
        commitHostState(next);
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
          commitHostState(next);
          return;
        }
        if (next.phase === 'finished') {
          const found = findPlayerSeat(next, action.clientId);
          if (found) found.seat.connected = false;
          next.spectators = next.spectators.filter(sp => sp.clientId !== action.clientId);
          commitHostState(next);
          return;
        }
        if (next.phase === 'playing') {
          const found = findPlayerSeat(next, action.clientId);
          if (found && found.seat.status === 'active') {
            const b = next.boards[found.boardId];
            if (action.voluntary) {
              applyPlayerLeaveToBoard(b, found.seat.seatIndex, 'left', next.config.turnTimerSec, now);
              pushChatSystem(next, `${found.seat.emoji} ${found.seat.name} left the match`, now);
              pushToast(`${found.seat.emoji} ${found.seat.name} left the match`, 'warn');
              checkRoomCompletion(next);
            } else if (found.seat.connected) {
              found.seat.connected = false;
              found.seat.disconnectedAtMs = now;
              pushChatSystem(next, `${found.seat.emoji} ${found.seat.name} disconnected`, now);
              pushToast(`${found.seat.emoji} ${found.seat.name} disconnected`, 'warn');
            }
            commitHostState(next);
          } else {
            const spec = next.spectators.find((sp) => sp.clientId === action.clientId);
            if (spec) {
              next.spectators = next.spectators.filter((sp) => sp.clientId !== action.clientId);
              if (action.voluntary) {
                pushChatSystem(next, `👁 ${spec.name} stopped watching`, now);
              }
              commitHostState(next);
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
      lastSeenByClientRef.current.set(actorId, now);

      switch (action.type) {
        case 'HELLO': {
          const next = cloneState(current);
          const { profile: p, wantsSpectate, preferBoardId, preferSeatIndex } = action;
          if (action.compactUpdates) compactPeers.current.add(p.clientId);
          const rawName = p.name.trim().slice(0, 18);
          const cleanEmoji = p.emoji || '😀';

          const existing = findPlayerSeat(next, p.clientId);
          // Multiple transports can deliver the join handshake at the same time.
          // A repeated hello only needs a snapshot for its sender.
          const seated = existing?.seat;
          const spectator = next.spectators.find(sp => sp.clientId === p.clientId);
          if (senderPeerId && ((seated?.connected && seated.status === 'active') || spectator?.connected)) {
            transportRef.current?.sendToPeer({ kind: 'STATE', state: { ...current, serverNowMs: now } }, senderPeerId);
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
              commitHostState(next, true);
              return;
            }
            const wasOffline = !existing.seat.connected;
            existing.seat.connected = true;
            existing.seat.disconnectedAtMs = null;
            existing.seat.name = rawName || defaultPlayerName(existing.seat.seatIndex);
            existing.seat.emoji = cleanEmoji;
            if (wasOffline && next.phase === 'playing') {
              pushChatSystem(next, `${existing.seat.emoji} ${existing.seat.name} reconnected`, now);
              pushToast(`${existing.seat.emoji} ${existing.seat.name} reconnected`, 'good');
            }
            commitHostState(next, true);
            return;
          }

          if (spectator) {
            spectator.connected = true;
            spectator.name = rawName || 'Spectator';
            spectator.emoji = cleanEmoji;
            commitHostState(next, true);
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
              commitHostState(next, true);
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
          commitHostState(next, true);
          return;
        }

        case 'CLAIM_SEAT': {
          if (current.phase !== 'lobby') {
            if (senderPeerId) {
              transportRef.current?.sendToPeer(
                { kind: 'REJECT', targetClientId: action.profile.clientId, message: 'Match already started.' },
                senderPeerId,
              );
            }
            return;
          }
          const next = cloneState(current);
          const board = next.boards[action.boardId];
          if (!board || action.seatIndex < 0 || action.seatIndex >= board.seatsPerBoard) return;
          const occupying = board.seats[action.seatIndex];
          if (occupying && occupying.clientId !== action.profile.clientId) {
            if (senderPeerId) {
              transportRef.current?.sendToPeer(
                { kind: 'REJECT', targetClientId: action.profile.clientId, message: 'That seat was just taken!' },
                senderPeerId,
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
          commitHostState(next);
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
          commitHostState(next);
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
            commitHostState(next);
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
            pushToast(`Need at least ${existingPlayers.length} seats for current players.`, 'warn');
            return;
          }

          const newBoards = [];
          for (let i = 0; i < merged.boardCount; i++) {
            let hash = next.boards[i]?.nextCommitHash;
            if (!hash) {
              const pair = await createRollCommitment();
              if (current !== roomStateRef.current) return;
              hostSeedsRef.current.set(i, pair.seed);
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
          commitHostState(next);
          return;
        }

        case 'START_MATCH': {
          if (current.phase !== 'lobby' || action.clientId !== current.hostClientId) return;
          const next = cloneState(current);
          const playableBoards = next.boards.filter(
            (b) => b.seats.filter((s) => s !== null).length >= 2,
          );
          if (playableBoards.length === 0) {
            pushToast('Seat at least 2 players on a board to start!', 'warn');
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
          commitHostState(next);
          return;
        }

        case 'ROLL_DICE': {
          if (!isCurrentTurn(current, action)) return;
          if (rollBusyRef.current.has(action.boardId)) return;
          const board = current.boards[action.boardId];
          if (now >= board.turnDeadlineMs) return;
          const activeSeat = board.seats[board.turnSeatIndex];
          if (!activeSeat || activeSeat.status !== 'active' || activeSeat.clientId !== action.clientId) return;

          rollBusyRef.current.add(action.boardId);
          try {
            const currentSeed = hostSeedsRef.current.get(action.boardId);
            if (!currentSeed) return;
            const commitHashBefore = board.nextCommitHash;
            const nextRollSeq = board.rollSeq + 1;
            const assist = rollAssist(board, current.config.diceMode);

            const [nextCommit, diceValue] = await Promise.all([
              createRollCommitment(),
              computeFairDieRoll(currentSeed, action.clientNonce, nextRollSeq, activeSeat.seatIndex, assist),
            ]);

            // Publish the new seed only if this exact roll is still valid.
            const fresh = roomStateRef.current;
            if (!fresh || !isHostRef.current || current.createdAt !== fresh.createdAt ||
                !isCurrentTurn(fresh, action) || fresh.boards[action.boardId].nextCommitHash !== commitHashBefore) return;
            const next = cloneState(fresh);
            const nb = next.boards[action.boardId];
            if (!nb || nb.status !== 'playing' || nb.turnPhase !== 'await_roll') return;
            const ns = nb.seats[nb.turnSeatIndex];
            if (!ns || ns.clientId !== action.clientId) return;

            // Player acted manually -> reset consecutive missed tries!
            ns.missedTurns = 0;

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
            hostSeedsRef.current.set(action.boardId, nextCommit.seed);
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
            commitHostState(next);
          } catch {
            pushToast('Roll failed. Please try again.', 'warn');
          } finally {
            rollBusyRef.current.delete(action.boardId);
          }
          return;
        }

        case 'MOVE_TOKEN': {
          if (!isCurrentTurn(current, action)) return;
          const next = cloneState(current);
          const board = next.boards[action.boardId];
          if (now >= board.turnDeadlineMs) return;
          if (!moveInRoom(next, board, action.tokenIndex, now, false)) return;
          checkRoomCompletion(next);
          commitHostState(next);
          return;
        }

        case 'KICK_PLAYER': {
          const board = current.boards[action.boardId];
          if (!board) return;
          const check = canKickSeat(current, board, action.clientId, action.targetSeatIndex);
          if (!check.allowed) {
            if (actorId === clientIdRef.current) {
              pushToast(check.reason ?? 'Cannot kick right now.', 'warn');
            } else if (senderPeerId) {
              transportRef.current?.sendToPeer(
                { kind: 'REJECT', targetClientId: action.clientId, message: check.reason ?? 'Cannot kick right now.' },
                senderPeerId,
              );
            }
            return;
          }

          const next = cloneState(current);
          const nb = next.boards[action.boardId];
          const actorSeat = findPlayerSeat(next, action.clientId)?.seat;
          const ok = applyKickToBoard(
            nb,
            action.targetSeatIndex,
            actorSeat?.name ?? defaultPlayerName(actorSeat?.seatIndex ?? 0),
            next.config.turnTimerSec,
            now,
          );
          if (!ok) return;
          const kickedSeat = nb.seats[action.targetSeatIndex];
          if (kickedSeat) {
            pushChatSystem(next, `${kickedSeat.emoji} ${kickedSeat.name} was kicked`, now);
          }
          checkRoomCompletion(next);
          commitHostState(next);
          return;
        }

        case 'REMATCH': {
          if (current.phase !== 'finished' || action.clientId !== current.hostClientId) return;
          const pairs = await Promise.all(current.boards.map(() => createRollCommitment()));
          const freshState = roomStateRef.current;
          if (!isHostRef.current || freshState?.phase !== 'finished' || freshState.createdAt !== current.createdAt ||
              freshState.matchNumber !== current.matchNumber) return;
          const next = cloneState(freshState);
          next.phase = 'lobby';
          next.matchNumber += 1;
          for (const b of next.boards) {
            const pair = pairs[b.boardId];
            hostSeedsRef.current.set(b.boardId, pair.seed);
            const preservedSeats = b.seats.map((s) => {
              // Drop players who left or stayed offline so no ghost players enter the rematch lobby
              if (!s || s.status === 'left' || s.status === 'kicked' || !s.connected) return null;
              return {
                ...s,
                tokens: Array.from({ length: b.tokensPerPlayer }, () => -1),
                missedTurns: 0,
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
          commitHostState(next);
          return;
        }
      }
    },
    [addReactionLocal, commitHostState, pushToast],
  );

  const sendAction = useCallback(
    (action: ClientAction) => {
      if (isHostRef.current) {
        void processHostAction(action);
      } else {
        const transport = transportRef.current;
        if (action.type === 'ROLL_DICE' || action.type === 'MOVE_TOKEN') {
          const pending = pendingActionRef.current;
          if (pending?.type === action.type && pending.turnId === action.turnId) return;
          pendingActionRef.current = action;
          // Retry the same intent once on a lost packet. It cannot play a subsequent turn.
          window.setTimeout(() => {
            if (pendingActionRef.current !== action) return;
            pendingActionRef.current = null;
            const latest = roomStateRef.current;
            if (transport === transportRef.current && latest && !isHostRef.current && isCurrentTurn(latest, action)) {
              transport?.broadcast({ kind: 'ACTION', action });
              transport?.broadcast({ kind: 'PING', clientId: action.clientId, t: Date.now(), version: latest.version });
            }
          }, 550);
        }
        transport?.broadcast({ kind: 'ACTION', action });
      }
    },
    [processHostAction],
  );

  // The board handles sounds that need to coincide with a specific frame.
  const observeStateEffects = useCallback((next: RoomState) => {
    const myId = clientIdRef.current;
    for (const board of next.boards) {
      const prev = prevBoardSnapRef.current.get(board.boardId);
      if (prev) {
        const move = board.lastMove;
        if (move && move.moveSeq > prev.moveSeq &&
            move.captured.some(c => board.seats[c.seatIndex]?.clientId === myId)) {
          const attacker = board.seats[move.seatIndex];
          if (attacker) pushToast(`${attacker.emoji} ${attacker.name} sent your piece back to base`, 'info');
        }
        if (
          board.status === 'playing' &&
          board.turnPhase === 'await_roll' &&
          board.turnSeatIndex !== prev.turnSeat &&
          board.seats[board.turnSeatIndex]?.clientId === myId
        ) {
          sfx.playTurnDing();
        }
        if (board.status === 'finished' && prev.status === 'playing') {
          sfx.playVictory();
        }
        const kickedNow = board.events.at(-1);
        if (kickedNow && kickedNow.text.includes('was kicked') && prev.turnSeat !== board.turnSeatIndex) {
          sfx.playKick();
        }
      }
      prevBoardSnapRef.current.set(board.boardId, {
        moveSeq: board.moveSeq,
        turnSeat: board.turnSeatIndex,
        status: board.status,
      });
    }
  }, [pushToast]);
  observeRef.current = observeStateEffects;

  const becomeHost = useCallback(async (state: RoomState, provisional = false) => {
    const base = roomStateRef.current;
    if (!base || isHostRef.current || migratingRef.current === state) return;
    migratingRef.current = state;
    try {
      const pairs = await Promise.all(state.boards.map(() => createRollCommitment()));
      if (roomStateRef.current !== base || migratingRef.current !== state) return;
      const now = Date.now();
      // A PONG can arrive while the new commitments are being generated
      // without changing the room snapshot. Explicit handoffs use a new state.
      if (state === base && (now - lastHostHeartbeatRef.current <= HOST_TIMEOUT_MS || !navigator.onLine)) return;
      const migrated = cloneState(state);
      if (provisional) migrated.provisionalHost = { previousId: base.hostClientId, previousVersion: base.version };
      else delete migrated.provisionalHost;
      migrated.hostClientId = clientIdRef.current;
      migrated.hostEpoch = (base.hostEpoch ?? 0) + 1;
      rebaseDeadlines(migrated, clockRef.current);
      for (const b of migrated.boards) {
        const pair = pairs[b.boardId];
        hostSeedsRef.current.set(b.boardId, pair.seed);
        b.nextCommitHash = pair.commitHash;
        for (const seat of b.seats) {
          if (!seat) continue;
          if (seat.clientId === base.hostClientId && seat.connected) {
            if (migrated.phase === 'lobby') b.seats[seat.seatIndex] = null;
            else {
              seat.connected = false;
              seat.disconnectedAtMs = now;
            }
          }
          if (seat.connected) lastSeenByClientRef.current.set(seat.clientId, now);
        }
      }
      migrated.spectators = migrated.spectators.filter(sp => sp.clientId !== base.hostClientId);
      for (const sp of migrated.spectators) lastSeenByClientRef.current.set(sp.clientId, now);
      isHostRef.current = true;
      clockRef.current = 0;
      commitHostState(migrated, true);
      pushToast('You’re now hosting the room.', 'info');
    } finally {
      if (migratingRef.current === state) migratingRef.current = null;
    }
  }, [commitHostState, pushToast]);

  const pingHost = useCallback(() => {
    const current = roomStateRef.current;
    if (current && (!isHostRef.current || current.provisionalHost)) {
      transportRef.current?.broadcast({
        kind: 'PING', clientId: clientIdRef.current, t: Date.now(),
        hostClientId: current.hostClientId, version: current.version, compactUpdates: true,
      });
    }
  }, []);

  const connectToRoom = useCallback(
    (roomCode: string, asHost: boolean, opts?: { wantsSpectate?: boolean }) => {
      transportRef.current?.destroy();
      const code = normalizeRoomCode(roomCode);
      const myId = clientIdRef.current;
      isHostRef.current = asHost;
      wantsSpectateRef.current = Boolean(opts?.wantsSpectate);
      setWaitingForHost(!asHost);
      setJoinTimedOut(false);
      lastHostHeartbeatRef.current = Date.now();
      lastSeenByClientRef.current.clear();
      compactPeers.current.clear();
      prevBoardSnapRef.current.clear();
      pendingActionRef.current = null;
      migratingRef.current = null;
      clockRef.current = 0;
      setClockOffsetMs(0);

      const hello = (peerId: string) => transport.sendToPeer({
        kind: 'ACTION',
        action: { type: 'HELLO', profile: profileRef.current, wantsSpectate: opts?.wantsSpectate, compactUpdates: true },
      }, peerId);
      const snapshot = (state: RoomState, peerId: string) => transport.sendToPeer({
        kind: 'STATE', state: { ...state, serverNowMs: Date.now() },
      }, peerId);
      const transport: RoomTransport = new RoomTransport(code, myId, {
        onStatusChange: setConnectionState,
        onPeerJoin: peerId => {
          if (!roomStateRef.current) hello(peerId);
          else if (isHostRef.current) snapshot(roomStateRef.current, peerId);
          else pingHost();
        },
        onMessage: (msg: NetMessage, peerId: string, from: string) => {
          const now = Date.now();
          const local = roomStateRef.current;
          if (msg.kind === 'STATE' || msg.kind === 'UPDATE') {
            if (msg.state.roomCode !== code || msg.state.hostClientId !== from) return;
            if (!local && !findPlayerSeat(msg.state, myId) && !msg.state.spectators.some(sp => sp.clientId === myId)) {
              hello(peerId);
              return;
            }
            const hostIsLive = isHostRef.current || now - lastHostHeartbeatRef.current <= HOST_TIMEOUT_MS;
            if (!newerState(local, msg.state, hostIsLive)) {
              if (isHostRef.current && local && from !== myId && local.createdAt === msg.state.createdAt) {
                snapshot(local, peerId);
              }
              return;
            }
            const next = msg.kind === 'STATE' ? msg.state : mergeUpdate(local, msg);
            if (!next) {
              transport.sendToPeer({ kind: 'PING', clientId: myId, t: now, version: 0, compactUpdates: true }, peerId);
              return;
            }
            isHostRef.current = false;
            lastHostHeartbeatRef.current = now;
            if (!local || from !== local.hostClientId) {
              clockRef.current = next.serverNowMs - now;
              setClockOffsetMs(clockRef.current);
              setWaitingForHost(false);
              setJoinTimedOut(false);
            }
            roomStateRef.current = next;
            setRoomState(next);
            observeStateEffects(next);
          } else if (msg.kind === 'ACTION') {
            if (!isHostRef.current || !local) return;
            const action = msg.action;
            const actor = 'profile' in action ? action.profile.clientId
              : 'clientId' in action ? action.clientId
              : action.type === 'CHAT' ? action.message.senderClientId : from;
            if (actor !== from) return;
            if (action.type === 'ROLL_DICE' || action.type === 'MOVE_TOKEN') {
              const board = local.boards[action.boardId];
              if (!board) return;
              // Older open tabs do not send a turn id and require full snapshots.
              if (!action.turnId && !compactPeers.current.has(from)) action.turnId = turnId(local, board);
              if (!isCurrentTurn(local, action)) {
                snapshot(local, peerId);
                return;
              }
            }
            void processHostAction(action, peerId);
          } else if (msg.kind === 'REACTION' && from === local?.hostClientId) {
            addReactionLocal(msg.reaction);
          } else if (msg.kind === 'REJECT') {
            if (msg.targetClientId === myId) pushToast(msg.message, 'warn');
          } else if (msg.kind === 'HOST_HANDOFF') {
            if (local && from === local.hostClientId && msg.nextHostClientId === myId &&
                msg.state.hostClientId === myId && msg.state.createdAt === local.createdAt &&
                msg.state.version > local.version) void becomeHost(msg.state);
          } else if (msg.kind === 'PING' && msg.clientId === from) {
            lastSeenByClientRef.current.set(from, now);
            if (msg.compactUpdates) compactPeers.current.add(from);
            if (!isHostRef.current || !local) return;
            transport.sendToPeer({ kind: 'PONG', targetClientId: from, t: msg.t, serverNowMs: now }, peerId);
            const seat = findPlayerSeat(local, from);
            const confirmsHost = local.provisionalHost && msg.hostClientId === myId &&
              (seat || local.spectators.some(sp => sp.clientId === from));
            const reconnecting = seat && seat.seat.status === 'active' && !seat.seat.connected;
            if (confirmsHost || reconnecting) {
              const next = cloneState(local);
              if (confirmsHost) delete next.provisionalHost;
              if (reconnecting) {
                const restored = next.boards[seat.boardId].seats[seat.seat.seatIndex]!;
                restored.connected = true;
                restored.disconnectedAtMs = null;
                pushChatSystem(next, `${restored.emoji} ${restored.name} reconnected`, now);
              }
              commitHostState(next, true);
            } else if (msg.version !== local.version || (msg.hostClientId && msg.hostClientId !== myId)) {
              snapshot(local, peerId);
            }
          } else if (msg.kind === 'PONG' && from === local?.hostClientId &&
                     (!msg.targetClientId || msg.targetClientId === myId)) {
            const rtt = now - msg.t;
            if (rtt < 0 || rtt > 2500) return;
            lastHostHeartbeatRef.current = now;
            const offset = Math.round(msg.serverNowMs + rtt / 2 - now);
            if (Math.abs(offset - clockRef.current) > 60) {
              clockRef.current = offset;
              setClockOffsetMs(offset);
            }
          }
        },
      });

      transportRef.current = transport;
      transport.start();
    },
    [addReactionLocal, becomeHost, commitHostState, observeStateEffects, pingHost, processHostAction, pushToast],
  );

  // Create a brand new online room (host)
  const createRoom = useCallback(
    async (config: RoomConfig, prof: PlayerProfile) => {
      updateProfile(prof.name, prof.emoji);
      const roomCode = generateRoomCode(6);
      const now = Date.now();
      hostSeedsRef.current.clear();

      const commitHashes: string[] = [];
      for (let i = 0; i < config.boardCount; i++) {
        const pair = await ensureHostSeed(i);
        commitHashes.push(pair.commitHash);
      }

      const initial = createRoomState(roomCode, clientIdRef.current, config, commitHashes, now);
      // Seat creator immediately in Board A Seat 0
      initial.boards[0].seats[0] = createSeat(
        0,
        config.seatsPerBoard,
        config.tokensPerPlayer,
        { clientId: clientIdRef.current, name: prof.name.trim() || defaultPlayerName(0), emoji: prof.emoji },
        now,
      );

      roomStateRef.current = initial;
      setRoomState(initial);
      setActiveBoardId(0);
      setViewAllBoards(false);
      setPendingRoomCode(null);
      setRoomCodeInUrl(roomCode);
      setClockOffsetMs(0);

      connectToRoom(roomCode, true);
    },
    [connectToRoom, ensureHostSeed, updateProfile],
  );

  // Join an existing room via 1-link or room code
  const joinRoomByCode = useCallback(
    (rawCode: string, prof: PlayerProfile, wantsSpectate = false) => {
      const code = normalizeRoomCode(rawCode);
      if (code.length < 4) {
        pushToast('Enter a valid room code.', 'warn');
        return;
      }
      updateProfile(prof.name, prof.emoji);
      setPendingRoomCode(null);
      setRoomCodeInUrl(code);
      setActiveBoardId(0);
      setViewAllBoards(false);
      roomStateRef.current = null;
      setRoomState(null);

      connectToRoom(code, false, { wantsSpectate });
      // Start local discovery while the WebRTC connection opens.
      const helloPayload: NetMessage = {
        kind: 'ACTION',
        action: {
          type: 'HELLO',
          compactUpdates: true,
          profile: { clientId: clientIdRef.current, name: prof.name.trim(), emoji: prof.emoji },
          wantsSpectate,
        },
      };
      const joining = transportRef.current;
      for (const delay of [0, 280]) {
        window.setTimeout(() => {
          if (!roomStateRef.current && transportRef.current === joining) joining?.broadcast(helloPayload);
        }, delay);
      }
    },
    [connectToRoom, pushToast, updateProfile],
  );

  // Leave current room cleanly — sends explicit LEAVE_ROOM + instant HOST_HANDOFF so others aren't stuck!
  const leaveRoom = useCallback(() => {
    const current = roomStateRef.current;
    const myId = clientIdRef.current;
    if (current && transportRef.current) {
      if (isHostRef.current) {
        const successor = nextHost(current);
        if (successor) {
          const next = cloneState(current);
          if (next.phase === 'lobby') {
            for (const b of next.boards) {
              for (let i = 0; i < b.seats.length; i++) {
                if (b.seats[i]?.clientId === myId) b.seats[i] = null;
              }
            }
          } else if (next.phase === 'playing') {
            const found = findPlayerSeat(next, myId);
            if (found && found.seat.status === 'active') {
              applyPlayerLeaveToBoard(
                next.boards[found.boardId],
                found.seat.seatIndex,
                'left',
                next.config.turnTimerSec,
                Date.now(),
              );
              pushChatSystem(next, `${found.seat.emoji} ${found.seat.name} left the match`, Date.now());
              checkRoomCompletion(next);
            }
          }
          next.spectators = next.spectators.filter(sp => sp.clientId !== myId);
          next.version += 1;
          next.hostClientId = successor;
          transportRef.current.broadcast({
            kind: 'HOST_HANDOFF',
            state: next,
            nextHostClientId: successor,
          });
        }
      } else {
        transportRef.current.broadcast({
          kind: 'ACTION',
          action: { type: 'LEAVE_ROOM', clientId: myId, voluntary: true },
        });
      }
    }

    transportRef.current?.destroy();
    transportRef.current = null;
    setReactions([]);
    setToasts([]);
    isHostRef.current = false;
    roomStateRef.current = null;
    setRoomState(null);
    setConnectionState('idle');
    setWaitingForHost(false);
    setJoinTimedOut(false);
    setPendingRoomCode(null);
    setRoomCodeInUrl(null);
  }, []);

  // Notify peers cleanly if user closes tab / refreshes mid-match (soft disconnect -> reconnectable!)
  useEffect(() => {
    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted) return;
      const current = roomStateRef.current;
      const myId = clientIdRef.current;
      if (!transportRef.current || !current) return;
      if (isHostRef.current) {
        const successor = nextHost(current);
        if (successor) {
          const next = cloneState(current);
          const found = findPlayerSeat(next, myId);
          if (found) {
            found.seat.connected = false;
            found.seat.disconnectedAtMs = Date.now();
            pushChatSystem(next, `${found.seat.emoji} ${found.seat.name} disconnected`, Date.now());
          }
          next.spectators = next.spectators.filter(sp => sp.clientId !== myId);
          next.version += 1;
          next.hostClientId = successor;
          transportRef.current.broadcast({
            kind: 'HOST_HANDOFF',
            state: next,
            nextHostClientId: successor,
          });
        }
      } else {
        transportRef.current.broadcast({
          kind: 'ACTION',
          action: { type: 'LEAVE_ROOM', clientId: myId, voluntary: false },
        });
      }
    };
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, []);

  // Poll loop for HELLO handshake while joining
  useEffect(() => {
    if (!waitingForHost) return;
    const code = readRoomCodeFromUrl();
    if (!code) return;
    const started = Date.now();
    const interval = window.setInterval(() => {
      if (roomStateRef.current) {
        setWaitingForHost(false);
        return;
      }
      if (Date.now() - started > 9000) {
        setJoinTimedOut(true);
      }
      transportRef.current?.broadcast({
        kind: 'ACTION',
        action: {
          type: 'HELLO',
          compactUpdates: true,
          profile: profileRef.current,
          wantsSpectate: wantsSpectateRef.current,
        },
      });
    }, 650);
    return () => window.clearInterval(interval);
  }, [waitingForHost]);

  // Sleep until the next actual board deadline. A chat update can reschedule
  // this callback, but the absolute due time remains the same.
  useEffect(() => {
    if (!isHostRef.current || roomState?.phase !== 'playing') return;
    const due = Math.min(...roomState.boards.map(board => board.status === 'playing'
      ? board.autoPlayPendingAtMs ?? board.noMovePassAtMs ?? board.turnDeadlineMs : Infinity));
    if (!Number.isFinite(due)) return;
    let timer: number;
    const run = () => {
      if (!isHostRef.current || roomStateRef.current !== roomState) return;
      const now = Date.now();
      if (now < due) {
        timer = window.setTimeout(run, due - now);
        return;
      }
      const next = cloneState(roomState);
      const seconds = next.config.turnTimerSec;
      for (const board of next.boards) {
        if (board.status !== 'playing') continue;
        const seat = board.seats[board.turnSeatIndex];
        if (board.autoPlayPendingAtMs !== null && board.autoPlayTokenIndex !== null && now >= board.autoPlayPendingAtMs) {
          moveInRoom(next, board, board.autoPlayTokenIndex, now, true);
        } else if (board.noMovePassAtMs !== null && now >= board.noMovePassAtMs) {
          advanceTurn(board, seconds, now);
        } else if (now >= board.turnDeadlineMs && applyTurnTimeoutToBoard(board, seconds, now)) {
          if (seat && !seat.connected && seat.status === 'active' &&
              seat.missedTurns >= DISCONNECT_AUTO_REMOVE_MISSES) {
            applyPlayerLeaveToBoard(board, seat.seatIndex, 'disconnected', seconds, now);
            pushChatSystem(next, `${seat.emoji} ${seat.name} removed (connection lost)`, now);
          }
        }
      }
      checkRoomCompletion(next);
      commitHostState(next);
    };
    timer = window.setTimeout(run, Math.max(0, due - Date.now()));
    return () => clearTimeout(timer);
  }, [roomState, commitHostState]);

  // Pings carry the last applied version. A host only sends full state to a
  // peer that missed a change, never to the entire room on an idle timer.
  useEffect(() => {
    if (!roomState) return;
    const myId = clientIdRef.current;
    const resume = () => {
      if (document.hidden) return;
      lastHostHeartbeatRef.current = Date.now();
      pingHost();
    };
    let lastTick = Date.now();
    const tick = () => {
      const current = roomStateRef.current;
      if (!current) return;
      const now = Date.now();
      const suspended = now - lastTick > 5000;
      lastTick = now;
      if (!isHostRef.current) {
        pingHost();
        if (suspended) lastHostHeartbeatRef.current = now;
        const mode = recoveryMode(current, myId, now, lastHostHeartbeatRef.current,
          lastSeenByClientRef.current, navigator.onLine);
        if (mode && !migratingRef.current) void becomeHost(current, mode === 'provisional');
        return;
      }
      // Keep probing for a surviving host during a network partition.
      if (current.provisionalHost) pingHost();
      if (suspended) return;

      // With multiple network routes a peer leave event alone is inconclusive.
      // Wait for missed heartbeats before committing a presence change.
      let next: RoomState | undefined;
      for (const board of current.boards) {
        for (const seat of board.seats) {
          if (!seat?.connected || seat.clientId === myId || seat.status !== 'active') continue;
          const seen = lastSeenByClientRef.current.get(seat.clientId);
          if (!seen || now - seen <= 9500) continue;
          next ??= cloneState(current);
          const seats = next.boards[board.boardId].seats;
          if (current.phase === 'lobby') seats[seat.seatIndex] = null;
          else {
            const offline = seats[seat.seatIndex]!;
            offline.connected = false;
            offline.disconnectedAtMs = now;
          }
          pushChatSystem(next, `${seat.emoji} ${seat.name} disconnected`, now);
          pushToast(`${seat.emoji} ${seat.name} disconnected`, 'warn');
        }
      }
      for (const sp of current.spectators) {
        const seen = lastSeenByClientRef.current.get(sp.clientId);
        if (sp.clientId === myId || !seen || now - seen <= 12000) continue;
        next ??= cloneState(current);
        next.spectators = next.spectators.filter(s => s.clientId !== sp.clientId);
      }
      if (next) commitHostState(next);
    };
    pingHost();
    const interval = window.setInterval(tick, 1100);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, [becomeHost, commitHostState, pingHost, pushToast, roomState !== null]);

  // Convenience action helpers
  const claimSeat = useCallback(
    (boardId: number, seatIndex: number) => {
      sendAction({ type: 'CLAIM_SEAT', profile: profileRef.current, boardId, seatIndex });
      sfx.playUiClick();
    },
    [sendAction],
  );

  const becomeSpectator = useCallback(() => {
    sendAction({ type: 'BECOME_SPECTATOR', clientId: clientIdRef.current });
    sfx.playUiClick();
  }, [sendAction]);

  const updateRoomConfig = useCallback(
    (config: Partial<RoomConfig>) => {
      sendAction({ type: 'UPDATE_CONFIG', clientId: clientIdRef.current, config });
      sfx.playUiClick();
    },
    [sendAction],
  );

  const startMatch = useCallback(() => {
    sendAction({ type: 'START_MATCH', clientId: clientIdRef.current });
    sfx.playUiClick();
  }, [sendAction]);

  const rollDice = useCallback(
    (boardId: number) => {
      sfx.unlock();
      if (!roomState) return;
      sendAction({ type: 'ROLL_DICE', clientId: clientIdRef.current, boardId,
        turnId: turnId(roomState, roomState.boards[boardId]), clientNonce: generateSeed(12) });
    },
    [sendAction, roomState],
  );

  const moveToken = useCallback(
    (boardId: number, tokenIndex: number) => {
      sfx.unlock();
      if (!roomState) return;
      sendAction({ type: 'MOVE_TOKEN', clientId: clientIdRef.current, boardId,
        turnId: turnId(roomState, roomState.boards[boardId]), tokenIndex });
    },
    [sendAction, roomState],
  );

  const kickPlayer = useCallback(
    (boardId: number, targetSeatIndex: number) => {
      sendAction({ type: 'KICK_PLAYER', clientId: clientIdRef.current, boardId, targetSeatIndex });
    },
    [sendAction],
  );

  const rematch = useCallback(() => {
    sendAction({ type: 'REMATCH', clientId: clientIdRef.current });
    sfx.playUiClick();
  }, [sendAction]);

  const sendReaction = useCallback(
    (boardId: number, emoji: string) => {
      const state = roomStateRef.current;
      const seat = state ? findPlayerSeat(state, clientIdRef.current)?.seat : null;
      const amSpectator = Boolean(state && (!seat || seat.status === 'left' || seat.status === 'kicked'));
      const reaction: ReactionMessage = {
        id: `${clientIdRef.current}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        boardId,
        emoji,
        senderName: seat?.name ?? (profileRef.current.name.trim() || 'Spectator'),
        senderEmoji: seat?.emoji ?? profileRef.current.emoji,
        isSpectator: amSpectator,
        xSeed: 0.14 + Math.random() * 0.72,
        timestamp: Date.now(),
      };
      addReactionLocal(reaction);
      sendAction({ type: 'REACTION', reaction });
    },
    [addReactionLocal, sendAction],
  );

  const sendChat = useCallback(
    (text: string) => {
      sfx.unlock();
      const state = roomStateRef.current;
      const seat = state ? findPlayerSeat(state, clientIdRef.current)?.seat : null;
      const amSpectator = Boolean(state && (!seat || seat.status === 'left' || seat.status === 'kicked'));
      const specEntry = state?.spectators.find((sp) => sp.clientId === clientIdRef.current);
      const msg: ChatMessage = {
        id: `c_${clientIdRef.current}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        kind: 'chat',
        senderClientId: clientIdRef.current,
        senderName:
          (amSpectator ? specEntry?.name : seat?.name) ??
          (profileRef.current.name.trim() || (amSpectator ? 'Spectator' : 'Player 1')),
        senderEmoji: (amSpectator ? specEntry?.emoji : seat?.emoji) ?? profileRef.current.emoji,
        colorIndex: amSpectator ? undefined : seat?.colorIndex,
        isSpectator: amSpectator,
        text: text.trim().slice(0, 180),
        timestamp: Date.now(),
      };
      if (!msg.text) return;
      sfx.playChatPop();
      sendAction({ type: 'CHAT', message: msg });
    },
    [sendAction],
  );

  const myClientId = clientIdRef.current;
  const mySeatInfo = roomState ? findPlayerSeat(roomState, myClientId) : null;
  const isHost = roomState?.hostClientId === myClientId;
  const isSpectator = Boolean(
    roomState && (!mySeatInfo || mySeatInfo.seat.status === 'left' || mySeatInfo.seat.status === 'kicked'),
  );

  // Auto-focus the board I'm seated on when starting a multi-board match
  useEffect(() => {
    if (roomState?.phase === 'playing' && mySeatInfo) {
      setActiveBoardId(mySeatInfo.boardId);
    }
  }, [roomState?.phase, mySeatInfo?.boardId]);

  return {
    myClientId,
    profile,
    updateProfile,
    pendingRoomCode,
    roomState,
    connectionState,
    waitingForHost,
    joinTimedOut,
    activeBoardId,
    setActiveBoardId,
    viewAllBoards,
    setViewAllBoards,
    reactions,
    toasts,
    clockOffsetMs,
    muted,
    toggleMute,
    mySeatInfo,
    isHost,
    isSpectator,
    createRoom,
    joinRoomByCode,
    leaveRoom,
    claimSeat,
    becomeSpectator,
    updateRoomConfig,
    startMatch,
    rollDice,
    moveToken,
    kickPlayer,
    rematch,
    sendReaction,
    sendChat,
    pushToast,
  };
}
