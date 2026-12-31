import assert from 'node:assert/strict';
import test from 'node:test';
import { getBoardGeometry } from '../src/game/boardGeometry.ts';
import { layoutTokens } from '../src/game/tokenLayout.ts';

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function checkSlot(point, polygon, radius) {
  // A circle inside a convex polygon lies on the same side of every edge
  // and its center is at least one radius away from each edge.
  let sign;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const offset = ((b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x)) / distance(a, b);
    sign ??= Math.sign(offset);
    assert.ok(sign * offset >= radius, 'piece crosses the edge of its home');
  }
}

for (const count of [2, 4, 6, 8]) {
  test(`${count} seats: all tiles, base sockets and finished pawns fit the board`, () => {
    const geom = getBoardGeometry(count);
    for (const cell of [...geom.trackTiles, ...geom.homeLanes.flat(), ...geom.yards]) {
      for (const { x, y } of cell.polygon) {
        assert.ok(Math.abs(x - geom.center.x) < geom.viewportRadius);
        assert.ok(Math.abs(y - geom.center.y) < geom.viewportRadius);
      }
    }

    for (const progress of [-1, geom.winProgress]) {
      const seats = geom.yards.map(({ seatIndex }) => ({ seatIndex, tokens: Array(4).fill(progress) }));
      const tokens = layoutTokens({ seats }, geom);
      for (const token of tokens) {
        const zone = progress < 0 ? geom.yards : geom.homeTriangles;
        const radius = progress < 0 ? geom.yardTokenRadius * 1.2 : geom.tokenRadius * token.scale;
        checkSlot(token, zone[token.seatIndex].polygon, radius);
        assert.ok(distance(token, geom.center) > geom.arenaRadius + 9 + radius, 'die covers a piece');
        for (const other of tokens) {
          if (other !== token) assert.ok(distance(token, other) >= radius * 2, 'slots overlap');
        }
      }
    }
  });
}
