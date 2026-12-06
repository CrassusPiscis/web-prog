export const SIZE = 4;

export function mergeLine(line) {
  const values = line.filter((value) => value !== 0);
  const result = [];
  let score = 0;
  for (let i = 0; i < values.length; i++) {
    if (values[i] === values[i + 1]) {
      const merged = values[i] * 2;
      result.push(merged);
      score += merged;
      i++;
    } else result.push(values[i]);
  }
  while (result.length < SIZE) result.push(0);
  return { line: result, score };
}

export function moveBoard(board, direction) {
  if (!["left", "right", "up", "down"].includes(direction))
    throw new Error("Invalid direction");
  const next = Array(SIZE * SIZE).fill(0);
  const motions = [],
    merged = [];
  let score = 0;
  for (let row = 0; row < SIZE; row++) {
    const indices = Array.from({ length: SIZE }, (_, col) => {
      if (direction === "left") return row * SIZE + col;
      if (direction === "right") return row * SIZE + SIZE - 1 - col;
      if (direction === "up") return col * SIZE + row;
      return (SIZE - 1 - col) * SIZE + row;
    });
    const occupied = indices.filter((index) => board[index] !== 0);
    let target = 0;
    for (let i = 0; i < occupied.length; i++) {
      const from = occupied[i],
        to = indices[target++];
      const value = board[from];
      motions.push({ from, to, value });
      if (i + 1 < occupied.length && board[occupied[i + 1]] === value) {
        motions.push({ from: occupied[++i], to, value });
        next[to] = value * 2;
        score += next[to];
        merged.push(to);
      } else next[to] = value;
    }
  }
  return {
    board: next,
    score,
    motions,
    merged,
    changed: next.some((value, i) => value !== board[i]),
  };
}

export function addTile(board, rng = Math.random) {
  const empty = board.flatMap((value, index) => (value === 0 ? [index] : []));
  if (!empty.length) return [...board];
  const next = [...board];
  const index =
    empty[
      Math.min(empty.length - 1, Math.max(0, Math.floor(rng() * empty.length)))
    ];
  next[index] = rng() < 0.9 ? 2 : 4;
  return next;
}

export function createBoard(rng = Math.random) {
  return addTile(addTile(Array(SIZE * SIZE).fill(0), rng), rng);
}

export function canMove(board) {
  if (board.includes(0)) return true;
  return board.some(
    (value, i) =>
      (i % SIZE < SIZE - 1 && board[i + 1] === value) ||
      (i < SIZE * (SIZE - 1) && board[i + SIZE] === value),
  );
}

export function playTurn(board, direction, rng = Math.random) {
  const result = moveBoard(board, direction);
  const next = result.changed ? addTile(result.board, rng) : result.board;
  return {
    ...result,
    board: next,
    spawned: result.changed
      ? next.findIndex((value, i) => value > 0 && result.board[i] === 0)
      : -1,
    won: next.some((value) => value >= 2048),
    over: !canMove(next),
  };
}
