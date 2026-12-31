import { memo } from 'react';
import { polygonToPointsAttr, type BoardGeometry, type TileGeom } from '../game/boardGeometry';
import { getSeatColor } from '../game/colors';
import type { TokenCount } from '../types/game';

interface SurfaceProps {
  geom: BoardGeometry;
  boardId: number;
  tokensPerPlayer: TokenCount;
  occupiedMask: number;
}

const STAR = 'M0 -16 4.6 -5.4 16 -4 7.5 3.8 10 15 0 9 -10 15 -7.5 3.8 -16 -4 -4.6 -5.4Z';
const PAWN = 'M-7 -4a11 11 0 1 1 14 0C7 2 10 7 15 11Q18 13 18 17Q18 21 0 21T-18 17Q-18 13 -15 11C-10 7 -7 2 -7 -4Z';

function EmptyCrown() {
  return (
    <path d="M-62 -35 -29 -11 0 -51 29 -11 62 -35 49 27H-49ZM-46 47H46"
      fill="none" stroke="#475c77" strokeWidth="11" strokeLinejoin="round" strokeLinecap="round" />
  );
}

// Every arm uses the same inset, including tiles rotated by 45° or 60°.
function Tile({ tile, lane = false, vacant }: { tile: TileGeom; lane?: boolean; vacant?: boolean }) {
  const [a, b, c] = tile.polygon;
  const w = Math.hypot(b.x - a.x, b.y - a.y);
  const h = Math.hypot(c.x - b.x, c.y - b.y);
  const angle = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
  const color = vacant || tile.ownerColorIndex === undefined ? null : getSeatColor(tile.ownerColorIndex);
  const painted = color && (lane || tile.isStart);
  return (
    <g transform={`translate(${tile.center.x} ${tile.center.y})`}>
      <rect transform={`rotate(${angle})`} x={-w / 2 + 1.4} y={-h / 2 + 1.4}
        width={w - 2.8} height={h - 2.8} rx="7"
        fill={painted ? color.primary : '#e8ecf3'}
        stroke={painted ? color.light : '#fff'} strokeWidth="1.1" />
      {(tile.isStar || tile.isStart) && (
        <path d={STAR} fill={painted ? '#fff' : '#697995'} strokeLinejoin="round"
          stroke={painted ? color.dark : '#697995'} strokeWidth="1.7" />
      )}
      {tile.isHomeEntry && color && (
        <path transform={`rotate(${tile.entryAngleDeg})`} d="M-12 0H12M2 -10 12 0 2 10"
          fill="none" stroke={color.dark} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      )}
    </g>
  );
}

