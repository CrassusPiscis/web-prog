"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import styles from "./GameMusic.module.css";

const MUSIC_SRC = "/sounds/music/magic-mamaliga.mp3";
const VOLUME_KEY = "dorm-game-music-volume";

export default function GameMusic() {
  const pathname = usePathname();
  const isGame = pathname === "/game" || pathname === "/2048";
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [volume, setVolume] = useState(25);
  const [notice, setNotice] = useState("");
  const player = useRef(null);
  const level = useRef(25);
  const request = useRef(0);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(VOLUME_KEY);
      if (saved !== null && saved.trim() && Number.isFinite(Number(saved))) {
        level.current = Math.round(Math.max(0, Math.min(100, Number(saved))));
        setVolume(level.current);
      }
    } catch {
      /* Optional storage. */
    }
  }, []);

  useEffect(() => {
    const audio = player.current;
    if (!isGame || !audio) return;
    audio.src = MUSIC_SRC;
    audio.volume = level.current / 100;
    setPlaying(false);
    setWaiting(false);
    setNotice("");
    return () => {
      request.current++;
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    };
    // Both game routes keep this audio element and its playback position.
  }, [isGame]);

  async function toggle() {
    const audio = player.current;
    if (!audio) return;
    const ticket = ++request.current;
    if (!audio.paused || waiting) {
      audio.pause();
      setPlaying(false);
      setWaiting(false);
      return;
    }
    setNotice("");
    setWaiting(true);
    try {
      if (audio.error) audio.load();
      await audio.play();
    } catch (error) {
      if (ticket !== request.current) return;
      setPlaying(false);
      setNotice(
        error.name === "NotAllowedError"
          ? "Браузер заблокировал звук. Нажмите «Включить музыку» ещё раз."
          : "Не удалось загрузить музыку. Нажмите «Включить музыку», чтобы повторить.",
      );
    } finally {
      if (ticket === request.current) setWaiting(false);
    }
  }

  function changeVolume(event) {
    const next = Number(event.target.value);
    level.current = next;
    setVolume(next);
    if (player.current) player.current.volume = next / 100;
    try {
      localStorage.setItem(VOLUME_KEY, String(next));
    } catch {
      /* Optional storage. */
    }
  }

  if (!isGame) return null;
  return (
    <section
      className={styles.music}
      data-game-music
      aria-label="Фоновая музыка"
    >
      <div className={styles.controls}>
        <button type="button" onClick={toggle}>
          {waiting
            ? "Отменить загрузку музыки"
            : playing
              ? "Пауза"
              : "Включить музыку"}
        </button>
        <label className={styles.volume}>
          Громкость музыки: {volume}%
          <input
            type="range"
            min="0"
            max="100"
            step="1"
            value={volume}
            onChange={changeVolume}
            aria-label="Громкость музыки"
          />
        </label>
      </div>
      <span>OMFO — Magic Mamaliga</span>
      <audio
        ref={player}
        loop
        preload="none"
        hidden
        onPlay={() => setPlaying(true)}
        onPlaying={() => setWaiting(false)}
        onPause={() => setPlaying(false)}
        onError={() => {
          setPlaying(false);
          setWaiting(false);
          setNotice(
            "Не удалось загрузить музыку. Нажмите «Включить музыку», чтобы повторить.",
          );
        }}
      />
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
