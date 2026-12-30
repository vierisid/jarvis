import React, { useEffect, useRef } from "react";
import { useBriefReducedMotion } from "../../motion";
import "./face.css";

export type FaceMood = "idle" | "think" | "happy" | "rest";
/** The drop of the brand mark, in its own units (styles/assets/pillow-light.svg). */
const BODY = "M38 0H87A13 13 0 0 1 100 13V38A38 38 0 0 1 62 76H38A38 38 0 0 1 0 38A38 38 0 0 1 38 0Z";

/**
 * Pillow itself, the same character as in the notch: two eyes that blink now and then, look around while it thinks,
 * and, where `follow` is set, look at the pointer. It is a picture, so it says nothing to a screen reader.
 */
export function PillowFace({ mood = "idle", size = 28, follow = false }: { mood?: FaceMood; size?: number; follow?: boolean }) {
  const node = useRef<HTMLSpanElement>(null), reduced = useBriefReducedMotion();
  useEffect(() => {
    if (!follow || reduced) return;
    let calm: ReturnType<typeof setTimeout> | undefined;
    const look = (x: number, y: number) => { node.current?.style.setProperty("--look-x", x.toFixed(2)); node.current?.style.setProperty("--look-y", y.toFixed(2)); };
    const move = (event: PointerEvent) => {
      const box = node.current?.getBoundingClientRect();
      if (!box) return;
      const dx = event.clientX - (box.left + box.width / 2), dy = event.clientY - (box.top + box.height / 2);
      const far = Math.hypot(dx, dy) || 1, reach = Math.min(1, far / 240);
      look(dx / far * 13 * reach, dy / far * 9 * reach);
      clearTimeout(calm); calm = setTimeout(() => look(0, 0), 2400);
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => { window.removeEventListener("pointermove", move); clearTimeout(calm); };
  }, [follow, reduced]);
  return <span ref={node} className="brief-face" data-mood={mood} data-still={reduced || undefined} style={{ width: size, height: size * .76 }} aria-hidden="true">
    <svg viewBox="0 0 100 76" width={size} height={size * .76}>
      <path className="brief-face-body" d={BODY} />
      <g className="brief-face-eyes">
        {mood === "happy" ? <><path d="M31 43c3-9 13-9 16 0" /><path d="M53 43c3-9 13-9 16 0" /></>
          : <><rect x="35.2" y="25.68" width="12.6" height="24.64" rx="6.3" /><rect x="52.2" y="25.68" width="12.6" height="24.64" rx="6.3" /></>}
      </g>
    </svg>
  </span>;
}
