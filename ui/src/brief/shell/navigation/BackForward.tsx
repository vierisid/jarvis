import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { BriefTooltip } from "../../components/controls";
import type { BriefRoute } from "../../contracts";

/** Somewhere the person has been: a page, or an agent's chat. */
export interface Place { key: string; route: BriefRoute; agentId: string | null }
const KEPT = 50;

/** Where the person has been in this window, in order, and where in that order they are now. */
export class PlaceHistory {
  private places: Place[] = [];
  private at = -1;
  private heading = -1;
  get back() { return this.at > 0; }
  get forward() { return this.at < this.places.length - 1; }
  get empty() { return !this.places.length; }
  /** `browser` is true when the browser's own back or forward led here, so that does not count as a new place. */
  visit(place: Place, browser = false): boolean {
    const heading = this.heading; this.heading = -1;
    if (this.places[this.at]?.key === place.key) return false;
    const known = [heading, ...(browser ? [this.at - 1, this.at + 1] : [])].find(index => this.places[index]?.key === place.key);
    if (known !== undefined) this.at = known;
    else { this.places = [...this.places.slice(0, this.at + 1), place].slice(-KEPT); this.at = this.places.length - 1; }
    return true;
  }
  /** The place one step away. The position itself moves only once the person has arrived. */
  aim(step: -1 | 1): Place | null {
    const place = this.places[this.at + step];
    if (!place) return null;
    this.heading = this.at + step; return place;
  }
  /** The place aimed at is gone, such as an agent that was let go. */
  drop() {
    if (this.heading < 0) return;
    this.places.splice(this.heading, 1);
    if (this.heading < this.at) this.at--;
    this.heading = -1;
  }
}

export interface BackForward { back: boolean; forward: boolean; go(step: -1 | 1): void }
/** Null wherever there is no history to move through, such as previews: then there are no buttons. */
export const BackForwardContext = createContext<BackForward | null>(null);

export function useBackForward(place: Place | null, open: (place: Place) => Promise<unknown>): BackForward {
  const history = useRef<PlaceHistory>(null as never); history.current ??= new PlaceHistory();
  const [, changed] = useState(0), browser = useRef(false), opening = useRef(open); opening.current = open;
  useEffect(() => {
    const moved = (event: Event) => { if (event.isTrusted) browser.current = true; };
    window.addEventListener("popstate", moved, true);
    return () => window.removeEventListener("popstate", moved, true);
  }, []);
  useEffect(() => {
    if (!place) return;
    const byBrowser = browser.current; browser.current = false;
    if (history.current.visit(place, byBrowser)) changed(count => count + 1);
  }, [place?.key]);
  return { back: history.current.back, forward: history.current.forward, go(step) {
    const target = history.current.aim(step);
    if (target) opening.current(target).catch(() => { history.current.drop(); changed(count => count + 1); });
  } };
}

export function BackForwardButtons() {
  const history = useContext(BackForwardContext);
  if (!history) return null;
  return <>
    <BriefTooltip label="Back" disabled={!history.back}><button type="button" className="brief-strip-button" aria-label="Back" disabled={!history.back} onClick={() => history.go(-1)}>
      <ArrowLeft size={16} strokeWidth={1.65} aria-hidden="true" /></button></BriefTooltip>
    <BriefTooltip label="Forward" disabled={!history.forward}><button type="button" className="brief-strip-button" aria-label="Forward" disabled={!history.forward} onClick={() => history.go(1)}>
      <ArrowRight size={16} strokeWidth={1.65} aria-hidden="true" /></button></BriefTooltip>
  </>;
}
