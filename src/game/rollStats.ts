import type { BoardState } from '../types/game';

// Only the last 80 proofs are retained. Keep the histogram independent
// of that window and never reveal a face before the die settles.
export function rollStats(board: BoardState, spinning: boolean) {
  const logs = board.fairnessLog
    .filter(rec => !spinning || rec.rollSeq !== board.rollSeq)
    .reverse();
  const total = Math.max(0, board.rollSeq - (spinning ? 1 : 0));
  const counts = board.rollCounts?.map(row => row.slice());
  const last = board.fairnessLog.at(-1);
  if (counts && spinning && last?.rollSeq === board.rollSeq && counts[last.seatIndex]) {
    counts[last.seatIndex][last.value - 1]--;
  }
  // Legacy rooms and mixed-version handoffs can lack a complete tally.
  // Never present a partial history as a full-match distribution.
  const complete = counts && counts.flat().reduce((sum, n) => sum + n, 0) === total
    && counts.every(row => row.length === 6 && row.every(n => Number.isInteger(n) && n >= 0));
  const rows = complete ? counts : board.seats.map(() => [0, 0, 0, 0, 0, 0]);
  if (!complete) {
    for (const rec of logs) rows[rec.seatIndex][rec.value - 1]++;
  }
  const players = rows.flatMap((row, seatIndex) => {
    const seat = board.seats[seatIndex];
    const rolls = row.reduce((sum, n) => sum + n, 0);
    if (!rolls) return [];
    return [{
      seatIndex, counts: row, total: rolls,
      name: seat?.name ?? logs.find(r => r.seatIndex === seatIndex)?.rollerName ?? 'Player',
      emoji: seat?.emoji ?? '🎲', colorIndex: seat?.colorIndex ?? seatIndex,
    }];
  });
  return { players, logs, total, fullMatch: Boolean(complete) || total === logs.length };
}
