import assert from 'node:assert/strict';
import test from 'node:test';
import { getBoardGeometry, getGlobalTrackIndex } from '../src/game/boardGeometry.ts';
import {
  ROLL_DURATION_MS, advanceTurn, applyDiceRollToBoard, applyTokenMoveToBoard, applyTurnTimeoutToBoard,
  createRoomState, createSeat, getLegalTokenMoves, moveInRoom, pushBoardEvent, pushChatSystem, rollId,
} from '../src/game/rules.ts';
import { layoutTokens } from '../src/game/tokenLayout.ts';
import {
  isCurrentTurn, newerState, nextHost, rebaseDeadlines, recoveryMode, mergeUpdate, stateMessage, turnId,
} from '../src/net/sync.ts';

function room(n = 4, count = 4) {
  const config = { boardCount: 1, seatsPerBoard: n, tokensPerPlayer: count, turnTimerSec: 20, allowThreeSixesPenalty: true };
  const state = createRoomState('QTEST', 'p0', config, ['hash'], 100);
  const board = state.boards[0];
  board.seats = board.seats.map((_, i) => createSeat(i, n, count, { clientId: 'p' + i, name: 'Player ' + i, emoji: '👾' }, 100 + i));
  state.phase = board.status = 'playing';
  board.turnDeadlineMs = 20100;
  return state;
}

function checkPieces(board) {
  const geom = getBoardGeometry(board.seatsPerBoard);
  const tokens = layoutTokens(board, geom);
  const total = board.seatsPerBoard * board.tokensPerPlayer;
  assert.equal(tokens.length, total);
  assert.equal(new Set(tokens.map(t => t.key)).size, total);
  assert.equal(new Set(tokens.map(t => [t.x, t.y].join(','))).size, total);
  for (const t of tokens) {
    assert.ok(t.x > 0 && t.x < geom.viewBoxSize && t.y > 0 && t.y < geom.viewBoxSize && t.scale > 0);
    assert.equal(t.progress, board.seats[t.seatIndex].tokens[t.tokenIndex]);
  }
}

for (const capacity of [2, 4, 6, 8]) {
  test(`${capacity} seats: every square, shared safe square, home and yard`, () => {
    const geom = getBoardGeometry(capacity);
    for (const count of [2, 4]) {
      const board = room(capacity, count).boards[0];
      for (let progress = -1; progress <= geom.winProgress; progress++) {
        for (const seat of board.seats) seat.tokens.fill(progress);
        checkPieces(board);
      }
      for (const seat of board.seats) {
        const entry = getGlobalTrackIndex(geom, seat.seatIndex, geom.totalTrack - 2);
        assert.equal(geom.trackTiles[entry].ownerSeatIndex, seat.seatIndex);
        assert.ok(geom.trackTiles[entry].isHomeEntry);
        seat.tokens.fill((geom.totalTrack - geom.startIndexBySeat[seat.seatIndex]) % geom.totalTrack);
      }
      checkPieces(board);
    }
  });

  test(`${capacity} seats: simulate a complete game, including repeated rolls and captures`, () => {
    const board = room(capacity).boards[0];
    let seed = 731;
    const pick = (limit) => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return Math.floor(seed / 2 ** 32 * limit);
    };
    for (let turn = 1; board.status === 'playing' && turn <= 5000; turn++) {
      const now = turn * 2000;
      const s = board.turnSeatIndex;
      const roll = 1 + pick(6);
      applyDiceRollToBoard(board, s, roll, 20, true, now);
      if (board.noMovePassAtMs !== null) advanceTurn(board, 20, now + 860);
      else {
        const ti = board.autoPlayTokenIndex ?? board.legalMoves[pick(board.legalMoves.length)];
        const old = board.seats[s].tokens[ti];
        assert.ok(applyTokenMoveToBoard(board, s, ti, 20, now + 1300, false));
        assert.equal(board.seats[s].tokens[ti], old === -1 ? 0 : old + roll);
        assert.equal(applyTokenMoveToBoard(board, s, ti, 20, now + 1301, false), false);
        for (const c of board.lastMove.captured) assert.equal(board.seats[c.seatIndex].tokens[c.tokenIndex], -1);
      }
      checkPieces(board);
    }
    assert.equal(board.status, 'finished');
    assert.equal(new Set(board.finishOrder).size, capacity);
  });
}

