import { useLayoutEffect, useRef } from 'react';
import { clampUnit, diceThrow, FACE_ROTATIONS, type Rotation } from '../game/motion';
import { ROLL_DURATION_MS } from '../game/rules';
import { sfx } from '../audio/sfx';

interface Dice3DProps {
  value: number | null;
  rollSeq: number;
  spinning: boolean;
  requesting: boolean;
  onRollSettled: () => void;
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
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

function rotationForFrame(rx: number, ry: number, rz: number) {
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  return ([x, y, z]: Vec3): Vec3 => {
    const y1 = y * cx - z * sx;
    const z1 = y * sx + z * cx;
    const x2 = x * cy + z1 * sy;
    return [x2 * cz - y1 * sz, x2 * sz + y1 * cz, -x * sy + z1 * cy];
  };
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

function ensureCanvasBacking(canvas: HTMLCanvasElement, cssSize: number) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const targetPx = Math.max(1, Math.round(cssSize * dpr));
  // Only reallocate backing store when dimensions actually change (prevents wiping mid-frame!)
  if (canvas.width !== targetPx || canvas.height !== targetPx) {
    canvas.width = targetPx;
    canvas.height = targetPx;
  }
  const ctx = canvas.getContext('2d');
  const scale = targetPx / cssSize;
  ctx?.setTransform(scale, 0, 0, scale, 0, 0);
  return ctx;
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
): void {
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;
  const half = cubeSize * 0.5;
  const fov = cubeSize * 4.4;
  const liftPx = heightH * cubeSize * 0.32;
  const scaleGrow = 1 + heightH * 0.1;

  // Dynamic soft contact shadow grounded inside the obsidian arena well
  ctx.save();
  const shX = cx + lateralX * 0.85;
  const shY = cy + half * 0.92;
  const shRx = half * (1.06 + heightH * 0.34);
  const shRy = half * (0.34 + heightH * 0.1);
  ctx.translate(shX, shY);
  ctx.scale(1, shRy / shRx);
  const shGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, shRx);
  const shAlpha = Math.max(0.18, 0.58 - heightH * 0.32);
  shGrad.addColorStop(0, `rgba(0,0,0,${shAlpha.toFixed(3)})`);
  shGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.beginPath();
  ctx.arc(0, 0, shRx, 0, Math.PI * 2);
  ctx.fillStyle = shGrad;
  ctx.fill();
  ctx.restore();

  const projCenterX = cx + lateralX;
  const projCenterY = cy - liftPx;
  const lightDir: Vec3 = [0.28, -0.52, 0.81];

  const rotate = rotationForFrame(rx, ry, rz);
  const project = (p: Vec3): [number, number] => {
    const s = (fov / (fov - p[2])) * scaleGrow;
    return [projCenterX + p[0] * s, projCenterY + p[1] * s];
  };

  const faces = [];
  for (const f of CUBE_FACES) {
    const n = rotate(f.normal);
    // A face is visible only while the camera lies in front of its plane.
    if (n[2] * fov <= half) continue;
    const r = rotate(f.right), u = rotate(f.up);
    const fc: Vec3 = [n[0] * half, n[1] * half, n[2] * half];
    const quad = CORNERS.map(([sx, sy]) =>
      project([
        fc[0] + r[0] * half * sx + u[0] * half * sy,
        fc[1] + r[1] * half * sx + u[1] * half * sy,
        fc[2] + r[2] * half * sx + u[2] * half * sy,
      ]),
    );
    faces.push({ f, n, r, u, fc, quad });
  }

