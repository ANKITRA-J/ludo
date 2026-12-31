import type { BoardState } from '../types/game';
import { getGlobalTrackIndex, getTokenPoint, type BoardGeometry, type Point } from './boardGeometry.ts';

export interface TokenPosition extends Point {
  key: string;
  seatIndex: number;
  tokenIndex: number;
  progress: number;
  scale: number;
}

// Use the game cell as identity. Yard slots and completed pieces are always distinct.
export function layoutTokens(board: BoardState, geom: BoardGeometry): TokenPosition[] {
  const groups = new Map<string, TokenPosition[]>();
  for (const seat of board.seats) {
    if (!seat || seat.status === 'kicked' || seat.status === 'left') continue;
    const { seatIndex } = seat;
    seat.tokens.forEach((progress, tokenIndex) => {
      const key = `${seatIndex}:${tokenIndex}`;
      const track = getGlobalTrackIndex(geom, seatIndex, progress);
      const finished = progress >= geom.winProgress;
      const cell = progress < 0 || finished ? `slot:${key}`
        : track === null ? `lane:${seatIndex}:${progress}` : `track:${track}`;
      const group = groups.get(cell) ?? [];
      group.push({
        key, seatIndex, tokenIndex, progress,
        ...getTokenPoint(geom, seatIndex, tokenIndex, progress),
        scale: progress < 0 ? geom.yardTokenRadius / geom.tokenRadius
          : finished ? (geom.isClassicSquare ? 0.54 : 0.6) : 1,
      });
      groups.set(cell, group);
    });
  }

  // A pair sits diagonally. Larger groups share the tile in centered rows, including
  // mixed colors at a safe square. Keep each pawn visible and independently addressable.
  const tokens: TokenPosition[] = [];
  const width = geom.seatsPerBoard === 8 ? 46 : geom.seatsPerBoard === 6 ? 49 : 56;
  for (const group of groups.values()) {
    const count = group.length;
    if (count > 1) {
      const cols = Math.ceil(Math.sqrt(count));
      const rows = Math.ceil(count / cols);
      const pitch = width / cols;
      group.forEach((token, index) => {
        const row = Math.floor(index / cols);
        const inRow = Math.min(cols, count - row * cols);
        token.x += (index % cols - (inRow - 1) / 2) * pitch;
        token.y += count === 2 ? (0.5 - index) * pitch * 0.78 : (row - (rows - 1) / 2) * pitch;
        token.scale = pitch * (count === 2 ? 0.54 : 0.45) / geom.tokenRadius;
      });
    }
    tokens.push(...group);
  }
  return tokens;
}
