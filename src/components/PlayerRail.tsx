import { useEffect, useState, type CSSProperties } from 'react';
import { Ban, WifiOff } from 'lucide-react';
import type { BoardSeat, BoardState, ReactionMessage } from '../types/game';
import { getSeatColor } from '../game/colors';
import { getBoardGeometry } from '../game/boardGeometry';
import { MISSES_TO_UNLOCK_KICK, getKickVoteStatus } from '../game/rules';
import { sfx } from '../audio/sfx';

interface PlayerCardProps {
  seat: BoardSeat;
  board: BoardState;
  myClientId: string;
  isMe: boolean;
  canViewerKick: boolean;
  clockOffsetMs: number;
  turnTimerSec: number;
  onKick: (seatIndex: number, vote: 'add' | 'remove') => void;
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
  seat, board, myClientId, isMe, canViewerKick, clockOffsetMs, turnTimerSec, onKick, inDrawer, reaction,
}: PlayerCardProps) {
  const [nowMs, setNowMs] = useState(Date.now);
  const color = getSeatColor(seat.colorIndex);
  const { winProgress } = getBoardGeometry(board.seatsPerBoard);
  const active = board.status === 'playing' && board.turnSeatIndex === seat.seatIndex;
  const gone = seat.status === 'kicked' || seat.status === 'left';
  const kickUnlocked = board.status === 'playing' && seat.status === 'active' &&
    seat.missedTurns >= MISSES_TO_UNLOCK_KICK;
  const voteStatus = kickUnlocked ? getKickVoteStatus(board, seat.seatIndex) : null;
  const hasVoted = Boolean(voteStatus?.votes.includes(myClientId));
  const canKick = Boolean(canViewerKick && kickUnlocked && !isMe && voteStatus);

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
      {!inDrawer && voteStatus && voteStatus.count > 0 && (
        <span className="seat-kick-badge" title={`Kick vote ${voteStatus.count}/${voteStatus.required}`}>
          {voteStatus.count}/{voteStatus.required}
        </span>
      )}
      {canKick && voteStatus ? (
        <button
          type="button"
          onClick={() => onKick(seat.seatIndex, hasVoted ? 'remove' : 'add')}
          aria-pressed={hasVoted}
          aria-label={
            hasVoted
              ? `Cancel vote to kick ${seat.name} (${voteStatus.count}/${voteStatus.required})`
              : voteStatus.required <= 1
              ? `Kick ${seat.name}`
              : `Vote to kick ${seat.name} (${voteStatus.count}/${voteStatus.required})`
          }
          title={
            hasVoted
              ? 'Click to cancel your kick vote'
              : voteStatus.required <= 1
              ? 'Kick absent player'
              : `Needs 75% (${voteStatus.required} of ${voteStatus.totalVoters} available)`
          }
          className={`seat-kick${hasVoted ? ' is-voted' : ''} flex gap-1 items-center rounded-lg px-2 py-1.5 text-xs font-semibold cursor-pointer ${
            hasVoted
              ? 'text-amber-100 bg-amber-500/30 hover:bg-amber-500/45 border border-amber-400/40'
              : 'text-rose-200 bg-rose-500/20 hover:bg-rose-500/35'
          }`}
        >
          <Ban className="size-3 shrink-0" />
          <span>
            {hasVoted
              ? `Voted ${voteStatus.count}/${voteStatus.required}`
              : voteStatus.required <= 1
              ? 'Kick'
              : `Kick ${voteStatus.count}/${voteStatus.required}`}
          </span>
        </button>
      ) : voteStatus && voteStatus.count > 0 ? (
        <span
          className="seat-kick-tally flex gap-1 items-center text-rose-200/90 rounded-lg bg-rose-500/15 px-2 py-1 text-[11px] font-semibold"
          title={`Kick vote in progress (${voteStatus.count}/${voteStatus.required})`}
        >
          <Ban className="size-3 shrink-0" />
          {voteStatus.count}/{voteStatus.required}
        </span>
      ) : inDrawer && seat.missedTurns > 0 && seat.status === 'active' && (
        <span className="text-xs text-amber-300">{seat.missedTurns} missed</span>
      )}
    </div>
  );
}
