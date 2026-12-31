import { useEffect, useState, useRef } from 'react';
import { Ban, Check, WifiOff } from 'lucide-react';
import type { BoardSeat, BoardState, ReactionMessage } from '../types/game';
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
  reaction?: ReactionMessage;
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
  reaction,
}: PlayerCardProps) {
  const card = useRef<HTMLDivElement>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const color = getSeatColor(seat.colorIndex);
  const geom = getBoardGeometry(board.seatsPerBoard);

  useEffect(() => {
    if (!isActive || board.status !== 'playing') return;
    // Only the visible strip or rail needs a timer and urgent sound.
    const desktop = window.matchMedia('(min-width: 64rem)');
    let id: number | undefined;
    const update = () => {
      window.clearInterval(id);
      if (desktop.matches === compact) return;
      if (compact) card.current?.scrollIntoView({
        inline: 'nearest', block: 'nearest',
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
      setNowMs(Date.now());
      id = window.setInterval(() => setNowMs(Date.now()), 250);
    };
    update();
    desktop.addEventListener('change', update);
    return () => {
      window.clearInterval(id);
      desktop.removeEventListener('change', update);
    };
  }, [compact, isActive, board.status]);

  const remainingMs = isActive ? Math.max(0, board.turnDeadlineMs - (nowMs + clockOffsetMs)) : 0;
  const remainingSec = Math.min(turnTimerSec, Math.ceil(remainingMs / 1000));
  const ratio = isActive ? Math.min(1, remainingMs / (turnTimerSec * 1000)) : 0;
  const urgent =
    isActive &&
    remainingSec <= 5 &&
    board.autoPlayPendingAtMs === null &&
    board.noMovePassAtMs === null;

  useEffect(() => {
    if (urgent && remainingSec > 0 && isMe && card.current?.offsetWidth) {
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

  if (compact) {
    return (
      <div
        ref={card}
        className={`relative rounded-xl px-1.5 py-1 transition-colors duration-150 min-w-0 ${
          isGone
            ? 'bg-white/[0.025] border border-white/[0.05] opacity-40'
            : isActive
            ? 'bg-[#202329] border'
            : 'bg-[#1a1c21]/90 border border-white/[0.06]'
        }`}
        style={
          isActive && seat.status === 'active'
            ? {
                backgroundImage: `linear-gradient(110deg, ${color.soft}, transparent 78%)`,
                borderColor: color.primary + 'aa',
              }
            : undefined
        }
      >
        <div className="flex items-center gap-1 min-w-0">
          <div className="relative w-6 h-6 shrink-0 flex items-center justify-center">
            <svg className="absolute inset-0 w-full h-full -rotate-90" viewBox="0 0 40 40">
              <circle cx="20" cy="20" r={ringR} fill="none" stroke="rgba(255,255,255,0.09)" strokeWidth="3.5" />
              {isActive && (
                <circle
                  cx="20"
                  cy="20"
                  r={ringR}
                  fill="none"
                  stroke={ringColor}
                  strokeWidth="3.8"
                  strokeLinecap="round"
                  strokeDasharray={ringCirc}
                  strokeDashoffset={ringCirc * (1 - ratio)}
                  className="transition-[stroke-dashoffset] duration-300 ease-linear"
                />
              )}
            </svg>
            <div
              className="w-[18px] h-[18px] rounded-full flex items-center justify-center text-[11px] leading-none"
              style={{ backgroundColor: color.soft }}
            >
              {seat.status === 'kicked' ? '🚫' : seat.status === 'left' ? '🚪' : seat.emoji}
            </div>
            {reaction && (
              <span key={reaction.id} className="reaction-bubble absolute inset-0 rounded-full bg-[#1a1c21] grid place-items-center text-base"
                data-reaction={seat.clientId}>{reaction.emoji}</span>
            )}
            {!seat.connected && seat.status === 'active' && (
              <span
                title="Reconnecting"
                className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-amber-500 border border-[#14161b] flex items-center justify-center"
              >
                <WifiOff className="w-1.5 h-1.5 text-black" />
              </span>
            )}
          </div>

          <span className="font-semibold text-[11px] text-[#ededef] truncate flex-1 leading-none">
            {seat.name}
          </span>

          {seat.status === 'finished' ? (
            <span className="text-[9px] font-bold text-amber-300/90 shrink-0">#{seat.finishRank}</span>
          ) : seat.status === 'kicked' ? (
            <span className="text-[9px] font-semibold text-rose-400 shrink-0">Out</span>
          ) : seat.status === 'left' ? (
            <span className="text-[9px] font-semibold text-amber-400/90 shrink-0">Left</span>
          ) : !seat.connected && seat.status === 'active' ? (
            <span className="text-[9px] font-semibold text-amber-400 shrink-0">Off</span>
          ) : isActive ? (
            <span
              className={`font-mono text-[10px] font-bold tabular-nums shrink-0 ${
                urgent ? 'text-rose-400 animate-pulse' : 'text-white/85'
              }`}
            >
              {remainingSec}s
            </span>
          ) : isMe ? (
            <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: color.light }} title="You" />
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-1 mt-1 pl-[2px]">
          <div className="flex items-center gap-[3px]">
            {Array.from({ length: board.tokensPerPlayer }).map((_, ti) => {
              const done = seat.tokens[ti] >= geom.winProgress;
              const onBoard = seat.tokens[ti] >= 0 && !done;
              return (
                <span
                  key={ti}
                  className="w-1.5 h-1.5 rounded-full border"
                  style={{
                    backgroundColor: done ? '#d9b45b' : onBoard ? color.light : 'transparent',
                    borderColor: done ? '#e7cc83' : color.light,
                    opacity: done || onBoard ? 0.95 : 0.35,
                  }}
                />
              );
            })}
          </div>

          {showKickControl ? (
            <button
              type="button"
              disabled={!canKickNow}
              onClick={() => {
                if (canKickNow) onKick(seat.seatIndex);
              }}
              aria-label={canKickNow ? `Kick ${seat.name}` : `Kick locked (${seat.missedTurns}/2 missed)`}
              className={`px-1 py-0 rounded-full text-[9px] font-semibold flex items-center gap-0.5 leading-[14px] transition ${
                canKickNow
                  ? 'bg-rose-500/90 hover:bg-rose-400 text-white cursor-pointer'
                  : 'text-white/30 cursor-not-allowed'
              }`}
            >
              <Ban className="w-2 h-2" />
              {canKickNow ? 'Kick' : `${seat.missedTurns}/2`}
            </button>
          ) : seat.missedTurns > 0 && seat.status === 'active' ? (
            <span className={`text-[9px] font-semibold tabular-nums leading-[14px] ${seat.missedTurns >= MISSES_TO_UNLOCK_KICK ? 'text-rose-400' : 'text-amber-400/80'}`}>
              {seat.missedTurns}/2
            </span>
          ) : (
            <span className="h-[14px]" />
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={card}
      className={`relative rounded-2xl transition-colors duration-150 px-3 py-2.5 ${
        isGone
          ? 'bg-white/[0.03] border border-white/[0.05] opacity-40'
          : isActive
          ? 'bg-[#202329] border'
          : 'apple-pill'
      }`}
      style={
        isActive && seat.status === 'active'
          ? {
              backgroundImage: `linear-gradient(110deg, ${color.soft}, transparent)`,
              borderColor: color.primary + 'b3',
            }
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
                className="transition-[stroke-dashoffset] duration-300 ease-linear"
              />
            )}
          </svg>
          <div
            className="w-7.5 h-7.5 rounded-full flex items-center justify-center text-[17px]"
            style={{ backgroundColor: color.soft }}
          >
            {seat.status === 'kicked' ? '🚫' : seat.status === 'left' ? '🚪' : seat.emoji}
          </div>
          {reaction && (
            <span key={reaction.id} className="reaction-bubble absolute inset-0 rounded-full bg-[#1a1c21] grid place-items-center text-2xl"
              data-reaction={seat.clientId}>{reaction.emoji}</span>
          )}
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
                  urgent ? 'text-rose-400 animate-pulse' : 'text-white/90'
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
              {seat.missedTurns > 0 && !showKickControl && seat.status === 'active' && (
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
