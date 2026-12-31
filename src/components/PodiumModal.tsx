import { useEffect } from 'react';
import confetti from 'canvas-confetti';
import { Crown, RotateCcw } from 'lucide-react';
import type { BoardSeat, RoomState } from '../types/game';
import { getSeatColor } from '../game/colors';

interface PodiumModalProps {
  roomState: RoomState;
  isHost: boolean;
  onRematch: () => void;
  onLeave: () => void;
}

export function PodiumModal({ roomState, isHost, onRematch, onLeave }: PodiumModalProps) {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frameId: number;
    const end = performance.now() + 2200;
    const burst = () => {
      confetti({
        particleCount: 2,
        angle: 60,
        spread: 60,
        origin: { x: 0, y: 0.7 },
        colors: ['#F5B942', '#FF6B6B', '#4ADE80', '#60A5FA', '#C084FC'],
      });
      confetti({
        particleCount: 2,
        angle: 120,
        spread: 60,
        origin: { x: 1, y: 0.7 },
        colors: ['#F5B942', '#FF6B6B', '#4ADE80', '#60A5FA', '#C084FC'],
      });
      if (performance.now() < end) frameId = requestAnimationFrame(burst);
    };
    frameId = requestAnimationFrame(burst);
    return () => {
      cancelAnimationFrame(frameId);
      confetti.reset();
    };
  }, []);

  const board = roomState.boards[0];
  const ranked: BoardSeat[] = board.finishOrder
    .map((idx) => board.seats[idx])
    .filter((s): s is BoardSeat => s !== null);
  const remaining = board.seats.filter(
    (s): s is BoardSeat => s !== null && !board.finishOrder.includes(s.seatIndex),
  );
  const allRows = [...ranked, ...remaining];

  const first = allRows[0];
  const second = allRows[1];
  const third = allRows[2];
  const below = allRows.slice(3);

  const renderStep = (seat: BoardSeat | undefined, rank: 1 | 2 | 3) => {
    if (!seat) return <div className="flex-1" />;
    const color = getSeatColor(seat.colorIndex);
    const isGone = seat.status === 'kicked' || seat.status === 'left';
    const heightCls = rank === 1 ? 'h-24' : rank === 2 ? 'h-16' : 'h-12';
    const pedestalBg =
      rank === 1
        ? 'bg-gradient-to-b from-amber-300/35 to-amber-500/10 border-amber-300/45 text-amber-200'
        : rank === 2
        ? 'bg-gradient-to-b from-slate-200/25 to-slate-400/8 border-slate-200/30 text-slate-200'
        : 'bg-gradient-to-b from-orange-400/28 to-orange-700/10 border-orange-300/30 text-orange-200';
    const label = rank === 1 ? '1st' : rank === 2 ? '2nd' : '3rd';

    return (
      <div className={`flex-1 flex flex-col items-center justify-end min-w-0 ${isGone ? 'opacity-50' : ''}`}>
        <div className="relative mb-2 flex flex-col items-center">
          {rank === 1 && !isGone && (
            <Crown className="w-6 h-6 text-[#f5b942] drop-shadow-[0_0_12px_rgba(245,185,66,0.65)] mb-0.5" />
          )}
          <div
            className={`${
              rank === 1 ? 'w-14 h-14 text-3xl' : 'w-11 h-11 text-2xl'
            } rounded-full flex items-center justify-center shadow-lg`}
            style={{
              backgroundColor: color.soft,
              border: `2.5px solid ${rank === 1 ? '#f5b942' : color.light}`,
            }}
          >
            {seat.emoji}
          </div>
          <span className="mt-1.5 text-[12px] font-bold text-white truncate max-w-[96px] text-center">
            {seat.name}
          </span>
          <span className="text-[10px] text-white/45 tabular-nums">
            {isGone ? (seat.status === 'left' ? 'Left' : 'Kicked') : `${seat.captures} cut · ${seat.sixesRolled}×6`}
          </span>
        </div>
        <div
          className={`w-full ${heightCls} rounded-t-2xl border-t border-x flex items-start justify-center pt-2 font-display font-black text-lg ${pedestalBg}`}
        >
          {label}
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-md p-4">
      <div className="w-full max-w-md max-h-[88dvh] overflow-y-auto slim-scroll rounded-[30px] apple-glass p-6">
        {/* Champion Title Banner */}
        <div className="text-center mb-5">
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-amber-300/85 mb-1">
            Match Complete
          </div>
          <h2 className="font-display font-black text-2xl sm:text-[26px] text-white leading-tight">
            {first ? `${first.name} is the LoduKing!` : 'Match Over'}
          </h2>
          <p className="text-[12px] text-white/45 mt-1">{board.rollSeq} rolls</p>
        </div>

        {/* Stepped Top-3 Podium (2nd | 1st | 3rd) */}
        <div className="flex items-end justify-center gap-2.5 px-2 pt-2 mb-4 border-b border-white/[0.1]">
          {renderStep(second, 2)}
          {renderStep(first, 1)}
          {third && renderStep(third, 3)}
        </div>

        {/* Ladder beneath for 4th..8th finished / left / kicked players */}
        {below.length > 0 && (
          <div className="space-y-1.5 mb-5">
            {below.map((seat, i) => {
              const rank = i + 4;
              const color = getSeatColor(seat.colorIndex);
              const isGone = seat.status === 'kicked' || seat.status === 'left';
              return (
                <div
                  key={seat.seatIndex}
                  className={`flex items-center gap-3 rounded-2xl px-3 py-2 bg-white/[0.045] border border-white/[0.07] ${
                    isGone ? 'opacity-50' : ''
                  }`}
                >
                  <span className="text-[12px] font-bold text-white/45 w-7 text-center tabular-nums">
                    {isGone ? '—' : `#${rank}`}
                  </span>
                  <span
                    className="w-7 h-7 rounded-full flex items-center justify-center text-base shrink-0"
                    style={{ backgroundColor: color.soft, border: `1.5px solid ${color.light}` }}
                  >
                    {seat.emoji}
                  </span>
                  <span className="font-semibold text-[13px] text-white truncate flex-1">
                    {seat.name}
                  </span>
                  <span className="text-[11px] text-white/45 tabular-nums">
                    {seat.status === 'left'
                      ? 'Left'
                      : seat.status === 'kicked'
                      ? 'Kicked'
                      : `${seat.captures} cut`}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex flex-col gap-2">
          {isHost ? (
            <button
              type="button"
              onClick={onRematch}
              className="apple-primary-btn w-full py-3 rounded-2xl font-display font-semibold text-[14px] flex items-center justify-center gap-2 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" /> Rematch
            </button>
          ) : (
            <div className="text-center py-2 text-[12px] text-white/45">Waiting for host…</div>
          )}
          <button
            type="button"
            onClick={onLeave}
            className="w-full py-2 rounded-2xl text-[13px] font-medium text-white/55 hover:text-white hover:bg-white/[0.06] transition cursor-pointer"
          >
            Leave
          </button>
        </div>
      </div>
    </div>
  );
}
