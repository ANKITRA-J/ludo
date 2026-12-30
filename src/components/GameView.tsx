import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Crown,
  Eye,
  LogOut,
  MessageSquare,
  ShieldCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { BoardSeat, ReactionMessage, RoomState } from '../types/game';
import { getSeatColor } from '../game/colors';
import { buildInviteUrl } from '../net/roomUrl';
import { sfx } from '../audio/sfx';
import { LudoBoard } from './LudoBoard';
import { PlayerCard } from './PlayerRail';
import { ReactionsBar } from './ReactionsBar';
import { ChatPanel } from './ChatPanel';
import { FairnessModal } from './FairnessModal';
import { PodiumModal } from './PodiumModal';

interface GameViewProps {
  roomState: RoomState;
  myClientId: string;
  isHost: boolean;
  isSpectator: boolean;
  reactions: ReactionMessage[];
  clockOffsetMs: number;
  muted: boolean;
  onToggleMute: () => void;
  onRollDice: (boardId: number) => void;
  onMoveToken: (boardId: number, tokenIndex: number) => void;
  onKickPlayer: (boardId: number, targetSeatIndex: number) => void;
  onRematch: () => void;
  onLeave: () => void;
  onSendReaction: (boardId: number, emoji: string) => void;
  onSendChat: (text: string) => void;
}

