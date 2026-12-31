import type { Point } from './boardGeometry';

export const clampUnit = (t: number) => Math.max(0, Math.min(1, t));
export const smooth = (t: number) => t * t * (3 - 2 * t);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const DEPLOY_MS = 360;
export const RETURN_MS = 410;

// Cubic Hermite interpolation gives each shared waypoint one velocity, even
// when a diagonal takes longer than a straight. Only the two ends come to rest.
export function pawnPath(points: Point[], radius: number, deploying: boolean) {
  const steps = points.length - 1;
  const duration = deploying ? DEPLOY_MS : 84 + 94 * steps;
  const times = [0];
  const heights: number[] = [];
  for (let i = 0; i < steps; i++) {
    const a = points[i], b = points[i + 1];
    const dx = Math.abs(b.x - a.x);
    const length = Math.hypot(dx, b.y - a.y);
    const weight = Math.sqrt(length / 60) + (i === 0 ? 0.42 : 0) + (i === steps - 1 ? 0.42 : 0);
    times.push(times[i] + weight);
    // Most of the hop on vertical runs is depth, so a moving pawn never
    // appears to backtrack. Taper the height near the top edge of the board.
    const clearance = Math.max(0, Math.min(a.y, b.y) - radius * 1.14);
    heights.push(Math.min(clearance, deploying ? 46 : Math.min(9, length * 0.055 + dx * 0.09)));
  }
  const rate = duration / times[steps];
  for (let i = 1; i <= steps; i++) times[i] *= rate;
  times[steps] = duration;
  const velocity = points.map((_, i) => {
    if (i === 0 || i === steps) return { x: 0, y: 0 };
    const factor = 0.84 / (times[i + 1] - times[i - 1]);
    return {
      x: (points[i + 1].x - points[i - 1].x) * factor,
      y: (points[i + 1].y - points[i - 1].y) * factor,
    };
  });

  function sample(ms: number) {
    let i = 0;
    while (i < steps - 1 && ms >= times[i + 1]) i++;
    const span = times[i + 1] - times[i];
    const u = clampUnit((ms - times[i]) / span);
    const t = smooth(u);
    const startWeight = span * u * (1 - u) ** 2;
    const endWeight = span * u ** 2 * (u - 1);
    const arc = Math.sin(Math.PI * u) ** 2;
    const axis = (key: 'x' | 'y') => mix(points[i][key], points[i + 1][key], t)
      + velocity[i][key] * startWeight + velocity[i + 1][key] * endWeight;
    return {
      x: axis('x'), y: axis('y'), lift: heights[i] * arc, arc,
      index: i, t, landed: ms >= duration ? steps : i,
    };
  }
  return { duration, steps, times, sample };
}

export type Rotation = [number, number, number];
const halfPi = Math.PI / 2;
export const FACE_ROTATIONS: Record<number, Rotation> = {
  1: [0, 0, 0],
  2: [-halfPi, 0, 0],
  3: [0, -halfPi, 0],
  4: [0, halfPi, 0],
  5: [halfPi, 0, 0],
  6: [0, Math.PI, 0],
};

const FIRST_CONTACT = 0.62;
const SECOND_CONTACT = 0.88;

// Roll around one main axis and lean gently into the throw. The longest
// rotation is one revolution, including when two rolls show the same face.
export function diceThrow(start: Rotation, face: number, sequence: number) {
  const target = FACE_ROTATIONS[face];
  const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
  const dx = wrap(target[0] - start[0]);
  const dy = wrap(target[1] - start[1]);
  const direction = sequence % 2 ? 1 : -1;
  const around = (angle: number) => angle - (Math.sign(angle) || direction) * Math.PI * 2;
  const rollX = Math.abs(dx) > Math.abs(dy) || (Math.abs(dx) === Math.abs(dy) && direction > 0);
  const xTravel = rollX ? around(dx) : dx;
  const yTravel = rollX ? dy : around(dy);

  return (time: number) => {
    const t = clampUnit(time);
    const contact = t < FIRST_CONTACT ? 0 : t < SECOND_CONTACT ? 1 : 2;
    const u = contact === 0 ? t / FIRST_CONTACT : contact === 1
      ? (t - FIRST_CONTACT) / (SECOND_CONTACT - FIRST_CONTACT)
      : (t - SECOND_CONTACT) / (1 - SECOND_CONTACT);
    const height = 4 * u * (1 - u) * (contact === 0 ? 1 : contact === 1 ? 0.19 : 0.032);
    // Bias rotation toward the first flight, then decelerate onto the exact face.
    const turn = smooth(t) + 2.3 * t * t * (1 - t) ** 2;
    const bank = Math.sin(Math.PI * turn) * direction;
    const rotation: Rotation = [
      start[0] + xTravel * turn + (rollX ? 0 : 0.38 * bank),
      start[1] + yTravel * turn + (rollX ? 0.38 * bank : 0),
      start[2] * (1 - turn) + 0.3 * bank,
    ];
    return { rotation, height, offset: bank * 0.13, contact };
  };
}
