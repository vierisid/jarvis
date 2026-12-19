import React, { useEffect, useState } from "react";
import { Brain, ChevronDown, Puzzle } from "lucide-react";
import { activityText, type Activity, type ReplyTurn } from "../message/model";

export interface SavedFact { factId: string; sentence: string }
const millis = (at: number) => at < 1e12 ? at * 1000 : at;

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const seconds = Math.floor((now - millis(since)) / 1000);
  return seconds >= 5 ? <span className="brief-working-seconds">{seconds}s</span> : null;
}

/** The one line that says a turn is under way: "Thinking", or the step being done. Only what the
 *  server reports is shown; the model's own reasoning never reaches this page. */
export function WorkingLine({ avatar, activities, turn, connected, paused = false, reduced, expanded, toggle, listId }: {
  avatar: React.ReactNode; activities: Activity[]; turn?: ReplyTurn; connected: boolean; reduced: boolean;
  /** Waiting for the person: the step stays named, and nothing moves or counts. */
  paused?: boolean;
  expanded: boolean; toggle(): void; listId: string;
}) {
  const current = connected ? activities.findLast(step => step.phase === "started" && step.live) : undefined;
  const step = current ? activityText(current) : "";
  const text = !connected ? "Reconnecting" : !current ? (paused ? "Waiting" : "Thinking") : step === "Activity in progress." ? "Working" : step.replace(/\.$/, "");
  return <div className="brief-response-working" data-reduced={reduced}>
    <span className="brief-working-avatar" aria-hidden="true">{avatar}</span>
    <span className="brief-working-text" data-current={connected && !paused}>{text}</span>
    {turn && connected && !paused && <Elapsed since={turn.createdAt} />}
    {activities.length > 0 && <button type="button" className="brief-activity-toggle" aria-label={expanded ? "Hide steps" : "Show steps"}
      aria-expanded={expanded} aria-controls={listId} onClick={toggle} data-reading-anchor="activity-toggle">
      <ChevronDown size={14} strokeWidth={1.65} aria-hidden="true" /></button>}
  </div>;
}

/** After the turn: how many steps it took, and whether something was saved. The saved part never hides. */
export function StepsSummary({ activities, saved, expanded, toggle, listId }: {
  activities: Activity[]; saved: readonly SavedFact[]; expanded: boolean; toggle(): void; listId: string;
}) {
  const count = activities.length, failed = activities.filter(step => step.phase === "failed").length;
  if (!count && !saved.length) return null;
  const quiet = saved.length ? "" : " brief-meta-quiet";
  return <button type="button" className={`brief-activity-toggle${quiet}`} aria-expanded={expanded} aria-controls={listId} onClick={toggle} data-reading-anchor="activity-toggle">
    {saved.length > 0 && <span className="brief-steps-saved"><Brain size={14} strokeWidth={1.65} aria-hidden="true" />Saved to memory</span>}
    {count > 0 && <span className="brief-steps-count brief-meta-quiet">{saved.length ? "· " : ""}{count} {count === 1 ? "step" : "steps"}{failed ? ` · ${failed} failed` : ""}</span>}
    <ChevronDown className="brief-meta-quiet" size={14} strokeWidth={1.65} aria-hidden="true" />
  </button>;
}

export function StepsList({ id, activities, saved, openMemory, running }: {
  /** A step still open after its turn ended never finished, and is said so. */
  running: boolean; id: string; activities: Activity[]; saved: readonly SavedFact[]; openMemory?: (factId: string) => void;
}) {
  return <ol id={id} className="brief-activity-list">
    {activities.map(step => <li key={step.activityId} data-activity-id={step.activityId} data-failed={step.phase === "failed"} data-reading-anchor={`activity:${step.activityId}`}>
      <Puzzle size={14} strokeWidth={1.65} aria-hidden="true" /><span>{step.phase === "started" && !running && activityText(step) === "Activity in progress." ? "Activity did not finish." : activityText(step)}</span>
      {step.phase === "started" && !running && <span className="brief-step-state">Unfinished</span>}</li>)}
    {saved.map(fact => <li key={fact.factId} data-saved="true"><Brain size={14} strokeWidth={1.65} aria-hidden="true" />
      {openMemory ? <button type="button" onClick={() => openMemory(fact.factId)}>Saved: {fact.sentence}</button> : <span>Saved: {fact.sentence}</span>}</li>)}
  </ol>;
}
