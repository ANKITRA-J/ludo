import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Crown,
  Dices,
  Eye,
  LogOut,
  MessageSquare,
  ShieldCheck,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { BoardSeat, ReactionMessage, RoomState } from '../types/game';
import { getSeatColor } from '../game/colors';
import { MISSES_TO_UNLOCK_KICK, rollId } from '../game/rules';
import { buildInviteUrl } from '../net/roomUrl';
import { turnId } from '../net/sync';
import { LudoBoard } from './LudoBoard';
import { PlayerCard } from './PlayerRail';
import { ReactionBubble, ReactionsBar } from './ReactionsBar';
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

// Mount once per roll after landing. A chat update must not restart the countdown.
function AutoProgress({ due, offset }: { due: number; offset: number }) {
  const [duration] = useState(() => Math.max(0, due - (Date.now() + offset)));
  return <span aria-hidden="true" className="auto-progress" style={{ animationDuration: `${duration}ms` }} />;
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
  const [playersOpen, setPlayersOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  const board = roomState.boards[0];
  const chatMessages = roomState.chat ?? [];
  const currentRoll = rollId(roomState, board);
  const [settledRoll, setSettledRoll] = useState(currentRoll);
  const onRollSettled = useCallback(() => setSettledRoll(currentRoll), [currentRoll]);
  const lastChatId = useRef(chatMessages.at(-1)?.id);

  // One animation window for the canvas, hints, and input. A superseding move
  // or pass settles the die immediately, even if the roll arrived late.
  const dieSpinning = board.turnPhase === 'await_move' && currentRoll !== settledRoll;
  // Keep the append-only history and unread tracking intact. Each screen
  // reveals the system line on its own landing frame, even after a resync.
  const visibleChat = dieSpinning
    ? chatMessages.filter(m => m.kind !== 'system' || m.revealAfterRoll !== currentRoll)
    : chatMessages;

  // A capped chat log can receive a new message without changing length.
  useEffect(() => {
    const last = chatMessages.at(-1)?.id;
    if (lastChatId.current === last) return;
    const start = chatMessages.findIndex(m => m.id === lastChatId.current) + 1;
    lastChatId.current = last;
    if (chatOpen) return;
    const unread = chatMessages.slice(start).filter(m => m.kind === 'chat' && m.senderClientId !== myClientId);
    if (unread.length) setUnreadCount(c => c + unread.length);
  }, [chatMessages, chatOpen, myClientId]);

  const activeSeat = board.seats[board.turnSeatIndex];
  const activeColor = getSeatColor(activeSeat?.colorIndex ?? 0);

  const isSeatedHere = board.seats.some(
    (s) => s?.clientId === myClientId && s.status !== 'kicked' && s.status !== 'left',
  );
  const isMyTurnToRoll =
    board.status === 'playing' &&
    board.turnPhase === 'await_roll' &&
    Boolean(activeSeat && activeSeat.clientId === myClientId);

  // Give a guest immediate feedback while the request travels to the host.
  // Only the confirmed roll can start the throw or reveal a result.
  const [requestedTurn, setRequestedTurn] = useState<string | null>(null);
  const turn = turnId(roomState, board);
  const requestingRoll = isMyTurnToRoll && requestedTurn === turn;
  const requestRoll = useCallback(() => {
    if (!isMyTurnToRoll || requestingRoll) return;
    setRequestedTurn(turn);
    onRollDice(board.boardId);
  }, [isMyTurnToRoll, requestingRoll, turn, onRollDice, board.boardId]);

  useEffect(() => {
    if (!requestingRoll) return;
    // Allow another tap if both the original and automatic retry were lost.
    const timeout = window.setTimeout(() => setRequestedTurn(null), 1100);
    return () => clearTimeout(timeout);
  }, [requestingRoll]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || chatOpen || showFairness ||
          (e.target instanceof Element && e.target.closest('input, textarea, button, select, [role="button"]'))) return;
      if ((e.code === 'Space' || e.code === 'Enter') && isMyTurnToRoll) {
        e.preventDefault();
        requestRoll();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isMyTurnToRoll, requestRoll, chatOpen, showFairness]);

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
  const anyKickable =
    isSeatedHere &&
    board.status === 'playing' &&
    occupiedSeats.some((s) => s.status === 'active' && s.clientId !== myClientId && s.missedTurns >= MISSES_TO_UNLOCK_KICK);
  // Numbering runs from bottom left up the left edge and down the right.
  // Vacant seats must not move other players to the opposite side.
  const half = board.seatsPerBoard / 2;
  const leftSeats = occupiedSeats.filter(s => s.seatIndex < half).reverse();
  const rightSeats = occupiedSeats.filter(s => s.seatIndex >= half);
  const boardReactions = reactions.filter(r => r.boardId === board.boardId);
  const spectator = boardReactions.findLast(r => r.isSpectator);
  const reactionFor = (seat: BoardSeat) => boardReactions.findLast(r => !r.isSpectator &&
    (r.senderClientId ? r.senderClientId === seat.clientId : r.id.startsWith(seat.clientId + '_')));
  const rail = (seats: BoardSeat[], left: boolean) => {
    const bubbles = (upper: boolean) => (
      <div className={`pointer-events-none flex-1 min-h-0 flex gap-2 overflow-hidden ${left ? 'items-end' : 'items-start'} ${upper ? 'flex-col justify-end' : 'flex-col justify-start'}`}>
        {seats.map(seat => {
          const row = left ? half - 1 - seat.seatIndex : seat.seatIndex - half;
          const above = half === 1 ? !left : row < half / 2;
          const reaction = reactionFor(seat);
          return above === upper && reaction && (
            <ReactionBubble key={reaction.id} reaction={reaction} colorIndex={seat.colorIndex} />
          );
        })}
      </div>
    );
    return (
      <aside className="relative hidden lg:flex flex-col gap-2.5 w-52 shrink-0 justify-center" data-rail={left ? 'left' : 'right'}>
        {bubbles(true)}
        {seats.map(seat => (
          <PlayerCard
            key={seat.seatIndex}
            seat={seat}
            board={board}
            isActive={board.status === 'playing' && board.turnSeatIndex === seat.seatIndex}
            isMe={seat.clientId === myClientId}
            canViewerKick={isSeatedHere}
            clockOffsetMs={clockOffsetMs}
            turnTimerSec={roomState.config.turnTimerSec}
            onKick={si => onKickPlayer(board.boardId, si)}
          />
        ))}
        {bubbles(false)}
        {!left && spectator && (
          <div className="absolute top-3 right-0 max-w-full pointer-events-none">
            <ReactionBubble key={spectator.id} reaction={spectator} />
          </div>
        )}
      </aside>
    );
  };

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

  const forcedMove = board.autoPlayPendingAtMs !== null && board.legalMoves.length === 1;
  const progress = !dieSpinning && !forcedMove && board.autoPlayPendingAtMs !== null
    ? <AutoProgress key={currentRoll} due={board.autoPlayPendingAtMs} offset={clockOffsetMs} />
    : null;
  const statusText =
    board.status === 'finished'
      ? 'Match complete'
      : dieSpinning || requestingRoll
      ? 'Rolling…'
      : forcedMove
      ? 'Moving…'
      : isMyOpeningBaseSix
      ? 'Tap a piece or wait for auto'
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
      ? `${activeSeat.emoji} ${activeSeat.name}’s turn`
      : '';

  return (
    <div className="studio-canvas h-dvh w-full flex flex-col overflow-hidden relative">
      {/* Minimal frosted dark top bar */}
      <header className="flex items-center justify-between gap-2 px-2.5 sm:px-5 py-1.5 sm:py-2 shrink-0 z-20">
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
            <span title="Spectating" className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.08] border border-white/[0.1] text-[10px] font-semibold text-white/75">
              <Eye className="w-3 h-3" /> <span className="hidden min-[410px]:inline">Spectating</span>
            </span>
          )}
        </div>

        <div className="relative overflow-hidden hidden lg:flex items-center px-4 py-1.5 rounded-full apple-pill text-[13px] font-semibold"
          role="status"
          style={{ color: activeColor.light, borderColor: activeColor.glow }}>
          {statusText}{progress}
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
          {/* Players drawer toggle (mobile/tablet — keeps board huge by default) */}
          <button
            type="button"
            onClick={() => {
              setChatOpen(false);
              setPlayersOpen((v) => !v);
            }}
            title="Players"
            className="lg:hidden relative h-8 px-2.5 rounded-full apple-pill flex items-center gap-1 text-[11px] font-semibold text-white/85 hover:text-white hover:bg-white/[0.12] cursor-pointer transition"
          >
            <Users className="w-3.5 h-3.5" />
            <span>{occupiedSeats.length}</span>
            {anyKickable && (
              <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-[#101114] animate-pulse" />
            )}
          </button>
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
            title="Verify dice rolls"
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

      <div className="flex-1 min-h-0 flex flex-col justify-between lg:justify-center lg:flex-row items-stretch gap-1 lg:gap-4 px-0.5 sm:px-4 pb-2 max-w-[1520px] w-full mx-auto relative z-10">
        {anyKickable && (
          <div className="lg:hidden flex justify-center shrink-0">
            <button
              type="button"
              onClick={() => setPlayersOpen(true)}
              className="h-7 px-3 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold cursor-pointer animate-pulse"
            >
              Player missed 2 turns — Tap to Kick
            </button>
          </div>
        )}

        {rail(leftSeats, true)}

        {/* Center Hero Board — fills maximum available width/height on mobile */}
        <main className="flex-1 min-h-0 min-w-0 flex items-center justify-center">
          <div className="w-full h-full lg:max-h-[calc(100dvh-76px)] flex items-center justify-center">
            <LudoBoard
              key={`${roomState.matchNumber}:${board.boardId}`}
              dieSpinning={dieSpinning}
              requestingRoll={requestingRoll}
              onRollSettled={onRollSettled}
              board={board}
              myClientId={myClientId}
              clockOffsetMs={clockOffsetMs}
              turnTimerSec={roomState.config.turnTimerSec}
              onRollDice={requestRoll}
              onMoveToken={(ti) => onMoveToken(board.boardId, ti)}
            />
          </div>
        </main>

        {rail(rightSeats, false)}

        {/* Persistent Side Chat History Panel on Wide Desktop (xl+) */}
        <aside className="hidden xl:flex flex-col w-64 shrink-0 py-1 min-h-0">
          <ChatPanel
            messages={visibleChat}
            myClientId={myClientId}
            onSend={onSendChat}
          />
        </aside>

        <div className="flex lg:hidden items-center gap-2 px-0.5 shrink-0">
          {isMyTurnToRoll ? (
            <button
              type="button"
              onClick={requestRoll}
              disabled={requestingRoll}
              className="flex-1 flex items-center justify-center gap-2 h-10 rounded-2xl text-sm font-bold text-[#141518] active:scale-[.98] transition-transform"
              style={{ backgroundColor: activeColor.light }}
            >
              <Dices className="w-4.5 h-4.5" /> {requestingRoll ? 'Rolling…' : 'Roll dice'}
            </button>
          ) : (
            <div role="status" className="relative overflow-hidden flex-1 h-10 leading-[38px] text-center rounded-2xl apple-pill text-[13px] font-semibold truncate"
              style={{ color: activeColor.light, borderColor: activeColor.glow }}>
              {statusText}{progress}
            </div>
          )}
          {spectator && (
            <div className="absolute right-14 bottom-3 max-w-[43%] pointer-events-none">
              <ReactionBubble key={spectator.id} reaction={spectator} />
            </div>
          )}
          <ReactionsBar onSend={(em) => onSendReaction(board.boardId, em)} />
        </div>

        {/* Desktop quiet reaction button tucked neatly beside the board */}
        <div className="hidden lg:block fixed bottom-4 right-4 xl:right-[280px] z-30">
          <ReactionsBar onSend={(em) => onSendReaction(board.boardId, em)} />
        </div>
      </div>

      {/* Mobile / Tablet Players Drawer */}
      {playersOpen && (
        <div
          className="lg:hidden fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-2 sm:p-4"
          onClick={() => setPlayersOpen(false)}
        >
          <div
            className="w-full sm:w-80 max-h-[70dvh] flex flex-col apple-glass rounded-[24px] overflow-hidden animate-toast-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.08] shrink-0">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-white">
                <Users className="w-3.5 h-3.5 text-white/60" />
                <span>Players ({occupiedSeats.length})</span>
              </div>
              <button
                type="button"
                onClick={() => setPlayersOpen(false)}
                aria-label="Close players"
                className="w-6 h-6 rounded-full bg-white/[0.08] hover:bg-white/[0.16] flex items-center justify-center text-white/70 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto slim-scroll p-3 space-y-2">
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
                  reaction={reactionFor(seat)}
                />
              ))}
            </div>
          </div>
        </div>
      )}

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
              messages={visibleChat}
              myClientId={myClientId}
              onSend={onSendChat}
              onClose={() => setChatOpen(false)}
              compactHeader
            />
          </div>
        </div>
      )}

      {showFairness && <FairnessModal board={board} mode={roomState.config.diceMode} dieSpinning={dieSpinning} onClose={() => setShowFairness(false)} />}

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
