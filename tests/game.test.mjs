import assert from 'node:assert/strict';
import test from 'node:test';
import { getBoardGeometry, getGlobalTrackIndex } from '../src/game/boardGeometry.ts';
import {
  ROLL_DURATION_MS, advanceTurn, applyDiceRollToBoard, applyKickVoteToBoard, applyPlayerLeaveToBoard,
  applyTokenMoveToBoard, applyTurnTimeoutToBoard, canKickSeat, createRoomState, createSeat,
  getKickVoteStatus, getLegalTokenMoves, moveInRoom, pruneKickVotes, pushBoardEvent, pushChatSystem,
  rollId, rollAssist,
} from '../src/game/rules.ts';
import { rollStats } from '../src/game/rollStats.ts';
import { computeFairDieRoll, createRollCommitment, generateSeed, verifyRollRecord } from '../src/game/fairDice.ts';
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
    assert.equal(board.rollCounts.flat().reduce((a, c) => a + c), board.rollSeq);
    for (const seat of board.seats) assert.equal(board.rollCounts[seat.seatIndex][5], seat.sixesRolled);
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

test('forced moves are quick and equivalent pawns keep a manual selection window', () => {
  const state = room();
  const board = state.boards[0];
  const start = 1000;
  applyDiceRollToBoard(board, 0, 6, 20, true, start);
  assert.equal(board.autoPlayPendingAtMs, start + ROLL_DURATION_MS + 1100);
  assert.ok(moveInRoom(state, board, 3, start + ROLL_DURATION_MS + 900, false));
  assert.deepEqual(board.seats[0].tokens, [-1, -1, -1, 0]);
  assert.equal(board.autoPlayPendingAtMs, null);
  applyDiceRollToBoard(board, 0, 6, 20, true, 3200);
  assert.equal(board.autoPlayPendingAtMs, null);
  const other = room().boards[0];
  other.seats[0].tokens[0] = 1;
  applyDiceRollToBoard(other, 0, 2, 20, true, start);
  assert.equal(other.autoPlayPendingAtMs, start + ROLL_DURATION_MS + 120);
  const stack = room().boards[0];
  stack.seats[0].tokens = [1, 1, -1, -1];
  applyDiceRollToBoard(stack, 0, 3, 20, true, start);
  assert.equal(stack.autoPlayPendingAtMs, start + ROLL_DURATION_MS + 700);
  const last = room().boards[0];
  last.seats[0].tokens = [56, 56, 56, -1];
  applyDiceRollToBoard(last, 0, 6, 20, true, start);
  assert.equal(last.autoPlayPendingAtMs, start + ROLL_DURATION_MS + 120);
});

test('Classic records stay compatible and both Balanced assists replay from recorded inputs', async () => {
  const expected = [4, 1, 6, 6, 4, 1, 5, 4];
  const crossed = [6, 5, 4, 4, 6, 5, 3, 4];
  for (const [seatIndex, face] of expected.entries()) {
    assert.equal(await computeFairDieRoll('test-seed', 'test-nonce', seatIndex + 1, seatIndex), face);
    assert.equal(await computeFairDieRoll('test-seed', 'test-nonce', seatIndex + 1, seatIndex, 'crossing'), crossed[seatIndex]);
    for (const assist of [undefined, 'crossing', 'base']) {
      const { seed, commitHash } = await createRollCommitment();
      const clientNonce = generateSeed(12);
      const value = await computeFairDieRoll(seed, clientNonce, 3, seatIndex, assist);
      assert.ok(Number.isInteger(value) && value >= 1 && value <= 6);
      if (assist === 'base') assert.equal(value, 6);
      const rec = { hostSeed: seed, commitHash, seatIndex, clientNonce, rollSeq: 3, value, assist };
      const result = await verifyRollRecord(rec);
      assert.ok(result.commitOk && result.valueOk);
      assert.equal((await verifyRollRecord({ ...rec, value: value % 6 + 1 })).valueOk, false);
    }
  }
});

test('only a player stuck in base gets a guaranteed sixth roll, including after captures', () => {
  const b = room(2).boards[0];
  const seat = b.seats[0];
  seat.tokens = [-1, 56, 56, 56];
  for (let i = 1; i <= 5; i++) {
    assert.equal(rollAssist(b, 'balanced'), undefined);
    applyDiceRollToBoard(b, 0, i, 20, true, i);
    advanceTurn(b, 20, i + 1000);
    assert.equal(rollAssist(b, 'balanced'), undefined);
    advanceTurn(b, 20, i + 2000);
  }
  seat.startCrossed = true;
  assert.equal(rollAssist(b, 'balanced'), 'base');
  assert.equal(rollAssist(b, 'classic'), undefined);
  assert.equal(rollAssist(b), undefined);
  applyDiceRollToBoard(b, 0, 6, 20, true, 3000);
  assert.ok(applyTokenMoveToBoard(b, 0, 0, 20, 4000, true));
  assert.equal(rollAssist(b, 'balanced'), undefined);
  assert.equal(seat.baseMisses, 0);
  seat.tokens = [2, -1, -1, -1];
  applyDiceRollToBoard(b, 0, 3, 20, true, 5000);
  assert.equal(seat.baseMisses, 0);
  assert.ok(applyTokenMoveToBoard(b, 0, 0, 20, 6000, true));
  b.seats[1].tokens[0] = 28;
  applyDiceRollToBoard(b, 1, 3, 20, true, 7000);
  assert.ok(applyTokenMoveToBoard(b, 1, 0, 20, 8000, true));
  assert.equal(seat.tokens[0], -1);
  assert.equal(seat.baseMisses, 0);
});

