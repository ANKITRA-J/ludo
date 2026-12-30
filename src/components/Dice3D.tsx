import { useEffect, useRef, useState } from 'react';
import { sfx } from '../audio/sfx';

interface Dice3DProps {
  value: number | null;
  rollSeq: number;
  accentColor: string;
  canRoll: boolean;
  onRoll: () => void;
  /** Exact pixel arena size (no flaky cqw / preserve-3d across Firefox/Safari!) */
  arenaPx: number;
  /** Exact pixel cube edge size */
  cubePx: number;
  statusLabel?: string;
}

type Vec3 = [number, number, number];

// Exact 3D Euler target angles bringing each face normal straight toward viewer (+Z)
const FACE_ROTATIONS: Record<number, [number, number]> = {
  1: [0, 0],
  2: [-Math.PI / 2, 0],
  3: [0, -Math.PI / 2],
  4: [0, Math.PI / 2],
  5: [Math.PI / 2, 0],
  6: [0, Math.PI],
};

const PIP_MAP: Record<number, Array<[number, number]>> = {
  1: [[0, 0]],
  2: [[-0.5, -0.5], [0.5, 0.5]],
  3: [[-0.52, -0.52], [0, 0], [0.52, 0.52]],
  4: [[-0.48, -0.48], [0.48, -0.48], [-0.48, 0.48], [0.48, 0.48]],
  5: [[-0.5, -0.5], [0.5, -0.5], [0, 0], [-0.5, 0.5], [0.5, 0.5]],
  6: [[-0.48, -0.56], [0.48, -0.56], [-0.48, 0], [0.48, 0], [-0.48, 0.56], [0.48, 0.56]],
};

interface FaceDef {
  value: number;
  normal: Vec3;
  right: Vec3;
  up: Vec3;
}

const CUBE_FACES: FaceDef[] = [
  { value: 1, normal: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] },
  { value: 6, normal: [0, 0, -1], right: [-1, 0, 0], up: [0, 1, 0] },
  { value: 3, normal: [1, 0, 0], right: [0, 0, -1], up: [0, 1, 0] },
  { value: 4, normal: [-1, 0, 0], right: [0, 0, 1], up: [0, 1, 0] },
  { value: 2, normal: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1] },
  { value: 5, normal: [0, 1, 0], right: [1, 0, 0], up: [0, 0, -1] },
];

function rotateVec(v: Vec3, rx: number, ry: number, rz: number): Vec3 {
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const y1 = v[1] * cx - v[2] * sx;
  const z1 = v[1] * sx + v[2] * cx;
  const x1 = v[0];
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const x2 = x1 * cy + z1 * sy;
  const z2 = -x1 * sy + z1 * cy;
  const y2 = y1;
  const cz = Math.cos(rz), sz = Math.sin(rz);
  return [x2 * cz - y2 * sz, x2 * sz + y2 * cz, z2];
}

function bounceHeight(t: number): number {
  if (t < 0.45) {
    const u = t / 0.45;
    return 4 * u * (1 - u) * 1.0;
  }
  if (t < 0.71) {
    const u = (t - 0.45) / 0.26;
    return 4 * u * (1 - u) * 0.42;
  }
  if (t < 0.89) {
    const u = (t - 0.71) / 0.18;
    return 4 * u * (1 - u) * 0.16;
  }
  const u = (t - 0.89) / 0.11;
  return 4 * u * (1 - u) * 0.04;
}

function drawRoundedQuad(
  ctx: CanvasRenderingContext2D,
  pts: Array<[number, number]>,
  cornerFrac = 0.2,
): void {
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const prev = pts[(i + 3) % 4];
    const curr = pts[i];
    const next = pts[(i + 1) % 4];
    const p1x = curr[0] + (prev[0] - curr[0]) * cornerFrac;
    const p1y = curr[1] + (prev[1] - curr[1]) * cornerFrac;
    const p2x = curr[0] + (next[0] - curr[0]) * cornerFrac;
    const p2y = curr[1] + (next[1] - curr[1]) * cornerFrac;
    if (i === 0) ctx.moveTo(p1x, p1y);
    else ctx.lineTo(p1x, p1y);
    ctx.quadraticCurveTo(curr[0], curr[1], p2x, p2y);
  }
  ctx.closePath();
}

