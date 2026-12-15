import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SIZE,
  fallMovements,
  collapse,
  createBoard,
  findMove,
  playTurn,
} from "../src/game/engine.js";
import { moveBoard, playTurn as turn2048 } from "../src/game/engine2048.js";

test("gravity animation preserves every survivor and fills each destination once", () => {
  for (const removed of [[7, 21, 22, 23], [0, 7, 14, 21, 28, 35, 42], []]) {
    const board = Array.from({ length: 49 }, (_, i) => i + 10);
    const after = collapse(board, removed, () => 0);
    const trace = fallMovements(removed);
    assert.equal(new Set(trace.map((item) => item.to)).size, 49);
    assert.equal(trace.filter((item) => item.fresh).length, removed.length);
    for (const item of trace) {
      assert.equal(((item.from % SIZE) + SIZE) % SIZE, item.to % SIZE);
      assert.ok(item.from <= item.to);
      if (item.fresh) assert.ok(item.from < 0);
      else {
        assert.ok(!removed.includes(item.from));
        assert.equal(after[item.to], board[item.from]);
      }
    }
  }
});

test("cascade animation frames connect without skipping a board", () => {
  let seed = 12;
  const rng = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let n = 0; n < 20; n++) {
    const board = createBoard(rng);
    const turn = playTurn(board, ...findMove(board), rng);
    for (let i = 1; i < turn.frames.length; i++)
      assert.deepEqual(turn.frames[i].board, turn.frames[i - 1].after);
    if (!turn.reshuffled)
      assert.deepEqual(turn.board, turn.frames.at(-1).after);
  }
});

test("2048 animation traces merge exactly two sources and reconstruct all four directions", () => {
  const board = [2, 2, 2, 2, 4, 0, 4, 8, 0, 2, 2, 4, 8, 8, 8, 0];
  for (const direction of ["left", "right", "up", "down"]) {
    const result = moveBoard(board, direction);
    assert.equal(
      new Set(result.motions.map((item) => item.from)).size,
      board.filter(Boolean).length,
    );
    const reconstructed = Array(16).fill(0);
    const count = Array(16).fill(0);
    for (const { from, to, value } of result.motions) {
      assert.equal(value, board[from]);
      reconstructed[to] += value;
      count[to]++;
      if (direction === "left" || direction === "right")
        assert.equal(Math.floor(from / 4), Math.floor(to / 4));
      else assert.equal(from % 4, to % 4);
    }
    assert.deepEqual(reconstructed, result.board);
    assert.ok(count.every((value) => value <= 2));
    assert.deepEqual(
      count.flatMap((value, i) => (value === 2 ? [i] : [])).sort(),
      [...result.merged].sort(),
    );
    const turn = turn2048(board, direction, () => 0);
    assert.equal(result.board[turn.spawned], 0);
    assert.equal(turn.board[turn.spawned], 2);
  }
  assert.equal(turn2048([2, ...Array(15).fill(0)], "left").spawned, -1);
});
