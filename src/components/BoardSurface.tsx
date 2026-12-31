import { memo } from 'react';
import { polygonToPointsAttr, type BoardGeometry } from '../game/boardGeometry';
import { getSeatColor } from '../game/colors';

interface SurfaceProps {
  geom: BoardGeometry;
  boardId: number;
}

function makeStarPath(cx: number, cy: number, outerR: number, innerR: number, points = 5): string {
  const step = Math.PI / points;
  let d = '';
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = i * step - Math.PI / 2;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    d += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
  }
  return `${d}Z`;
}

// Crisp classic Ludo board surface — pure white track tiles, clean dark gridlines,
// solid painted colors, outlined white safe stars, and a clean dark center well.
export const BoardBase = memo(function BoardBase({ geom, boardId }: SurfaceProps) {
  const vb = geom.viewBoxSize;
  return (
    <>
      <defs>
        <radialGradient id={`arena-well-${boardId}`} cx="40%" cy="32%" r="74%">
          <stop offset="0%" stopColor="#262b36" />
          <stop offset="65%" stopColor="#11141a" />
          <stop offset="100%" stopColor="#090b0f" />
        </radialGradient>
      </defs>

      {/* Transparent outer area for straight-edged radial polygons; crisp white base for classic square */}
      {geom.isClassicSquare && (
        <rect x="0" y="0" width={vb} height={vb} fill="#ffffff" />
      )}

      {/* Neutral soft-grey unused corners for 2P 1v1 */}
      {geom.isClassicSquare && geom.seatsPerBoard === 2 && (
        <>
          {[
            { x: 0, y: 0 },
            { x: 540, y: 540 },
          ].map((u, i) => (
            <g key={`unused-${i}`}>
              <rect x={u.x} y={u.y} width={360} height={360} fill="#e2e8f0" stroke="#1e293b" strokeWidth="2.5" />
              <rect
                x={u.x + 50}
                y={u.y + 50}
                width={260}
                height={260}
                rx={24}
                fill="#f8fafc"
                stroke="#cbd5e1"
                strokeWidth="2"
              />
            </g>
          ))}
          <polygon points="360,360 360,540 450,450" fill="#cbd5e1" stroke="#1e293b" strokeWidth="2" />
          <polygon points="540,360 540,540 450,450" fill="#cbd5e1" stroke="#1e293b" strokeWidth="2" />
        </>
      )}
    </>
  );
});

export const BoardTrack = memo(function BoardTrack({ geom }: SurfaceProps) {
  return (
    <>
      {/* Track — crisp white tiles with solid colored start squares */}
      {geom.trackTiles.map((tile) => {
        const ownerColor =
          tile.ownerColorIndex !== undefined ? getSeatColor(tile.ownerColorIndex) : null;
        const isActiveStart = Boolean(tile.isStart && tile.ownerSeatIndex !== undefined && ownerColor);
        const fill = isActiveStart ? ownerColor!.primary : '#ffffff';

        return (
          <g key={`track-${tile.index}`}>
            <polygon
              points={polygonToPointsAttr(tile.polygon)}
              fill={fill}
              stroke="#1f2937"
              strokeWidth="1.9"
              strokeLinejoin="round"
            />
            {isActiveStart && (
              <path
                d={makeStarPath(tile.center.x, tile.center.y, 15.5, 6.8, 5)}
                fill="none"
                stroke="#ffffff"
                strokeWidth="2"
                strokeLinejoin="round"
              />
            )}
            {tile.isStar && !isActiveStart && (
              <path
                d={makeStarPath(tile.center.x, tile.center.y, 15.5, 6.8, 5)}
                fill="none"
                stroke={tile.isStart ? '#94a3b8' : '#334155'}
                strokeWidth="1.9"
                strokeLinejoin="round"
              />
            )}
            {tile.isHomeEntry && tile.ownerSeatIndex !== undefined && ownerColor && tile.entryAngleDeg !== undefined && (
              <g transform={`translate(${tile.center.x},${tile.center.y}) rotate(${tile.entryAngleDeg})`}>
                <path
                  d="M -11 0 L 10 0 M 3 -7 L 11 0 L 3 7"
                  fill="none"
                  stroke={ownerColor.primary}
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            )}
          </g>
        );
      })}

      {/* Solid bold colored home lanes */}
      {geom.homeLanes.map((lane, seatIdx) =>
        lane.map((tile, step) => {
          const col = getSeatColor(tile.ownerColorIndex!);
          return (
            <polygon
              key={`home-${seatIdx}-${step}`}
              points={polygonToPointsAttr(tile.polygon)}
              fill={col.primary}
              stroke="#1f2937"
              strokeWidth="1.9"
              strokeLinejoin="round"
            />
          );
        }),
      )}

      {/* Center polygon & solid bold crown triangles */}
      <polygon
        points={polygonToPointsAttr(geom.centerPolygon)}
        fill="#141820"
        stroke="#1f2937"
        strokeWidth="2"
      />
      {geom.homeTriangles.map((tri) => (
        <polygon
          key={`tri-${tri.seatIndex}`}
          points={polygonToPointsAttr(tri.polygon)}
          fill={getSeatColor(tri.colorIndex).primary}
          stroke="#1f2937"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
      ))}
    </>
  );
});
