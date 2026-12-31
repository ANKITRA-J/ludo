import { useEffect, useState, type CSSProperties } from 'react';
import { Ban, WifiOff } from 'lucide-react';
import type { BoardSeat, BoardState, ReactionMessage } from '../types/game';
import { getSeatColor } from '../game/colors';
import { getBoardGeometry } from '../game/boardGeometry';
import { MISSES_TO_UNLOCK_KICK } from '../game/rules';
import { sfx } from '../audio/sfx';

interface PlayerCardProps {
  seat: BoardSeat;
  board: BoardState;
  isMe: boolean;
  canViewerKick: boolean;
  clockOffsetMs: number;
  turnTimerSec: number;
  onKick: (seatIndex: number) => void;
  inDrawer?: boolean;
  reaction?: ReactionMessage;
}

// In portrait, follow the perimeter from the upper left clockwise. Reserve
// empty seats so a missing player never shifts a name to someone else's yard.
function seatPosition(index: number, count: number) {
  const half = count / 2;
  const first = Math.max(1, Math.floor(half / 2));
  const offset = (index + count - first) % count;
  return offset < half
    ? { gridRow: 1, gridColumn: offset + 1 }
    : { gridRow: 3, gridColumn: count - offset };
}

export function PlayerCard({
  seat, board, isMe, canViewerKick, clockOffsetMs, turnTimerSec, onKick, inDrawer, reaction,
}: PlayerCardProps) {
  const [nowMs, setNowMs] = useState(Date.now);
  const color = getSeatColor(seat.colorIndex);
  const { winProgress } = getBoardGeometry(board.seatsPerBoard);
  const active = board.status === 'playing' && board.turnSeatIndex === seat.seatIndex;
  const gone = seat.status === 'kicked' || seat.status === 'left';
  const canKick = canViewerKick && board.status === 'playing' && seat.status === 'active' &&
    !isMe && seat.missedTurns >= MISSES_TO_UNLOCK_KICK;

  useEffect(() => {
    if (!active) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [active]);

  const time = Math.ceil((board.turnDeadlineMs - (nowMs + clockOffsetMs)) / 1000);
  const seconds = Math.min(turnTimerSec, Math.max(0, time));
  const urgent = active && seconds <= 5 && board.autoPlayPendingAtMs === null && board.noMovePassAtMs === null;
  useEffect(() => {
    if (!inDrawer && urgent && seconds > 0 && isMe) sfx.playUrgentTick();
  }, [inDrawer, urgent, seconds, isMe]);

  const status = seat.status === 'finished' ? `#${seat.finishRank}` : seat.status === 'kicked' ? 'Out' :
    seat.status === 'left' ? 'Left' : active ? `${seconds}s` : '';
  return (
    <div
      className={`seat${active ? ' is-active' : ''}${gone ? ' is-gone' : ''}`}
      style={{
        ...(!inDrawer && seatPosition(seat.seatIndex, board.seatsPerBoard)),
        '--seat': color.light, '--wash': color.soft,
      } as CSSProperties}
      title={`${seat.name}${isMe ? ' (you)' : ''} · ${color.name}`}
      aria-current={active ? 'true' : undefined}
    >
      <div className="seat-avatar">
        {seat.emoji}
        {!seat.connected && seat.status === 'active' && (
          <span className="absolute -bottom-1 -right-1 text-amber-300 bg-slate-900 rounded-full p-0.5" title="Reconnecting">
            <WifiOff className="size-3" />
          </span>
        )}
        {reaction && !inDrawer && (
          <span key={reaction.id} className="seat-reaction reaction-bubble" data-reaction={seat.clientId}>
            {reaction.emoji}
          </span>
        )}
      </div>
      <div className="seat-info">
        <div className="seat-name">{isMe && !inDrawer ? 'You' : seat.name}</div>
        <div className="seat-score">
          {seat.tokens.map((position, i) => (
            <i key={i} className={position >= winProgress ? 'home' : position >= 0 ? 'out' : ''}
              aria-label={position >= winProgress ? 'Home' : position >= 0 ? 'In play' : 'In base'} />
          ))}
        </div>
      </div>
      {status && <span className={`seat-status${urgent ? ' text-rose-300' : ''}`}>{status}</span>}
      {canKick ? (
        <button type="button" onClick={() => onKick(seat.seatIndex)} aria-label={`Kick ${seat.name}`}
          className="seat-kick flex gap-1 items-center text-rose-200 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 px-2 py-1.5 text-xs cursor-pointer">
          <Ban className="size-3" /> Kick
        </button>
      ) : inDrawer && seat.missedTurns > 0 && seat.status === 'active' && (
        <span className="text-xs text-amber-300">{seat.missedTurns} missed</span>
      )}
    </div>
  );
}