// The surface stays still during turns. Only pawns, the countdown and the
// center die need to change when a room update arrives.
export const BoardSurface = memo(function BoardSurface({ geom, boardId, tokensPerPlayer, occupiedMask }: SurfaceProps) {
  const seated = (seat: number) => Boolean(occupiedMask & (1 << seat));
  const square = geom.isClassicSquare;
  const outline = geom.armOutlinePolygons.flatMap(arm => [arm[1], arm[2]]);
  const socketR = geom.yardTokenRadius * 1.2;
  const emptyYards = geom.seatsPerBoard === 2 ? [{ x: 180, y: 180 }, { x: 720, y: 720 }] : [];
  if (square) {
    for (const yard of geom.yards) {
      if (!seated(yard.seatIndex)) emptyYards.push(yard.center);
    }
  }
  return (
    <>
      <defs>
        <linearGradient id={`well-${boardId}`} x2="0" y2="1">
          <stop stopColor="#080e1a" />
          <stop offset="1" stopColor="#202d42" />
        </linearGradient>
        <radialGradient id={`hub-${boardId}`}>
          <stop offset=".38" stopColor="#0b162d" stopOpacity=".55" />
          <stop offset=".7" stopColor="#142341" stopOpacity=".19" />
          <stop offset="1" stopColor="#263957" stopOpacity=".02" />
        </radialGradient>
        {geom.yards.map(({ colorIndex }) => {
          const col = getSeatColor(colorIndex);
          const id = `${boardId}-${colorIndex}`;
          return (
            <g key={id}>
              <linearGradient id={`paint-${id}`} x1="0.15" x2="0.55" y2="1">
                <stop stopColor={col.light} />
                <stop offset=".32" stopColor={col.primary} />
                <stop offset="1" stopColor={col.dark} />
              </linearGradient>
              <linearGradient id={`piece-${id}`}>
                <stop stopColor={col.dark} />
                <stop offset=".34" stopColor={col.light} />
                <stop offset=".6" stopColor={col.primary} />
                <stop offset="1" stopColor={col.dark} />
              </linearGradient>
              <radialGradient id={`head-${id}`} cx=".34" cy=".24" r=".77">
                <stop stopColor={col.light} />
                <stop offset=".52" stopColor={col.primary} />
                <stop offset="1" stopColor={col.dark} />
              </radialGradient>
              <g id={`pawn-${id}`} strokeLinejoin="round">
                <path d={PAWN} stroke="#122038" strokeWidth="6.8" />
                <path d={PAWN} stroke="#fff" strokeWidth="3.3" fill={`url(#piece-${id})`} />
                <circle cy="-12.5" r="10.9" fill={`url(#head-${id})`} />
                <ellipse cx="-3" cy="-17" rx="3.5" ry="2.3" fill="white" opacity=".8" />
                <path d="M-15 13Q0 17 15 13" fill="none" stroke={col.dark} strokeWidth="2" />
              </g>
            </g>
          );
        })}
      </defs>
      {square ? (
        <rect width="900" height="900" rx="36" fill="#475468" stroke="#65738a" strokeWidth="6" />
      ) : (
        <polygon points={polygonToPointsAttr(outline)} fill="#475468" stroke="#65738a" strokeWidth="7" strokeLinejoin="round" />
      )}

      {emptyYards.map(({ x, y }) => (
        <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}>
          <rect x="-177" y="-177" width="354" height="354" rx="31" fill="#273447" />
          <EmptyCrown />
        </g>
      ))}
      {geom.yards.map(yard => {
        const { center, colorIndex, slots } = yard;
        const occupied = seated(yard.seatIndex);
        if (square && !occupied) return null;
        const paint = occupied ? `url(#paint-${boardId}-${colorIndex})` : '#273447';
        return (
          <g key={yard.seatIndex}>
            {square ? (
              <g transform={`translate(${center.x} ${center.y})`}>
                <rect x="-177" y="-177" width="354" height="354" rx="31" fill={paint} />
                <rect x="-130" y="-130" width="260" height="260" rx="51" fill="#101e36" fillOpacity=".19"
                  stroke="white" strokeOpacity=".32" strokeWidth="3" />
              </g>
            ) : (
              <polygon points={polygonToPointsAttr(yard.polygon)} fill={paint}
                stroke="#475468" strokeWidth="3" strokeLinejoin="round" />
            )}
            {!occupied && (
              <g transform={`translate(${center.x} ${center.y}) scale(.54)`}>
                <EmptyCrown />
              </g>
            )}
            {occupied && slots.slice(0, tokensPerPlayer).map(({ x, y }, i) => (
              <g key={i} transform={`translate(${x} ${y})`}>
                <circle r={socketR} cy="2" fill="white" opacity=".33" />
                <circle r={socketR} fill="#0b1729" fillOpacity=".47" />
                <circle r={socketR - 3} cy="1" fill={getSeatColor(colorIndex).dark} opacity=".55" />
              </g>
            ))}
          </g>
        );
      })}
      {geom.trackTiles.map(tile => (
        <Tile key={tile.index} tile={tile}
          vacant={tile.ownerSeatIndex !== undefined && !seated(tile.ownerSeatIndex)} />
      ))}
      {geom.homeLanes.map((lane, seat) =>
        seated(seat) && lane.map(tile => <Tile key={`lane-${seat}-${tile.index}`} tile={tile} lane />)
      )}
      <polygon points={polygonToPointsAttr(geom.centerPolygon)} fill="#263146" />
      {geom.homeTriangles.map(tri => seated(tri.seatIndex) && (
        <polygon key={tri.seatIndex} points={polygonToPointsAttr(tri.polygon)}
          fill={getSeatColor(tri.colorIndex).primary} fillOpacity={square ? 1 : 0.9}
          stroke="#3a485c" strokeWidth="2.6" strokeLinejoin="round" />
      ))}
      <polygon points={polygonToPointsAttr(geom.centerPolygon)} fill={`url(#hub-${boardId})`} />
    </>
  );
});
