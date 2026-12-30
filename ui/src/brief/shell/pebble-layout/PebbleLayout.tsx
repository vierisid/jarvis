import React, { createContext, useContext, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import type { BriefShellPort } from "../../contracts";
import { BriefIconButton, BriefTooltip } from "../../components/controls";
import { BriefBrand } from "../../styles/BriefBrand";
import { useBriefMotion } from "../../motion";
import { PanelEdge, usePanelWidth, within } from "../../components/panel-edge/PanelEdge";
import { dockGeometry, pebbleGeometry, PEBBLE_SIZE } from "./layout";
import "./pebble.css";
import { CompanionContext } from "./PebbleCompanion";

/** The composition root supplies its ONE existing conversation. This host never
 * creates a thread, connection, request, microphone, or persistence layer. */
export interface BriefConversationBinding {
  source: "live" | "fixture";
  content: React.ReactNode;
}
export interface PebbleWorkspace {
  open: boolean;
  layout: "split" | "single";
  workingWidth: number;
  conversationWidth: number;
}
const WorkspaceContext = createContext<PebbleWorkspace>({ open: false, layout: "split", workingWidth: 0, conversationWidth: 0 });
/** Rooms can adapt their existing composition without replacing/remounting it.
 * CSS container queries on brief-work are preferred for purely visual changes. */
export const usePebbleWorkspace = () => useContext(WorkspaceContext);

export function PebbleLayout({ shell, enabled, conversation, children, reducedMotion = false, home = false, docked = false, floating = true }: {
  shell: BriefShellPort; enabled: boolean; conversation?: BriefConversationBinding;
  children: React.ReactNode; reducedMotion?: boolean;
  /** The landing view is the conversation itself: it fills the workspace and cannot be closed. */
  home?: boolean;
  /** The conversation stands beside the page as a full-height column, or under it in a narrow window. It cannot be closed. */
  docked?: boolean;
  /** Without it the conversation lives on the landing view and docked pages only: other pages show no button for it, and it
   * comes and goes with that page at once. It stays mounted, so a draft and a running answer are kept. */
  floating?: boolean;
}) {
  const id = useId();
  const host = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const work = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [companion, setCompanion] = useState<HTMLElement | null>(null);
  const [companionPresent, setCompanionPresent] = useState(false);
  const [companionHeight, setCompanionHeight] = useState(0);
  const companionContext = useMemo(() => ({ target: companion, setPresent: setCompanionPresent }), [companion]);
  const valid = conversation?.source === (shell.mode === "preview" ? "fixture" : "live");
  const available = enabled && valid && (home || docked || floating);
  const full = available && home, dock = available && docked && !home;
  const open = available && (shell.chatOpen || full || dock);
  const geometry = full
    ? { single: true, inset: 0, panelWidth: size.width, panelHeight: size.height, reservedWidth: 0 }
    : dock ? dockGeometry(size.width, size.height)
    : pebbleGeometry(size.width, size.height);
  const { single, inset } = geometry;
  // Beside a page the conversation can be made wider or narrower; the page always keeps a workable width.
  const under = dock && geometry.reservedWidth === 0;
  const sizing = { initial: geometry.panelWidth, min: 320, max: Math.max(320, size.width - (dock ? 460 : 520)) };
  const [chosen, setChosen] = usePanelWidth("chat", { initial: 0, min: 320, max: 2000 }), [dragging, setDragging] = useState(false);
  const sized = !single && !full && !under && chosen > 0;
  const panelWidth = sized ? within(chosen, sizing) : geometry.panelWidth;
  const reservedWidth = sized ? panelWidth + inset : geometry.reservedWidth;
  // Short windows must leave room for the composer and its close control.
  const showCompanion = companionPresent && !full && !dock && (!open || size.height >= 640);
  const panelHeight = Math.max(0, geometry.panelHeight - (showCompanion ? (companionHeight || 152) + 24 + 32 - inset : 0));
  // Resizing the enclosing workspace follows that boundary directly. Only an
  // explicit open/close animates these surfaces, avoiding compounded sidebar lag.
  const previous = useRef({ open, ...size });
  const resizing = !floating || dragging || previous.current.open === open && (previous.current.width !== size.width || previous.current.height !== size.height);
  const reserve = useBriefMotion<HTMLDivElement>({ width: open ? reservedWidth : 0 },
    { kind: "reflow", active: open, immediate: resizing, reduced: reducedMotion });
  const surface = useBriefMotion<HTMLElement>({ width: open ? panelWidth : PEBBLE_SIZE, height: open ? panelHeight : PEBBLE_SIZE },
    { kind: "reflow", active: open, immediate: resizing, reduced: reducedMotion });
  const panelBody = useBriefMotion<HTMLDivElement>({ opacity: open ? 1 : 0 },
    { kind: "reveal", active: open, immediate: !floating, reduced: reducedMotion });
  const wasOpen = useRef(false);
  // Browsers show a focus ring when focus moves here from a text field, even after a click.
  const pointerLast = useRef(false);
  useLayoutEffect(() => {
    const pointer = () => { pointerLast.current = true; }, key = () => { pointerLast.current = false; };
    document.addEventListener("pointerdown", pointer, true); document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", pointer, true); document.removeEventListener("keydown", key, true); };
  }, []);
  useLayoutEffect(() => { previous.current = { open, ...size }; });
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      setSize(current => current.width === width && current.height === height ? current : { width, height });
    };
    measure();
    const observer = new ResizeObserver(measure); observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (!companion) return;
    const measure = () => setCompanionHeight(companionPresent ? companion.getBoundingClientRect().height : 0);
    measure();
    const observer = new ResizeObserver(measure); observer.observe(companion);
    return () => observer.disconnect();
  }, [companion, companionPresent, open, single]);
  useLayoutEffect(() => {
    const element = host.current;
    const main = work.current?.querySelector("main");
    if (!element || !main) return;
    const followScroll = () => element.style.setProperty("--pebble-work-scroll", `${-main.scrollTop}px`);
    followScroll(); main.addEventListener("scroll", followScroll);
    return () => main.removeEventListener("scroll", followScroll);
  }, []);
  useLayoutEffect(() => {
    const main = work.current?.querySelector("main");
    if (!companion || !companionPresent || open || !main) return;
    // The stable portal is outside main's native scroll chain. Only the closed
    // room companion forwards wheel input; the open goal keeps its own scroll.
    const wheel = (event: WheelEvent) => forwardCompanionWheel(event, companion, main);
    companion.addEventListener("wheel", wheel, { passive: false });
    return () => companion.removeEventListener("wheel", wheel);
  }, [companion, companionPresent, open]);
  useLayoutEffect(() => {
    if (dock) { /* The page is what was opened: the chat beside it does not take the cursor. */ }
    else if (open && !wasOpen.current) {
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      // The composer is at the origin and can be focused without scrolling the
      // still-unfolding surface. Conversation implementations opt in explicitly.
      (panelBody.current?.querySelector<HTMLElement>("[data-pebble-focus]") ?? panelBody.current)?.focus({ preventScroll: true });
    } else if (!open && wasOpen.current) {
      // Do not steal focus from a room action or a menu on capability changes.
      const focused = document.activeElement;
      if (!focused || focused === document.body || panelBody.current?.contains(focused)) restoreFocus();
    }
    wasOpen.current = open;
  }, [open]);
  useLayoutEffect(() => {
    // A resize into the single-pane fallback must not strand focus in hidden work.
    if (open && single && work.current?.contains(document.activeElement)) panelBody.current?.focus({ preventScroll: true });
  }, [open, single]);
  function restoreFocus() {
    const origin = returnFocus.current;
    const usable = origin?.isConnected && origin !== document.body && !origin.closest("[inert], [aria-hidden='true']");
    const target = usable ? origin : available ? opener.current : work.current?.querySelector<HTMLElement>("main");
    if (target && target === opener.current && pointerLast.current) target.setAttribute("data-quiet-focus", "");
    target?.focus({ preventScroll: true });
  }
  function close() { if (!full && !dock) shell.setChatOpen(false); }
  const value: PebbleWorkspace = { open, layout: single ? "single" : "split",
    workingWidth: size.width - (open ? reservedWidth : 0), conversationWidth: panelWidth };
  return <WorkspaceContext.Provider value={value}><CompanionContext.Provider value={companionContext}>
    <div className="brief-pebble-layout" ref={host} data-pebble-open={open} data-pebble-layout={single ? "single" : "split"}
      data-pebble-available={available} data-pebble-companion={companionPresent} data-pebble-home={full} data-pebble-dock={dock ? under ? "under" : "beside" : undefined}
      style={{ "--pebble-inset": `${inset}px`, "--pebble-companion-height": `${companionHeight}px` } as React.CSSProperties}>
      <div className="brief-pebble-work" ref={work} inert={open && single} aria-hidden={open && single || undefined} style={under ? { marginBottom: panelHeight } : undefined}>
        {children}
      </div>
      <div className="brief-pebble-reserve" ref={reserve} aria-hidden="true" />
      <div className="brief-pebble-companion-viewport" inert={!showCompanion} aria-hidden={!showCompanion} style={{ visibility: showCompanion ? 'visible' : 'hidden' }}>
        <div ref={setCompanion} role={companionPresent ? "complementary" : undefined} className="brief-pebble-companion" aria-label={companionPresent ? "Main goal" : undefined} data-compact={open || single} hidden={!companionPresent}
          style={{ width: open || single ? panelWidth : 306 }} />
      </div>
      <section ref={surface} id={id} className="brief-pebble-surface" aria-label="Conversation" aria-hidden={!open} inert={!open}>
        <div className="brief-pebble-reading" ref={panelBody} tabIndex={-1} style={{ width: panelWidth, height: panelHeight }}
          onKeyDown={event => {
            if (event.key === "Escape" && !full && !dock && !event.defaultPrevented && !event.nativeEvent.isComposing) {
              event.preventDefault(); event.stopPropagation(); close();
            }
          }}>
          {open && !single && !full && !under && <PanelEdge label="Conversation width" side="left" width={panelWidth} {...sizing} onResize={setChosen} onDragging={setDragging} />}
          {!full && !dock && <BriefIconButton className="brief-pebble-close" label="Close conversation" icon={<X />} tooltip={false} onClick={close} />}
          <div className="brief-pebble-content">{valid ? conversation?.content : null}</div>
        </div>
      </section>
      <div className="brief-pebble-origin" aria-hidden={!available || open} inert={!available || open}>
        <BriefTooltip label="Open conversation" disabled={!available || open}>
          <button ref={opener} type="button" className="brief-pebble-opener" aria-label="Open conversation" aria-controls={id} aria-expanded={open}
            tabIndex={available && !open ? 0 : -1} onBlur={quietOff} onKeyDown={quietOff} onClick={() => shell.setChatOpen(true)}>
            <span className="brief-pebble-mark" aria-hidden="true"><BriefBrand /></span>
          </button>
        </BriefTooltip>
      </div>
    </div>
  </CompanionContext.Provider></WorkspaceContext.Provider>;
}

