import type { SeatCapacity } from '../types/game';
import { getSeatColorIndex } from './colors';

export interface Point {
  x: number;
  y: number;
}

export interface TileGeom {
  index: number;
  center: Point;
  polygon: Point[];
  isStart?: boolean;
  isStar?: boolean;
  ownerSeatIndex?: number; // for colored start squares & home lanes
  ownerColorIndex?: number;
  isHomeEntry?: boolean;
  entryAngleDeg?: number; // arrow direction into home lane
  armIndex: number;
}

export interface YardGeom {
  seatIndex: number;
  armIndex: number;
  colorIndex: number;
  polygon: Point[]; // outer yard shape
  /** Exact seamless full-fill sector SVG path (used for 6P/8P radial boards to fill entire wedge!) */
  pathD?: string;
  innerBox?: { x: number; y: number; size: number; rx: number }; // 4P classic crisp square yard
  center: Point;
  slots: Point[]; // 4 token pedestal positions (slice for 2 tokens)
  badgePos: Point; // avatar/timer badge position
  radius: number;
}

export interface HomeTriangleGeom {
  seatIndex: number;
  armIndex: number;
  colorIndex: number;
  polygon: Point[];
  centroid: Point;
  finishSlots: Point[]; // small cluster where finished tokens rest
}

export interface BoardGeometry {
  viewBoxSize: number;
  center: Point;
  seatsPerBoard: SeatCapacity;
  arms: number; // 4 for 2P/4P, 6 for 6P, 8 for 8P
  armLength: number; // K
  totalTrack: number; // arms * (2*K + 1)
  homeLaneLength: number; // K - 1
  winProgress: number; // (totalTrack - 1) + homeLaneLength
  tokenRadius: number;
  yardTokenRadius: number;
  trackTiles: TileGeom[];
  safeIndices: Set<number>;
  homeLanes: TileGeom[][]; // indexed by seatIndex
  yards: YardGeom[]; // indexed by seatIndex
  homeTriangles: HomeTriangleGeom[]; // indexed by seatIndex
  startIndexBySeat: number[]; // indexed by seatIndex
  armOutlinePolygons: Point[][];
  centerPolygon: Point[];
  outerRimRadius?: number;
  isClassicSquare: boolean;
  innerBoardRect?: { x: number; y: number; size: number };
}

export function getArmIndexForSeat(seatsPerBoard: SeatCapacity, seatIndex: number): number {
  if (seatsPerBoard === 2) {
    // Opposite sides on the 4-arm classic board
    return seatIndex === 0 ? 0 : 2;
  }
  return seatIndex;
}

export function polygonToPointsAttr(pts: Point[]): string {
  return pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
}

