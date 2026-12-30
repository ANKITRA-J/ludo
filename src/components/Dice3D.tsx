import { useEffect, useRef, useState } from 'react';
import { sfx } from '../audio/sfx';

interface Dice3DProps {
  value: number | null;
  rollSeq: number;
  accentColor: string;
  canRoll: boolean;
  onRoll: () => void;
  cubeSizeCss: string;
  halfSizeCss: string;
  statusLabel?: string;
}

const FACE_ROTATIONS: Record<number, [number, number]> = {
  1: [0, 0],
  2: [-90, 0],
  3: [0, -90],
  4: [0, 90],
  5: [90, 0],
  6: [0, 180],
};

const PIP_MAP: Record<number, Array<[number, number]>> = {
  1: [[50, 50]],
  2: [[26, 26], [74, 74]],
  3: [[25, 25], [50, 50], [75, 75]],
  4: [[26, 26], [74, 26], [26, 74], [74, 74]],
  5: [[26, 26], [74, 26], [50, 50], [26, 74], [74, 74]],
  6: [[26, 22], [74, 22], [26, 50], [74, 50], [26, 78], [74, 78]],
};

function DiceFaceSvg({ face }: { face: number }) {
  const pips = PIP_MAP[face];
  const isOne = face === 1;
  const pipColor = isOne ? '#DC2626' : '#141518';
  const r = isOne ? 13.5 : 9.6;

  return (
    <svg viewBox="0 0 100 100" className="w-full h-full p-[9%]">
      {pips.map(([cx, cy], idx) => (
        <g key={idx}>
          {/* Lower inner rim highlight showing carved dimple */}
          <circle cx={cx} cy={cy + 2.2} r={r + 0.5} fill="rgba(255,255,255,0.86)" />
          <circle cx={cx} cy={cy} r={r} fill={pipColor} />
          {/* Inner glossy concavity */}
          <circle cx={cx} cy={cy - 1.2} r={r * 0.68} fill="rgba(0,0,0,0.16)" />
          <circle cx={cx - r * 0.25} cy={cy - r * 0.28} r={r * 0.24} fill="rgba(255,255,255,0.34)" />
        </g>
      ))}
    </svg>
  );
}

// Compute physical multi-bounce gravity height curve on t ∈ [0, 1]
function bounceHeight(t: number): { h: number; bounceIdx: number } {
  // 3 natural damped arcs: [0..0.46] high throw, [0.46..0.72] hop 1, [0.72..0.90] hop 2, [0.90..1] micro settle
  if (t < 0.46) {
    const u = t / 0.46;
    return { h: 4 * u * (1 - u) * 1.0, bounceIdx: 0 };
  }
  if (t < 0.72) {
    const u = (t - 0.46) / 0.26;
    return { h: 4 * u * (1 - u) * 0.42, bounceIdx: 1 };
  }
  if (t < 0.90) {
    const u = (t - 0.72) / 0.18;
    return { h: 4 * u * (1 - u) * 0.16, bounceIdx: 2 };
  }
  const u = (t - 0.90) / 0.10;
  return { h: 4 * u * (1 - u) * 0.04, bounceIdx: 3 };
}

/**
 * Physics-Driven rAF 6-Faced 3D Ceramic Die
 * - Outer static perspective container avoids CSS preserve-3d flattening bugs across Safari/Chrome!
 * - True gravity multi-bounce trajectory + dynamic contact shadow + randomized spin axis & direction
 * - Fires wood-clack bounce SFX at exact physical touchdowns
 */
