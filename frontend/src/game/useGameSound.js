"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export const MOVE_SOUNDS = [
  "/sounds/game/original-fah.mp3",
  "/sounds/game/shotgun-fah.mp3",
  "/sounds/game/fah-perfect-sync.mp3",
  "/sounds/game/oh-my-god-meme.mp3",
];
const STORAGE_KEY = "dorm-game-sound";

export function useGameSound() {
  const [enabled, setEnabled] = useState(true);
  const allowed = useRef(true);
  const player = useRef(null);

  const stop = useCallback(() => {
    const audio = player.current;
    if (!audio) return;
    audio.pause();
    // A restart can happen before the first MP3 has loaded its metadata.
    try {
      audio.currentTime = 0;
    } catch {
      /* Nothing to rewind yet. */
    }
  }, []);

  useEffect(() => {
    const audio = new Audio();
    audio.preload = "auto";
    audio.volume = 0.65;
    player.current = audio;
    function apply(value) {
      allowed.current = value !== "off";
      setEnabled(allowed.current);
      if (!allowed.current) stop();
    }
    try {
      apply(localStorage.getItem(STORAGE_KEY));
    } catch {
      /* Storage is optional. */
    }
    function storage(event) {
      if (event.key === STORAGE_KEY || event.key === null)
        apply(event.newValue);
    }
    window.addEventListener("storage", storage);
    return () => {
      window.removeEventListener("storage", storage);
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      player.current = null;
    };
  }, [stop]);

  const toggle = useCallback(() => {
    allowed.current = !allowed.current;
    setEnabled(allowed.current);
    if (!allowed.current) stop();
    try {
      localStorage.setItem(STORAGE_KEY, allowed.current ? "on" : "off");
    } catch {
      /* The switch still works without browser storage. */
    }
  }, [stop]);

  const playMove = useCallback(() => {
    const audio = player.current;
    if (!allowed.current || !audio) return;
    stop();
    audio.src = MOVE_SOUNDS[Math.floor(Math.random() * MOVE_SOUNDS.length)];
    // Called directly from the move handler. Audio failure must never block play.
    try {
      audio.play()?.catch(() => {});
    } catch {
      /* Browser audio is unavailable. */
    }
  }, [stop]);

  return { enabled, toggle, playMove, stop };
}
