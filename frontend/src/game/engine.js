export const SIZE = 7;
export const TYPES = 6;
export const MOVES = 30;

export function adjacent(a, b) {
  return (
    Number.isInteger(a) &&
    Number.isInteger(b) &&
    a >= 0 &&
    b >= 0 &&
    a < SIZE * SIZE &&
    b < SIZE * SIZE &&
    Math.abs(Math.floor(a / SIZE) - Math.floor(b / SIZE)) +
      Math.abs((a % SIZE) - (b % SIZE)) ===
      1
  );
}

export function swap(board, a, b) {
  const next = [...board];
  [next[a], next[b]] = [next[b], next[a]];
  return next;
}

export function matches(board) {
  const found = new Set();
  for (let axis = 0; axis < 2; axis++) {
    for (let line = 0; line < SIZE; line++) {
      const index = (position) =>
        axis ? position * SIZE + line : line * SIZE + position;
      let start = 0;
      for (let end = 1; end <= SIZE; end++) {
        if (end < SIZE && board[index(end)] === board[index(start)]) continue;
        if (board[index(start)] != null && end - start >= 3) {
          for (let p = start; p < end; p++) found.add(index(p));
        }
        start = end;
      }
    }
  }
  return [...found];
}

export function findMove(board) {
  for (let a = 0; a < board.length; a++) {
    for (const b of [a + 1, a + SIZE]) {
      if (
        adjacent(a, b) &&
        board[a] !== board[b] &&
        matches(swap(board, a, b)).length
      )
        return [a, b];
    }
  }
  return null;
}

const randomType = (rng) =>
  Math.min(TYPES - 1, Math.max(0, Math.floor(rng() * TYPES)));

export function createBoard(rng = Math.random) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const board = [];
    for (let i = 0; i < SIZE * SIZE; i++) {
      const allowed = Array.from({ length: TYPES }, (_, type) => type).filter(
        (type) =>
          !(i % SIZE >= 2 && board[i - 1] === type && board[i - 2] === type) &&
          !(
            i >= SIZE * 2 &&
            board[i - SIZE] === type &&
            board[i - SIZE * 2] === type
          ),
      );
      board.push(allowed[randomType(rng) % allowed.length]);
    }
    if (findMove(board)) return board;
  }
  // Bounded fallback, including for a constant random source.
  const board = Array.from(
    { length: SIZE * SIZE },
    (_, i) => (Math.floor(i / SIZE) + (i % SIZE)) % TYPES,
  );
  board[0] = 0;
  board[1] = 1;
  board[2] = 0;
  board[SIZE + 1] = 0;
  return board;
}

export function collapse(board, removed, rng = Math.random) {
  const cleared = new Set(removed);
  const next = [...board];
  for (let col = 0; col < SIZE; col++) {
    const kept = [];
    for (let row = SIZE - 1; row >= 0; row--) {
      const index = row * SIZE + col;
      if (!cleared.has(index)) kept.push(board[index]);
    }
    for (let row = SIZE - 1; row >= 0; row--)
      next[row * SIZE + col] = kept[SIZE - 1 - row] ?? randomType(rng);
  }
  return next;
}

// Position trace for gravity, independent of the random replacement values.
// Negative source indices represent new tiles above the board.
export function fallMovements(removed) {
  const cleared = new Set(removed);
  const movements = [];
  for (let col = 0; col < SIZE; col++) {
    let targetRow = SIZE - 1;
    for (let row = SIZE - 1; row >= 0; row--) {
      const from = row * SIZE + col;
      if (!cleared.has(from)) {
        movements.push({ from, to: targetRow * SIZE + col, fresh: false });
        targetRow--;
      }
    }
    const vacancies = targetRow + 1;
    for (let row = 0; row < vacancies; row++) {
      movements.push({
        from: (row - vacancies) * SIZE + col,
        to: row * SIZE + col,
        fresh: true,
      });
    }
  }
  return movements;
}

export function playTurn(board, a, b, rng = Math.random) {
  if (!adjacent(a, b) || board[a] === board[b]) return null;
  let next = swap(board, a, b);
  let removed = matches(next);
  if (!removed.length) return null;
  const frames = [];
  let score = 0;
  while (removed.length && frames.length < 50) {
    const combo = frames.length + 1;
    const points = removed.length * 10 * combo;
    const after = collapse(next, removed, rng);
    frames.push({ board: next, removed, combo, points, after });
    score += points;
    next = after;
    removed = matches(next);
  }
  const reshuffled = removed.length > 0 || !findMove(next);
  if (reshuffled) next = createBoard(rng);
  return { board: next, frames, score, reshuffled };
}