export function Dice3D({
  value,
  rollSeq,
  accentColor,
  canRoll,
  onRoll,
  cubeSizeCss,
  halfSizeCss,
  statusLabel,
}: Dice3DProps) {
  const [throwing, setThrowing] = useState(false);
  const lastFaceRef = useRef<number>(value ?? 6);
  if (value !== null) {
    lastFaceRef.current = value;
  }
  const face = lastFaceRef.current;

  const throwWrapRef = useRef<HTMLDivElement | null>(null);
  const cubeRef = useRef<HTMLDivElement | null>(null);
  const shadowRef = useRef<HTMLDivElement | null>(null);
  const curRotRef = useRef<[number, number, number]>([
    FACE_ROTATIONS[face][0],
    FACE_ROTATIONS[face][1],
    0,
  ]);
  const lastSeqRef = useRef(rollSeq);
  const rafRef = useRef<number | null>(null);

  // Sync resting face transform when idle
  useEffect(() => {
    if (throwing || !cubeRef.current || !throwWrapRef.current || !shadowRef.current) return;
    const [rx, ry] = FACE_ROTATIONS[face] ?? FACE_ROTATIONS[6];
    curRotRef.current = [rx, ry, 0];
    const liftY = statusLabel ? '-6%' : '0%';
    throwWrapRef.current.style.transform = `translate3d(0, ${liftY}, 0) scale(1)`;
    cubeRef.current.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(0deg)`;
    shadowRef.current.style.transform = `translate3d(0, calc(${cubeSizeCss} * 0.36), 0) scale(1)`;
    shadowRef.current.style.opacity = '0.58';
    shadowRef.current.style.filter = 'blur(3.5px)';
  }, [face, throwing, statusLabel, cubeSizeCss]);

  // Launch silky 60/120fps rAF 3D physics roll whenever rollSeq increments
  useEffect(() => {
    if (rollSeq === 0 || rollSeq === lastSeqRef.current) return;
    lastSeqRef.current = rollSeq;

    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);

    setThrowing(true);
    sfx.playDiceRattle();

    const startTime = performance.now();
    const duration = 820;

    const [sx, sy, sz] = curRotRef.current;
    const [tx, ty] = FACE_ROTATIONS[face] ?? FACE_ROTATIONS[6];

    // Randomize spin direction & multi-revolution count per roll so every throw feels organic!
    const dirX = Math.random() > 0.5 ? 1 : -1;
    const dirY = Math.random() > 0.5 ? 1 : -1;
    const dirZ = Math.random() > 0.5 ? 1 : -1;
    const revsX = (2 + Math.floor(Math.random() * 2)) * 360 * dirX;
    const revsY = (2 + Math.floor(Math.random() * 2)) * 360 * dirY;
    const revsZ = (1 + Math.floor(Math.random() * 2)) * 360 * dirZ;
    const driftX = (Math.random() - 0.5) * 20;
    const peakLiftPx = 30;

    const goalX = tx + revsX;
    const goalY = ty + revsY;
    const goalZ = revsZ;

    let playedB1 = false;
    let playedB2 = false;
    let playedB3 = false;

    const step = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);

      // Physical gravity bounce height
      const { h } = bounceHeight(t);
      const liftY = -h * peakLiftPx;
      const lateralX = Math.sin(t * Math.PI) * (1 - t) * driftX;
      // Scale expands as cube flies closer to overhead camera!
      const scale = 1 + h * 0.3;

      // Play wood clack bounces synced to the exact millisecond h hits 0
      if (!playedB1 && t >= 0.455) {
        playedB1 = true;
        sfx.playDiceBounce(1.0);
      } else if (!playedB2 && t >= 0.715) {
        playedB2 = true;
        sfx.playDiceBounce(0.56);
      } else if (!playedB3 && t >= 0.895) {
        playedB3 = true;
        sfx.playDiceBounce(0.28);
      }

      // Smooth damped rotation easing (fast energetic spin settling softly onto winning face)
      const inv = 1 - t;
      const spinEase = 1 - Math.pow(inv, 3.6);
      // Subtle micro-overshoot settle wobble right at the end
      const wobble = t > 0.78 ? Math.sin(((t - 0.78) / 0.22) * Math.PI * 2) * (1 - t) * 14 : 0;

      const rx = sx + (goalX - sx) * spinEase + wobble * dirX;
      const ry = sy + (goalY - sy) * spinEase - wobble * 0.6 * dirY;
      const rz = sz + (goalZ - sz) * spinEase + wobble * 0.4;

      if (throwWrapRef.current) {
        throwWrapRef.current.style.transform = `translate3d(${lateralX.toFixed(2)}px, ${liftY.toFixed(2)}px, 0) scale(${scale.toFixed(3)})`;
      }
      if (cubeRef.current) {
        cubeRef.current.style.transform = `rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) rotateZ(${rz.toFixed(2)}deg)`;
      }
      if (shadowRef.current) {
        const sScale = 1 + h * 0.42;
        const sOpacity = Math.max(0.18, 0.58 - h * 0.38);
        const sBlur = 3 + h * 7;
        shadowRef.current.style.transform = `translate3d(${(lateralX * 0.85).toFixed(2)}px, calc(${cubeSizeCss} * 0.36), 0) scale(${sScale.toFixed(3)})`;
        shadowRef.current.style.opacity = sOpacity.toFixed(3);
        shadowRef.current.style.filter = `blur(${sBlur.toFixed(1)}px)`;
      }

      if (t < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        rafRef.current = null;
        curRotRef.current = [tx, ty, 0];
        setThrowing(false);
      }
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [rollSeq, face, cubeSizeCss]);

  const [initRx, initRy] = FACE_ROTATIONS[face] ?? FACE_ROTATIONS[6];

  return (
    <button
      type="button"
      onClick={() => {
        if (canRoll && !throwing) onRoll();
      }}
      disabled={!canRoll}
      aria-label={canRoll ? 'Roll dice' : `Dice shows ${value ?? face}`}
      className={`group relative w-full h-full flex flex-col items-center justify-center rounded-full focus:outline-none select-none ${
        canRoll ? 'cursor-pointer' : 'cursor-default'
      }`}
    >
      {/* Dynamic soft contact shadow grounded inside the obsidian arena well */}
      <div
        ref={shadowRef}
        className="absolute rounded-full bg-black pointer-events-none"
        style={{
          width: `calc(${cubeSizeCss} * 1.06)`,
          height: `calc(${cubeSizeCss} * 0.44)`,
          transform: `translate3d(0, calc(${cubeSizeCss} * 0.36), 0) scale(1)`,
          opacity: 0.58,
          filter: 'blur(3.5px)',
          willChange: 'transform, opacity',
        }}
      />

      {/* Static outer perspective frame (prevents Chrome/Safari 3D flattening!) */}
      <div className="dice-scene flex items-center justify-center">
        <div
          ref={throwWrapRef}
          className={`flex items-center justify-center transition-transform duration-150 ${
            canRoll && !throwing ? 'group-hover:scale-[1.09] group-active:scale-95' : ''
          }`}
          style={{
            willChange: 'transform',
            transform: statusLabel ? 'translate3d(0, -6%, 0) scale(1)' : 'translate3d(0, 0, 0) scale(1)',
          }}
        >
          <div
            ref={cubeRef}
            className="dice-cube-live"
            style={
              {
                width: cubeSizeCss,
                height: cubeSizeCss,
                '--d': halfSizeCss,
                transform: `rotateX(${initRx}deg) rotateY(${initRy}deg) rotateZ(0deg)`,
              } as React.CSSProperties
            }
          >
            <div className="dice-core" />
            <div className="dice-face dice-face-1"><DiceFaceSvg face={1} /></div>
            <div className="dice-face dice-face-2"><DiceFaceSvg face={2} /></div>
            <div className="dice-face dice-face-3"><DiceFaceSvg face={3} /></div>
            <div className="dice-face dice-face-4"><DiceFaceSvg face={4} /></div>
            <div className="dice-face dice-face-5"><DiceFaceSvg face={5} /></div>
            <div className="dice-face dice-face-6"><DiceFaceSvg face={6} /></div>
          </div>
        </div>
      </div>

      {/* Tiny crisp turn cue tucked neatly below the die along the arena lower rim */}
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
