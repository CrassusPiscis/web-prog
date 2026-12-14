"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useGameSound } from "../game/useGameSound";
import { useGameMotion } from "../game/useGameMotion";
import { useAuth } from "../auth/useAuth";
import { createBoard, playTurn } from "../game/engine2048";
import styles from "./Game2048Page.module.css";

function Meme({ value }) {
  const index = Math.min(23, Math.log2(value) - 1);
  const x = [32, 79, 126, 174][index % 4];
  const y = [46, 93, 140, 187, 234, 281][Math.floor(index / 4)];
  return (
    <svg
      viewBox={`${x} ${y} 39 39`}
      aria-hidden="true"
      focusable="false"
      className={styles.face}
    >
      <image href="/images/game/memes.png" width="246" height="328" />
    </svg>
  );
}

export default function Game2048Page() {
  const { user } = useAuth();
  const {
    enabled: soundEnabled,
    toggle: toggleSound,
    playMove: playSound,
    stop: stopSound,
  } = useGameSound();
  const [game, setGame] = useState(null);
  const [best, setBest] = useState(0);
  const [busy, setBusy] = useState(false);
  const { run: animate, cancel: cancelMotion } = useGameMotion();
  const cells = useRef([]);
  const pieces = useRef([]);
  const moving = useRef(false);
  const pending = useRef(null);
  const [message, setMessage] = useState(
    "Управление: стрелки на клавиатуре, свайпы или кнопки под полем.",
  );
  const current = useRef(null);
  const record = useRef(0);
  const gesture = useRef(null);
  const field = useRef(null);
  const bestKey = `dorm-2048-best:${user?.id ?? user?.username}`;

  function restart() {
    stopSound();
    cancelMotion();
    moving.current = false;
    pending.current = null;
    gesture.current = null;
    setBusy(false);
    const next = {
      board: createBoard(),
      score: 0,
      won: false,
      over: false,
      continued: false,
    };
    current.current = next;
    setGame(next);
    setMessage("Новая игра.");
    field.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    moving.current = false;
    pending.current = null;
    gesture.current = null;
    setBusy(false);
    const next = {
      board: createBoard(),
      score: 0,
      won: false,
      over: false,
      continued: false,
    };
    current.current = next;
    setGame(next);
    let saved = 0;
    try {
      saved = Number(localStorage.getItem(bestKey));
    } catch {
      /* Optional storage. */
    }
    record.current = Number.isSafeInteger(saved) && saved > 0 ? saved : 0;
    setBest(record.current);
    return () => {
      pending.current = null;
      current.current = null;
      cancelMotion();
      stopSound();
    };
  }, [bestKey, cancelMotion, stopSound]);

  const move = useCallback(
    async function performMove(direction) {
      if (moving.current) {
        pending.current = direction;
        return;
      }
      const previous = current.current;
      if (!previous || previous.over || (previous.won && !previous.continued))
        return;
      const result = playTurn(previous.board, direction);
      if (!result.changed) {
        setMessage("В этом направлении сдвинуть нельзя.");
        return;
      }
      playSound();
      moving.current = true;
      setBusy(true);
      const sliding = result.motions
        .filter((item) => item.from !== item.to)
        .map((item) => {
          const from = cells.current[item.from].getBoundingClientRect();
          const to = cells.current[item.to].getBoundingClientRect();
          return {
            element: pieces.current[item.from],
            frames: [
              { transform: "translate(0,0)", zIndex: 2 },
              {
                transform: `translate(${to.left - from.left}px,${to.top - from.top}px)`,
                zIndex: 2,
              },
            ],
          };
        });
      if (!(await animate(sliding, 150))) return;
      const next = {
        ...previous,
        board: result.board,
        score: previous.score + result.score,
        won: previous.won || result.won,
        over: result.over,
      };
      flushSync(() => {
        current.current = next;
        setGame(next);
      });
      if (next.score > record.current) {
        record.current = next.score;
        setBest(next.score);
        try {
          localStorage.setItem(bestKey, String(next.score));
        } catch {
          /* Optional storage. */
        }
      }
      const effects = result.merged.map((index) => ({
        element: pieces.current[index],
        frames: [
          { transform: "scale(1)" },
          { transform: "scale(1.13)", offset: 0.45 },
          { transform: "scale(1)" },
        ],
      }));
      if (result.spawned >= 0)
        effects.push({
          element: pieces.current[result.spawned],
          frames: [
            { transform: "scale(.25)", opacity: 0 },
            { transform: "scale(1)", opacity: 1 },
          ],
        });
      if (!(await animate(effects, 160))) return;
      moving.current = false;
      setBusy(false);
      setMessage(
        result.over
          ? "Ходов больше нет. Игра окончена."
          : next.won && !next.continued
            ? "Плитка 2048 собрана. Можно продолжить игру."
            : result.changed
              ? result.score
                ? `+${result.score} очков.`
                : "Ход выполнен."
              : "В этом направлении сдвинуть нельзя.",
      );
      const buffered = pending.current;
      pending.current = null;
      if (buffered) performMove(buffered);
    },
    [bestKey, animate, playSound],
  );

  useEffect(() => {
    const directions = {
      ArrowLeft: "left",
      ArrowRight: "right",
      ArrowUp: "up",
      ArrowDown: "down",
    };
    function keydown(event) {
      if (
        !directions[event.key] ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.target.closest?.(
          'input, textarea, select, [contenteditable="true"]',
        )
      )
        return;
      event.preventDefault();
      move(directions[event.key]);
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [move]);

  const blocked = !game || busy || game.over || (game.won && !game.continued);
  return (
    <section data-game className={styles.game} aria-labelledby="title-2048">
      <h1 id="title-2048">2048</h1>
      <p>
        Очки: <strong data-testid="2048-score">{game?.score ?? 0}</strong>
        {" · "}
        Рекорд: <strong data-testid="2048-best">{best}</strong>
      </p>
      <p>
        <button onClick={restart} disabled={!game}>
          Новая игра
        </button>{" "}
        <button type="button" onClick={toggleSound} aria-pressed={soundEnabled}>
          Звук: {soundEnabled ? "вкл" : "выкл"}
        </button>
      </p>
      <div
        className={styles.board}
        ref={field}
        tabIndex={0}
        role="group"
        aria-label="Поле 2048, 4 на 4"
        aria-busy={busy}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          gesture.current = {
            x: event.clientX,
            y: event.clientY,
            id: event.pointerId,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerCancel={() => {
          gesture.current = null;
        }}
        onPointerUp={(event) => {
          const start = gesture.current;
          if (!start || start.id !== event.pointerId) return;
          gesture.current = null;
          const dx = event.clientX - start.x,
            dy = event.clientY - start.y;
          if (Math.max(Math.abs(dx), Math.abs(dy)) < 20) return;
          move(
            Math.abs(dx) > Math.abs(dy)
              ? dx > 0
                ? "right"
                : "left"
              : dy > 0
                ? "down"
                : "up",
          );
        }}
      >
        {game ? (
          game.board.map((value, index) => (
            <div
              key={index}
              className={styles.cell}
              ref={(element) => {
                cells.current[index] = element;
              }}
              data-cell={index}
              data-value={value}
              aria-label={`Строка ${Math.floor(index / 4) + 1}, столбец ${(index % 4) + 1}: ${value || "пусто"}`}
            >
              {value > 0 && (
                <div
                  className={styles.piece}
                  ref={(element) => {
                    pieces.current[index] = element;
                  }}
                >
                  <Meme value={value} />
                  <span className={styles.number}>{value}</span>
                </div>
              )}
            </div>
          ))
        ) : (
          <p>Загрузка…</p>
        )}
      </div>
      <p className={styles.controls}>
        <button disabled={blocked} onClick={() => move("left")}>
          Влево
        </button>{" "}
        <button disabled={blocked} onClick={() => move("up")}>
          Вверх
        </button>{" "}
        <button disabled={blocked} onClick={() => move("down")}>
          Вниз
        </button>{" "}
        <button disabled={blocked} onClick={() => move("right")}>
          Вправо
        </button>
      </p>
      <p role="status">{message}</p>
      {game?.won && !game.continued && !game.over && !busy && (
        <button
          onClick={() => {
            const next = { ...current.current, continued: true };
            current.current = next;
            setGame(next);
            setMessage("Игра продолжается.");
            field.current?.focus();
          }}
        >
          Продолжить после 2048
        </button>
      )}
      {game?.over && !busy && (
        <p>
          <button onClick={restart}>Сыграть ещё</button>
        </p>
      )}
      <h2>Правила</h2>
      <p>
        Сдвигайте поле в одну из четырёх сторон. Одинаковые числа объединяются:
        2 + 2 = 4, 4 + 4 = 8 и так далее. Цель — получить 2048.
      </p>
      <p>
        За слияние начисляется значение новой плитки. После сдвига появляется 2
        или 4. Каждому числу соответствует своё лицо. Если сдвигов и слияний не
        осталось, игра заканчивается.
      </p>
      <p>
        Рекорд хранится в этом браузере для вашего аккаунта. При перезагрузке
        начинается новая игра.
      </p>
    </section>
  );
}
