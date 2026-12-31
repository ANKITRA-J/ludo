import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ShieldCheck, X, XCircle } from 'lucide-react';
import type { BoardState, DiceMode, DiceRollRecord } from '../types/game';
import { rollStats } from '../game/rollStats';
import { verifyRollRecord } from '../game/fairDice';
import { getSeatColor } from '../game/colors';
import { DiceRules } from './DiceRules';

interface FairnessModalProps {
  board: BoardState;
  mode?: DiceMode;
  dieSpinning: boolean;
  onClose: () => void;
}

export function FairnessModal({ board, mode, dieSpinning, onClose }: FairnessModalProps) {
  const [results, setResults] = useState(() => new Map<DiceRollRecord, boolean>());

  const { logs, total, players, fullMatch } = useMemo(
    () => rollStats(board, dieSpinning), [board, dieSpinning],
  );

  // Compact updates share immutable records. Verify new ones only, and
  // never reuse a result for the same sequence in a different match.
  const verifying = logs.some(rec => !results.has(rec));
  useEffect(() => {
    if (!verifying) return;
    let alive = true;
    void Promise.all(
      logs.map(async (rec) => {
        const known = results.get(rec);
        if (known !== undefined) return [rec, known] as const;
        const valid = await verifyRollRecord(rec).then(r => r.commitOk && r.valueOk, () => false);
        return [rec, valid] as const;
      }),
    ).then((pairs) => {
      if (alive) setResults(new Map(pairs));
    });
    return () => {
      alive = false;
    };
  }, [logs, results, verifying]);

  const mismatch = logs.some(rec => results.get(rec) === false);
  const verification = verifying ? 'Verifying…'
    : !logs.length ? 'Pending'
    : mismatch ? 'Check rolls'
    : logs.length < total ? `${logs.length} recent rolls verified` : 'All verified';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[90dvh] flex flex-col rounded-[28px] border border-white/10 bg-[#0f162b] shadow-2xl overflow-hidden"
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
              <p className="text-[12px] text-white/65">
                {mode === 'balanced' ? 'Balanced' : 'Classic'} dice
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close roll log"
            onClick={onClose}
            className="shrink-0 w-7 h-7 rounded-full bg-white/[0.08] hover:bg-white/[0.15] flex items-center justify-center text-white/70 cursor-pointer transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="px-4 py-3 bg-black/25 border-b border-white/[0.08] space-y-1">
          <div className="flex flex-wrap gap-x-2 items-center justify-between text-[11px]">
            <span className="text-white/55 font-medium">Next roll commitment</span>
            <span className={`font-semibold ${mismatch ? 'text-rose-400' : 'text-emerald-400'}`}>
              {verification}
            </span>
          </div>
          <code className="block text-[10px] font-mono text-white/75 break-all bg-black/35 rounded-lg px-2.5 py-1.5 border border-white/[0.06]">
            {board.nextCommitHash || '—'}
          </code>
        </div>

        <div className="flex-1 overflow-y-auto slim-scroll p-4 space-y-4">
          <p className="text-[12px] text-white/70"><DiceRules mode={mode} /></p>
          {players.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-white/50 uppercase tracking-wider px-0.5">
                {fullMatch ? `Match totals · ${total} rolls` : `Recent totals · last ${logs.length} of ${total} rolls`}
              </div>
              {players.map((ps) => {
                const col = getSeatColor(ps.colorIndex);
                const peak = Math.max(...ps.counts);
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
                        const pct = 100 * c / peak;
                        return (
                          <div key={idx} className="flex flex-col items-center gap-0.5">
                            <div className="w-full h-8 rounded-md bg-black/35 overflow-hidden flex items-end">
                              <div
                                className="w-full rounded-t-sm motion-safe:transition-[height]"
                                style={{ height: `${pct}%`, backgroundColor: col.light }}
                              />
                            </div>
                            <span className="text-[10px] font-bold text-white/75">{idx + 1}</span>
                          <span className="text-[10px] text-white/65 tabular-nums">{c}</span>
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
            {logs.length > 0 && (
              <div className="text-[11px] font-semibold text-white/60 uppercase tracking-wider px-0.5">
                Roll verification · {logs.length < total ? `latest ${logs.length} of ${total}` : `${logs.length} rolls`}
              </div>
            )}
            {logs.length === 0 ? (
              <div className="text-center py-8 text-[13px] text-white/40">
                Rolls appear here when the die lands.
              </div>
            ) : (
              logs.map((rec) => {
                const ok = results.get(rec);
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
                      {ok !== undefined ? (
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
                    {rec.assist && (
                      <div className="text-amber-300">
                        {rec.assist === 'base' ? 'Base bonus · guaranteed 6' : 'Start crossed · 1 in 3 chance of 6'}
                      </div>
                    )}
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