function ensureCanvasBacking(canvas: HTMLCanvasElement, cssSize: number): { ctx: CanvasRenderingContext2D | null; dpr: number } {
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const targetPx = Math.max(1, Math.round(cssSize * dpr));
  // Only reallocate backing store when dimensions actually change (prevents wiping mid-frame!)
  if (canvas.width !== targetPx || canvas.height !== targetPx) {
    canvas.width = targetPx;
    canvas.height = targetPx;
  }
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  return { ctx, dpr };
}

function renderDieFrame(
  ctx: CanvasRenderingContext2D,
  size: number,
  cubeSize: number,
  rx: number,
  ry: number,
  rz: number,
  heightH: number,
  lateralX: number,
  verticalOffset: number,
): void {
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2 + verticalOffset;
  const half = cubeSize * 0.5;
  const fov = cubeSize * 4.4;
  const liftPx = heightH * (cubeSize * 0.62);
  const scaleGrow = 1 + heightH * 0.24;

  // Dynamic soft contact shadow grounded inside the obsidian arena well
  ctx.save();
  const shX = cx + lateralX * 0.85;
  const shY = cy + half * 0.92;
  const shRx = half * (1.06 + heightH * 0.34);
  const shRy = half * (0.34 + heightH * 0.1);
  const shGrad = ctx.createRadialGradient(shX, shY, 1, shX, shY, shRx);
  const shAlpha = Math.max(0.18, 0.58 - heightH * 0.32);
  shGrad.addColorStop(0, `rgba(0,0,0,${shAlpha.toFixed(3)})`);
  shGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.translate(shX, shY);
  ctx.scale(1, shRy / Math.max(1, shRx));
  ctx.beginPath();
  ctx.arc(0, 0, shRx, 0, Math.PI * 2);
  ctx.fillStyle = shGrad;
  ctx.fill();
  ctx.restore();

  const projCenterX = cx + lateralX;
  const projCenterY = cy - liftPx;
  const lightDir: Vec3 = [0.28, -0.52, 0.81];

  const visible = CUBE_FACES.map((f) => {
    const n = rotateVec(f.normal, rx, ry, rz);
    const r = rotateVec(f.right, rx, ry, rz);
    const u = rotateVec(f.up, rx, ry, rz);
    return { f, n, r, u };
  })
    .filter((item) => item.n[2] > -0.02)
    .sort((a, b) => a.n[2] - b.n[2]);

  const project = (p: Vec3): [number, number] => {
    const s = (fov / (fov - p[2])) * scaleGrow;
    return [projCenterX + p[0] * s, projCenterY + p[1] * s];
  };

  for (const { f, n, r, u } of visible) {
    const fc: Vec3 = [n[0] * half, n[1] * half, n[2] * half];
    const cornerSigns: Array<[number, number]> = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    const quad = cornerSigns.map(([sx, sy]) =>
      project([
        fc[0] + r[0] * half * sx + u[0] * half * sy,
        fc[1] + r[1] * half * sx + u[1] * half * sy,
        fc[2] + r[2] * half * sx + u[2] * half * sy,
      ]),
    );

    const dot = Math.max(0, Math.min(1, n[0] * lightDir[0] + n[1] * lightDir[1] + n[2] * lightDir[2]));
    const lum = Math.round(212 + dot * 43);
    const warmR = Math.min(255, lum);
    const warmG = Math.max(0, lum - 3);
    const warmB = Math.max(0, lum - 10);

    ctx.save();
    drawRoundedQuad(ctx, quad, 0.22);
    ctx.fillStyle = `rgb(${warmR}, ${warmG}, ${warmB})`;
    ctx.fill();
    ctx.lineWidth = Math.max(1.2, cubeSize * 0.045);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = `rgba(${Math.round(lum * 0.72)}, ${Math.round(lum * 0.68)}, ${Math.round(lum * 0.6)}, 0.58)`;
    ctx.stroke();

    const innerHighlight = ctx.createLinearGradient(quad[0][0], quad[0][1], quad[2][0], quad[2][1]);
    innerHighlight.addColorStop(0, `rgba(255,255,255,${(0.28 + dot * 0.2).toFixed(2)})`);
    innerHighlight.addColorStop(0.55, 'rgba(255,255,255,0)');
    innerHighlight.addColorStop(1, 'rgba(110,92,66,0.14)');
    ctx.fillStyle = innerHighlight;
    ctx.fill();

    const pips = PIP_MAP[f.value];
    const isOne = f.value === 1;
    const pipRadiusBase = cubeSize * (isOne ? 0.125 : 0.09);
    for (const [px, py] of pips) {
      const worldP: Vec3 = [
        fc[0] + r[0] * half * px + u[0] * half * py,
        fc[1] + r[1] * half * px + u[1] * half * py,
        fc[2] + r[2] * half * px + u[2] * half * py,
      ];
      const [sx, sy] = project(worldP);
      const depthScale = (fov / (fov - worldP[2])) * scaleGrow;
      const pr = pipRadiusBase * depthScale;

      const [rxPt, ryPt] = project([worldP[0] + r[0] * 10, worldP[1] + r[1] * 10, worldP[2] + r[2] * 10]);
      const [uxPt, uyPt] = project([worldP[0] + u[0] * 10, worldP[1] + u[1] * 10, worldP[2] + u[2] * 10]);
      const ax = (rxPt - sx) / 10;
      const ay = (ryPt - sy) / 10;
      const bx = (uxPt - sx) / 10;
      const by = (uyPt - sy) / 10;

      ctx.save();
      ctx.transform(ax, ay, bx, by, sx, sy);
      ctx.beginPath();
      ctx.arc(0, 0, pr / Math.max(0.4, depthScale), 0, Math.PI * 2);
      ctx.fillStyle = isOne ? '#DC2626' : '#18191d';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(-pr * 0.24, -pr * 0.24, pr * 0.24, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.34)';
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }
}

/**
 * Bulletproof Retina Canvas 3D Ceramic Die
 * - Uses refs for geometry/offset so the roll effect ONLY depends on [rollSeq] (eliminates cancelled-animation blank canvas bug in Firefox/Chrome!)
 * - Includes a timeout watchdog so even background/throttled tabs always settle cleanly & stay clickable
 */
export function Dice3D({
  value,
  rollSeq,
  accentColor,
  canRoll,
  onRoll,
  arenaPx,
  cubePx,
  statusLabel,
}: Dice3DProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [throwing, setThrowing] = useState(false);
  const throwingRef = useRef(false);
  const lastFaceRef = useRef<number>(value ?? 6);
  if (value !== null) {
    lastFaceRef.current = value;
  }
  const face = lastFaceRef.current;

  const canvasSize = Math.max(64, Math.round(arenaPx));
  const vertOffset = statusLabel ? -cubePx * 0.08 : 0;

  // Always keep latest dimensions & face in refs so active roll animations are NEVER canceled by label/resize re-renders!
  const dimsRef = useRef({ canvasSize, cubePx, vertOffset, face });
  dimsRef.current = { canvasSize, cubePx, vertOffset, face };

  const curRotRef = useRef<[number, number, number]>([
    FACE_ROTATIONS[face][0],
    FACE_ROTATIONS[face][1],
    0,
  ]);
  const lastSeqRef = useRef(rollSeq);
  const rafRef = useRef<number | null>(null);
  const watchdogRef = useRef<number | null>(null);
  const lastClickMsRef = useRef(0);

  // Draw resting frame whenever idle or resized
  useEffect(() => {
    if (throwingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { ctx } = ensureCanvasBacking(canvas, canvasSize);
    if (!ctx) return;
    const [tx, ty] = FACE_ROTATIONS[face] ?? FACE_ROTATIONS[6];
    curRotRef.current = [tx, ty, 0];
    renderDieFrame(ctx, canvasSize, cubePx, tx, ty, 0, 0, 0, vertOffset);
  }, [face, throwing, canvasSize, cubePx, vertOffset]);

  // Roll animation — STRICTLY depends on [rollSeq] so statusLabel/resize changes can NEVER cancel & leave canvas blank!
  useEffect(() => {
    if (rollSeq === 0 || rollSeq === lastSeqRef.current) return;
    lastSeqRef.current = rollSeq;

    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    if (watchdogRef.current !== null) window.clearTimeout(watchdogRef.current);

    throwingRef.current = true;
    setThrowing(true);
    sfx.playDiceRattle();

    const startTime = performance.now();
    const duration = 760;

    const [sx, sy, sz] = curRotRef.current;
    const targetFace = dimsRef.current.face;
    const [tx, ty] = FACE_ROTATIONS[targetFace] ?? FACE_ROTATIONS[6];
    const dirX = Math.random() > 0.5 ? 1 : -1;
    const dirY = Math.random() > 0.5 ? 1 : -1;
    const dirZ = Math.random() > 0.5 ? 1 : -1;
    const goalX = tx + (2 + Math.floor(Math.random() * 2)) * Math.PI * 2 * dirX;
    const goalY = ty + (2 + Math.floor(Math.random() * 2)) * Math.PI * 2 * dirY;
    const goalZ = (1 + Math.floor(Math.random() * 2)) * Math.PI * 2 * dirZ;
    const driftX = (Math.random() - 0.5) * (dimsRef.current.cubePx * 0.4);

    let b1 = false;
    let b2 = false;
    let b3 = false;
    let settled = false;

    const finishRoll = () => {
      if (settled) return;
      settled = true;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (watchdogRef.current !== null) {
        window.clearTimeout(watchdogRef.current);
        watchdogRef.current = null;
      }
      const d = dimsRef.current;
      const [ftx, fty] = FACE_ROTATIONS[d.face] ?? FACE_ROTATIONS[6];
      curRotRef.current = [ftx, fty, 0];
      throwingRef.current = false;
      setThrowing(false);

      const canvas = canvasRef.current;
      if (canvas) {
        const { ctx } = ensureCanvasBacking(canvas, d.canvasSize);
        if (ctx) {
          renderDieFrame(ctx, d.canvasSize, d.cubePx, ftx, fty, 0, 0, 0, d.vertOffset);
        }
      }
    };

    const step = (now: number) => {
      if (settled) return;
      const t = Math.min(1, (now - startTime) / duration);
      const d = dimsRef.current;
      const h = bounceHeight(t);
      const lateralX = Math.sin(t * Math.PI) * (1 - t) * driftX;

      if (!b1 && t >= 0.445) {
        b1 = true;
        sfx.playDiceBounce(1.0);
      } else if (!b2 && t >= 0.705) {
        b2 = true;
        sfx.playDiceBounce(0.56);
      } else if (!b3 && t >= 0.885) {
        b3 = true;
        sfx.playDiceBounce(0.28);
      }

      const inv = 1 - t;
      const ease = 1 - Math.pow(inv, 3.6);
      const wobble = t > 0.78 ? Math.sin(((t - 0.78) / 0.22) * Math.PI * 2) * (1 - t) * 0.22 : 0;

      const rx = sx + (goalX - sx) * ease + wobble * dirX;
      const ry = sy + (goalY - sy) * ease - wobble * 0.6 * dirY;
      const rz = sz + (goalZ - sz) * ease + wobble * 0.35;

      const canvas = canvasRef.current;
      if (canvas) {
        const { ctx } = ensureCanvasBacking(canvas, d.canvasSize);
        if (ctx) {
          renderDieFrame(ctx, d.canvasSize, d.cubePx, rx, ry, rz, h, lateralX, d.vertOffset);
        }
      }

      if (t < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        finishRoll();
      }
    };

    rafRef.current = requestAnimationFrame(step);
    // Watchdog guarantees settlement even if a browser tab pauses rAF mid-roll!
    watchdogRef.current = window.setTimeout(finishRoll, duration + 160);

    return () => {
      settled = true;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (watchdogRef.current !== null) {
        window.clearTimeout(watchdogRef.current);
        watchdogRef.current = null;
      }
      throwingRef.current = false;
    };
  }, [rollSeq]);

  const handleClick = () => {
    if (!canRoll) return;
    const now = Date.now();
    // Simple 450ms click debounce (never permanently locked by throwingRef!)
    if (now - lastClickMsRef.current < 450) return;
    lastClickMsRef.current = now;
    onRoll();
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={!canRoll}
      aria-label={canRoll ? 'Roll dice' : `Dice shows ${value ?? face}`}
      className={`group relative w-full h-full flex items-center justify-center rounded-full focus:outline-none select-none ${
        canRoll ? 'cursor-pointer' : 'cursor-default'
      }`}
    >
      <canvas
        ref={canvasRef}
        className={`block transition-transform duration-150 ${
          canRoll && !throwing ? 'group-hover:scale-[1.08] group-active:scale-95' : ''
        }`}
        style={{ width: `${canvasSize}px`, height: `${canvasSize}px` }}
      />

      {statusLabel && (
        <span
          className="absolute -bottom-[6%] px-2 py-[2px] rounded-full text-[9px] sm:text-[10px] font-bold tracking-[0.07em] uppercase leading-none whitespace-nowrap pointer-events-none border border-white/15"
          style={{
            backgroundColor: canRoll ? accentColor : 'rgba(22,24,30,0.94)',
            color: '#ffffff',
            boxShadow: '0 3px 10px rgba(0,0,0,0.55)',
          }}
        >
          {statusLabel}
        </span>
      )}
    </button>
  );
}
