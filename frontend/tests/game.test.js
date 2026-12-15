import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SIZE,
  TYPES,
  adjacent,
  matches,
  swap,
  createBoard,
  findMove,
  collapse,
  playTurn,
} from "../src/game/engine.js";
import { safeReturnPath } from "../src/server/security.js";

const empty = () => Array(SIZE * SIZE).fill(null);
function seeded(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

test("generated boards have no matches and always have a legal exchange", () => {
  for (let seed = 0; seed < 100; seed++) {
    const board = createBoard(seeded(seed));
    assert.equal(board.length, SIZE * SIZE);
    assert.ok(
      board.every(
        (type) => Number.isInteger(type) && type >= 0 && type < TYPES,
      ),
    );
    assert.deepEqual(matches(board), []);
    assert.ok(findMove(board));
  }
  for (const value of [0, 0.5, 0.999]) {
    const board = createBoard(() => value);
    assert.deepEqual(matches(board), []);
    assert.ok(findMove(board));
  }
});

test("horizontal and vertical intersections count each tile once; no wrapping", () => {
  const board = empty();
  for (const index of [15, 16, 17, 18, 19, 3, 10, 24, 31]) board[index] = 2;
  assert.deepEqual(
    matches(board).sort((a, b) => a - b),
    [3, 10, 15, 16, 17, 18, 19, 24, 31],
  );
  const wrap = empty();
  wrap[5] = wrap[6] = wrap[7] = 1;
  assert.deepEqual(matches(wrap), []);
  assert.equal(adjacent(6, 7), false);
  assert.equal(adjacent(0, 8), false);
  assert.equal(adjacent(0, -1), false);
});

test("gravity preserves column order and fills only cleared positions", () => {
  const board = Array.from({ length: 49 }, (_, i) => i % 6);
  const result = collapse(board, [7, 21], () => 0.99);
  assert.deepEqual(
    [0, 7, 14, 21, 28, 35, 42].map((i) => result[i]),
    [5, 5, board[0], board[14], board[28], board[35], board[42]],
  );
  assert.deepEqual(
    result.filter((_, i) => i % 7 !== 0),
    board.filter((_, i) => i % 7 !== 0),
  );
});

test("valid turns resolve cascades with multipliers without mutating input", () => {
  let sawCascade = false;
  for (let seed = 0; seed < 40; seed++) {
    const rng = seeded(seed);
    const board = createBoard(rng),
      before = [...board];
    const [a, b] = findMove(board);
    const result = playTurn(board, a, b, rng);
    assert.deepEqual(board, before);
    assert.deepEqual(result.frames[0].board, swap(board, a, b));
    assert.equal(
      result.score,
      result.frames.reduce(
        (sum, f, i) => sum + f.removed.length * 10 * (i + 1),
        0,
      ),
    );
    assert.deepEqual(matches(result.board), []);
    assert.ok(findMove(result.board));
    sawCascade ||= result.frames.length > 1;
  }
  assert.ok(sawCascade);
});

test("invalid moves are rejected and a dead board has no hint", () => {
  const board = Array.from(
    { length: 49 },
    (_, i) => (Math.floor(i / 7) + (i % 7)) % 6,
  );
  assert.equal(findMove(board), null);
  assert.equal(playTurn(board, 0, 1), null);
  assert.equal(playTurn(board, 0, 8), null);
  assert.equal(playTurn(board, 0, 0), null);
});

test("pathological refill is bounded and returns a playable board", () => {
  const board = createBoard(seeded(5));
  const result = playTurn(board, ...findMove(board), () => 0);
  assert.ok(result.frames.length <= 50);
  assert.deepEqual(matches(result.board), []);
  assert.ok(findMove(result.board));
});

test("login can return to the game but not similarly named routes", () => {
  assert.equal(safeReturnPath("/game"), "/game");
  assert.equal(safeReturnPath("/game?start=1"), "/game?start=1");
  assert.equal(safeReturnPath("/game-evil"), "/students");
});
