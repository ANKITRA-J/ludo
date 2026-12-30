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
  applyTokenMoveToBoard,
  applyTurnTimeoutToBoard,
  canKickSeat,
  checkRoomCompletion,
  createEmptyBoard,
  createRoomState,
  createSeat,
  defaultPlayerName,
  pushBoardEvent,
  pushChatSystem,
} from '../game/rules';
import {
  computeFairDieRoll,
  createRollCommitment,
  csprngDieFallback,
  generateSeed,
} from '../game/fairDice';
import { getOrCreateClientId, loadSavedProfile, pickRandomEmoji, saveProfile } from '../game/colors';
import { generateRoomCode, normalizeRoomCode, readRoomCodeFromUrl, setRoomCodeInUrl } from '../net/roomUrl';
import { RoomTransport } from '../net/transport';
import { sfx } from '../audio/sfx';

export interface ToastNotice {
  id: number;
  text: string;
  tone: 'info' | 'good' | 'warn' | 'danger' | 'gold';
}

export type ConnectionState = 'idle' | 'connecting' | 'connected' | 'reconnecting';

function cloneState(s: RoomState): RoomState {
  return JSON.parse(JSON.stringify(s)) as RoomState;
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
  const clientIdRef = useRef<string>(getOrCreateClientId());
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
  const roomStateRef = useRef<RoomState | null>(null);
  const isHostRef = useRef(false);
  const hostSeedsRef = useRef<Map<number, string>>(new Map());
  const lastHostHeartbeatRef = useRef<number>(Date.now());
  const lastSeenByClientRef = useRef<Map<string, number>>(new Map());
  const peerToClientRef = useRef<Map<string, string>>(new Map());
  const toastSeqRef = useRef(0);
  const profileRef = useRef<PlayerProfile>(profile);
  const rollBusyRef = useRef<Set<number>>(new Set());
  const prevBoardSnapRef = useRef<Map<number, { rollSeq: number; moveSeq: number; turnSeat: number; status: string }>>(new Map());

  profileRef.current = profile;
  roomStateRef.current = roomState;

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
    sfx.playReaction();
    setReactions((prev) => [...prev.slice(-18), reaction]);
    window.setTimeout(() => {
      setReactions((prev) => prev.filter((r) => r.id !== reaction.id));
    }, 2500);
  }, []);

  // Commit & broadcast state (host only) — also triggers local audio/effects so the HOST hears dice, hops, captures & dings!
  const observeRef = useRef<(s: RoomState) => void>(() => {});
  const commitHostState = useCallback((next: RoomState) => {
    const now = Date.now();
    next.version += 1;
    next.serverNowMs = now;
    roomStateRef.current = next;
    setRoomState(next);
    setClockOffsetMs(0);
    observeRef.current(next);
    transportRef.current?.broadcast({ kind: 'STATE', state: next });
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
        const next = cloneState(current);
        if (!next.chat) next.chat = [];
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
      if (senderPeerId) {
        peerToClientRef.current.set(senderPeerId, actorId);
      }

      switch (action.type) {
        case 'HELLO': {
          const next = cloneState(current);
          const { profile: p, wantsSpectate, preferBoardId, preferSeatIndex } = action;
          const rawName = p.name.trim().slice(0, 18);
          const cleanEmoji = p.emoji || '😀';

          const existing = findPlayerSeat(next, p.clientId);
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
              commitHostState(next);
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
            commitHostState(next);
            return;
          }

          const existingSpec = next.spectators.find((s) => s.clientId === p.clientId);
          if (existingSpec) {
            existingSpec.connected = true;
            existingSpec.name = rawName || 'Spectator';
            existingSpec.emoji = cleanEmoji;
            commitHostState(next);
            return;
          }

          // Auto-assign open seat if in lobby and not explicitly spectating
          if (!wantsSpectate && next.phase === 'lobby') {
            let target: { boardId: number; seatIndex: number } | null = null;
            if (
              preferBoardId !== undefined &&
              preferSeatIndex !== undefined &&
              next.boards[preferBoardId] &&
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
              commitHostState(next);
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
          commitHostState(next);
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

          const newBoards = await Promise.all(
            Array.from({ length: merged.boardCount }, async (_, i) => {
              let hash = next.boards[i]?.nextCommitHash;
              if (!hash) {
                const pair = await ensureHostSeed(i);
                hash = pair.commitHash;
              }
              return createEmptyBoard(i, merged.seatsPerBoard, merged.tokensPerPlayer, hash);
            }),
          );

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
          if (current.phase !== 'playing') return;
          if (rollBusyRef.current.has(action.boardId)) return;
          const board = current.boards[action.boardId];
          if (!board || board.status !== 'playing' || board.turnPhase !== 'await_roll') return;
          const activeSeat = board.seats[board.turnSeatIndex];
          if (!activeSeat || activeSeat.status !== 'active' || activeSeat.clientId !== action.clientId) return;

          rollBusyRef.current.add(action.boardId);
          try {
            const currentSeed = hostSeedsRef.current.get(action.boardId) ?? generateSeed(16);
            const commitHashBefore = board.nextCommitHash;
            const nextRollSeq = board.rollSeq + 1;

            let diceValue: number;
            let nextCommit = await ensureHostSeed(action.boardId);
            try {
              diceValue = await computeFairDieRoll(
                currentSeed,
                action.clientNonce,
                nextRollSeq,
                activeSeat.seatIndex,
              );
            } catch {
              diceValue = csprngDieFallback();
              nextCommit = { seed: generateSeed(16), commitHash: commitHashBefore };
            }

            // Re-read latest state after async hashing to avoid race overwrite
            const fresh = roomStateRef.current;
            if (!fresh || fresh.phase !== 'playing') return;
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
              value: diceValue,
              commitHash: commitHashBefore,
              hostSeed: currentSeed,
              clientNonce: action.clientNonce,
              timestamp: Date.now(),
            });
            if (nb.fairnessLog.length > MAX_FAIRNESS_LOG) {
              nb.fairnessLog = nb.fairnessLog.slice(-MAX_FAIRNESS_LOG);
            }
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
              pushChatSystem(next, `${ns.emoji} ${ns.name} rolled a 6`, Date.now());
            } else if (nb.noMovePassAtMs !== null) {
              pushChatSystem(next, `${ns.emoji} ${ns.name} rolled ${diceValue} (no move)`, Date.now());
            }
            commitHostState(next);
          } finally {
            rollBusyRef.current.delete(action.boardId);
          }
          return;
        }

        case 'MOVE_TOKEN': {
          if (current.phase !== 'playing') return;
          const next = cloneState(current);
          const board = next.boards[action.boardId];
          if (!board || board.status !== 'playing' || board.turnPhase !== 'await_move') return;
          const seat = board.seats[board.turnSeatIndex];
          if (!seat || seat.status !== 'active' || seat.clientId !== action.clientId) return;
          if (!board.legalMoves.includes(action.tokenIndex)) return;

          // Player acted manually -> reset missed turns!
          seat.missedTurns = 0;

          const ok = applyTokenMoveToBoard(
            board,
            seat.seatIndex,
            action.tokenIndex,
            next.config.turnTimerSec,
            now,
            false,
          );
          if (!ok) return;
          if (board.lastMove?.captured.length) {
            for (const c of board.lastMove.captured) {
              const victim = board.seats[c.seatIndex];
              if (victim) {
                pushChatSystem(next, `${seat.emoji} ${seat.name} cut ${victim.emoji} ${victim.name}!`, now);
              }
            }
          }
          if (board.lastMove?.reachedHome) {
            pushChatSystem(next, `${seat.emoji} ${seat.name} reached home!`, now);
          }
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
          if (action.clientId !== current.hostClientId) return;
          const next = cloneState(current);
          next.phase = 'lobby';
          next.matchNumber += 1;
          for (const b of next.boards) {
            const pair = await ensureHostSeed(b.boardId);
            const preservedSeats = b.seats.map((s) => {
              // Drop players who left or stayed offline so no ghost players enter the rematch lobby
              if (!s || s.status === 'left' || !s.connected) return null;
              return {
                ...s,
                tokens: Array.from({ length: b.tokensPerPlayer }, () => -1),
                missedTurns: 0,
                totalMissed: 0,
                status: 'active' as const,
                finishRank: null,
                captures: 0,
                sixesRolled: 0,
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
    [addReactionLocal, commitHostState, ensureHostSeed, pushToast],
  );

  const sendAction = useCallback(
    (action: ClientAction) => {
      if (isHostRef.current) {
        void processHostAction(action);
      } else {
        transportRef.current?.broadcast({ kind: 'ACTION', action });
      }
    },
    [processHostAction],
  );

  // Trigger lightweight non-rAF audio cues (turn ding, six chime, kick, victory);
  // Dice bounce clacks, hop taps, capture whack+whistle, and home chime fire directly from Dice3D/LudoBoard rAF!
  const observeStateEffects = useCallback((next: RoomState) => {
    const myId = clientIdRef.current;
    for (const board of next.boards) {
      const prev = prevBoardSnapRef.current.get(board.boardId);
      if (prev) {
        if (board.rollSeq > prev.rollSeq && board.diceValue === 6) {
          window.setTimeout(() => sfx.playSix(), 760);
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
        rollSeq: board.rollSeq,
        moveSeq: board.moveSeq,
        turnSeat: board.turnSeatIndex,
        status: board.status,
      });
    }
  }, []);
  observeRef.current = observeStateEffects;

  // Connect transport for a room
  const connectToRoom = useCallback(
    (roomCode: string, asHost: boolean, opts?: { wantsSpectate?: boolean }) => {
      transportRef.current?.destroy();
      const code = normalizeRoomCode(roomCode);
      isHostRef.current = asHost;
      setWaitingForHost(!asHost);
      setJoinTimedOut(false);
      lastHostHeartbeatRef.current = Date.now();
      prevBoardSnapRef.current.clear();

      const transport = new RoomTransport(code, clientIdRef.current, {
        onStatusChange: (status) => setConnectionState(status),
        onPeerJoin: (peerId) => {
          // Host sends current state immediately AND replays once at +280ms so late-opening DataChannels never miss it!
          if (isHostRef.current && roomStateRef.current) {
            transport.sendToPeer({ kind: 'STATE', state: roomStateRef.current }, peerId);
            window.setTimeout(() => {
              if (isHostRef.current && roomStateRef.current) {
                transport.sendToPeer(
                  { kind: 'STATE', state: { ...roomStateRef.current, serverNowMs: Date.now() } },
                  peerId,
                );
              }
            }, 280);
          } else {
            const sendHello = () =>
              transport.sendToPeer(
                {
                  kind: 'ACTION',
                  action: {
                    type: 'HELLO',
                    profile: profileRef.current,
                    wantsSpectate: opts?.wantsSpectate,
                  },
                },
                peerId,
              );
            sendHello();
            window.setTimeout(sendHello, 280);
          }
        },
        onPeerLeave: (peerId) => {
          if (!isHostRef.current || !roomStateRef.current) return;
          const mappedClientId = peerToClientRef.current.get(peerId);
          if (!mappedClientId) return;
          peerToClientRef.current.delete(peerId);
          const next = cloneState(roomStateRef.current);
          let changed = false;
          for (const b of next.boards) {
            for (const s of b.seats) {
              if (s && s.clientId === mappedClientId && s.connected) {
                s.connected = false;
                changed = true;
              }
            }
          }
          const spec = next.spectators.find((sp) => sp.clientId === mappedClientId);
          if (spec && spec.connected) {
            spec.connected = false;
            changed = true;
          }
          if (changed) commitHostState(next);
        },
        onMessage: (msg: NetMessage, peerId: string) => {
          if (msg.kind === 'STATE') {
            lastHostHeartbeatRef.current = Date.now();
            setWaitingForHost(false);
            setJoinTimedOut(false);

            const local = roomStateRef.current;
            if (isHostRef.current && msg.state.hostClientId !== clientIdRef.current) {
              // Resolve split-brain deterministically: lower version or lexicographical host ID yields
              if (
                local &&
                (msg.state.version > local.version ||
                  (msg.state.version === local.version && msg.state.hostClientId < clientIdRef.current))
              ) {
                isHostRef.current = false;
              } else {
                return;
              }
            }

            if (!local || msg.state.version > local.version || msg.state.hostClientId !== local.hostClientId) {
              setClockOffsetMs(msg.state.serverNowMs - Date.now());
              roomStateRef.current = msg.state;
              setRoomState(msg.state);
              observeStateEffects(msg.state);
            } else if (msg.state.version === local.version) {
              // Skip redundant setRoomState so live rAF pawn hops & dice spins are NEVER interrupted by heartbeats!
              setClockOffsetMs(msg.state.serverNowMs - Date.now());
            }
          } else if (msg.kind === 'ACTION') {
            if (isHostRef.current) {
              void processHostAction(msg.action, peerId);
            } else if (msg.action.type === 'REACTION') {
              addReactionLocal(msg.action.reaction);
            }
          } else if (msg.kind === 'REACTION') {
            addReactionLocal(msg.reaction);
          } else if (msg.kind === 'REJECT') {
            if (msg.targetClientId === clientIdRef.current) {
              pushToast(msg.message, 'warn');
            }
          } else if (msg.kind === 'HOST_HANDOFF') {
            lastHostHeartbeatRef.current = Date.now();
            if (msg.nextHostClientId === clientIdRef.current && !isHostRef.current) {
              isHostRef.current = true;
              const migrated = cloneState(msg.state);
              migrated.hostClientId = clientIdRef.current;
              void Promise.all(
                migrated.boards.map(async (b) => {
                  const pair = await ensureHostSeed(b.boardId);
                  b.nextCommitHash = pair.commitHash;
                }),
              ).then(() => {
                commitHostState(migrated);
              });
            }
          } else if (msg.kind === 'PING') {
            lastSeenByClientRef.current.set(msg.clientId, Date.now());
            if (isHostRef.current) {
              transport.sendToPeer({ kind: 'PONG', t: msg.t, serverNowMs: Date.now() }, peerId);
              // Self-heal dropped WebRTC packets immediately if peer is behind on version!
              const hostState = roomStateRef.current;
              if (hostState && msg.version !== undefined && msg.version < hostState.version) {
                transport.sendToPeer(
                  { kind: 'STATE', state: { ...hostState, serverNowMs: Date.now() } },
                  peerId,
                );
              }
            }
          } else if (msg.kind === 'PONG') {
            lastHostHeartbeatRef.current = Date.now();
            const rtt = Date.now() - msg.t;
            setClockOffsetMs(msg.serverNowMs + rtt / 2 - Date.now());
          }
        },
      });

      transportRef.current = transport;
      transport.start();
    },
    [addReactionLocal, commitHostState, observeStateEffects, processHostAction, pushToast],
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
      // Fast burst HELLO handshake so joining takes ~0.5–1.5s instead of waiting 1s+!
      const helloPayload: NetMessage = {
        kind: 'ACTION',
        action: {
          type: 'HELLO',
          profile: { clientId: clientIdRef.current, name: prof.name.trim(), emoji: prof.emoji },
          wantsSpectate,
        },
      };
      for (const delay of [60, 260, 620]) {
        window.setTimeout(() => {
          if (!roomStateRef.current) transportRef.current?.broadcast(helloPayload);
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
        const candidates: Array<{ clientId: string; joinedAt: number }> = [];
        for (const b of current.boards) {
          for (const s of b.seats) {
            if (s && s.connected && s.clientId !== myId && s.status === 'active') {
              candidates.push({ clientId: s.clientId, joinedAt: s.joinedAt });
            }
          }
        }
        for (const sp of current.spectators) {
          if (sp.connected && sp.clientId !== myId) {
            candidates.push({ clientId: sp.clientId, joinedAt: sp.joinedAt });
          }
        }
        candidates.sort((a, b) => a.joinedAt - b.joinedAt || a.clientId.localeCompare(b.clientId));
        if (candidates[0]) {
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
          next.version += 1;
          next.hostClientId = candidates[0].clientId;
          transportRef.current.broadcast({
            kind: 'HOST_HANDOFF',
            state: next,
            nextHostClientId: candidates[0].clientId,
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
    const onPageHide = () => {
      const current = roomStateRef.current;
      const myId = clientIdRef.current;
      if (!transportRef.current || !current) return;
      if (isHostRef.current) {
        const candidates: Array<{ clientId: string; joinedAt: number }> = [];
        for (const b of current.boards) {
          for (const s of b.seats) {
            if (s && s.connected && s.clientId !== myId && s.status === 'active') {
              candidates.push({ clientId: s.clientId, joinedAt: s.joinedAt });
            }
          }
        }
        for (const sp of current.spectators) {
          if (sp.connected && sp.clientId !== myId) {
            candidates.push({ clientId: sp.clientId, joinedAt: sp.joinedAt });
          }
        }
        candidates.sort((a, b) => a.joinedAt - b.joinedAt || a.clientId.localeCompare(b.clientId));
        if (candidates[0]) {
          const next = cloneState(current);
          const found = findPlayerSeat(next, myId);
          if (found) {
            found.seat.connected = false;
            found.seat.disconnectedAtMs = Date.now();
            pushChatSystem(next, `${found.seat.emoji} ${found.seat.name} disconnected`, Date.now());
          }
          next.version += 1;
          next.hostClientId = candidates[0].clientId;
          transportRef.current.broadcast({
            kind: 'HOST_HANDOFF',
            state: next,
            nextHostClientId: candidates[0].clientId,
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
          profile: profileRef.current,
        },
      });
    }, 650);
    return () => window.clearInterval(interval);
  }, [waitingForHost]);

  // Host simulation ticker (auto-play, no-move pass, turn expiration) + Peer heartbeat / host migration
  useEffect(() => {
    if (!roomState) return;
    const tick = window.setInterval(() => {
      const current = roomStateRef.current;
      if (!current) return;
      const now = Date.now();

      if (isHostRef.current) {
        if (current.phase === 'playing') {
          let dirty = false;
          const next = cloneState(current);
          for (const board of next.boards) {
            if (board.status !== 'playing') continue;
            if (
              board.autoPlayPendingAtMs !== null &&
              board.autoPlayTokenIndex !== null &&
              now >= board.autoPlayPendingAtMs
            ) {
              const moved = applyTokenMoveToBoard(
                board,
                board.turnSeatIndex,
                board.autoPlayTokenIndex,
                next.config.turnTimerSec,
                now,
                true,
                board.autoPlayReason ?? 'only_move',
              );
              if (moved) dirty = true;
            } else if (board.noMovePassAtMs !== null && now >= board.noMovePassAtMs) {
              // Skip turn cleanly after 3-sixes or no legal moves
              const seat = board.seats[board.turnSeatIndex];
              if (seat) {
                board.noMovePassAtMs = null;
                applyTurnPassHelper(board, next.config.turnTimerSec, now);
                dirty = true;
              }
            } else if (now >= board.turnDeadlineMs) {
              const timedOut = applyTurnTimeoutToBoard(board, next.config.turnTimerSec, now);
              if (timedOut) {
                dirty = true;
                const prevSeatIdx = board.events.at(-1)?.seatIndex;
                const timedOutSeat = prevSeatIdx !== undefined ? board.seats[prevSeatIdx] : null;
                if (
                  timedOutSeat &&
                  !timedOutSeat.connected &&
                  timedOutSeat.status === 'active' &&
                  timedOutSeat.missedTurns >= DISCONNECT_AUTO_REMOVE_MISSES
                ) {
                  applyPlayerLeaveToBoard(
                    board,
                    timedOutSeat.seatIndex,
                    'disconnected',
                    next.config.turnTimerSec,
                    now,
                  );
                  pushChatSystem(
                    next,
                    `${timedOutSeat.emoji} ${timedOutSeat.name} removed (connection lost)`,
                    now,
                  );
                }
              }
            }
          }

          // Stale connection sweep (players AND spectators — also catches closed BroadcastChannel tabs!)
          for (const b of next.boards) {
            for (const s of b.seats) {
              if (!s || s.clientId === clientIdRef.current || s.status !== 'active') continue;
              const seen = lastSeenByClientRef.current.get(s.clientId);
              if (seen && s.connected && now - seen > 7500) {
                s.connected = false;
                s.disconnectedAtMs = now;
                pushChatSystem(next, `${s.emoji} ${s.name} disconnected`, now);
                pushToast(`${s.emoji} ${s.name} disconnected`, 'warn');
                dirty = true;
              }
            }
          }

          const beforeSpecs = next.spectators.length;
          next.spectators = next.spectators.filter((sp) => {
            if (sp.clientId === clientIdRef.current) return true;
            const seen = lastSeenByClientRef.current.get(sp.clientId);
            if (seen && now - seen > 12000) return false;
            return true;
          });
          if (next.spectators.length !== beforeSpecs) {
            dirty = true;
          }

          if (dirty) {
            checkRoomCompletion(next);
            commitHostState(next);
          }
        }
      } else {
        // Non-host sends heartbeat & monitors host migration
        if (now - lastHostHeartbeatRef.current > 4500) {
          // Elect deterministic replacement host
          const candidates: Array<{ clientId: string; joinedAt: number }> = [];
          for (const b of current.boards) {
            for (const s of b.seats) {
              if (s && s.connected) candidates.push({ clientId: s.clientId, joinedAt: s.joinedAt });
            }
          }
          for (const sp of current.spectators) {
            if (sp.connected) candidates.push({ clientId: sp.clientId, joinedAt: sp.joinedAt });
          }
          candidates.sort((a, b) => a.joinedAt - b.joinedAt || a.clientId.localeCompare(b.clientId));
          if (candidates[0]?.clientId === clientIdRef.current) {
            isHostRef.current = true;
            const migrated = cloneState(current);
            migrated.hostClientId = clientIdRef.current;
            void Promise.all(
              migrated.boards.map(async (b) => {
                const pair = await ensureHostSeed(b.boardId);
                b.nextCommitHash = pair.commitHash;
              }),
            ).then(() => {
              commitHostState(migrated);
              pushToast('Host left — you are now hosting smoothly!', 'info');
            });
          } else {
            lastHostHeartbeatRef.current = now;
          }
        }
      }
    }, 180);
    return () => window.clearInterval(tick);
  }, [commitHostState, ensureHostSeed, pushToast, roomState !== null]);

  // Fast keep-alive & self-healing version sync ping
  useEffect(() => {
    if (!roomState) return;
    const pingTimer = window.setInterval(() => {
      if (!isHostRef.current) {
        transportRef.current?.broadcast({
          kind: 'PING',
          clientId: clientIdRef.current,
          t: Date.now(),
          version: roomStateRef.current?.version,
        });
      } else if (roomStateRef.current) {
        transportRef.current?.broadcast({
          kind: 'STATE',
          state: { ...roomStateRef.current, serverNowMs: Date.now() },
        });
      }
    }, 1100);
    return () => window.clearInterval(pingTimer);
  }, [roomState !== null]);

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
      const nonce = generateSeed(12);
      sendAction({ type: 'ROLL_DICE', clientId: clientIdRef.current, boardId, clientNonce: nonce });
    },
    [sendAction],
  );

  const moveToken = useCallback(
    (boardId: number, tokenIndex: number) => {
      sfx.unlock();
      sendAction({ type: 'MOVE_TOKEN', clientId: clientIdRef.current, boardId, tokenIndex });
    },
    [sendAction],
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

// Local helper calling advanceTurn cleanly without double-counting miss
function applyTurnPassHelper(board: RoomState['boards'][number], turnTimerSec: number, now: number) {
  advanceTurn(board, turnTimerSec, now, board.turnSeatIndex);
}
