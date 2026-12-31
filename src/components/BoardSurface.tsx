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

// These SVG layers enclose the dynamic yards. Room snapshots, turn timers
// and chat updates never change the tiles or paint definitions.
export const BoardBase = memo(function BoardBase({ geom, boardId }: SurfaceProps) {
  const vb = geom.viewBoxSize;
  return (
    <>
      <defs>
        {/* Deep velvet matte charcoal-slate base */}
        <radialGradient id={`porcelain-${boardId}`} cx="48%" cy="40%" r="70%">
          <stop offset="0%" stopColor="#172038" />
          <stop offset="65%" stopColor="#10182e" />
          <stop offset="100%" stopColor="#080c18" />
        </radialGradient>

        {/* Satin brushed-obsidian center dice arena well */}
        <radialGradient id={`arena-well-${boardId}`} cx="38%" cy="32%" r="72%">
          <stop offset="0%" stopColor="#222f52" />
          <stop offset="62%" stopColor="#0c1023" />
          <stop offset="100%" stopColor="#050912" />
        </radialGradient>

        {/* Cool metallic rim */}
        <linearGradient id={`rim-${boardId}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#7586b6" />
          <stop offset="48%" stopColor="#283758" />
          <stop offset="100%" stopColor="#111a30" />
        </linearGradient>

        {/* Sculpted dark slate raised cushion tile */}
        <linearGradient id={`tile-bevel-${boardId}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#273250" />
          <stop offset="100%" stopColor="#151e36" />
        </linearGradient>

        {/* Safe squares */}
        <linearGradient id={`tile-star-${boardId}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#3c3547" />
          <stop offset="100%" stopColor="#221f35" />
        </linearGradient>

        {geom.yards.map((y) => {
          const col = getSeatColor(y.colorIndex);
          return (
            <g key={`defs-${y.seatIndex}`}>
              <linearGradient id={`start-tile-${boardId}-${y.seatIndex}`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor={col.light} />
                <stop offset="55%" stopColor={col.primary} />
                <stop offset="100%" stopColor={col.dark} />
              </linearGradient>
              <linearGradient id={`enamel-${boardId}-${y.seatIndex}`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor={col.primary} stopOpacity="0.86" />
                <stop offset="42%" stopColor={col.dark} stopOpacity="0.90" />
                <stop offset="100%" stopColor={col.dark} stopOpacity="0.22" />
              </linearGradient>
              <radialGradient id={`halo-${boardId}-${y.seatIndex}`}>
                <stop offset="54%" stopColor={col.primary} />
                <stop offset="100%" stopColor={col.primary} stopOpacity="0" />
              </radialGradient>
              <radialGradient id={`pawn-dome-${boardId}-${y.seatIndex}`} cx="34%" cy="26%" r="72%">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.96" />
                <stop offset="20%" stopColor={col.light} />
                <stop offset="68%" stopColor={col.primary} />
                <stop offset="100%" stopColor={col.dark} />
              </radialGradient>
              <radialGradient id={`well-nest-${boardId}-${y.seatIndex}`} cx="50%" cy="62%" r="62%">
                <stop offset="0%" stopColor="#0c172f" />
                <stop offset="72%" stopColor="#080b15" />
                <stop offset="100%" stopColor={col.primary} stopOpacity="0.42" />
              </radialGradient>
            </g>
          );
        })}
      </defs>

      {/* Matte dark slate base */}
      <rect x="0" y="0" width={vb} height={vb} fill={`url(#porcelain-${boardId})`} />

      {/* Radial board rim */}
      {!geom.isClassicSquare && geom.outerRimRadius && (
        <g>
          <circle
            cx={geom.center.x}
            cy={geom.center.y}
            r={geom.outerRimRadius + 5}
            fill="#14161c"
            stroke={`url(#rim-${boardId})`}
            strokeWidth="4.5"
          />
          <circle
            cx={geom.center.x}
            cy={geom.center.y}
            r={geom.outerRimRadius + 1.5}
            fill="none"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth="1.2"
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
              <rect x={u.x} y={u.y} width={360} height={360} fill="#090e20" />
              <rect
                x={u.x + 48}
                y={u.y + 48}
                width={264}
                height={264}
                rx={34}
                fill="#0d152a"
                stroke="rgba(255,255,255,0.06)"
                strokeWidth="2"
              />
            </g>
          ))}
          <polygon points="360,360 360,540 450,450" fill="#22252d" stroke="rgba(255,255,255,0.09)" strokeWidth="2.5" />
          <polygon points="540,360 540,540 450,450" fill="#22252d" stroke="rgba(255,255,255,0.09)" strokeWidth="2.5" />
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
              stroke={isActiveStart ? 'rgba(255,255,255,0.52)' : 'rgba(159, 191, 255, 0.22)'}
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            {isActiveStart && (
              <path
                d={makeStarPath(tile.center.x, tile.center.y, 16, 7.2, 5)}
                fill="#0a1125"
                stroke="rgba(255,255,255,0.92)"
                strokeWidth="1.5"
              />
            )}
            {tile.isStar && !isActiveStart && (
              <path
                d={makeStarPath(tile.center.x, tile.center.y, 15.5, 6.8, 5)}
                fill={tile.isStart ? '#94a3b8' : '#ffe475'}
                opacity={tile.isStart ? '0.45' : '0.88'}
                stroke={tile.isStart ? '#475569' : '#ffcd37'}
                strokeWidth="1.1"
              />
            )}
            {tile.isHomeEntry && tile.ownerSeatIndex !== undefined && ownerColor && tile.entryAngleDeg !== undefined && (
              <g transform={`translate(${tile.center.x},${tile.center.y}) rotate(${tile.entryAngleDeg})`}>
                <polygon points="-10,-10 13,0 -10,10 -5,0" fill={ownerColor.light} opacity="0.95" />
              </g>
            )}
          </g>
        );
      })}

      {/* Glossy Anodized Home Lanes */}
      {geom.homeLanes.map((lane, seatIdx) =>
        lane.map((tile, step) => (
          <g key={`home-${seatIdx}-${step}`}>
            <polygon
              points={polygonToPointsAttr(tile.polygon)}
              fill={getSeatColor(tile.ownerColorIndex!).dark}
              stroke={getSeatColor(tile.ownerColorIndex!).primary}
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <polygon
              points={polygonToPointsAttr(tile.polygon)}
              fill={getSeatColor(tile.ownerColorIndex!).primary}
              opacity={0.17 + step * 0.08}
            />
          </g>
        )),
      )}

      {/* Center Polygon & Rich Enamel Crown Triangles */}
      <polygon
        points={polygonToPointsAttr(geom.centerPolygon)}
        fill="#0b132c"
        stroke="rgba(255,255,255,0.12)"
        strokeWidth="2"
      />
      {geom.homeTriangles.map((tri) => (
        <polygon
          key={`tri-${tri.seatIndex}`}
          points={polygonToPointsAttr(tri.polygon)}
          fill={`url(#enamel-${boardId}-${tri.seatIndex})`}
          stroke="rgba(255,255,255,0.26)"
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
      ))}
    </>
  );
});