test('start tile boosts apply once on landing or crossing, including wraparound and host sync', () => {
  for (const n of [2, 4, 6, 8]) {
    const geom = getBoardGeometry(n);
    for (let mover = 0; mover < n; mover++) {
      const target = (mover + 1) % n;
      const distance = (geom.startIndexBySeat[target] - geom.startIndexBySeat[mover] + geom.totalTrack) % geom.totalTrack;
      for (const offset of [-1, 0, 1, 3]) {
        const state = room(n);
        const next = structuredClone(state);
        const b = next.boards[0];
        b.turnSeatIndex = mover;
        b.seats[mover].tokens[0] = distance - 3 + offset;
        applyDiceRollToBoard(b, mover, 3, 20, true, 1000);
        assert.ok(applyTokenMoveToBoard(b, mover, 0, 20, 2000, true));
        next.version++;
        const peer = mergeUpdate(state, stateMessage(state, next)).boards[0];
        assert.equal(peer.turnSeatIndex, target);
        assert.equal(rollAssist(peer, 'balanced'), [0, 1].includes(offset) ? 'crossing' : undefined);
        assert.equal(rollAssist(peer, 'classic'), undefined);
        applyDiceRollToBoard(peer, target, 6, 20, true, 3000);
        assert.ok(applyTokenMoveToBoard(peer, target, 0, 20, 4000, true));
        assert.equal(rollAssist(peer, 'balanced'), undefined);
      }
    }
  }
});

test('crossings persist through other turns without stacking or boosting empty bases', () => {
  for (const hasBase of [true, false]) {
    const b = room(4).boards[0];
    if (!hasBase) b.seats[2].tokens = [0, 4, 5, 6];
    // Pass seat 2 at index 26, landing on separate squares to avoid a capture bonus.
    for (const player of [0, 1]) {
      b.seats[player].tokens[0] = 25 - 13 * player;
      applyDiceRollToBoard(b, player, 2 + player, 20, true, 100);
      assert.ok(applyTokenMoveToBoard(b, player, 0, 20, 1000, true));
      assert.equal(b.seats[2].startCrossed, hasBase);
    }
    assert.equal(b.turnSeatIndex, 2);
    assert.equal(rollAssist(b, 'balanced'), hasBase ? 'crossing' : undefined);
    applyDiceRollToBoard(b, 2, 2, 20, true, 2000);
    assert.equal(rollAssist(b, 'balanced'), undefined);
  }
});