  // A single rounded core fills the seams between the face bevels as the
  // cube turns. Its outline follows the same projected corners as the faces.
  if (faces.length > 1) {
    ctx.save();
    ctx.translate(projCenterX, projCenterY);
    ctx.scale(0.84, 0.84);
    ctx.translate(-projCenterX, -projCenterY);
    ctx.beginPath();
    for (const { quad } of faces) {
      ctx.moveTo(...quad[0]);
      for (let i = 1; i < 4; i++) ctx.lineTo(...quad[i]);
      ctx.closePath();
    }
    ctx.lineJoin = 'round';
    ctx.lineWidth = cubeSize * 0.21 * scaleGrow;
    ctx.fillStyle = ctx.strokeStyle = '#ccc4b8';
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  for (const { f, n, r, u, fc, quad } of faces) {
    const dot = Math.max(0, Math.min(1, n[0] * lightDir[0] + n[1] * lightDir[1] + n[2] * lightDir[2]));
    const lum = Math.round(212 + dot * 43);
    const warmR = Math.min(255, lum);
    const warmG = Math.max(0, lum - 3);
    const warmB = Math.max(0, lum - 10);

    ctx.save();
    drawRoundedQuad(ctx, quad, 0.22);
    ctx.fillStyle = `rgb(${warmR}, ${warmG}, ${warmB})`;
    ctx.fill();
    ctx.lineWidth = Math.max(1.2, cubeSize * 0.045) * clampUnit((n[2] - half / fov) * 9);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = `rgba(${Math.round(lum * 0.72)}, ${Math.round(lum * 0.68)}, ${Math.round(lum * 0.6)}, 0.58)`;
    ctx.stroke();

    const innerHighlight = ctx.createLinearGradient(quad[0][0], quad[0][1], quad[2][0], quad[2][1]);
    innerHighlight.addColorStop(0, `rgba(255,255,255,${(0.28 + dot * 0.2).toFixed(2)})`);
    innerHighlight.addColorStop(0.55, 'rgba(255,255,255,0)');
    innerHighlight.addColorStop(1, 'rgba(110,92,66,0.14)');
    ctx.fillStyle = innerHighlight;
    ctx.fill();

    // Light the lip from above, fading it in as a face turns square to the viewer.
    const front = clampUnit((n[2] - 0.84) / 0.16);
    if (front > 0) {
      ctx.save();
      ctx.clip();
      const bevel = ctx.createLinearGradient(projCenterX, projCenterY - half, projCenterX, projCenterY + half);
      bevel.addColorStop(0, 'rgba(255,255,255,0.96)');
      bevel.addColorStop(0.45, 'rgba(209,215,232,0.36)');
      bevel.addColorStop(1, 'rgba(112,93,81,0.48)');
      ctx.globalAlpha = front;
      ctx.lineWidth = cubeSize * 0.105;
      ctx.strokeStyle = bevel;
      ctx.stroke();
      ctx.restore();
    }

    const pips = PIP_MAP[f.value];
    const isOne = f.value === 1;
    const pr = cubeSize * (isOne ? 0.125 : 0.09);
    for (const [px, py] of pips) {
      const worldP: Vec3 = [
        fc[0] + r[0] * half * px + u[0] * half * py,
        fc[1] + r[1] * half * px + u[1] * half * py,
        fc[2] + r[2] * half * px + u[2] * half * py,
      ];
      const [sx, sy] = project(worldP);
      // Project the local axes at the pip, even on a nearly edge-on face.
      const depth = fov - worldP[2];
      const scale = fov * scaleGrow / depth;
      const ax = scale * r[0] + (sx - projCenterX) * r[2] / depth;
      const ay = scale * r[1] + (sy - projCenterY) * r[2] / depth;
      const bx = scale * u[0] + (sx - projCenterX) * u[2] / depth;
      const by = scale * u[1] + (sy - projCenterY) * u[2] / depth;

      ctx.save();
      ctx.transform(ax, ay, bx, by, sx, sy);
      ctx.beginPath();
      ctx.arc(0, 0, pr, 0, Math.PI * 2);
      ctx.fillStyle = isOne ? '#b94a55' : '#23252a';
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

export function Dice3D({
  value,
  rollSeq,
  spinning,
  requesting,
  onRollSettled,
  accentColor,
  canRoll,
  onRoll,
  arenaPx,
  cubePx,
  statusLabel,
}: Dice3DProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const face = value ?? 6;
  // Extra drawing room for the airborne cube, without increasing the hitbox.
  const canvasSize = Math.round(arenaPx * 1.85);
  const dimsRef = useRef({ canvasSize, cubePx, ctx: null as CanvasRenderingContext2D | null });
  const poseRef = useRef<{ rotation: Rotation; height: number; offset: number }>({
    rotation: FACE_ROTATIONS[face], height: 0, offset: 0,
  });
  const lastClickMsRef = useRef(0);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = ensureCanvasBacking(canvas, canvasSize);
    dimsRef.current = { canvasSize, cubePx, ctx };
    // Resizing clears the backing store. Paint the last pose before the next
    // frame so a viewport change can't flash a blank canvas or the result.
    if (!spinning) poseRef.current = { rotation: FACE_ROTATIONS[face], height: 0, offset: 0 };
    const { rotation, height, offset } = poseRef.current;
    if (ctx) renderDieFrame(ctx, canvasSize, cubePx, ...rotation, height, offset * cubePx);
  }, [face, spinning, canvasSize, cubePx]);

  useLayoutEffect(() => {
    if (!spinning) return;
    if (document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      onRollSettled();
      return;
    }

    const sample = diceThrow(poseRef.current.rotation, face, rollSeq);
    let frameId = 0;
    let watchdog = 0;
    let done = false;
    let contact = 0;
    const cleanup = () => {
      done = true;
      cancelAnimationFrame(frameId);
      clearTimeout(watchdog);
      document.removeEventListener('visibilitychange', settle);
    };
    const settle = () => {
      if (done) return;
      cleanup();
      onRollSettled();
    };

    sfx.playDiceRattle();
    const startTime = performance.now();
    const step = (now: number) => {
      if (done) return;
      const t = clampUnit((now - startTime) / ROLL_DURATION_MS);
      const pose = sample(t);
      if (pose.contact > contact && t < 1) {
        contact = pose.contact;
        sfx.playDiceBounce(contact === 1 ? 0.8 : 0.36);
      }
      const { ctx, canvasSize, cubePx } = dimsRef.current;
      if (ctx) {
        poseRef.current = pose;
        renderDieFrame(ctx, canvasSize, cubePx, ...pose.rotation, pose.height, pose.offset * cubePx);
      }
      if (t < 1) {
        frameId = requestAnimationFrame(step);
      } else {
        if (face === 6) sfx.playSix();
        settle();
      }
    };
    document.addEventListener('visibilitychange', settle);
    watchdog = window.setTimeout(settle, ROLL_DURATION_MS + 80);
    frameId = requestAnimationFrame(step);
    return cleanup;
  }, [rollSeq, face, spinning, onRollSettled]);

  const handleClick = () => {
    if (!canRoll) return;
    const now = Date.now();
    if (now - lastClickMsRef.current < 220) return;
    lastClickMsRef.current = now;
    onRoll();
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={!canRoll || requesting}
      aria-label={requesting ? 'Waiting for roll' : canRoll ? 'Roll dice' : spinning ? 'Rolling dice' : `Dice shows ${face}`}
      className={`relative w-full h-full flex items-center justify-center rounded-full focus:outline-none select-none ${
        canRoll && !requesting ? 'cursor-pointer' : 'cursor-default'
      }`}
    >
      <canvas
        ref={canvasRef}
        className={`absolute pointer-events-none block will-change-transform motion-safe:transition-transform duration-100 ${
          requesting ? 'motion-safe:-rotate-12 motion-safe:scale-95 motion-safe:-translate-y-[3%]' : ''
        }`}
        style={{ width: `${canvasSize}px`, height: `${canvasSize}px` }}
      />

      {statusLabel && (
        <span
          className="dice-label absolute -bottom-[6%] px-2 py-[2px] rounded-full text-[9px] sm:text-[10px] font-bold tracking-[0.07em] uppercase leading-none whitespace-nowrap pointer-events-none border border-white/15"
          style={{
            backgroundColor: canRoll ? accentColor : 'rgba(24,26,30,0.94)',
            color: canRoll ? '#121316' : '#f0f0f2',
            boxShadow: '0 3px 10px rgba(0,0,0,0.55)',
          }}
        >
          {statusLabel}
        </span>
      )}
    </button>
  );
}
