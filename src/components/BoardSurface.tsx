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

// Memoized static board layers with a calm, matte dark-slate tabletop palette.
export const BoardBase = memo(function BoardBase({ geom, boardId }: SurfaceProps) {
  const vb = geom.viewBoxSize;
  return (
    <>
      <defs>
        {/* Calm neutral matte charcoal base */}
        <radialGradient id={`porcelain-${boardId}`} cx="48%" cy="42%" r="72%">
          <stop offset="0%" stopColor="#1e2025" />
          <stop offset="68%" stopColor="#16181c" />
          <stop offset="100%" stopColor="#111316" />
        </radialGradient>

        {/* Quiet brushed-graphite center dice well */}
        <radialGradient id={`arena-well-${boardId}`} cx="40%" cy="34%" r="74%">
          <stop offset="0%" stopColor="#262930" />
          <stop offset="65%" stopColor="#15171b" />
          <stop offset="100%" stopColor="#0e1013" />
        </radialGradient>

        {/* Subtle anodized pewter rim */}
        <linearGradient id={`rim-${boardId}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#5a5e66" />
          <stop offset="50%" stopColor="#2e3138" />
          <stop offset="100%" stopColor="#1a1c20" />
        </linearGradient>

        {/* Calm matte slate track tiles */}
        <linearGradient id={`tile-bevel-${boardId}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#292c33" />
          <stop offset="100%" stopColor="#22252b" />
        </linearGradient>

        {/* Warm muted safe-star squares */}
        <linearGradient id={`tile-star-${boardId}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#32302d" />
          <stop offset="100%" stopColor="#262524" />
        </linearGradient>

        {geom.yards.map((y) => {
          const col = getSeatColor(y.colorIndex);
          return (
            <g key={`defs-${y.seatIndex}`}>
              <linearGradient id={`start-tile-${boardId}-${y.seatIndex}`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor={col.primary} />
                <stop offset="100%" stopColor={col.dark} />
              </linearGradient>
              {/* Soft tinted charcoal wedge — calm on the eyes while keeping color identity clear */}
              <linearGradient id={`enamel-${boardId}-${y.seatIndex}`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor={col.primary} stopOpacity="0.28" />
                <stop offset="58%" stopColor={col.dark} stopOpacity="0.24" />
                <stop offset="100%" stopColor={col.dark} stopOpacity="0.14" />
              </linearGradient>
              <linearGradient id={`tri-${boardId}-${y.seatIndex}`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor={col.primary} stopOpacity="0.42" />
                <stop offset="100%" stopColor={col.dark} stopOpacity="0.24" />
              </linearGradient>
              {/* Clean satin pawn dome — pops clearly against the calm board */}
              <radialGradient id={`pawn-dome-${boardId}-${y.seatIndex}`} cx="34%" cy="26%" r="72%">
                <stop offset="0%" stopColor="#f7f4f0" stopOpacity="0.92" />
                <stop offset="22%" stopColor={col.light} />
                <stop offset="72%" stopColor={col.primary} />
                <stop offset="100%" stopColor={col.dark} />
              </radialGradient>
              <radialGradient id={`well-nest-${boardId}-${y.seatIndex}`} cx="50%" cy="62%" r="64%">
                <stop offset="0%" stopColor="#17191d" />
                <stop offset="78%" stopColor="#101215" />
                <stop offset="100%" stopColor={col.primary} stopOpacity="0.24" />
              </radialGradient>
            </g>
          );
        })}
      </defs>

      {/* Matte charcoal base */}
      <rect x="0" y="0" width={vb} height={vb} fill={`url(#porcelain-${boardId})`} />

      {/* Subtle circular outer rim for radial boards */}
      {!geom.isClassicSquare && geom.outerRimRadius && (
        <g>
          <circle
            cx={geom.center.x}
            cy={geom.center.y}
            r={geom.outerRimRadius + 4.5}
            fill="#14161a"
            stroke={`url(#rim-${boardId})`}
            strokeWidth="3.5"
          />
          <circle
            cx={geom.center.x}
            cy={geom.center.y}
            r={geom.outerRimRadius + 1.2}
            fill="none"
            stroke="rgba(255,255,255,0.07)"
            strokeWidth="1"
          />
        </g>
      )}

      {/* Neutral minimalist corners for 2P 1v1 */}
      {geom.isClassicSquare && geom.seatsPerBoard === 2 && (
        <>
          {[
            { x: 0, y: 0 },
            { x: 540, y: 540 },
          ].map((u, i) => (
            <g key={`unused-${i}`}>
              <rect x={u.x} y={u.y} width={360} height={360} fill="#121418" />
              <rect
                x={u.x + 48}
                y={u.y + 48}
                width={264}
                height={264}
                rx={34}
                fill="#17191e"
                stroke="rgba(255,255,255,0.05)"
                strokeWidth="1.8"
              />
            </g>
          ))}
          <polygon points="360,360 360,540 450,450" fill="#202328" stroke="rgba(255,255,255,0.07)" strokeWidth="2" />
          <polygon points="540,360 540,540 450,450" fill="#202328" stroke="rgba(255,255,255,0.07)" strokeWidth="2" />
        </>
      )}
    </>
  );
});

export const BoardTrack = memo(function BoardTrack({ geom, boardId }: SurfaceProps) {
  return (
    <>
      {/* Track */}
      {geom.trackTiles.map((tile) => {
        const ownerColor =
          tile.ownerColorIndex !== undefined ? getSeatColor(tile.ownerColorIndex) : null;
        const isActiveStart = Boolean(tile.isStart && tile.ownerSeatIndex !== undefined && ownerColor);
        const fill = isActiveStart
          ? `url(#start-tile-${boardId}-${tile.ownerSeatIndex})`
          : tile.isStar
          ? `url(#tile-star-${boardId})`
          : `url(#tile-bevel-${boardId})`;

        return (
          <g key={`track-${tile.index}`}>
            <polygon
              points={polygonToPointsAttr(tile.polygon)}
              fill={fill}
              stroke={isActiveStart ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.085)'}
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
            {isActiveStart && (
              <path
                d={makeStarPath(tile.center.x, tile.center.y, 15.5, 7, 5)}
                fill="#14161a"
                fillOpacity="0.68"
                stroke="rgba(255,255,255,0.72)"
                strokeWidth="1.3"
              />
            )}
            {tile.isStar && !isActiveStart && (
              <path
                d={makeStarPath(tile.center.x, tile.center.y, 14.5, 6.4, 5)}
                fill={tile.isStart ? '#787e8a' : '#c8aa62'}
                opacity={tile.isStart ? '0.42' : '0.82'}
                stroke={tile.isStart ? '#4a4f59' : '#9c7e3b'}
                strokeWidth="0.9"
              />
            )}
            {tile.isHomeEntry && tile.ownerSeatIndex !== undefined && ownerColor && tile.entryAngleDeg !== undefined && (
              <g transform={`translate(${tile.center.x},${tile.center.y}) rotate(${tile.entryAngleDeg})`}>
                <polygon points="-9,-9 12,0 -9,9 -4.5,0" fill={ownerColor.light} opacity="0.88" />
              </g>
            )}
          </g>
        );
      })}

      {/* Calm tinted home lanes */}
      {geom.homeLanes.map((lane, seatIdx) =>
        lane.map((tile, step) => {
          const col = getSeatColor(tile.ownerColorIndex!);
          return (
            <g key={`home-${seatIdx}-${step}`}>
              <polygon
                points={polygonToPointsAttr(tile.polygon)}
                fill="#1b1d22"
                stroke="rgba(255,255,255,0.09)"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              <polygon
                points={polygonToPointsAttr(tile.polygon)}
                fill={col.primary}
                opacity={0.28 + step * 0.1}
                stroke={col.primary}
                strokeOpacity="0.32"
                strokeWidth="1"
                strokeLinejoin="round"
              />
            </g>
          );
        }),
      )}

      {/* Center polygon & muted crown triangles */}
      <polygon
        points={polygonToPointsAttr(geom.centerPolygon)}
        fill="#14161a"
        stroke="rgba(255,255,255,0.09)"
        strokeWidth="1.6"
      />
      {geom.homeTriangles.map((tri) => (
        <polygon
          key={`tri-${tri.seatIndex}`}
          points={polygonToPointsAttr(tri.polygon)}
          fill={`url(#tri-${boardId}-${tri.seatIndex})`}
          stroke="rgba(255,255,255,0.12)"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      ))}
    </>
  );
});
