import test from 'node:test';
import assert from 'node:assert/strict';
import { animateMove } from '../src/components/animateMove.ts';
import { getBoardGeometry } from '../src/game/boardGeometry.ts';

// Exercise the real animation clock without a browser or real delays. The
// first rAF can be stamped just before performance.now() in the layout effect.
test('early frames, interrupted captures, hidden tabs and late callbacks always release both pawns', () => {
  const geom = getBoardGeometry(4);
  const move = {
    seatIndex: 0, tokenIndex: 0, fromProgress: 2, toProgress: 5,
    captured: [{ seatIndex: 1, tokenIndex: 0, fromProgress: 44 }],
  };
  const from = [
    { key: '0:0', x: 390, y: 690, scale: 1, progress: 2 },
    { key: '1:0', x: 330, y: 510, scale: 1, progress: 44 },
  ];
  const to = [
    { key: '0:0', x: 330, y: 510, scale: 1, progress: 5 },
    { key: '1:0', x: 124, y: 124, scale: 1.1, progress: -1 },
  ];
  const attrs = new Map();
  const nodes = new Map(from.map(({ key }) => [key, {
    setAttribute(name, value) {
      assert.equal(name, 'transform');
      assert.doesNotMatch(value, /NaN|Infinity/);
      attrs.set(key, value);
    },
    removeAttribute() { attrs.delete(key); },
  }]));
  let frame, timeout, visibility;
  globalThis.window = { setTimeout(fn) { timeout = fn; return 0; } };
  globalThis.document = {
    addEventListener(_, fn) { visibility = fn; },
    removeEventListener() { visibility = null; },
    createElement() { return { style: {} }; },
  };
  globalThis.requestAnimationFrame = fn => { frame = fn; return 0; };
  globalThis.cancelAnimationFrame = () => {};
  try {
    for (const end of ['interrupt', 'hidden', 'watchdog', 'finish']) {
      const cleanup = animateMove(move, geom, from, to, nodes, { append() {} }, '#fff');
      frame(0);
      assert.equal(attrs.size, 2);
      frame(performance.now() + 400);
      assert.equal(attrs.size, 2);
      if (end === 'interrupt') {
        const handoff = cleanup();
        // The capture is confirmed but the victim is still on its way back.
        assert.equal(handoff[1].progress, -1);
        assert.ok(handoff[1].y < from[1].y && handoff[1].y > to[1].y);
      }
      if (end === 'hidden') visibility();
      if (end === 'watchdog') timeout();
      if (end === 'finish') frame(performance.now() + 2000);
      assert.equal(attrs.size, 0);
      assert.equal(visibility, null);
      frame(0);
      assert.equal(attrs.size, 0);
    }

    // A fast bonus move should begin at the last visible position. A late
    // callback from the old animation must not move or reset the new one.
    const first = animateMove({ ...move, captured: [] }, geom, from.slice(0, 1), to.slice(0, 1), nodes, {}, '#fff');
    frame(performance.now() + 120);
    const late = frame;
    const before = first();
    assert.equal(before[0].progress, 5);
    assert.ok(before[0].y > to[0].y);
    const end = { ...to[0], progress: 6, x: 270 };
    const second = animateMove(
      { ...move, captured: [], fromProgress: 5, toProgress: 6 }, geom, before, [end], nodes, {}, '#fff',
    );
    const startingTransform = attrs.get('0:0');
    assert.equal(startingTransform, `translate(${before[0].x - end.x} ${before[0].y - end.y}) scale(${before[0].scale})`);
    late(performance.now() + 2000);
    assert.equal(attrs.get('0:0'), startingTransform);
    frame(performance.now() + 1000);
    assert.deepEqual(second(), [end]);
    assert.equal(attrs.size, 0);

    // With Web Animations, the browser clock can advance even if JavaScript
    // misses frames. Capture the in-flight pose and cancel the shadows too.
    const tracks = [];
    const animate = (keyframes, { duration, delay, fill }) => {
      assert.equal(fill, 'both');
      assert.doesNotMatch(JSON.stringify(keyframes), /NaN|Infinity/);
      const track = { duration, delay, currentTime: 0, cancel() { this.cancelled = true; } };
      tracks.push(track);
      return track;
    };
    const native = new Map(from.map(({ key }) => [key, { animate, firstElementChild: { animate } }]));
    const stop = animateMove(move, geom, from, to, native, { append() {} }, '#fff');
    assert.equal(tracks.length, 4);
    const [mover, , victim] = tracks;
    assert.equal(victim.delay, mover.duration);
    mover.currentTime = mover.duration;
    victim.currentTime = victim.delay + victim.duration / 2;
    frame(performance.now() + 1000);
    assert.ok(tracks.every(track => !track.cancelled));
    const midReturn = stop();
    assert.ok(midReturn[1].y < from[1].y && midReturn[1].y > to[1].y);
    assert.equal(midReturn[1].progress, -1);
    assert.ok(tracks.every(track => track.cancelled));
    assert.equal(visibility, null);
  } finally {
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  }
});
