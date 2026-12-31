import test from 'node:test';
import assert from 'node:assert/strict';
import { getBoardGeometry, getTokenPoint } from '../src/game/boardGeometry.ts';
import { diceThrow, FACE_ROTATIONS, pawnPath } from '../src/game/motion.ts';
import { ROLL_DURATION_MS } from '../src/game/rules.ts';

const near = (a, b, tolerance = 1e-7) => assert.ok(Math.abs(a - b) < tolerance, `${a} vs ${b}`);

test('vertical hops always travel forward at 30, 60 and 120 Hz, including one-square moves', () => {
  for (const hz of [30, 60, 120]) {
    for (const direction of [-1, 1]) {
      for (let steps = 1; steps <= 6; steps++) {
        const points = Array.from({ length: steps + 1 }, (_, i) => ({ x: 390, y: 450 + 60 * i * direction }));
        const { duration, sample } = pawnPath(points, 20, false);
        let last = points[0].y;
        for (let ms = 1000 / hz; ms < duration; ms += 1000 / hz) {
          const { y, lift } = sample(ms);
          const visible = y - lift;
          assert.ok((visible - last) * direction >= 0);
          assert.ok((points.at(-1).y - visible) * direction >= 0);
          last = visible;
        }
        assert.equal(sample(duration + 500).landed, steps);
        near(sample(duration).y, points.at(-1).y);
      }
    }
  }
});

test('each path crosses its tiles with continuous velocity and settles at home on every board', () => {
  const dt = 0.001;
  for (const capacity of [2, 4, 6, 8]) {
    const geom = getBoardGeometry(capacity);
    for (let seat = 0; seat < capacity; seat++) {
      const point = p => getTokenPoint(geom, seat, 0, p);
      for (let p = -1; p < geom.winProgress; p++) {
        const steps = p < 0 ? 1 : Math.min(6, geom.winProgress - p);
        const points = Array.from({ length: steps + 1 }, (_, i) => point(p + i));
        const { duration, sample, times } = pawnPath(points, geom.tokenRadius, p < 0);
        assert.ok(duration > 0 && duration < 700);
        times.forEach((time, index) => {
          const a = sample(time - dt), b = sample(time), c = sample(time + dt);
          assert.equal(b.landed, index);
          near(b.x, points[index].x);
          near(b.y, points[index].y);
          near(b.lift, 0);
          for (const k of ['x', 'y', 'lift']) {
            near((b[k] - a[k]) / dt, (c[k] - b[k]) / dt, 0.001);
          }
          if (index && index < steps) assert.ok(Math.hypot(c.x - a.x, c.y - a.y) / (2 * dt) > 0.01);
        });
      }
    }
  }
});

test('all 36 dice transitions roll smoothly and finish exactly on the announced face', () => {
  const frames = ROLL_DURATION_MS * 60 / 1000;
  for (const start of Object.values(FACE_ROTATIONS)) {
    for (let face = 1; face <= 6; face++) {
      for (const seq of [1, 2]) {
        const sample = diceThrow(start, face, seq);
        assert.deepEqual(sample(-0.1).rotation, start);
        let last = start;
        const contacts = new Set();
        let travel = 0;
        for (let i = 0; i <= frames; i++) {
          const { rotation, height, offset, contact } = sample(i / frames);
          contacts.add(contact);
          const delta = Math.hypot(...rotation.map((angle, j) => angle - last[j]));
          assert.ok(delta < Math.PI / 8);
          assert.ok(height >= 0 && height <= 1 && Math.abs(offset) <= 0.13);
          travel += delta;
          last = rotation;
        }
        assert.deepEqual([...contacts], [0, 1, 2]);
        assert.ok(travel > 3 && travel < 7);
        const end = sample(1.1);
        near(end.height, 0);
        near(end.offset, 0);
        end.rotation.forEach((angle, i) => near(Math.cos(angle - FACE_ROTATIONS[face][i]), 1));
      }
    }
  }
});
