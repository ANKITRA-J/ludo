import './match.css';
import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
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
import { MISSES_TO_UNLOCK_KICK, getKickVoteStatus, rollId } from '../game/rules';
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
  onKickPlayer: (boardId: number, targetSeatIndex: number, vote?: 'add' | 'remove') => void;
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

  const canVoteKick = board.seats.some(
    (s) => s?.clientId === myClientId && s.status === 'active',
  );
  const isMyTurnToRoll =
    board.status === 'playing' &&
    board.turnPhase === 'await_roll' &&
    Boolean(activeSeat && activeSeat.clientId === myClientId);

  // Give immediate feedback while the request travels to the room.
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
      if (e.defaultPrevented || e.repeat || chatOpen || playersOpen || showFairness ||
          (e.target instanceof Element && e.target.closest('input, textarea, button, select, [role="button"]'))) return;
      if ((e.code === 'Space' || e.code === 'Enter') && isMyTurnToRoll) {
        e.preventDefault();
        requestRoll();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isMyTurnToRoll, requestRoll, chatOpen, playersOpen, showFairness]);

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
    canVoteKick &&
    board.status === 'playing' &&
    occupiedSeats.some((s) => s.status === 'active' && s.clientId !== myClientId && s.missedTurns >= MISSES_TO_UNLOCK_KICK);
  const anyKickVotes =
    board.status === 'playing' &&
    occupiedSeats.some(
      (s) =>
        s.status === 'active' &&
        s.missedTurns >= MISSES_TO_UNLOCK_KICK &&
        getKickVoteStatus(board, s.seatIndex).count > 0,
    );
  // Numbering runs from bottom left up the left edge and down the right.
  // Vacant seats must not move other players to the opposite side.
  const half = board.seatsPerBoard / 2;
  const leftSeats = occupiedSeats.filter(s => s.seatIndex < half).reverse();
  const rightSeats = occupiedSeats.filter(s => s.seatIndex >= half);
  const boardReactions = reactions.filter(r => r.boardId === board.boardId);
  const spectator = boardReactions.findLast(r => r.isSpectator);
  const reactionFor = (seat: BoardSeat) => boardReactions.findLast(r => !r.isSpectator &&
    (r.senderClientId ? r.senderClientId === seat.clientId : r.id.startsWith(seat.clientId + '_')));
  const player = (seat: BoardSeat, inDrawer = false) => (
    <PlayerCard
      key={seat.seatIndex}
      seat={seat}
      board={board}
      myClientId={myClientId}
      isMe={seat.clientId === myClientId}
      canViewerKick={canVoteKick}
      clockOffsetMs={clockOffsetMs}
      turnTimerSec={roomState.config.turnTimerSec}
      onKick={(si, vote) => onKickPlayer(board.boardId, si, vote)}
      inDrawer={inDrawer}
      reaction={reactionFor(seat)}
    />
  );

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
      ? 'Tap a piece or wait'
      : board.noMovePassAtMs !== null
      ? board.consecutiveSixes >= 3
        ? 'Three 6s — passing'
        : `No move for ${board.diceValue ?? ''}`
      : activeSeat?.clientId === myClientId && board.turnPhase === 'await_move' && board.legalMoves.length > 0
      ? 'Choose a piece'
      : board.autoPlayPendingAtMs !== null
      ? 'Auto-playing…'
      : activeSeat
      ? `${activeSeat.emoji} ${activeSeat.name}’s turn`
      : '';

  return (
    <div className={`match-screen${board.seatsPerBoard > 4 ? ' radial' : ''}`}
      style={{ '--columns': half, '--turn': activeColor.light } as CSSProperties}>
      <header className="match-header">
        <div className="match-brand">
          <Crown className="size-5 text-amber-300 shrink-0" aria-hidden />
          <span className="font-display font-bold">LoduKing</span>
          <button type="button" className="match-invite" onClick={() => void copyLink()} title="Copy invite link">
            {copied ? <Check className="size-3.5 text-emerald-300" /> : <Copy className="size-3.5" />}
            {copied ? 'Copied' : roomState.roomCode}
          </button>
          {(spectator || isSpectator || roomState.spectators.length > 0) && (
            <span className="watch-count relative" title={isSpectator ? 'Spectating' : 'Spectators'}>
              <Eye className="size-4" />
              {isSpectator ? <span className="watch-label">Spectating</span> : roomState.spectators.length}
              {spectator && (
                <span key={spectator.id} className="watch-emoji reaction-bubble" data-reaction={spectator.senderClientId}
                  title={spectator.senderName}>{spectator.emoji}</span>
              )}
            </span>
          )}
        </div>
        <div className="match-tools">
          <button type="button" onClick={() => setPlayersOpen(true)}
            title={anyKickVotes ? 'Players · kick vote active' : anyKickable ? 'Players · missed turns' : 'Players'} aria-label="Players"
            className="match-players relative">
            <Users className="size-4" /> {occupiedSeats.length}
            {(anyKickable || anyKickVotes) && (
              <span className={`absolute top-1 right-0 size-2 rounded-full bg-rose-400${anyKickVotes ? ' animate-pulse' : ''}`} />
            )}
          </button>
          <button type="button" onClick={() => setShowFairness(true)} title="Verify dice rolls">
            <ShieldCheck className="size-[18px]" />
          </button>
          <button type="button" onClick={onToggleMute} title={muted ? 'Unmute sounds' : 'Mute sounds'}>
            {muted ? <VolumeX className="size-[18px]" /> : <Volume2 className="size-[18px]" />}
          </button>
          <button type="button" onClick={onLeave} title="Leave">
            <LogOut className="size-[18px]" />
          </button>
        </div>
      </header>

      <div className="match-table">
        <aside className="player-rail" data-rail="left">
          {leftSeats.map(seat => player(seat))}
        </aside>
        <main className="match-board">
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
        </main>
        <aside className="player-rail" data-rail="right">
          {rightSeats.map(seat => player(seat))}
        </aside>
        {spectator && (
          <div className="watch-reaction">
            <ReactionBubble key={spectator.id} reaction={spectator} />
          </div>
        )}
        <aside className="match-chat">
          <ChatPanel messages={visibleChat} myClientId={myClientId} onSend={onSendChat} />
        </aside>
      </div>

      <div className="match-actions">
        <button type="button" onClick={() => { setChatOpen(true); setUnreadCount(0); }}
          title="Chat" aria-label={unreadCount ? `Chat, ${unreadCount} unread` : 'Chat'} className="chat-toggle relative">
          <MessageSquare className="size-[19px]" />
          {unreadCount > 0 && (
            <span className="absolute -top-1 -right-1 min-w-4 px-1 rounded-full bg-rose-500 text-[10px] font-bold">
              {unreadCount}
            </span>
          )}
        </button>
        {isMyTurnToRoll ? (
          <button type="button" onClick={requestRoll} disabled={requestingRoll} className="match-turn">
            <Dices className="size-[18px]" /> {requestingRoll ? 'Rolling…' : 'Roll dice'}
          </button>
        ) : (
          <div className="match-turn" role="status">
            <span className="truncate">{statusText}</span>{progress}
          </div>
        )}
        <ReactionsBar onSend={em => onSendReaction(board.boardId, em)} />
      </div>

      {/* Mobile / Tablet Players Drawer */}
      {playersOpen && (
        <div
          className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-2 sm:p-4"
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
              {occupiedSeats.map(seat => player(seat, true))}
            </div>
          </div>
        </div>
      )}

      {/* Mobile / Laptop Slide-up Chat Drawer */}
      {chatOpen && (
        <div
          className="fixed inset-0 z-40 flex items-end sm:items-center justify-center sm:justify-end bg-black/50 backdrop-blur-xs p-2 sm:p-4"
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
