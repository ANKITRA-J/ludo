import { sfx } from '../audio/sfx.ts';
import { getTokenPoint, type BoardGeometry, type Point } from '../game/boardGeometry.ts';
import { clampUnit, mix, pawnPath, RETURN_MS, smooth } from '../game/motion.ts';
import type { TokenPosition } from '../game/tokenLayout';
import type { LastMoveInfo } from '../types/game';

type Pose = Point & { lift: number; scale: number };

// The outer SVG group always owns the confirmed position. A temporary inner
// transform can travel, be interrupted, or be discarded on a missed update.
export function animateMove(
  move: LastMoveInfo,
  geom: BoardGeometry,
  before: TokenPosition[],
  after: TokenPosition[],
  nodes: Map<string, SVGGElement>,
  effects: HTMLDivElement,
  color: string,
) {
  const current = new Map<string, TokenPosition>();
  const animations: Animation[] = [];
  const manual: Array<(elapsed: number) => void> = [];
  const handoff: Array<() => void> = [];
  const restore: Array<() => void> = [];
  let clock: Animation | undefined;
  let clockEnd = 0;
  const piece = (seat: number, token: number, progress: number) => {
    const key = `${seat}:${token}`;
    const node = nodes.get(key);
    const start = before.find(t => t.key === key);
    const end = after.find(t => t.key === key);
    if (!node || !start || !end || start.progress !== progress) return;
    const shadow = node.firstElementChild;
    const pose = { ...end };
    current.set(key, pose);
    const play = (delay: number, duration: number, sample: (ms: number) => Pose) => {
      const relative = (p: Pose) => ({
        x: (p.x - end.x) / end.scale,
        y: (p.y - p.lift - end.y) / end.scale,
        scale: p.scale / end.scale,
        shadowY: p.lift / p.scale,
        shadowScale: 1 - Math.min(0.45, p.lift / 125),
      });
      const remember = (p: Pose) => {
        pose.x = p.x;
        pose.y = p.y - p.lift;
        pose.scale = p.scale;
      };

      // Let the browser interpolate the entire path. Network events and
      // React renders no longer have to finish before each SVG update.
      if (typeof node.animate === 'function') {
        const frames = Math.ceil(duration / 12);
        const positions = Array.from({ length: frames + 1 }, (_, i) =>
          relative(sample(duration * i / frames)));
        const options: KeyframeAnimationOptions = { duration, delay, fill: 'both' };
        const motion = node.animate(positions.map(p => ({
          transform: `translate(${p.x}px, ${p.y}px) scale(${p.scale})`,
        })), options);
        animations.push(motion);
        // The capture return outlasts the mover, and includes a delay.
        if (delay + duration > clockEnd) {
          clock = motion;
          clockEnd = delay + duration;
        }
        if (shadow) animations.push(shadow.animate(positions.map(p => ({
          transform: `translateY(${p.shadowY}px) scale(${p.shadowScale})`,
        })), options));
        handoff.push(() => remember(sample(Number(motion.currentTime ?? 0) - delay)));
      } else {
        const draw = (ms: number) => {
          const pose = sample(ms - delay);
          remember(pose);
          const p = relative(pose);
          node.setAttribute('transform', `translate(${p.x} ${p.y}) scale(${p.scale})`);
          shadow?.setAttribute('transform', `translate(0 ${p.shadowY}) scale(${p.shadowScale})`);
        };
        draw(0);
        manual.push(draw);
        restore.push(() => {
          node.removeAttribute('transform');
          shadow?.removeAttribute('transform');
        });
      }
    };
    return { start, end, play };
  };

  const mover = piece(move.seatIndex, move.tokenIndex, move.fromProgress);
  if (!mover || mover.end.progress !== move.toProgress) return;
  const victims = move.captured.flatMap(cap => {
    const victim = piece(cap.seatIndex, cap.tokenIndex, cap.fromProgress);
    return victim && victim.end.progress === -1 ? [victim] : [];
  });

  const points: Point[] = [mover.start];
  for (let p = move.fromProgress + 1; p < move.toProgress; p++) {
    points.push(getTokenPoint(geom, move.seatIndex, move.tokenIndex, p));
  }
  points.push(mover.end);
  const deploy = move.fromProgress === -1;
  const path = pawnPath(points, geom.tokenRadius, deploy);
  const duration = path.duration + (victims.length ? RETURN_MS : 0);

  // Ease neighbors out of a departing stack and make space for an arriving
  // piece only as it approaches. This also finishes an interrupted move.
  const shifting = after.flatMap(end => {
    if (current.has(end.key)) return [];
    const start = before.find(t => t.key === end.key);
    if (!start || (start.x === end.x && start.y === end.y && start.scale === end.scale)) return [];
    const neighbor = piece(end.seatIndex, end.tokenIndex, end.progress);
    if (!neighbor) return [];
    const arriving = Math.hypot(end.x - mover.end.x, end.y - mover.end.y) < 55;
    return [{ ...neighbor, delay: arriving ? Math.max(0, path.duration - 145) : 0 }];
  });

  mover.play(0, path.duration, ms => {
    const p = path.sample(ms);
    const fromScale = p.index === 0 ? mover.start.scale : 1;
    const toScale = p.index === path.steps - 1 ? mover.end.scale : 1;
    return { ...p, scale: mix(fromScale, toScale, p.t) + p.arc * (deploy ? 0.13 : 0.065) };
  });
  for (const { start, end, play, delay } of shifting) {
    play(delay, 140, ms => {
      const t = smooth(clampUnit(ms / 140));
      return { x: mix(start.x, end.x, t), y: mix(start.y, end.y, t), lift: 0, scale: mix(start.scale, end.scale, t) };
    });
  }
  for (const { start, end, play } of victims) {
    const height = Math.min(60, Math.min(start.y, end.y) - geom.tokenRadius);
    play(path.duration, RETURN_MS, ms => {
      const u = clampUnit(ms / RETURN_MS);
      const t = smooth(u);
      const arc = Math.sin(Math.PI * u) ** 2;
      return {
        x: mix(start.x, end.x, t), y: mix(start.y, end.y, t), lift: arc * height,
        scale: mix(start.scale, end.scale, t) + 0.16 * arc,
      };
    });
  }

  let frameId = 0;
  let watchdog = 0;
  let finished = false;
  let landed = 0;
  const ripple = (pt: Point) => {
    const pad = !geom.isClassicSquare && geom.outerRimRadius ? (geom.seatsPerBoard === 6 ? 438 : 458) : geom.viewBoxSize / 2;
    const min = geom.center.x - pad;
    const span = pad * 2;
    const el = document.createElement('span');
    el.className = 'pawn-ripple';
    el.style.left = `${(pt.x - min) / span * 100}%`;
    el.style.top = `${(pt.y - min) / span * 100}%`;
    el.style.color = color;
    el.onanimationend = el.onanimationcancel = () => el.remove();
    effects.append(el);
  };

  const settle = () => {
    if (finished) return;
    finished = true;
    cancelAnimationFrame(frameId);
    clearTimeout(watchdog);
    document.removeEventListener('visibilitychange', settle);
    for (const animation of animations) animation.cancel();
    for (const reset of restore) reset();
  };

  const startTime = performance.now();
  const frame = (now: number) => {
    if (finished) return;
    const elapsed = Math.max(0, Number(clock?.currentTime ?? (now - startTime)));
    for (const draw of manual) draw(elapsed);
    if (landed < path.steps) {
      const p = path.sample(elapsed);
      // Use crossed tile boundaries, never a narrow window within a frame.
      if (p.landed > landed) {
        landed = p.landed;
        const last = landed === path.steps;
        if (last && (deploy || move.reachedHome || victims.length)) ripple(mover.end);
        if (last && move.reachedHome) sfx.playHome();
        else if (last && victims.length) sfx.playCapture();
        else if (last && deploy) sfx.playDeployLanding();
        else sfx.playHop(landed - 1);
      }
    }

    if (victims.length && elapsed >= duration) sfx.playReturnToBase();
    if (elapsed < duration) frameId = requestAnimationFrame(frame);
    else settle();
  };

  if (deploy) {
    sfx.playDeploy();
    ripple(mover.start);
  }
  document.addEventListener('visibilitychange', settle);
  watchdog = window.setTimeout(settle, duration + 100);
  frameId = requestAnimationFrame(frame);
  return () => {
    if (finished) return after;
    // Sample the last painted positions before removing their offsets. The
    // next move can pick them up in the same layout pass without a snap.
    for (const sample of handoff) sample();
    settle();
    return after.map(token => current.get(token.key) ?? token);
  };
}
