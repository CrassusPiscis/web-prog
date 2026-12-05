"use client";

import { useEffect, useRef, useState } from "react";
import { useAuth } from "../auth/useAuth";
import {
  SIZE,
  MOVES,
  adjacent,
  createBoard,
  findMove,
  playTurn,
} from "../game/engine";
import styles from "./GamePage.module.css";

const students = [
  { name: "Аня", crop: "395 65 136 136" },
  { name: "Боря", crop: "299 98 118 118" },
  { name: "Вика", crop: "493 128 128 128" },
  { name: "Глеб", crop: "160 5 163 163" },
  { name: "Даша", crop: "624 136 118 118" },
  { name: "Егор", crop: "696 66 128 128" },
];
const intro = "Выберите две соседние фишки для обмена.";

// Each viewport displays a face from the original supplied photograph.
// Names are game labels, not identifications of the people in the photo.
function Portrait({ student }) {
  return (
    <svg
      className={styles.portrait}
      viewBox={student.crop}
      aria-hidden="true"
      focusable="false"
      preserveAspectRatio="xMidYMid slice"
      width="80"
      height="80"
    >
      <image href="/images/game/cast.png" width="1000" height="667" />
    </svg>
  );
}

export default function GamePage() {
  const { user } = useAuth();
  const [board, setBoard] = useState(null);
  const [selected, setSelected] = useState(null);
  const [marked, setMarked] = useState([]);
  const [hint, setHint] = useState([]);
  const [score, setScore] = useState(0);
  const [moves, setMoves] = useState(MOVES);
  const [best, setBest] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(intro);
  const lock = useRef(false);
  const generation = useRef(0);
  const tiles = useRef([]);
  const bestKey = `dorm-match3-best:${user?.id ?? user?.username}`;

  useEffect(() => {
    setBoard(createBoard());
    try {
      const saved = Number(localStorage.getItem(bestKey));
      setBest(Number.isSafeInteger(saved) && saved > 0 ? saved : 0);
    } catch {
      /* The game also works when browser storage is disabled. */
    }
    return () => {
      generation.current++;
    };
  }, [bestKey]);

  function restart() {
    generation.current++;
    lock.current = false;
    setBusy(false);
    setBoard(createBoard());
    setSelected(null);
    setMarked([]);
    setHint([]);
    setScore(0);
    setMoves(MOVES);
    setMessage(intro);
  }

  async function choose(index) {
    if (!board || lock.current || moves === 0) return;
    setHint([]);
    if (
      selected === null ||
      (selected !== index && !adjacent(selected, index))
    ) {
      setSelected(index);
      return;
    }
    if (selected === index) {
      setSelected(null);
      return;
    }
    const turn = playTurn(board, selected, index);
    setSelected(null);
    if (!turn) {
      setMessage("Нет совпадения. Ход не потрачен.");
      return;
    }
    lock.current = true;
    setBusy(true);
    setMoves((value) => value - 1);
    const current = generation.current;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    for (const frame of turn.frames) {
      if (current !== generation.current) return;
      setBoard(frame.board);
      setMarked(frame.removed);
      setScore((value) => value + frame.points);
      setMessage(
        `${frame.combo > 1 ? `Каскад ×${frame.combo}: ` : "Совпадение: "}+${frame.points} очков`,
      );
      await new Promise((resolve) => setTimeout(resolve, reduced ? 30 : 340));
    }
    if (current !== generation.current) return;
    setBoard(turn.board);
    setMarked([]);
    const total = score + turn.score;
    if (total > best) {
      setBest(total);
      try {
        localStorage.setItem(bestKey, String(total));
      } catch {
        /* Optional local record. */
      }
    }
    setMessage(
      moves === 1
        ? `Игра окончена. Результат: ${total} очков.`
        : `+${turn.score} очков за ход.${turn.reshuffled ? " Комбинации закончились — поле обновлено." : ""}`,
    );
    lock.current = false;
    setBusy(false);
  }

  function keyboard(event, index) {
    const offsets = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -SIZE,
      ArrowDown: SIZE,
    };
    if (event.key === "Escape") {
      setSelected(null);
      setHint([]);
    }
    if (event.key in offsets) {
      event.preventDefault();
      const target = index + offsets[event.key];
      if (adjacent(index, target)) tiles.current[target]?.focus();
    }
  }

  return (
    <section className={styles.game} aria-labelledby="game-title">
      <div>
        <h1 id="game-title">Три в ряд</h1>
        <button onClick={restart} disabled={!board}>
          Новая игра
        </button>
      </div>
      <div>
        <div>
          <div className={styles.stats}>
            <div>
              <span>Очки: </span>
              <strong data-testid="game-score">{score}</strong>
            </div>
            <div>
              <span>Ходы: </span>
              <strong data-testid="game-moves">
                {moves}
                <small> / {MOVES}</small>
              </strong>
            </div>
            <div>
              <span>Рекорд: </span>
              <strong data-testid="game-best">{best}</strong>
            </div>
          </div>
          <div>
            <div
              className={styles.board}
              aria-label="Игровое поле: 7 на 7"
              aria-busy={busy}
            >
              {board ? (
                board.map((type, index) => (
                  <button
                    key={index}
                    ref={(element) => {
                      tiles.current[index] = element;
                    }}
                    type="button"
                    className={`${styles.tile} ${selected === index ? styles.selected : ""} ${marked.includes(index) ? styles.matched : ""} ${hint.includes(index) ? styles.hint : ""}`}
                    data-tile={type}
                    data-index={index}
                    aria-label={`${students[type].name}, строка ${Math.floor(index / SIZE) + 1}, столбец ${(index % SIZE) + 1}`}
                    aria-pressed={selected === index}
                    aria-disabled={busy || moves === 0}
                    onClick={() => choose(index)}
                    onKeyDown={(event) => keyboard(event, index)}
                  >
                    <Portrait student={students[type]} />
                  </button>
                ))
              ) : (
                <p className={styles.loading}>Загрузка…</p>
              )}
            </div>
            {moves === 0 && !busy && (
              <div>
                <p>
                  Игра окончена. Очки: <strong>{score}</strong>.
                </p>
                <button onClick={restart}>Сыграть ещё</button>
              </div>
            )}
          </div>
          <div className={styles.status} role="status" aria-live="polite">
            {message}
          </div>
          <button
            disabled={!board || busy || moves === 0}
            onClick={() => {
              setSelected(null);
              setHint(findMove(board) ?? []);
              setMessage("Подсказка: поменяйте выделенные фишки местами.");
            }}
          >
            Показать ход
          </button>
        </div>
        <aside>
          <h2>Правила</h2>
          <p>
            Меняйте соседние фишки местами, чтобы собрать от трёх одинаковых по
            горизонтали или вертикали. На игру даётся 30 ходов. Обмен без
            совпадения ход не тратит.
          </p>
          <p>
            За фишку — 10 очков. При последовательных совпадениях за один ход
            очки умножаются на номер каскада. Если доступных обменов нет, поле
            обновляется.
          </p>
          <details>
            <summary>Управление и сохранение</summary>
            <p>
              Можно играть мышью или с клавиатуры: стрелки — перемещение, Enter
              или пробел — выбор, Esc — отмена.
            </p>
            <p>
              Рекорд сохраняется для аккаунта в этом браузере. При перезагрузке
              начинается новая игра.
            </p>
          </details>
        </aside>
      </div>
    </section>
  );
}