function buildClassicSquareBoard(seatsPerBoard: 2 | 4): BoardGeometry {
  const viewBoxSize = 900;
  const cell = 60; // 15 * 60 = 900
  const center: Point = { x: 450, y: 450 };

  const gridCell = (gx: number, gy: number): { center: Point; polygon: Point[] } => ({
    center: { x: (gx + 0.5) * cell, y: (gy + 0.5) * cell },
    polygon: [
      { x: gx * cell, y: gy * cell },
      { x: (gx + 1) * cell, y: gy * cell },
      { x: (gx + 1) * cell, y: (gy + 1) * cell },
      { x: gx * cell, y: (gy + 1) * cell },
    ],
  });

  // Exact 52-cell clockwise outer loop matching classic Ludo King
  const trackCoords: Array<[number, number]> = [
    // Arm 0 (Bottom, going up on col 6) — start at (6,13)
    [6, 13], [6, 12], [6, 11], [6, 10], [6, 9],
    // Arm 1 (Left, going left on row 8 -> tip (0,7) -> right on row 6)
    [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8], [0, 7], [0, 6],
    [1, 6], [2, 6], [3, 6], [4, 6], [5, 6],
    // Arm 2 (Top, going up on col 6 -> tip (7,0) -> down on col 8)
    [6, 5], [6, 4], [6, 3], [6, 2], [6, 1], [6, 0], [7, 0], [8, 0],
    [8, 1], [8, 2], [8, 3], [8, 4], [8, 5],
    // Arm 3 (Right, going right on row 6 -> tip (14,7) -> left on row 8)
    [9, 6], [10, 6], [11, 6], [12, 6], [13, 6], [14, 6], [14, 7], [14, 8],
    [13, 8], [12, 8], [11, 8], [10, 8], [9, 8],
    // Arm 0 return (Bottom, going down on col 8 -> tip (7,14) -> (6,14))
    [8, 9], [8, 10], [8, 11], [8, 12], [8, 13], [8, 14], [7, 14], [6, 14],
  ];

  // Classic safe squares: 4 starts + 4 stars
  const starIndices = new Set([8, 21, 34, 47]);
  const armStartTrackIdx = [0, 13, 26, 39];
  const armEntryTrackIdx = [50, 11, 24, 37];
  const armEntryAngle = [-90, 0, 90, 180]; // pointing inward into center

  const armHomeCoords: Array<Array<[number, number]>> = [
    [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]], // Arm 0 (Bottom)
    [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],     // Arm 1 (Left)
    [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],     // Arm 2 (Top)
    [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]], // Arm 3 (Right)
  ];

  const activeSeatByArm = new Map<number, { seatIndex: number; colorIndex: number }>();
  for (let s = 0; s < seatsPerBoard; s++) {
    activeSeatByArm.set(getArmIndexForSeat(seatsPerBoard, s), {
      seatIndex: s,
      colorIndex: getSeatColorIndex(seatsPerBoard, s),
    });
  }

  const safeIndices = new Set<number>([...armStartTrackIdx, ...starIndices]);

  const trackTiles: TileGeom[] = trackCoords.map(([gx, gy], index) => {
    const g = gridCell(gx, gy);
    const startArm = armStartTrackIdx.indexOf(index);
    const entryArm = armEntryTrackIdx.indexOf(index);
    const armIndex =
      index <= 4 || index >= 44 ? 0 :
      index <= 17 ? 1 :
      index <= 30 ? 2 : 3;

    const tile: TileGeom = {
      index,
      center: g.center,
      polygon: g.polygon,
      armIndex,
      isStar: starIndices.has(index),
    };

    if (startArm !== -1) {
      tile.isStart = true;
      const seatInfo = activeSeatByArm.get(startArm);
      if (seatInfo) {
        tile.ownerSeatIndex = seatInfo.seatIndex;
        tile.ownerColorIndex = seatInfo.colorIndex;
      } else {
        // Leave unused 2P arms neutral instead of misleading colored start tiles
        tile.isStar = true;
      }
    }

    if (entryArm !== -1) {
      const seatInfo = activeSeatByArm.get(entryArm);
      if (seatInfo) {
        tile.isHomeEntry = true;
        tile.entryAngleDeg = armEntryAngle[entryArm];
        tile.ownerSeatIndex = seatInfo.seatIndex;
        tile.ownerColorIndex = seatInfo.colorIndex;
      }
    }

    return tile;
  });

  // 4 square home yards: [0..5, 9..14], [0..5, 0..5], [9..14, 0..5], [9..14, 9..14]
  const yardOrigins: Array<[number, number]> = [
    [0, 9], // Arm 0 (Bottom-Left)
    [0, 0], // Arm 1 (Top-Left)
    [9, 0], // Arm 2 (Top-Right)
    [9, 9], // Arm 3 (Bottom-Right)
  ];

  const yardBadges: Point[] = [
    { x: 180, y: 568 },
    { x: 180, y: 332 },
    { x: 720, y: 332 },
    { x: 720, y: 568 },
  ];

  const homeTrianglesByArm: Point[][] = [
    [{ x: 360, y: 540 }, { x: 540, y: 540 }, center], // Bottom
    [{ x: 360, y: 360 }, { x: 360, y: 540 }, center], // Left
    [{ x: 360, y: 360 }, { x: 540, y: 360 }, center], // Top
    [{ x: 540, y: 360 }, { x: 540, y: 540 }, center], // Right
  ];

  const finishOffsetsByArm: Point[][] = [
    [{ x: -24, y: 74 }, { x: 24, y: 74 }, { x: -42, y: 66 }, { x: 42, y: 66 }],
    [{ x: -74, y: -24 }, { x: -74, y: 24 }, { x: -66, y: -42 }, { x: -66, y: 42 }],
    [{ x: -24, y: -74 }, { x: 24, y: -74 }, { x: -42, y: -66 }, { x: 42, y: -66 }],
    [{ x: 74, y: -24 }, { x: 74, y: 24 }, { x: 66, y: -42 }, { x: 66, y: 42 }],
  ];

  const homeLanes: TileGeom[][] = [];
  const yards: YardGeom[] = [];
  const homeTriangles: HomeTriangleGeom[] = [];
  const startIndexBySeat: number[] = [];

  for (let s = 0; s < seatsPerBoard; s++) {
    const armIdx = getArmIndexForSeat(seatsPerBoard, s);
    const colorIdx = getSeatColorIndex(seatsPerBoard, s);
    startIndexBySeat.push(armStartTrackIdx[armIdx]);

    homeLanes.push(
      armHomeCoords[armIdx].map(([gx, gy], idx) => {
        const g = gridCell(gx, gy);
        return {
          index: idx,
          center: g.center,
          polygon: g.polygon,
          ownerSeatIndex: s,
          ownerColorIndex: colorIdx,
          armIndex: armIdx,
        };
      }),
    );

    const [ox, oy] = yardOrigins[armIdx];
    const x0 = ox * cell;
    const y0 = oy * cell;
    const size = 6 * cell;
    const innerPad = 56;
    const innerSize = size - innerPad * 2;
    const ix = x0 + innerPad;
    const iy = y0 + innerPad;
    const cx = x0 + size / 2;
    const cy = y0 + size / 2;
    const d = 56;

    yards.push({
      seatIndex: s,
      armIndex: armIdx,
      colorIndex: colorIdx,
      polygon: [
        { x: x0, y: y0 },
        { x: x0 + size, y: y0 },
        { x: x0 + size, y: y0 + size },
        { x: x0, y: y0 + size },
      ],
      innerBox: { x: ix, y: iy, size: innerSize, rx: 30 },
      center: { x: cx, y: cy },
      slots: [
        { x: cx - d, y: cy - d },
        { x: cx + d, y: cy - d },
        { x: cx - d, y: cy + d },
        { x: cx + d, y: cy + d },
      ],
      badgePos: yardBadges[armIdx],
      radius: innerSize / 2,
    });

    const tri = homeTrianglesByArm[armIdx];
    homeTriangles.push({
      seatIndex: s,
      armIndex: armIdx,
      colorIndex: colorIdx,
      polygon: tri,
      centroid: {
        x: (tri[0].x + tri[1].x + tri[2].x) / 3,
        y: (tri[0].y + tri[1].y + tri[2].y) / 3,
      },
      finishSlots: finishOffsetsByArm[armIdx].map((o) => ({ x: center.x + o.x, y: center.y + o.y })),
    });
  }

  return {
    viewBoxSize,
    center,
    seatsPerBoard,
    arms: 4,
    armLength: 6,
    totalTrack: 52,
    homeLaneLength: 5,
    winProgress: 56, // 0..50 main track, 51..55 home lane, 56 home
    tokenRadius: 21,
    yardTokenRadius: 23,
    trackTiles,
    safeIndices,
    homeLanes,
    yards,
    homeTriangles,
    startIndexBySeat,
    armOutlinePolygons: [],
    centerPolygon: [
      { x: 360, y: 360 },
      { x: 540, y: 360 },
      { x: 540, y: 540 },
      { x: 360, y: 540 },
    ],
    isClassicSquare: true,
    innerBoardRect: { x: 0, y: 0, size: 900 },
  };
}

