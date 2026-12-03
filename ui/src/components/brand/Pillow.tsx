import React from "react";
import "./pillow.css";

/* The Pillow mark, from the brand system (brand book, boards "Symbol" and
   "Wordmark"). The shapes below are the brand's own numbers. Do not redraw
   them, and do not add a second version anywhere in the dashboard: every
   screen that shows the mark shows it through this file.

   The rules that come with it:
   - On a dark ground the drop is citron with black eyes. On a light ground it
     is black with citron eyes. The ground is read from the nearest
     `data-theme` (or `data-brief-theme`) above the mark.
   - From 40 px up the drop is the rendered cushion. Below that it is flat, and
     under 30 px its eyes are drawn wider so they still read.
   - Beside the symbol the word is written with plain l. Alone, its two l are
     the eyes, and on a light ground they take an ink outline.
   - The drop never smiles. Resting, its eyes are half closed. */

const DROP = "M38 0H87A13 13 0 0 1 100 13V38A38 38 0 0 1 62 76H38A38 38 0 0 1 0 38A38 38 0 0 1 38 0Z";
const EYES: ReadonlyArray<readonly [number, number, number, number]> = [[37, 27, 9, 22], [54, 27, 9, 22]];

/** What the eyes are doing. `work` is the look to the side, used while it thinks. */
export type PillowFace = "awake" | "listen" | "work" | "rest";

export const PILLOW_SOFT_FROM = 40;
export const PILLOW_WIDE_EYES_UNDER = 30;

export interface PillowSymbolProps {
  /** Width of the drop in px; its height is 76% of that. Left out, the
   *  stylesheet sets the width (the box keeps the drop's proportion). */
  size?: number;
  face?: PillowFace;
  /** An irregular blink, for a mark that stands still for long. */
  blink?: boolean;
  /** The rendered cushion or the flat drop. Left out, the size decides. */
  soft?: boolean;
  /** Read aloud when given. Without it the mark is decoration. */
  label?: string;
  className?: string;
  style?: React.CSSProperties;
}

export function PillowSymbol({ size, face = "awake", blink = false, soft, label, className, style }: PillowSymbolProps) {
  // Only the awake face is rendered for both grounds, so a face that says
  // something is always the flat drop, whose eyes can move.
  const cushion = (soft ?? (size !== undefined && size >= PILLOW_SOFT_FROM)) && face === "awake";
  const named = label ? { role: "img", "aria-label": label } : { "aria-hidden": true };
  const box: React.CSSProperties = size === undefined ? { ...style } : { width: size, height: size * 0.76, ...style };
  const cls = "pillow-symbol" + (className ? " " + className : "");
  if (cushion) {
    return (
      <span className={cls + " pillow-symbol--soft"} style={box} {...named}>
        {/* Pictures of the rendered drop, set by the stylesheet: decoration, so no <img>. */}
        <span className="pillow-symbol__pic pillow-symbol__on-light" />
        <span className="pillow-symbol__pic pillow-symbol__on-dark" />
        {blink && <span className="pillow-symbol__pic pillow-symbol__on-light pillow-symbol__lid" />}
        {blink && <span className="pillow-symbol__pic pillow-symbol__on-dark pillow-symbol__lid" />}
      </span>
    );
  }
  const wide = size !== undefined && size < PILLOW_WIDE_EYES_UNDER;
  return (
    <svg className={cls} data-face={face} data-blink={blink || undefined} viewBox="0 0 100 76" style={box} {...named}>
      <path className="pillow-symbol__body" d={DROP} />
      {EYES.map(([x, y, w, h]) => {
        const [ex, ey, ew, eh] = wide ? [x - w * 0.2, y - h * 0.06, w * 1.4, h * 1.12] : [x, y, w, h];
        return <rect key={x} className="pillow-symbol__eye" x={ex} y={ey} width={ew} height={eh} rx={ew / 2} />;
      })}
    </svg>
  );
}

export interface PillowWordProps {
  /** Width of the word in px; the brand's floor is 64. Left out, the
   *  stylesheet sets the width. */
  width?: number;
  /** Beside the symbol: the two l stay plain. */
  plain?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

export function PillowWord({ width, plain = false, className, style }: PillowWordProps) {
  return (
    <svg className={"pillow-word" + (className ? " " + className : "")} viewBox="-12 8 373.5 166" role="img" aria-label="Pillow"
      style={width === undefined ? style : { width, height: width * 166 / 373.5, ...style }}>
      <g className="pillow-word__letters">
        <path d="M0 63V160" /><circle cx="30" cy="92" r="30" /><path d="M91 63V122" />
        <circle cx="219.5" cy="92" r="30" /><path d="M273.5 64l19 56 19-44 19 44 19-56" />
        {plain && <path d="M123.5 24V122" />}
        {plain && <path d="M157.5 24V122" />}
      </g>
      <circle className="pillow-word__dot" cx="91" cy="34" r="10.5" />
      {!plain && <rect className="pillow-word__eye" x="116" y="16.5" width="15" height="113" rx="7.5" />}
      {!plain && <rect className="pillow-word__eye" x="150" y="16.5" width="15" height="113" rx="7.5" />}
    </svg>
  );
}

export interface PillowLockupProps {
  /** Width of the drop in px. The word is set to match it. */
  size: number;
  face?: PillowFace;
  className?: string;
}

/** Symbol and word together, the word with plain l. The word carries the name; the drop is decoration. */
export function PillowLockup({ size, face, className }: PillowLockupProps) {
  return (
    <span className={"pillow-lockup" + (className ? " " + className : "")} style={{ gap: size * 0.3 }}>
      <PillowSymbol size={size} face={face} />
      <PillowWord width={size * 2.42} plain />
    </span>
  );
}