test('single capture, protected pair, safe start, and exact finish', () => {
  for (const [destination, count, captures] of [[5, 1, 1], [5, 2, 0], [13, 1, 0]]) {
    const board = room().boards[0];
    board.seats[0].tokens[0] = destination - 3;
    const other = (destination + 52 - 13) % 52;
    board.seats[1].tokens.fill(other, 0, count);
    applyDiceRollToBoard(board, 0, 3, 20, true, 200);
    assert.ok(applyTokenMoveToBoard(board, 0, 0, 20, 1000, true));
    assert.equal(board.lastMove.captured.length, captures);
    assert.equal(board.seats[1].tokens[0], captures ? -1 : other);
    assert.equal(board.turnSeatIndex, captures ? 0 : 1);
    checkPieces(board);
  }
  const board = room().boards[0];
  board.seats[0].tokens = [55, 56, 54, 56];
  assert.deepEqual(getLegalTokenMoves(board, 0, 2), [2]);
});

test('turn-specific input survives chat but expires after a bonus, timeout or rematch', () => {
  const state = room();
  const b = state.boards[0];
  const intent = type => ({ type, boardId: 0, clientId: 'p0', turnId: turnId(state, b) });
  const roll = intent('ROLL_DICE');
  state.version++;
  assert.ok(isCurrentTurn(state, roll));
  applyDiceRollToBoard(b, 0, 6, 20, true, 1000);
  const move = intent('MOVE_TOKEN');
  assert.ok(isCurrentTurn(state, move));
  assert.ok(!applyTurnTimeoutToBoard(b, 20, 1111));
  assert.ok(applyTokenMoveToBoard(b, 0, 1, 20, 1500, false));
  assert.ok(!isCurrentTurn(state, roll));
  applyDiceRollToBoard(b, 0, 6, 20, true, 1800);
  assert.ok(!isCurrentTurn(state, move));
  assert.ok(applyTokenMoveToBoard(b, 0, 1, 20, 2400, false));
  applyDiceRollToBoard(b, 0, 6, 20, true, 2700);
  assert.deepEqual(b.legalMoves, []);
  assert.ok(b.noMovePassAtMs);
  advanceTurn(b, 20, 3600);
  const next = { ...intent('ROLL_DICE'), clientId: 'p1' };
  for (let i = 0; i < 4; i++) applyTurnTimeoutToBoard(b, 20, b.turnDeadlineMs);
  assert.equal(b.turnSeatIndex, 1);
  assert.ok(!isCurrentTurn(state, next));
  const rematch = room();
  rematch.matchNumber++;
  assert.ok(!isCurrentTurn(rematch, roll));
});

test('compact snapshots rebuild capped logs, reject gaps and fall back on match changes', () => {
  let state = room();
  let peer = structuredClone(state);
  let message;
  for (let i = 1; i < 125; i++) {
    const next = structuredClone(state);
    next.version++;
    const board = next.boards[0];
    board.rollSeq = i;
    board.fairnessLog.push({ rollSeq: i, rollerName: 'Player 1', value: 4, commitHash: 'f'.repeat(64) });
    board.fairnessLog = board.fairnessLog.slice(-80);
    pushBoardEvent(board, 'Moved', 'good', i);
    pushChatSystem(next, 'Move ' + i, i);
    message = stateMessage(state, next);
    assert.equal(message.kind, 'UPDATE');
    assert.equal(message.state.boards[0].fairnessLog.length, 1);
    assert.equal(mergeUpdate({ ...peer, version: peer.version - 1 }, message), null);
    peer = mergeUpdate(peer, message);
    assert.deepEqual(peer, next);
    assert.equal(mergeUpdate(peer, message), null);
    state = next;
  }
  assert.ok(JSON.stringify(message).length < JSON.stringify(state).length / 4);
  assert.equal(stateMessage(state, { ...state, version: state.version + 1, matchNumber: 2 }).kind, 'STATE');
});

test('host recovery excludes the missing host, preserves timers and rejects old snapshots', () => {
  const state = room();
  const b = state.boards[0];
  b.seats[1].connected = false;
  assert.equal(nextHost(state), 'p2');
  assert.equal(nextHost(state, id => id !== 'p2'), 'p3');
  applyDiceRollToBoard(b, 0, 6, 20, true, 500);
  const due = b.autoPlayPendingAtMs;
  rebaseDeadlines(state, 3500);
  assert.equal(b.autoPlayPendingAtMs, due - 3500);
  assert.equal(b.turnDeadlineMs, 17000);
  const migrated = { ...state, version: 2, hostEpoch: 1, hostClientId: 'p2' };
  assert.ok(newerState(state, migrated));
  assert.ok(!newerState(migrated, { ...state, version: 3 }));
  assert.ok(!newerState(migrated, { ...migrated, version: 1 }));
});