function buildRadialBoard(seatsPerBoard: 6 | 8): BoardGeometry {
  const N = seatsPerBoard;
  // Tight punchy 6P (K=4 -> 54 track cells, matching classic 4P's 52-cell pace!) & spacious 8P (K=4 -> 72 cells)
  const K = 4;
  const viewBoxSize = 900;
  const center: Point = { x: 450, y: 450 };

  const R_inner = N === 6 ? 190 : 224;
  const a_inner = R_inner * Math.cos(Math.PI / N);
  const sideLen = 2 * R_inner * Math.sin(Math.PI / N);
  const tileW = sideLen / 3;
  const tileH = N === 6 ? 61 : 55;
  const halfArm = sideLen / 2;
  const rEnd = a_inner + K * tileH;
  const rCorner = Math.hypot(rEnd, halfArm);

  const armVec = (armIdx: number) => {
    const theta = Math.PI / 2 + armIdx * ((2 * Math.PI) / N);
    const u: Point = { x: Math.cos(theta), y: Math.sin(theta) };
    // Clockwise perpendicular in screen coordinates (Y down)
    const t: Point = { x: -Math.sin(theta), y: Math.cos(theta) };
    return { theta, u, t };
  };

  const makeCell = (armIdx: number, col: -1 | 0 | 1, k: number): { center: Point; polygon: Point[] } => {
    const { u, t } = armVec(armIdx);
    const r0 = a_inner + k * tileH;
    const r1 = r0 + tileH;
    const c0 = (col - 0.5) * tileW;
    const c1 = (col + 0.5) * tileW;
    const pt = (r: number, c: number): Point => ({
      x: center.x + u.x * r + t.x * c,
      y: center.y + u.y * r + t.y * c,
    });
    return {
      center: pt((r0 + r1) / 2, (c0 + c1) / 2),
      polygon: [pt(r0, c0), pt(r1, c0), pt(r1, c1), pt(r0, c1)],
    };
  };

  const trackTiles: TileGeom[] = [];
  const safeIndices = new Set<number>();
  const startIndexBySeat: number[] = [];
  const homeLanes: TileGeom[][] = [];
  const yards: YardGeom[] = [];
  const homeTriangles: HomeTriangleGeom[] = [];
  const armOutlinePolygons: Point[][] = [];
  const centerPolygon: Point[] = [];

  // Precompute center polygon vertices (apex where each adjacent pair of arms meet!)
  for (let a = 0; a < N; a++) {
    const { theta } = armVec(a);
    const cornerAngle = theta + Math.PI / N;
    centerPolygon.push({
      x: center.x + Math.cos(cornerAngle) * R_inner,
      y: center.y + Math.sin(cornerAngle) * R_inner,
    });
  }

  for (let a = 0; a < N; a++) {
    const { theta, u, t } = armVec(a);
    const nextVec = armVec((a + 1) % N);
    const colorIdx = getSeatColorIndex(seatsPerBoard, a);
    const armBase = a * (2 * K + 1);

    armOutlinePolygons.push([
      { x: center.x + u.x * a_inner - t.x * halfArm, y: center.y + u.y * a_inner - t.y * halfArm },
      { x: center.x + u.x * rEnd - t.x * halfArm, y: center.y + u.y * rEnd - t.y * halfArm },
      { x: center.x + u.x * rEnd + t.x * halfArm, y: center.y + u.y * rEnd + t.y * halfArm },
      { x: center.x + u.x * a_inner + t.x * halfArm, y: center.y + u.y * a_inner + t.y * halfArm },
    ]);

    // 1. Outgoing column (col = -1, k = 0..K-1)
    for (let k = 0; k < K; k++) {
      const idx = armBase + k;
      const g = makeCell(a, -1, k);
      const isStar = k === K - 3;
      if (isStar) safeIndices.add(idx);
      trackTiles.push({
        index: idx,
        center: g.center,
        polygon: g.polygon,
        armIndex: a,
        isStar,
      });
    }

    // 2. Tip middle cell (col = 0, k = K-1) -> home lane entry
    const entryIdx = armBase + K;
    const entryGeom = makeCell(a, 0, K - 1);
    trackTiles.push({
      index: entryIdx,
      center: entryGeom.center,
      polygon: entryGeom.polygon,
      armIndex: a,
      isHomeEntry: true,
      entryAngleDeg: (theta * 180) / Math.PI + 180,
      ownerSeatIndex: a,
      ownerColorIndex: colorIdx,
    });

    // 3. Incoming column (col = +1, k = K-1..0)
    for (let step = 0; step < K; step++) {
      const k = K - 1 - step;
      const idx = armBase + K + 1 + step;
      const g = makeCell(a, 1, k);
      const isStart = k === K - 2;
      if (isStart) {
        safeIndices.add(idx);
        startIndexBySeat[a] = idx;
      }
      trackTiles.push({
        index: idx,
        center: g.center,
        polygon: g.polygon,
        armIndex: a,
        isStart,
        ownerSeatIndex: isStart ? a : undefined,
        ownerColorIndex: isStart ? colorIdx : undefined,
      });
    }

    // Home lane cells (k = K-2..0)
    const lane: TileGeom[] = [];
    for (let step = 0; step < K - 1; step++) {
      const k = K - 2 - step;
      const g = makeCell(a, 0, k);
      lane.push({
        index: step,
        center: g.center,
        polygon: g.polygon,
        ownerSeatIndex: a,
        ownerColorIndex: colorIdx,
        armIndex: a,
      });
    }
    homeLanes.push(lane);

    // Home center triangle matching arm's inner edge to board center
    const pLeft = { x: center.x + u.x * a_inner - t.x * halfArm, y: center.y + u.y * a_inner - t.y * halfArm };
    const pRight = { x: center.x + u.x * a_inner + t.x * halfArm, y: center.y + u.y * a_inner + t.y * halfArm };
    const tri = [pLeft, pRight, center];
    const finishSlots: Point[] = [];
    for (let fi = 0; fi < 4; fi++) {
      const row = fi < 2 ? 0.8 : 0.64;
      const spread = (fi % 2 === 0 ? -1 : 1) * (N === 6 ? 21 : 18);
      finishSlots.push({
        x: center.x + u.x * (a_inner * row) + t.x * spread,
        y: center.y + u.y * (a_inner * row) + t.y * spread,
      });
    }
    homeTriangles.push({
      seatIndex: a,
      armIndex: a,
      colorIndex: colorIdx,
      polygon: tri,
      centroid: {
        x: (pLeft.x + pRight.x + center.x) / 3,
        y: (pLeft.y + pRight.y + center.y) / 3,
      },
      finishSlots,
    });

    // FULL-FILL SEAMLESS PIE-SLICE TRIANGLE WEDGE between arm a and arm a+1!
    // Apex kisses the exact centerPolygon vertex; sides run flush along both arm tracks out to the circular rim arc!
    const apex = centerPolygon[a];
    const leftOuter = {
      x: center.x + u.x * rEnd + t.x * halfArm,
      y: center.y + u.y * rEnd + t.y * halfArm,
    };
    const rightOuter = {
      x: center.x + nextVec.u.x * rEnd - nextVec.t.x * halfArm,
      y: center.y + nextVec.u.y * rEnd - nextVec.t.y * halfArm,
    };
    const wedgePathD = [
      `M ${apex.x.toFixed(2)} ${apex.y.toFixed(2)}`,
      `L ${leftOuter.x.toFixed(2)} ${leftOuter.y.toFixed(2)}`,
      `A ${rCorner.toFixed(2)} ${rCorner.toFixed(2)} 0 0 1 ${rightOuter.x.toFixed(2)} ${rightOuter.y.toFixed(2)}`,
      'Z',
    ].join(' ');

    const wedgeAngle = theta + Math.PI / N;
    const wu: Point = { x: Math.cos(wedgeAngle), y: Math.sin(wedgeAngle) };
    const wt: Point = { x: -Math.sin(wedgeAngle), y: Math.cos(wedgeAngle) };
    const rYard = N === 6 ? 336 : 362;
    const inscribedRadius = rYard * Math.sin(Math.PI / N) - halfArm;
    const safeRadius = N === 6 ? Math.max(60, inscribedRadius - 9) : Math.max(46, inscribedRadius - 6);
    const yc: Point = { x: center.x + wu.x * rYard, y: center.y + wu.y * rYard };

    // 4 token pedestal slots aligned cleanly along the wedge axes inside the dark well
    const slotOffset = N === 6 ? Math.min(28, safeRadius * 0.44) : 19;
    const slots: Point[] = [
      { x: yc.x - wu.x * slotOffset - wt.x * slotOffset, y: yc.y - wu.y * slotOffset - wt.y * slotOffset },
      { x: yc.x - wu.x * slotOffset + wt.x * slotOffset, y: yc.y - wu.y * slotOffset + wt.y * slotOffset },
      { x: yc.x + wu.x * slotOffset - wt.x * slotOffset, y: yc.y + wu.y * slotOffset - wt.y * slotOffset },
      { x: yc.x + wu.x * slotOffset + wt.x * slotOffset, y: yc.y + wu.y * slotOffset + wt.y * slotOffset },
    ];

    // Inner-throat badge sits right inside the filled colored triangle with clean margins on ALL sides!
    const badgeR = N === 6 ? 242 : 288;
    yards.push({
      seatIndex: a,
      armIndex: a,
      colorIndex: colorIdx,
      polygon: [apex, leftOuter, rightOuter],
      pathD: wedgePathD,
      center: yc,
      slots,
      badgePos: { x: center.x + wu.x * badgeR, y: center.y + wu.y * badgeR },
      radius: safeRadius,
    });
  }

  const totalTrack = N * (2 * K + 1);
  const homeLaneLength = K - 1;
  return {
    viewBoxSize,
    center,
    seatsPerBoard,
    arms: N,
    armLength: K,
    totalTrack,
    homeLaneLength,
    winProgress: totalTrack - 1 + homeLaneLength,
    tokenRadius: N === 6 ? 20 : 16.5,
    yardTokenRadius: N === 6 ? 17.5 : 12,
    trackTiles,
    safeIndices,
    homeLanes,
    yards,
    homeTriangles,
    startIndexBySeat,
    armOutlinePolygons,
    centerPolygon,
    outerRimRadius: rCorner,
    isClassicSquare: false,
  };
}

