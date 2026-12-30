import { useEffect, useState } from 'react';
import { Ban, Check, WifiOff } from 'lucide-react';
import type { BoardSeat, BoardState } from '../types/game';
import { getSeatColor } from '../game/colors';
import { getBoardGeometry } from '../game/boardGeometry';
import { MISSES_TO_UNLOCK_KICK } from '../game/rules';
import { sfx } from '../audio/sfx';

interface PlayerCardProps {
  seat: BoardSeat;
  board: BoardState;
  isActive: boolean;
  isMe: boolean;
  canViewerKick: boolean;
  clockOffsetMs: number;
  turnTimerSec: number;
  onKick: (seatIndex: number) => void;
  compact?: boolean;
}

export function PlayerCard({
  seat,
  board,
  isActive,
  isMe,
  canViewerKick,
  clockOffsetMs,
  turnTimerSec,
  onKick,
  compact = false,
}: PlayerCardProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const color = getSeatColor(seat.colorIndex);
  const geom = getBoardGeometry(board.seatsPerBoard);

  useEffect(() => {
    if (!isActive || board.status !== 'playing') return;
    const id = window.setInterval(() => setNowMs(Date.now()), 120);
    return () => window.clearInterval(id);
  }, [isActive, board.status]);

  const remainingMs = isActive ? Math.max(0, board.turnDeadlineMs - (nowMs + clockOffsetMs)) : 0;
  const remainingSec = Math.ceil(remainingMs / 1000);
  const ratio = isActive ? Math.min(1, remainingMs / (turnTimerSec * 1000)) : 0;
  const urgent =
    isActive &&
    remainingSec <= 5 &&
    board.autoPlayPendingAtMs === null &&
    board.noMovePassAtMs === null;

  useEffect(() => {
    if (urgent && remainingSec > 0 && isMe) {
      sfx.playUrgentTick();
    }
  }, [urgent, remainingSec, isMe]);

  const ringR = 17.5;
  const ringCirc = 2 * Math.PI * ringR;
  const ringColor = ratio > 0.45 ? color.light : ratio > 0.2 ? '#F59E0B' : '#FB7185';

  const canKickNow =
    canViewerKick &&
    board.status === 'playing' &&
    seat.status === 'active' &&
    !isMe &&
    seat.missedTurns >= MISSES_TO_UNLOCK_KICK;

  const showKickControl =
    canViewerKick &&
    board.status === 'playing' &&
    seat.status === 'active' &&
    !isMe;

  const isGone = seat.status === 'kicked' || seat.status === 'left';

  return (
    <div
      className={`relative rounded-2xl transition-all duration-200 ${
        compact ? 'min-w-[144px] px-2.5 py-2 shrink-0' : 'px-3 py-2.5'
      } ${
        isGone
          ? 'bg-white/[0.03] border border-white/[0.05] opacity-40'
          : isActive
          ? 'bg-[#22252f]/95 border border-white/[0.2] shadow-[0_14px_34px_-12px_rgba(0,0,0,0.8)] scale-[1.02]'
          : 'apple-pill'
      }`}
      style={
        isActive && seat.status === 'active'
          ? { boxShadow: `0 14px 34px -14px rgba(0,0,0,0.85), 0 0 0 1px ${color.primary}66` }
          : undefined
      }
    >
      {isActive && seat.status === 'active' && (
        <span
          className="absolute left-0 top-3 bottom-3 w-[3px] rounded-full"
          style={{ backgroundColor: color.light }}
        />
      )}

      <div className="flex items-center gap-2.5">
        <div className="relative w-10 h-10 shrink-0 flex items-center justify-center">
          <svg className="absolute inset-0 w-full h-full -rotate-90" viewBox="0 0 40 40">
            <circle cx="20" cy="20" r={ringR} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="2.5" />
            {isActive && (
              <circle
                cx="20"
                cy="20"
                r={ringR}
                fill="none"
                stroke={ringColor}
                strokeWidth="2.8"
                strokeLinecap="round"
                strokeDasharray={ringCirc}
                strokeDashoffset={ringCirc * (1 - ratio)}
                className="transition-[stroke-dashoffset] duration-150 linear"
              />
            )}
          </svg>
          <div
            className="w-7.5 h-7.5 rounded-full flex items-center justify-center text-[17px]"
            style={{ backgroundColor: color.soft }}
          >
            {seat.status === 'kicked' ? '🚫' : seat.status === 'left' ? '🚪' : seat.emoji}
          </div>
          {!seat.connected && seat.status === 'active' && (
            <span
              title="Reconnecting"
              className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-amber-500 border border-[#14161b] flex items-center justify-center"
            >
              <WifiOff className="w-2 h-2 text-black" />
            </span>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1.5">
            <span className="font-semibold text-[13px] text-[#f5f5f7] truncate leading-tight flex items-center gap-1.5">
              <span className="truncate">{seat.name}</span>
              {isMe && (
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: color.light }}
                  title="You"
                />
              )}
            </span>
            {seat.status === 'finished' ? (
              <span className="text-[11px] font-bold text-amber-300 flex items-center gap-0.5 shrink-0">
                <Check className="w-3 h-3" /> #{seat.finishRank}
              </span>
            ) : seat.status === 'kicked' ? (
              <span className="text-[10px] font-semibold text-rose-400 shrink-0">Out</span>
            ) : seat.status === 'left' ? (
              <span className="text-[10px] font-semibold text-amber-400/90 shrink-0">Left</span>
            ) : !seat.connected && seat.status === 'active' ? (
              <span className="text-[10px] font-semibold text-amber-400 shrink-0">Offline</span>
            ) : isActive ? (
              <span
                className={`font-mono text-[11px] font-bold tabular-nums shrink-0 ${
                  urgent ? 'text-rose-400 animate-pulse' : 'text-white/70'
                }`}
              >
                {remainingSec}s
              </span>
            ) : null}
          </div>

          <div className="flex items-center justify-between gap-2 mt-1">
            <div className="flex items-center gap-1">
              {Array.from({ length: board.tokensPerPlayer }).map((_, ti) => {
                const done = seat.tokens[ti] >= geom.winProgress;
                const onBoard = seat.tokens[ti] >= 0 && !done;
                return (
                  <span
                    key={ti}
                    className="w-2 h-2 rounded-full border transition-all"
                    style={{
                      backgroundColor: done ? '#f5b942' : onBoard ? color.light : 'transparent',
                      borderColor: done ? '#fde68a' : color.light,
                      opacity: done || onBoard ? 1 : 0.4,
                    }}
                  />
                );
              })}
              {seat.missedTurns > 0 && seat.status === 'active' && (
                <span
                  className={`ml-1 text-[10px] font-semibold tabular-nums ${
                    seat.missedTurns >= MISSES_TO_UNLOCK_KICK ? 'text-rose-400' : 'text-amber-400'
                  }`}
                  title={`Missed tries: ${seat.missedTurns}/${MISSES_TO_UNLOCK_KICK}`}
                >
                  {seat.missedTurns}/2
                </span>
              )}
            </div>

            {showKickControl && (
              <button
                type="button"
                disabled={!canKickNow}
                onClick={() => {
                  if (canKickNow) onKick(seat.seatIndex);
                }}
                aria-label={canKickNow ? `Kick ${seat.name}` : `Kick locked (${seat.missedTurns}/2 missed)`}
                title={
                  canKickNow
                    ? `Kick ${seat.name} (missed ${seat.missedTurns} tries)`
                    : `Unlocks after 2 missed tries (${seat.missedTurns}/2)`
                }
                className={`px-1.5 py-[1px] rounded-full text-[10px] font-semibold flex items-center gap-0.5 transition ${
                  canKickNow
                    ? 'bg-rose-500 hover:bg-rose-400 text-white shadow-[0_0_12px_rgba(244,63,94,0.45)] cursor-pointer animate-pulse'
                    : 'bg-white/[0.06] text-white/30 cursor-not-allowed'
                }`}
              >
                <Ban className="w-2.5 h-2.5" />
                {canKickNow ? 'Kick' : `${seat.missedTurns}/2`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
