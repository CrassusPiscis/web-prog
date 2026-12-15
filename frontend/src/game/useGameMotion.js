"use client";

import { useCallback, useEffect, useRef } from "react";

// Every phase resolves on finish or cancellation. Restart/unmount invalidates
// pending phases, so their continuations cannot update a new round.
export function useGameMotion() {
  const active = useRef(new Set());
  const generation = useRef(0);
  const cancel = useCallback(() => {
    generation.current++;
    for (const animation of active.current) animation.cancel();
    active.current.clear();
  }, []);
  useEffect(() => cancel, [cancel]);

  const run = useCallback(async (items, duration = 180) => {
    const ticket = generation.current;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      return true;
    const animations = items
      .filter((item) => item.element?.animate)
      .map((item) => {
        const animation = item.element.animate(item.frames, {
          duration,
          easing: "cubic-bezier(.22,.7,.25,1)",
          fill: "both",
          ...item.options,
        });
        active.current.add(animation);
        return animation;
      });
    await Promise.allSettled(animations.map((animation) => animation.finished));
    for (const animation of animations) {
      animation.cancel();
      active.current.delete(animation);
    }
    return ticket === generation.current;
  }, []);
  return { run, cancel };
}
