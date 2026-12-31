import { sfx } from '../audio/sfx.ts';
import { getTokenPoint, type BoardGeometry, type Point } from '../game/boardGeometry.ts';
import { clampUnit, mix, pawnPath, RETURN_MS, smooth } from '../game/motion.ts';
import type { TokenPosition } from '../game/tokenLayout';
import type { LastMoveInfo } from '../types/game';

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
  const restore: Array<() => void> = [];
  const piece = (seat: number, token: number, progress: number) => {
    const key = `${seat}:${token}`;
    const node = nodes.get(key);
    const start = before.find(t => t.key === key);
    const end = after.find(t => t.key === key);
    if (!node || !start || !end || start.progress !== progress) return;
    const shadow = node.firstElementChild;
    const pose = { ...end };
    current.set(key, pose);
    restore.push(() => {
      node.removeAttribute('transform');
      shadow?.removeAttribute('transform');
    });
    const place = (x: number, y: number, lift: number, scale: number) => {
      pose.x = x;
      pose.y = y - lift;
      pose.scale = scale;
      const dx = (pose.x - end.x) / end.scale;
      const dy = (pose.y - end.y) / end.scale;
      node.setAttribute('transform', `translate(${dx} ${dy}) scale(${scale / end.scale})`);
      // The contact shadow travels along the board, independently of the lift.
      shadow?.setAttribute('transform', `translate(0 ${lift / scale}) scale(${1 - Math.min(0.45, lift / 125)})`);
    };
    return { start, end, place };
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

  let frameId = 0;
  let watchdog = 0;
  let finished = false;
  let landed = 0;
  const ripple = (pt: Point) => {
    const el = document.createElement('span');
    el.className = 'pawn-ripple';
    el.style.left = `${pt.x / geom.viewBoxSize * 100}%`;
    el.style.top = `${pt.y / geom.viewBoxSize * 100}%`;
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
    for (const reset of restore) reset();
  };

  const startTime = performance.now();
  const frame = (now: number) => {
    if (finished) return;
    const elapsed = Math.max(0, now - startTime);
    for (const { start, end, place, delay } of shifting) {
      const t = smooth(clampUnit((elapsed - delay) / 140));
      place(mix(start.x, end.x, t), mix(start.y, end.y, t), 0, mix(start.scale, end.scale, t));
    }

    if (landed < path.steps) {
      const p = path.sample(elapsed);
      const fromScale = p.index === 0 ? mover.start.scale : 1;
      const toScale = p.index === path.steps - 1 ? mover.end.scale : 1;
      mover.place(p.x, p.y, p.lift, mix(fromScale, toScale, p.t) + p.arc * (deploy ? 0.13 : 0.065));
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

    if (victims.length && elapsed >= path.duration) {
      const u = clampUnit((elapsed - path.duration) / RETURN_MS);
      const t = smooth(u);
      const arc = Math.sin(Math.PI * u) ** 2;
      for (const { start, end, place } of victims) {
        const height = Math.min(60, Math.min(start.y, end.y) - geom.tokenRadius);
        place(mix(start.x, end.x, t), mix(start.y, end.y, t), arc * height,
          mix(start.scale, end.scale, t) + 0.16 * arc);
      }
      if (u === 1) sfx.playReturnToBase();
    }

    if (elapsed < duration) frameId = requestAnimationFrame(frame);
    else settle();
  };

  if (deploy) {
    sfx.playDeploy();
    ripple(mover.start);
  }
  for (const { start, place } of [mover, ...victims, ...shifting]) place(start.x, start.y, 0, start.scale);
  document.addEventListener('visibilitychange', settle);
  watchdog = window.setTimeout(settle, duration + 100);
  frameId = requestAnimationFrame(frame);
  return () => {
    if (finished) return after;
    // Sample the last painted positions before removing their offsets. The
    // next move can pick them up in the same layout pass without a snap.
    settle();
    return after.map(token => current.get(token.key) ?? token);
  };
}
