import React, { useCallback, useRef, useState } from "react";
import "./panel-edge.css";

const read = (key: string) => { try { return window.localStorage.getItem(`brief.panel.${key}`); } catch { return null; } };
const write = (key: string, value: string | null) => {
  try { if (value === null) window.localStorage.removeItem(`brief.panel.${key}`); else window.localStorage.setItem(`brief.panel.${key}`, value); }
  catch { /* The size still holds until the page is reloaded. */ }
};
export interface PanelSize { initial: number; min: number; max: number }
export const within = (value: number, { min, max }: Pick<PanelSize, "min" | "max">) => Math.round(Math.min(Math.max(min, max), Math.max(min, value)));

/** A panel's width, remembered in this browser. `null` goes back to the first width. */
export function usePanelWidth(key: string, size: PanelSize) {
  const [width, setWidth] = useState(() => { const saved = Number(read(key)); return saved ? within(saved, size) : size.initial; });
  const change = useCallback((next: number | null) => { write(key, next === null ? null : String(next)); setWidth(next ?? size.initial); }, [key, size.initial]);
  return [width, change] as const;
}
/** Whether a panel is open, remembered in this browser. */
export function usePanelOpen(key: string, initial: boolean) {
  const [open, setOpen] = useState(() => { const saved = read(`${key}.open`); return saved === null ? initial : saved === "true"; });
  const change = useCallback((next: boolean) => { write(`${key}.open`, String(next)); setOpen(next); }, [key]);
  return [open, change] as const;
}

interface Props extends PanelSize {
  label: string;
  /** The side of the panel this edge sits on. */
  side: "left" | "right";
  width: number;
  onResize(width: number | null): void;
  /** A panel that can close: dragging well under its smallest width closes it, dragging back out opens it, and a click on the edge toggles it when `click` is set. */
  closing?: { open: boolean; closed: number; click?: boolean; onOpen(open: boolean): void };
  onDragging?(dragging: boolean): void;
}
/** The separator between two panels: the resize pointer on hover, drag or arrow keys to size, double click for the first size. */
export function PanelEdge({ label, side, width, initial, min, max, onResize, closing, onDragging }: Props) {
  const drag = useRef<{ x: number; from: number; moved: boolean } | null>(null);
  const shown = closing && !closing.open ? closing.closed : width;
  const resize = (next: number) => {
    if (closing) {
      const open = next >= (closing.closed + min) / 2;
      if (open !== closing.open) closing.onOpen(open);
      if (!open) return;
    }
    onResize(within(next, { min, max }));
  };
  const finish = (event: React.PointerEvent<HTMLElement>) => {
    const current = drag.current; if (!current) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    document.documentElement.classList.remove("brief-resizing");
    onDragging?.(false);
    if (!current.moved && event.type === "pointerup" && closing?.click) closing.onOpen(!closing.open);
  };
  const grow = side === "right" ? "ArrowRight" : "ArrowLeft", shrink = side === "right" ? "ArrowLeft" : "ArrowRight";
  return <div className="brief-panel-edge" data-side={side} role="separator" tabIndex={0} aria-label={label} aria-orientation="vertical"
    aria-valuemin={closing?.closed ?? min} aria-valuemax={Math.max(min, max)} aria-valuenow={shown}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.preventDefault(); event.currentTarget.setPointerCapture?.(event.pointerId);
      drag.current = { x: event.clientX, from: shown, moved: false };
    }}
    onPointerMove={event => {
      const current = drag.current; if (!current) return;
      const by = (event.clientX - current.x) * (side === "right" ? 1 : -1);
      if (!current.moved) {
        if (Math.abs(by) < 4) return;
        current.moved = true; document.documentElement.classList.add("brief-resizing"); onDragging?.(true);
      }
      resize(current.from + by);
    }}
    onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
    onDoubleClick={() => { if (!closing?.click) onResize(null); }}
    onKeyDown={event => {
      if (event.key === grow) { if (closing && !closing.open) closing.onOpen(true); else resize(width + 16); }
      else if (event.key === shrink) { if (closing?.open && width <= min) closing.onOpen(false); else if (!closing || closing.open) resize(width - 16); }
      else if ((event.key === "Enter" || event.key === " ") && closing) closing.onOpen(!closing.open);
      else return;
      event.preventDefault(); event.stopPropagation();
    }} />;
}
