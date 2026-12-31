import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ChatMessage,
  ClientAction,
  PlayerProfile,
  ReactionMessage,
  RoomConfig,
  RoomState,
} from '../types/game';
import { findPlayerSeat } from '../game/roomEngine';
import { generateSeed } from '../game/fairDice';
import { getOrCreateClientId, loadSavedProfile, saveProfile } from '../game/profile';
import { connectCloudRoom } from '../net/cloudRoom';
import { generateRoomCode, normalizeRoomCode, readRoomCodeFromUrl, setRoomCodeInUrl } from '../net/roomUrl';
import { turnId } from '../net/sync';
import { sfx } from '../audio/sfx';

export interface ToastNotice {
  id: number;
  text: string;
  tone: 'info' | 'good' | 'warn' | 'danger' | 'gold';
}

export type ConnectionState = 'idle' | 'connecting' | 'connected' | 'reconnecting';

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

  const roomConnRef = useRef<ReturnType<typeof connectCloudRoom> | null>(null);
  const roomStateRef = useRef<RoomState | null>(null);
  const reactionIds = useRef(new Set<string>());
  const toastSeqRef = useRef(0);
  const profileRef = useRef<PlayerProfile>(profile);
  const prevBoardSnapRef = useRef<Map<number, { moveSeq: number; turnSeat: number; status: string; lastEventId: number }>>(new Map());

  useEffect(() => () => roomConnRef.current?.stop(), []);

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

  const sendAction = useCallback((action: ClientAction) => {
    roomConnRef.current?.action(action);
  }, []);

  // The board handles sounds synced to specific animation frames.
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
        const lastEvent = board.events.at(-1);
        if (lastEvent && lastEvent.id > prev.lastEventId && lastEvent.text.includes('was kicked')) {
          sfx.playKick();
        }
      }
      prevBoardSnapRef.current.set(board.boardId, {
        moveSeq: board.moveSeq,
        turnSeat: board.turnSeatIndex,
        status: board.status,
        lastEventId: board.events.at(-1)?.id ?? 0,
      });
    }
  }, [pushToast]);

  const openRoom = useCallback((code: string, prof: PlayerProfile, create?: RoomConfig, spectate = false) => {
    roomConnRef.current?.stop();
    setWaitingForHost(true);
    setPendingRoomCode(null);
    setRoomCodeInUrl(code);
    setJoinTimedOut(false);
    prevBoardSnapRef.current.clear();
    roomConnRef.current = connectCloudRoom({
      code,
      profile: prof,
      create,
      spectate,
      status: setConnectionState,
      reaction: addReactionLocal,
      warning: (message) => pushToast(message, 'warn'),
      failed: (message) => {
        roomConnRef.current = null;
        roomStateRef.current = null;
        setRoomState(null);
        setWaitingForHost(false);
        setConnectionState('idle');
        setRoomCodeInUrl(null);
        pushToast(message, 'warn');
      },
      receive: (next, offset) => {
        const last = next.chat.at(-1);
        if (
          roomStateRef.current &&
          last?.kind === 'chat' &&
          last.senderClientId !== clientIdRef.current &&
          last.id !== roomStateRef.current.chat.at(-1)?.id
        ) {
          sfx.playChatPop();
        }
        roomStateRef.current = next;
        setRoomState(next);
        setClockOffsetMs(offset);
        setWaitingForHost(false);
        observeStateEffects(next);
      },
    });
  }, [addReactionLocal, observeStateEffects, pushToast]);

  const createRoom = useCallback((config: RoomConfig, prof: PlayerProfile) => {
    updateProfile(prof.name, prof.emoji);
    setActiveBoardId(0);
    setViewAllBoards(false);
    openRoom(generateRoomCode(6), prof, config);
  }, [openRoom, updateProfile]);

  const joinRoomByCode = useCallback((rawCode: string, prof: PlayerProfile, wantsSpectate = false) => {
    const code = normalizeRoomCode(rawCode);
    if (code.length < 4) {
      pushToast('Enter a valid room code.', 'warn');
      return;
    }
    updateProfile(prof.name, prof.emoji);
    setActiveBoardId(0);
    setViewAllBoards(false);
    roomStateRef.current = null;
    setRoomState(null);
    openRoom(code, prof, undefined, wantsSpectate);
  }, [openRoom, pushToast, updateProfile]);

  const leaveRoom = useCallback(() => {
    roomConnRef.current?.stop(true);
    roomConnRef.current = null;
    setReactions([]);
    setToasts([]);
    roomStateRef.current = null;
    setRoomState(null);
    setConnectionState('idle');
    setWaitingForHost(false);
    setJoinTimedOut(false);
    setPendingRoomCode(null);
    setRoomCodeInUrl(null);
  }, []);

  const claimSeat = useCallback((boardId: number, seatIndex: number) => {
    sendAction({ type: 'CLAIM_SEAT', profile: profileRef.current, boardId, seatIndex });
    sfx.playUiClick();
  }, [sendAction]);

  const becomeSpectator = useCallback(() => {
    sendAction({ type: 'BECOME_SPECTATOR', clientId: clientIdRef.current });
    sfx.playUiClick();
  }, [sendAction]);

  const updateRoomConfig = useCallback((config: Partial<RoomConfig>) => {
    sendAction({ type: 'UPDATE_CONFIG', clientId: clientIdRef.current, config });
    sfx.playUiClick();
  }, [sendAction]);

  const startMatch = useCallback(() => {
    sendAction({ type: 'START_MATCH', clientId: clientIdRef.current });
    sfx.playUiClick();
  }, [sendAction]);

  const rollDice = useCallback((boardId: number) => {
    sfx.unlock();
    if (!roomState) return;
    sendAction({
      type: 'ROLL_DICE',
      clientId: clientIdRef.current,
      boardId,
      turnId: turnId(roomState, roomState.boards[boardId]),
      clientNonce: generateSeed(12),
    });
  }, [sendAction, roomState]);

  const moveToken = useCallback((boardId: number, tokenIndex: number) => {
    sfx.unlock();
    if (!roomState) return;
    sendAction({
      type: 'MOVE_TOKEN',
      clientId: clientIdRef.current,
      boardId,
      turnId: turnId(roomState, roomState.boards[boardId]),
      tokenIndex,
    });
  }, [sendAction, roomState]);

  const kickPlayer = useCallback((boardId: number, targetSeatIndex: number, vote: 'add' | 'remove' = 'add') => {
    sendAction({ type: 'KICK_PLAYER', clientId: clientIdRef.current, boardId, targetSeatIndex, vote });
  }, [sendAction]);

  const rematch = useCallback(() => {
    sendAction({ type: 'REMATCH', clientId: clientIdRef.current });
    sfx.playUiClick();
  }, [sendAction]);

  const sendReaction = useCallback((boardId: number, emoji: string) => {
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
      senderClientId: clientIdRef.current,
      timestamp: Date.now(),
    };
    addReactionLocal(reaction);
    sendAction({ type: 'REACTION', reaction });
  }, [addReactionLocal, sendAction]);

  const sendChat = useCallback((text: string) => {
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
  }, [sendAction]);

  const myClientId = clientIdRef.current;
  const mySeatInfo = roomState ? findPlayerSeat(roomState, myClientId) : null;
  const isHost = roomState?.hostClientId === myClientId;
  const isSpectator = Boolean(
    roomState && (!mySeatInfo || mySeatInfo.seat.status === 'left' || mySeatInfo.seat.status === 'kicked'),
  );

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
