import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mergeLine,
  moveBoard,
  addTile,
  createBoard,
  canMove,
  playTurn,
} from "../src/game/engine2048.js";
import { safeReturnPath } from "../src/server/security.js";

const boardWith = (line) => [...line, ...Array(12).fill(0)];

test("2048: each tile merges only once per move and score is the sum of merged values", () => {
  assert.deepEqual(mergeLine([2, 2, 2, 2]), { line: [4, 4, 0, 0], score: 8 });
  assert.deepEqual(mergeLine([2, 2, 4, 0]), { line: [4, 4, 0, 0], score: 4 });
  assert.deepEqual(mergeLine([4, 0, 4, 4]), { line: [8, 4, 0, 0], score: 8 });
  assert.deepEqual(mergeLine([0, 2, 0, 2]), { line: [4, 0, 0, 0], score: 4 });
});

test("2048: all four directions merge toward the selected edge without changing the source", () => {
  const board = boardWith([2, 2, 2, 0]),
    before = [...board];
  assert.deepEqual(moveBoard(board, "left").board.slice(0, 4), [4, 2, 0, 0]);
  assert.deepEqual(moveBoard(board, "right").board.slice(0, 4), [0, 0, 2, 4]);
  const column = Array(16).fill(0);
  column[0] = column[4] = column[8] = 2;
  assert.deepEqual(
    [0, 4, 8, 12].map((i) => moveBoard(column, "up").board[i]),
    [4, 2, 0, 0],
  );
  assert.deepEqual(
    [0, 4, 8, 12].map((i) => moveBoard(column, "down").board[i]),
    [0, 0, 2, 4],
  );
  assert.deepEqual(board, before);
});

test("2048: a legal move adds exactly one tile, an unchanged move never draws randomness", () => {
  const board = boardWith([2, 0, 0, 0]);
  const unchanged = playTurn(board, "left", () => {
    throw new Error("Randomness consumed");
  });
  assert.equal(unchanged.changed, false);
  assert.deepEqual(unchanged.board, board);
  const moved = playTurn(board, "right", () => 0);
  assert.deepEqual(moved.board.slice(0, 4), [2, 0, 0, 2]);
  assert.equal(moved.score, 0);
});

test("2048: spawn selects an empty cell, respects 90/10 values, and does not overwrite a full board", () => {
  const board = Array(16).fill(2);
  board[9] = 0;
  assert.equal(addTile(board, () => 0.89)[9], 2);
  assert.equal(addTile(board, () => 0.9)[9], 4);
  const full = Array(16).fill(4);
  assert.deepEqual(
    addTile(full, () => {
      throw new Error("No empty cells");
    }),
    full,
  );
  const initial = createBoard(() => 0);
  assert.equal(initial.filter(Boolean).length, 2);
  assert.deepEqual(initial.slice(0, 3), [2, 2, 0]);
});

test("2048: a full board with adjacent equals is playable, row boundaries are not neighbors", () => {
  const dead = [2, 4, 2, 4, 4, 2, 4, 2, 2, 4, 2, 4, 4, 2, 4, 2];
  assert.equal(canMove(dead), false);
  assert.equal(playTurn(dead, "left").over, true);
  const horizontal = [...dead];
  horizontal[1] = 2;
  assert.equal(canMove(horizontal), true);
  const vertical = [...dead];
  vertical[4] = 2;
  assert.equal(canMove(vertical), true);
  const empty = [...dead];
  empty[15] = 0;
  assert.equal(canMove(empty), true);
});

test("2048: reaching the goal and continuing to larger values preserve score and tile sum", () => {
  const won = playTurn(boardWith([1024, 1024, 0, 0]), "left", () => 0);
  assert.equal(won.won, true);
  assert.equal(won.over, false);
  assert.equal(won.score, 2048);
  assert.equal(
    won.board.reduce((a, b) => a + b, 0),
    2050,
  );
  const continued = playTurn(boardWith([2048, 2048, 0, 0]), "left", () => 0);
  assert.equal(continued.score, 4096);
  assert.equal(continued.board[0], 4096);
  assert.equal(safeReturnPath("/2048"), "/2048");
  assert.equal(safeReturnPath("/2048?play=1"), "/2048?play=1");
  assert.equal(safeReturnPath("/2048evil"), "/students");
});