test('host election waits for stale peers, prefers a live successor and skips offline guests', () => {
  const state = room();
  state.boards[0].seats[3] = null;
  const seen = new Map([['p1', 950]]);
  const elect = (id, now, online = true) => recoveryMode(state, id, now, 1000, seen, online);
  assert.equal(elect('p2', 7900), null);
  assert.equal(elect('p2', 8900), null);
  assert.equal(elect('p2', 16999), null);
  assert.equal(elect('p2', 17000), 'provisional');
  assert.equal(elect('p2', 22000, false), null);
  seen.set('p1', 21000);
  assert.equal(elect('p2', 22000), null);
  seen.set('p2', 21000);
  assert.equal(elect('p1', 22000), 'normal');
  assert.equal(elect('p0', 22000), null);
  assert.equal(elect('unknown', 22000), null);
  assert.equal(recoveryMode(room(2), 'p1', 8200, 1000, new Map(), true), 'normal');
});

test('a provisional host yields to the live room without letting old snapshots undo a confirmed migration', () => {
  const active = room();
  active.version = 7;
  const solo = {
    ...active, version: 10, hostEpoch: 1, hostClientId: 'p2',
    provisionalHost: { previousId: active.hostClientId, previousVersion: active.version },
  };
  assert.equal(newerState(active, solo, true), false);
  assert.equal(newerState(active, solo, false), true);
  assert.equal(newerState(solo, active, true), true);
  assert.equal(newerState(solo, { ...active, version: 6 }, true), false);
  assert.equal(newerState(solo, { ...active, hostClientId: 'p3' }, true), false);
  const confirmed = { ...solo, version: 11, provisionalHost: undefined };
  assert.equal(newerState(solo, confirmed, true), true);
  assert.equal(newerState(confirmed, active, true), false);
  assert.equal(newerState({ ...solo, hostEpoch: 3 }, active), false);
});

test('players can pick a base pawn after landing and only forced moves get a deadline', () => {
  const state = room();
  const board = state.boards[0];
  const start = 1000;
  applyDiceRollToBoard(board, 0, 6, 20, true, start);
  assert.equal(board.autoPlayPendingAtMs, start + ROLL_DURATION_MS + 1500);
  assert.ok(moveInRoom(state, board, 3, start + ROLL_DURATION_MS + 1300, false));
  assert.deepEqual(board.seats[0].tokens, [-1, -1, -1, 0]);
  assert.equal(board.autoPlayPendingAtMs, null);
  applyDiceRollToBoard(board, 0, 6, 20, true, 3200);
  assert.equal(board.autoPlayPendingAtMs, null);
  const other = room().boards[0];
  other.seats[0].tokens[0] = 1;
  applyDiceRollToBoard(other, 0, 2, 20, true, start);
  assert.equal(other.autoPlayPendingAtMs, start + ROLL_DURATION_MS + 700);
});

test('automatic and manual captures return pieces and explain the move in chat exactly once', () => {
  for (const automatic of [true, false]) {
    const state = room();
    const b = state.boards[0];
    b.seats[0].tokens[0] = 2;
    b.seats[1].tokens[0] = 44;
    applyDiceRollToBoard(b, 0, 3, 20, true, 1000);
    assert.ok(moveInRoom(state, b, 0, 1800, automatic));
    assert.equal(b.seats[1].tokens[0], -1);
    assert.equal(b.lastMove.autoPlayed, automatic);
    assert.equal(moveInRoom(state, b, 0, 1810, !automatic), false);
    assert.equal(state.chat.length, 1);
    assert.match(state.chat[0].text, /back to base/);
  }
});

test('roll one gets a new identity on rematch and only its result waits for landing', () => {
  const old = room(2);
  old.boards[0].rollSeq = 1;
  pushChatSystem(old, 'previous roll', 100, old.boards[0]);
  const rematch = room(2);
  rematch.matchNumber++;
  rematch.chat = old.chat.slice();
  const next = structuredClone(rematch);
  const board = next.boards[0];
  next.version++;
  applyDiceRollToBoard(board, 0, 6, 20, false, 120);
  pushChatSystem(next, 'rolled a 6', 120, board);
  const id = rollId(next, board);
  assert.notEqual(id, rollId(old, old.boards[0]));
  old.boards[0].rollSeq = 88;
  assert.notEqual(id, rollId(old, old.boards[0]));

  const rolled = mergeUpdate(rematch, stateMessage(rematch, next));
  const chatting = structuredClone(next);
  chatting.version++;
  chatting.chat.push({ id: 'normal', text: 'hello', kind: 'chat' });
  const synced = mergeUpdate(rolled, stateMessage(next, chatting));
  assert.deepEqual(synced.chat.filter(m => m.revealAfterRoll !== id).map(m => m.text), ['previous roll', 'hello']);
  assert.deepEqual(synced.chat.map(m => m.text), ['previous roll', 'rolled a 6', 'hello']);
  assert.deepEqual(synced.chat, chatting.chat);
});
