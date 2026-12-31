import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ShieldCheck, X, XCircle } from 'lucide-react';
import type { BoardState } from '../types/game';
import { verifyRollRecord } from '../game/fairDice';
import { getSeatColor } from '../game/colors';

interface FairnessModalProps {
  board: BoardState;
  dieSpinning: boolean;
  onClose: () => void;
}

interface VerificationResult {
  commitOk: boolean;
  valueOk: boolean;
  recomputedValue: number;
}

export function FairnessModal({ board, dieSpinning, onClose }: FairnessModalProps) {
  const [results, setResults] = useState<Record<number, VerificationResult>>({});
  const [verifying, setVerifying] = useState(false);

  // The history, distribution and verification must all reveal the same rolls.
  const logs = useMemo(() => board.fairnessLog
    .filter(rec => !dieSpinning || rec.rollSeq !== board.rollSeq)
    .reverse(), [board.fairnessLog, board.rollSeq, dieSpinning]);

  // Per-player pure luck distribution across faces 1..6
  const playerStats = useMemo(() => {
    const map = new Map<number, { name: string; emoji: string; colorIndex: number; counts: number[]; total: number }>();
    for (const rec of logs) {
      const seat = board.seats[rec.seatIndex];
      const existing = map.get(rec.seatIndex) ?? {
        name: seat?.name ?? rec.rollerName,
        emoji: seat?.emoji ?? '🎲',
        colorIndex: seat?.colorIndex ?? rec.seatIndex,
        counts: [0, 0, 0, 0, 0, 0],
        total: 0,
      };
      if (rec.value >= 1 && rec.value <= 6) {
        existing.counts[rec.value - 1] += 1;
        existing.total += 1;
      }
      map.set(rec.seatIndex, existing);
    }
    return Array.from(map.entries()).map(([seatIndex, v]) => ({ seatIndex, ...v }));
  }, [logs, board.seats]);

  useEffect(() => {
    let alive = true;
    setVerifying(true);
    void Promise.all(
      logs.map(async (rec) => {
        const res = await verifyRollRecord(rec);
        return [rec.rollSeq, res] as const;
      }),
    ).then((pairs) => {
      if (!alive) return;
      const map: Record<number, VerificationResult> = {};
      for (const [k, v] of pairs) map[k] = v;
      setResults(map);
      setVerifying(false);
    });
    return () => {
      alive = false;
    };
  }, [logs]);

  const allValid =
    logs.length > 0 &&
    Object.keys(results).length === logs.length &&
    Object.values(results).every((r) => r.commitOk && r.valueOk);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-md p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[84dvh] flex flex-col rounded-[28px] apple-glass overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-400/25 flex items-center justify-center text-emerald-400">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-display font-bold text-[16px] text-white leading-tight">
                Fair Play Log
              </h3>
              <p className="text-[11px] text-white/45">
                Pure uniform SHA-256 dice · independent per player
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-white/[0.08] hover:bg-white/[0.15] flex items-center justify-center text-white/70 cursor-pointer transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="px-5 py-3 bg-black/25 border-b border-white/[0.08] space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-white/55 font-medium">Next roll commitment</span>
            <span className="text-emerald-400 font-semibold">
              {verifying ? 'Verifying…' : logs.length === 0 ? 'Pending' : allValid ? 'All verified' : 'Check'}
            </span>
          </div>
          <code className="block text-[10px] font-mono text-white/75 break-all bg-black/35 rounded-lg px-2.5 py-1.5 border border-white/[0.06]">
            {board.nextCommitHash || '—'}
          </code>
        </div>

        <div className="flex-1 overflow-y-auto slim-scroll p-4 space-y-4">
          {playerStats.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-white/50 uppercase tracking-wider px-0.5">
                Roll Distribution by Player
              </div>
              {playerStats.map((ps) => {
                const col = getSeatColor(ps.colorIndex);
                return (
                  <div
                    key={ps.seatIndex}
                    className="rounded-2xl bg-white/[0.04] border border-white/[0.07] p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="font-semibold text-white">
                        {ps.emoji} {ps.name}
                      </span>
                      <span className="text-[11px] text-white/45 tabular-nums">{ps.total} rolls</span>
                    </div>
                    <div className="grid grid-cols-6 gap-1.5">
                      {ps.counts.map((c, idx) => {
                        const pct = ps.total > 0 ? Math.round((c / ps.total) * 100) : 0;
                        return (
                          <div key={idx} className="flex flex-col items-center gap-0.5">
                            <div className="w-full h-8 rounded-md bg-black/35 overflow-hidden flex items-end">
                              <div
                                className="w-full rounded-t-sm transition-all"
                                style={{ height: `${Math.min(100, pct * 2.5)}%`, backgroundColor: col.light }}
                              />
                            </div>
                            <span className="text-[10px] font-bold text-white/75">{idx + 1}</span>
                            <span className="text-[9px] text-white/40 tabular-nums">{c}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="space-y-2">
            {logs.length === 0 ? (
              <div className="text-center py-8 text-[13px] text-white/40">
                Verified rolls appear here once the match begins.
              </div>
            ) : (
              logs.map((rec) => {
                const r = results[rec.rollSeq];
                const ok = r?.commitOk && r?.valueOk;
                return (
                  <div
                    key={rec.rollSeq}
                    className="rounded-2xl bg-white/[0.05] border border-white/[0.08] p-3 text-[11px] space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-white/35">#{rec.rollSeq}</span>
                        <span className="font-semibold text-white">{rec.rollerName}</span>
                        <span className="px-2 py-0.5 rounded-full bg-white/[0.1] text-white font-bold">
                          {rec.value}
                        </span>
                      </div>
                      {r ? (
                        ok ? (
                          <span className="flex items-center gap-1 text-emerald-400 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Valid
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-rose-400 font-semibold">
                            <XCircle className="w-3.5 h-3.5" /> Mismatch
                          </span>
                        )
                      ) : null}
                    </div>
                    <div className="font-mono text-[10px] text-white/45 truncate">
                      seed: {rec.hostSeed}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