test('match counts outlive the 80-roll proof window and never include an in-flight result', () => {
  const b = room(2).boards[0];
  const original = b.rollCounts;
  for (let rollSeq = 1; rollSeq <= 100; rollSeq++) {
    const seatIndex = rollSeq % 2;
    const value = rollSeq === 1 || rollSeq === 100 ? 6 : 2;
    applyDiceRollToBoard(b, seatIndex, value, 20, true, rollSeq);
    b.fairnessLog = [...b.fairnessLog, { rollSeq, seatIndex, value }].slice(-80);
  }
  assert.equal(original.flat().reduce((a, c) => a + c), 0);
  const spinning = rollStats(b, true);
  assert.equal(spinning.total, 99);
  assert.equal(spinning.logs[0].rollSeq, 99);
  assert.equal(spinning.players[0].counts[5], 0);
  const complete = rollStats(b, false);
  assert.equal(complete.logs.length, 80);
  assert.equal(complete.fullMatch, true);
  assert.equal(complete.total, 100);
  for (const player of complete.players) assert.deepEqual(player.counts, [0, 49, 0, 0, 0, 1]);
  const legacy = rollStats({ ...b, rollCounts: undefined }, false);
  assert.equal(legacy.fullMatch, false);
  assert.equal(legacy.players[1].counts[5], 0);
  assert.equal(rollStats(room().boards[0], false).players.length, 0);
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

test('vote kick requires at least 75% of available opponents across 2 to 8 active players', () => {
  const cases = [
    [2, 2, 1],
    [4, 3, 2],
    [4, 4, 3],
    [6, 5, 3],
    [6, 6, 4],
    [8, 7, 5],
    [8, 8, 6],
  ];
  for (const [capacity, activeCount, needed] of cases) {
    const state = room(capacity);
    const b = state.boards[0];
    for (let i = activeCount; i < capacity; i++) b.seats[i] = null;
    b.seats[0].missedTurns = 2;
    assert.equal(getKickVoteStatus(b, 0).required, needed);

    // Self, spectator, and non-unlocked targets are rejected
    assert.equal(canKickSeat(state, b, 'p0', 0).allowed, false);
    assert.equal(canKickSeat(state, b, 'spec', 0).allowed, false);
    assert.equal(canKickSeat(state, b, 'p1', 1).allowed, false);

    // Votes below threshold do not kick
    for (let voter = 1; voter < needed; voter++) {
      const res = applyKickVoteToBoard(b, 0, 'p' + voter, 'Player ' + voter, 'add', 20, 1000 + voter);
      assert.equal(res.changed, true);
      assert.equal(res.kicked, false);
      assert.equal(b.seats[0].status, 'active');
    }

    // Duplicate vote from same voter is idempotent (does not kick or unvote)
    if (needed > 1) {
      const dup = applyKickVoteToBoard(b, 0, 'p1', 'Player 1', 'add', 20, 1500);
      assert.equal(dup.changed, false);
      assert.equal(dup.kicked, false);
      assert.equal(getKickVoteStatus(b, 0).count, needed - 1);
    }

    // Threshold vote kicks target and advances turn if it was theirs
    const final = applyKickVoteToBoard(b, 0, 'p' + needed, 'Player ' + needed, 'add', 20, 2000);
    assert.equal(final.changed, true);
    assert.equal(final.kicked, true);
    assert.equal(final.count, needed);
    assert.equal(b.seats[0].status, 'kicked');
    assert.equal(b.seats[0].kickVotes, undefined);
    if (activeCount > 2) assert.equal(b.turnSeatIndex, 1);
    else assert.equal(b.status, 'finished');
  }
});

test('vote kick supports withdrawal, resets on manual action, and prunes departed/finished voters', () => {
  const state = room(4);
  const b = state.boards[0];
  b.seats[0].missedTurns = 2;

  // Add then withdraw a vote
  assert.equal(applyKickVoteToBoard(b, 0, 'p1', 'Player 1', 'add', 20, 1000).count, 1);
  const withdrawn = applyKickVoteToBoard(b, 0, 'p1', 'Player 1', 'remove', 20, 1100);
  assert.equal(withdrawn.changed, true);
  assert.equal(withdrawn.withdrew, true);
  assert.equal(withdrawn.count, 0);
  assert.equal(b.seats[0].kickVotes, undefined);

  // Manual move resets missedTurns and clears votes
  applyKickVoteToBoard(b, 0, 'p1', 'Player 1', 'add', 20, 1200);
  applyDiceRollToBoard(b, 0, 6, 20, true, 1300);
  assert.equal(moveInRoom(state, b, 0, 1600, false), true);
  assert.equal(b.seats[0].missedTurns, 0);
  assert.equal(b.seats[0].kickVotes, undefined);

  // 5P: 2 votes out of 4 others does not kick (needs 3/4 = 75%); when 1 other finishes, 2/3 still needs 3/3
  const state5 = room(6);
  const b5 = state5.boards[0];
  b5.seats[5].status = 'left'; // 5 active players left (target + 4 voters)
  b5.seats[0].missedTurns = 2;
  assert.equal(applyKickVoteToBoard(b5, 0, 'p1', 'Player 1', 'add', 20, 2000).kicked, false);
  assert.equal(applyKickVoteToBoard(b5, 0, 'p2', 'Player 2', 'add', 20, 2100).kicked, false);
  assert.equal(b5.seats[0].status, 'active');
  // Disconnected voter is excluded from available voter pool (3 available -> 3/3 needed; 2 available -> 2/2 kicks)
  b5.seats[4].connected = false;
  assert.equal(getKickVoteStatus(b5, 0).required, 3);
  assert.equal(canKickSeat(state5, b5, 'p4', 0).allowed, false);
  // Finished player cannot vote either
  b5.seats[3].status = 'finished';
  assert.equal(canKickSeat(state5, b5, 'p3', 0).allowed, false);
  const cascaded = pruneKickVotes(b5, 20, 2200);
  assert.equal(cascaded.length, 1);
  assert.equal(b5.seats[0].status, 'kicked');

  // Legacy room without kickVotes field remains safe
  const legacy = room(4);
  const lb = legacy.boards[0];
  lb.seats[3] = null;
  delete lb.seats[0].kickVotes;
  lb.seats[0].missedTurns = 2;
  assert.deepEqual(getKickVoteStatus(lb, 0).votes, []);
  assert.equal(getKickVoteStatus(lb, 0).required, 2);
  applyPlayerLeaveToBoard(lb, 2, 'left', 20, 3000);
  assert.equal(getKickVoteStatus(lb, 0).required, 1);
});
