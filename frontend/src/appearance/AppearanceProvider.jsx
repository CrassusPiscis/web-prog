"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import {
  STYLE_KEY,
  MOTION_KEY,
  STYLES,
  pageKey,
  readStyles,
  styleFor,
} from "./preferences";
import "./appearance.css";

const backgrounds = ["xp", "netscap", "mariocloud", "cube"];
const gifs = [
  "cd",
  "burger",
  "doge",
  "cat",
  "walkman",
  "windowspaint",
  "vhs",
  "wifi",
  "penguin",
  "flipphone",
  "donut",
  "shiba",
];

function Collage({ paused }) {
  return (
    <div className="cache-decoration" aria-hidden="true">
      <div className="cache-wallpaper">
        {backgrounds.map((name) => (
          <div
            key={name}
            className="cache-panel"
            style={
              paused
                ? undefined
                : { backgroundImage: `url(/images/cachemonet/bg/${name}.gif)` }
            }
          />
        ))}
      </div>
      {!paused && (
        <div className="cache-stickers">
          {gifs.map((name, index) => (
            <img
              key={name}
              src={`/images/cachemonet/center/${name}.gif`}
              alt=""
              draggable="false"
              style={{
                "--sticker": index,
                "--column": index % 4,
                "--tilt": `${index % 2 ? 9 : -9}deg`,
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function AppearanceProvider({ children }) {
  const pathname = usePathname();
  const [settings, setSettings] = useState({});
  const [paused, setPaused] = useState(true);
  const [ready, setReady] = useState(false);
  const style = styleFor(settings, pathname);

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let pause = motion.matches;
    try {
      setSettings(readStyles(sessionStorage.getItem(STYLE_KEY)));
      pause = motion.matches || sessionStorage.getItem(MOTION_KEY) === "true";
    } catch {
      /* Per-tab in-memory choices still work without storage. */
    }
    setPaused(pause);
    setReady(true);
    const change = () => {
      if (motion.matches) setPaused(true);
    };
    motion.addEventListener("change", change);
    return () => motion.removeEventListener("change", change);
  }, []);

  function choose(event) {
    const value = event.target.value;
    if (!STYLES.includes(value)) return;
    const next = { ...settings, [pageKey(pathname)]: value };
    setSettings(next);
    try {
      sessionStorage.setItem(STYLE_KEY, JSON.stringify(next));
    } catch {
      /* Optional storage. */
    }
  }

  function toggleMotion() {
    const next = !paused;
    setPaused(next);
    try {
      sessionStorage.setItem(MOTION_KEY, String(next));
    } catch {
      /* Optional storage. */
    }
  }

  return (
    <div
      className="appearance-root"
      data-appearance={style}
      data-appearance-ready={ready}
    >
      <div
        className="appearance-toolbar"
        role="region"
        aria-label="Оформление страницы"
      >
        <label htmlFor="page-style">Стиль страницы:</label>
        <select
          id="page-style"
          value={style}
          onChange={choose}
          disabled={!ready}
        >
          <option value="standard">1. Стандартный</option>
          <option value="bare">2. Крайне ущербный</option>
          <option value="cachemonet">3. Cachemonet — GIF-коллаж</option>
        </select>
        <span className="appearance-scope">
          Для этой страницы в текущей вкладке
        </span>
        {style === "cachemonet" && (
          <>
            <button type="button" onClick={toggleMotion} aria-pressed={!paused}>
              {paused ? "Включить GIF" : "Отключить GIF"}
            </button>
            <a
              href="https://www.cachemonet.com/"
              target="_blank"
              rel="noreferrer"
            >
              GIF: cachemonet
            </a>
          </>
        )}
      </div>
      {style === "cachemonet" && <Collage paused={paused} />}
      <div className="appearance-content">{children}</div>
    </div>
  );
}