export function GameView({
  roomState,
  myClientId,
  isHost,
  isSpectator,
  reactions,
  clockOffsetMs,
  muted,
  onToggleMute,
  onRollDice,
  onMoveToken,
  onKickPlayer,
  onRematch,
  onLeave,
  onSendReaction,
  onSendChat,
}: GameViewProps) {
  const [copied, setCopied] = useState(false);
  const [showFairness, setShowFairness] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [dieSpinning, setDieSpinning] = useState(false);

  const board = roomState.boards[0];
  const chatMessages = roomState.chat ?? [];
  const lastRollSeqRef = useRef<number>(board.rollSeq);
  const lastSeenChatCountRef = useRef<number>(chatMessages.length);

  // Sync top pill "Rolling…" cleanly to the exact 760ms canvas 3D physics die throw!
  useEffect(() => {
    if (board.rollSeq === 0 || board.rollSeq === lastRollSeqRef.current) return;
    lastRollSeqRef.current = board.rollSeq;
    setDieSpinning(true);
    const done = window.setTimeout(() => setDieSpinning(false), 760);
    return () => window.clearTimeout(done);
  }, [board.rollSeq]);

  // Track unread player chat messages when mobile/tablet drawer is closed
  useEffect(() => {
    if (chatMessages.length > lastSeenChatCountRef.current) {
      const added = chatMessages.slice(lastSeenChatCountRef.current);
      const userMsgs = added.filter((m) => m.kind === 'chat' && m.senderClientId !== myClientId).length;
      if (!chatOpen && userMsgs > 0) {
        setUnreadCount((c) => c + userMsgs);
      }
      lastSeenChatCountRef.current = chatMessages.length;
    }
  }, [chatMessages.length, chatOpen, myClientId]);

  const activeSeat = board.seats[board.turnSeatIndex];
  const activeColor = getSeatColor(activeSeat?.colorIndex ?? 0);

  const isSeatedHere = board.seats.some(
    (s) => s?.clientId === myClientId && s.status !== 'kicked' && s.status !== 'left',
  );
  const isMyTurnToRoll =
    board.status === 'playing' &&
    board.turnPhase === 'await_roll' &&
    Boolean(activeSeat && activeSeat.clientId === myClientId);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if ((e.code === 'Space' || e.code === 'Enter') && isMyTurnToRoll) {
        e.preventDefault();
        sfx.unlock();
        onRollDice(board.boardId);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isMyTurnToRoll, onRollDice, board.boardId]);

  const copyLink = async () => {
    const url = buildInviteUrl(roomState.roomCode);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      window.prompt('Copy invite link:', url);
    }
  };

  const occupiedSeats = board.seats.filter((s): s is BoardSeat => s !== null);
  const half = Math.ceil(occupiedSeats.length / 2);
  const leftSeats = occupiedSeats.slice(0, half);
  const rightSeats = occupiedSeats.slice(half);
  const boardReactions = reactions.filter((r) => r.boardId === board.boardId);

  const isMyOpeningBaseSix =
    board.status === 'playing' &&
    board.turnPhase === 'await_move' &&
    !dieSpinning &&
    board.diceValue === 6 &&
    Boolean(
      activeSeat &&
        activeSeat.clientId === myClientId &&
        board.legalMoves.length > 0 &&
        board.legalMoves.every((idx) => activeSeat.tokens[idx] === -1),
    );

  const statusText =
    board.status === 'finished'
      ? 'Match complete'
      : dieSpinning
      ? 'Rolling…'
      : isMyOpeningBaseSix
      ? 'Tap a glowing piece to start!'
      : board.noMovePassAtMs !== null
      ? board.consecutiveSixes >= 3
        ? 'Three 6s — passing'
        : `No move for ${board.diceValue ?? ''}`
      : activeSeat?.clientId === myClientId && board.turnPhase === 'await_move' && board.legalMoves.length > 0
      ? `Move a piece ${board.diceValue ?? ''}`
      : board.autoPlayPendingAtMs !== null
      ? 'Auto-playing…'
      : isMyTurnToRoll
      ? 'Tap center die to roll'
      : activeSeat
      ? `${activeSeat.emoji} ${activeSeat.name}`
      : '';

  return (
    <div className="studio-canvas h-dvh w-full flex flex-col overflow-hidden relative">
      {/* Subtle ambient spotlight matching active player's jewel tone */}
      <div
        className="pointer-events-none fixed inset-0 transition-all duration-700"
        style={{
          background:
            board.status === 'playing'
              ? `radial-gradient(ellipse 52% 48% at 50% 52%, ${activeColor.primary}18 0%, transparent 72%)`
              : 'none',
        }}
      />

      {/* Minimal frosted dark top bar */}
      <header className="flex items-center justify-between gap-2 px-3 sm:px-5 py-2 shrink-0 z-20">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-[9px] bg-white/[0.09] border border-white/[0.14] flex items-center justify-center shrink-0">
            <Crown className="w-3.5 h-3.5 text-[#f5b942]" />
          </div>
          <span className="font-display font-bold text-[15px] text-[#f5f5f7] hidden sm:inline">
            LoduKing
          </span>
          <button
            type="button"
            onClick={() => void copyLink()}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-full apple-pill text-[11px] font-mono font-semibold text-white/90 cursor-pointer hover:bg-white/[0.12] transition"
            title="Copy invite link"
          >
            {copied ? (
              <Check className="w-3 h-3 text-emerald-400" />
            ) : (
              <Copy className="w-3 h-3 text-white/45" />
            )}
            <span>{copied ? 'Copied' : roomState.roomCode}</span>
          </button>

          {isSpectator && (
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.08] border border-white/[0.1] text-[10px] font-semibold text-white/75">
              <Eye className="w-3 h-3" /> Spectating
            </span>
          )}
        </div>

        <div className="hidden md:flex items-center px-3.5 py-1 rounded-full apple-pill text-[12px] font-semibold text-white/85">
          {statusText}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {roomState.spectators.length > 0 && !isSpectator && (
            <span
              className="hidden sm:flex items-center gap-1 px-2 py-1 rounded-full apple-pill text-[11px] font-semibold text-white/65"
              title="Spectators"
            >
              <Eye className="w-3 h-3" /> {roomState.spectators.length}
            </span>
          )}
          {/* Chat toggle (visible below xl where side chat docks permanently) */}
          <button
            type="button"
            onClick={() => {
              setChatOpen((v) => !v);
              setUnreadCount(0);
            }}
            title="Chat"
            className="xl:hidden relative w-8 h-8 rounded-full apple-pill flex items-center justify-center text-white/75 hover:text-white hover:bg-white/[0.12] cursor-pointer transition"
          >
            <MessageSquare className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-[9px] font-bold text-white flex items-center justify-center">
                {unreadCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setShowFairness(true)}
            title="Verify provably fair dice"
            className="w-8 h-8 rounded-full apple-pill flex items-center justify-center text-emerald-400 hover:bg-white/[0.12] cursor-pointer transition"
          >
            <ShieldCheck className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleMute}
            title={muted ? 'Unmute sounds' : 'Mute sounds'}
            className="w-8 h-8 rounded-full apple-pill flex items-center justify-center text-white/70 hover:text-white hover:bg-white/[0.12] cursor-pointer transition"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onLeave}
            title="Leave"
            className="w-8 h-8 rounded-full apple-pill flex items-center justify-center text-white/70 hover:text-rose-400 hover:bg-white/[0.12] cursor-pointer transition"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row items-stretch gap-2 lg:gap-4 px-2.5 sm:px-4 pb-2.5 max-w-[1520px] w-full mx-auto relative z-10">
        {/* Mobile compact player strip */}
        <div className="flex lg:hidden gap-2 overflow-x-auto slim-scroll pb-0.5 shrink-0">
          {occupiedSeats.map((seat) => (
            <PlayerCard
              key={seat.seatIndex}
              seat={seat}
              board={board}
              isActive={board.status === 'playing' && board.turnSeatIndex === seat.seatIndex}
              isMe={seat.clientId === myClientId}
              canViewerKick={isSeatedHere}
              clockOffsetMs={clockOffsetMs}
              turnTimerSec={roomState.config.turnTimerSec}
              onKick={(si) => onKickPlayer(board.boardId, si)}
              compact
            />
          ))}
        </div>

        {/* Desktop Left Seat Rail */}
        <aside className="hidden lg:flex flex-col gap-2.5 w-52 shrink-0 justify-center">
          {leftSeats.map((seat) => (
            <PlayerCard
              key={seat.seatIndex}
              seat={seat}
              board={board}
              isActive={board.status === 'playing' && board.turnSeatIndex === seat.seatIndex}
              isMe={seat.clientId === myClientId}
              canViewerKick={isSeatedHere}
              clockOffsetMs={clockOffsetMs}
              turnTimerSec={roomState.config.turnTimerSec}
              onKick={(si) => onKickPlayer(board.boardId, si)}
            />
          ))}
        </aside>

        {/* Center Hero Board */}
        <main className="flex-1 min-h-0 min-w-0 flex items-center justify-center">
          <div className="w-full h-full max-h-[calc(100dvh-166px)] lg:max-h-[calc(100dvh-76px)] flex items-center justify-center">
            <LudoBoard
              board={board}
              myClientId={myClientId}
              clockOffsetMs={clockOffsetMs}
              turnTimerSec={roomState.config.turnTimerSec}
              onRollDice={() => {
                sfx.unlock();
                onRollDice(board.boardId);
              }}
              onMoveToken={(ti) => onMoveToken(board.boardId, ti)}
              reactions={boardReactions}
            />
          </div>
        </main>

        {/* Desktop Right Seat Rail */}
        <aside className="hidden lg:flex flex-col gap-2.5 w-52 shrink-0 justify-center">
          {rightSeats.map((seat) => (
            <PlayerCard
              key={seat.seatIndex}
              seat={seat}
              board={board}
              isActive={board.status === 'playing' && board.turnSeatIndex === seat.seatIndex}
              isMe={seat.clientId === myClientId}
              canViewerKick={isSeatedHere}
              clockOffsetMs={clockOffsetMs}
              turnTimerSec={roomState.config.turnTimerSec}
              onKick={(si) => onKickPlayer(board.boardId, si)}
            />
          ))}
        </aside>

        {/* Persistent Side Chat History Panel on Wide Desktop (xl+) */}
        <aside className="hidden xl:flex flex-col w-64 shrink-0 py-1 min-h-0">
          <ChatPanel
            messages={chatMessages}
            myClientId={myClientId}
            onSend={onSendChat}
          />
        </aside>

        {/* Mobile quiet status bar + reaction popover (hide status text at md+ where top-center pill displays) */}
        <div className="flex lg:hidden items-center justify-between gap-2 px-1 shrink-0">
          <div className="md:invisible px-3 py-1.5 rounded-full apple-pill text-[12px] font-semibold text-white/85 truncate">
            {statusText}
          </div>
          <ReactionsBar onSend={(em) => onSendReaction(board.boardId, em)} />
        </div>

        {/* Desktop quiet reaction button tucked neatly beside the board */}
        <div className="hidden lg:block fixed bottom-4 right-4 xl:right-[280px] z-30">
          <ReactionsBar onSend={(em) => onSendReaction(board.boardId, em)} />
        </div>
      </div>

      {/* Mobile / Laptop Slide-up Chat Drawer */}
      {chatOpen && (
        <div
          className="xl:hidden fixed inset-0 z-40 flex items-end sm:items-center justify-center sm:justify-end bg-black/50 backdrop-blur-xs p-2 sm:p-4"
          onClick={() => setChatOpen(false)}
        >
          <div
            className="w-full sm:w-80 h-[62dvh] sm:h-[78dvh] animate-toast-in"
            onClick={(e) => e.stopPropagation()}
          >
            <ChatPanel
              messages={chatMessages}
              myClientId={myClientId}
              onSend={onSendChat}
              onClose={() => setChatOpen(false)}
              compactHeader
            />
          </div>
        </div>
      )}

      {showFairness && <FairnessModal board={board} onClose={() => setShowFairness(false)} />}

      {roomState.phase === 'finished' && (
        <PodiumModal
          roomState={roomState}
          isHost={isHost}
          onRematch={onRematch}
          onLeave={onLeave}
        />
      )}
    </div>
  );
}