const GEOMETRY_CACHE = new Map<SeatCapacity, BoardGeometry>();

export function getBoardGeometry(seatsPerBoard: SeatCapacity): BoardGeometry {
  const existing = GEOMETRY_CACHE.get(seatsPerBoard);
  if (existing) return existing;
  const geom =
    seatsPerBoard === 2 || seatsPerBoard === 4
      ? buildClassicSquareBoard(seatsPerBoard)
      : buildRadialBoard(seatsPerBoard);
  GEOMETRY_CACHE.set(seatsPerBoard, geom);
  return geom;
}

/** Resolve exact board coordinate for a seat's token at a given progress value */
export function getTokenPoint(
  geom: BoardGeometry,
  seatIndex: number,
  tokenIndex: number,
  progress: number,
): Point {
  if (progress < 0) {
    const yard = geom.yards[seatIndex];
    return yard.slots[tokenIndex % yard.slots.length] ?? yard.center;
  }
  if (progress >= geom.winProgress) {
    const tri = geom.homeTriangles[seatIndex];
    return tri.finishSlots[tokenIndex % tri.finishSlots.length] ?? tri.centroid;
  }
  if (progress <= geom.totalTrack - 2) {
    const trackIdx = (geom.startIndexBySeat[seatIndex] + progress) % geom.totalTrack;
    return geom.trackTiles[trackIdx].center;
  }
  // Home lane: progress (totalTrack - 1) .. (winProgress - 1)
  const laneIdx = progress - (geom.totalTrack - 1);
  const tile = geom.homeLanes[seatIndex][laneIdx];
  return tile ? tile.center : geom.center;
}

/** Get global main-track index for a progress value, or null if in yard/home-lane/finished */
export function getGlobalTrackIndex(
  geom: BoardGeometry,
  seatIndex: number,
  progress: number,
): number | null {
  if (progress < 0 || progress > geom.totalTrack - 2) return null;
  return (geom.startIndexBySeat[seatIndex] + progress) % geom.totalTrack;
}