const quietOff = (event: React.SyntheticEvent<HTMLElement>) => event.currentTarget.removeAttribute("data-quiet-focus");

function forwardCompanionWheel(event: WheelEvent, companion: HTMLElement, main: HTMLElement) {
  if (event.defaultPrevented || !event.cancelable || event.ctrlKey || event.metaKey) return;
  const target = event.target instanceof Element ? event.target : null;
  // Leave native value-changing controls and scrollable goal content in charge.
  if (target?.closest('select, input[type="number"], input[type="range"]')) return;
  for (let node = target; node && companion.contains(node); node = node.parentElement) {
    const style = getComputedStyle(node);
    const ownsAxis = (delta: number, overflow: string, containment: string, offset: number, extent: number, viewport: number) =>
      delta !== 0 && /^(auto|scroll)$/.test(overflow) && (containment === "contain" || containment === "none"
        || (delta < 0 ? offset > 0 : offset + viewport < extent));
    if (ownsAxis(event.deltaY, style.overflowY, style.overscrollBehaviorY, node.scrollTop, node.scrollHeight, node.clientHeight)
      || ownsAxis(event.deltaX, style.overflowX, style.overscrollBehaviorX, node.scrollLeft, node.scrollWidth, node.clientWidth)) return;
  }
  const line = parseFloat(getComputedStyle(main).lineHeight) || 16;
  const scaleX = event.deltaMode === 1 ? line : event.deltaMode === 2 ? main.clientWidth : 1;
  const scaleY = event.deltaMode === 1 ? line : event.deltaMode === 2 ? main.clientHeight : 1;
  const top = Math.max(0, Math.min(main.scrollHeight - main.clientHeight, main.scrollTop + event.deltaY * scaleY));
  const left = Math.max(0, Math.min(main.scrollWidth - main.clientWidth, main.scrollLeft + event.deltaX * scaleX));
  if (top === main.scrollTop && left === main.scrollLeft) return;
  event.preventDefault();
  main.scrollTop = top; main.scrollLeft = left;
}
