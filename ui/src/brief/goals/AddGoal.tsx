import React, { useState } from "react";
import { BriefInput, BriefSelect } from "../components/controls";
import type { GoalsController } from "./controller";
import { GOAL_LEVELS, type GoalDatum, type GoalLevelName } from "./model";

/** The end of the chosen day in the person's own time zone, as the old New goal dialog read it. */
export function deadlineOf(day: string): number | undefined {
  const parts = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!parts) return undefined;
  const date = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]), 23, 59, 0, 0);
  return Number.isNaN(date.getTime()) || date.getDate() !== Number(parts[3]) ? undefined : date.getTime();
}

/** Add a goal without leaving the page: its name, what kind it is, and a deadline if it has one. */
export function AddGoal({ controller, onDone }: { controller: GoalsController; onDone(added: boolean): void }) {
  const [title, setTitle] = useState("");
  const [level, setLevel] = useState<GoalLevelName>("task");
  const [day, setDay] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = title.trim();
    if (!name || busy) return;
    const deadline = day ? deadlineOf(day) : null;
    if (deadline === undefined) { setError("Enter a full date, or leave the deadline empty."); return; }
    if (deadline !== null && deadline < Date.now()) { setError("That date has passed. Pick today or a later date."); return; }
    setBusy(true); setError("");
    const result = await controller.create({ title: name, level, deadline });
    setBusy(false);
    if (result.ok) onDone(true); else setError(result.message);
  };
  return (
    <section className="brief-group" aria-label="Add a goal">
      <form className="brief-goal-add" onSubmit={event => void submit(event)}>
        <BriefInput label="Goal" placeholder="What do you want to achieve?" value={title} autoFocus autoComplete="off"
          disabled={busy} onChange={event => setTitle(event.target.value)} />
        <div className="brief-goal-add-pair">
          <BriefSelect label="Kind" value={level} disabled={busy} onChange={event => setLevel(event.target.value as GoalLevelName)}>
            {GOAL_LEVELS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </BriefSelect>
          <BriefInput label="Deadline, if it has one" type="date" value={day} disabled={busy} onChange={event => setDay(event.target.value)} />
        </div>
        <div className="brief-goal-add-actions">
          <button type="submit" className="brief-act" data-kind="primary" disabled={busy || !title.trim()}>{busy ? "Adding…" : "Add goal"}</button>
          <button type="button" className="brief-act" data-kind="plain" disabled={busy} onClick={() => onDone(false)}>Cancel</button>
        </div>
        {error && <p className="brief-page-note" data-error role="alert">{error}</p>}
      </form>
    </section>
  );
}

/** Change a goal's name where it stands, in place of its buttons. */
export function RenameGoal({ goal, controller, onDone }: { goal: GoalDatum; controller: GoalsController; onDone(renamed: boolean): void }) {
  const [title, setTitle] = useState(goal.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const name = title.trim();
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name || busy) return;
    if (name === goal.title) { onDone(false); return; }
    setBusy(true); setError("");
    const result = await controller.rename(goal, { title: name });
    setBusy(false);
    if (result.ok) onDone(true); else setError(result.message);
  };
  return (
    <form className="brief-goal-add brief-goal-rename" aria-label={`Rename ${goal.title}`} onSubmit={event => void submit(event)}>
      <BriefInput label="Name" value={title} autoFocus autoComplete="off" disabled={busy} onChange={event => setTitle(event.target.value)} />
      <div className="brief-goal-add-actions">
        <button type="submit" className="brief-act" data-kind="primary" disabled={busy || !name}>{busy ? "Saving…" : "Save name"}</button>
        <button type="button" className="brief-act" data-kind="plain" disabled={busy} onClick={() => onDone(false)}>Cancel</button>
      </div>
      {error && <p className="brief-page-note" data-error role="alert">{error}</p>}
    </form>
  );
}
