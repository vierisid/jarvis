import React, { useState } from "react";
import { BriefSelect } from "../components/controls";
import type { ContextRule, PerActionOverride } from "../../v2/rooms/authority/useAuthorityData";
import { useAuthorityLive } from "./live";
import { ACTION_CATEGORIES, CATEGORY_LABELS, type ActionCategory } from "./model";

type Result = { ok: boolean; message: string };
type Transition = "pause" | "resume" | "kill" | "reset";

/** What the two groups read and do. The live page fills it from the authority data the old dashboard already used. */
export interface AuthorityAdvancedData {
  /** Undefined while the state is not known. */
  emergency: "normal" | "paused" | "killed" | undefined;
  /** Null until the saved rules are read. */
  overrides: readonly PerActionOverride[] | null;
  rules: readonly ContextRule[];
  setEmergency(transition: Transition): Promise<Result>;
  setOverride(action: ActionCategory, allow: boolean): Promise<Result>;
  removeOverride(index: number): Promise<Result>;
  removeRule(id: string): Promise<Result>;
}

const label = (action: string) => CATEGORY_LABELS[action as ActionCategory] ?? action.replace(/_/g, " ");
const overrideText = (rule: PerActionOverride) =>
  `${!rule.allowed ? "Never allowed" : rule.requires_approval ? "Allowed after you approve" : "Always allowed"}${rule.role_id ? ` · ${rule.role_id} only` : ""}`;
const ruleText = (rule: ContextRule) =>
  `${rule.effect === "allow" ? "Allowed" : rule.effect === "deny" ? "Never allowed" : "Asks first"} · ${
    rule.condition === "always" ? "always" : rule.condition === "time_range" ? "at set hours" : "for one tool"}`;

/** Overrides and pause or stop, on the Authority page itself. Each change is saved as it is made. */
/** `part` draws one of the two groups alone: pause or stop sits at the top of the page, the rules under Advanced. */
export function AuthorityAdvancedView({ data, part }: { data: AuthorityAdvancedData; part?: "pause" | "rules" }) {
  const [action, setAction] = useState<ActionCategory>("send_email");
  const [allow, setAllow] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [note, setNote] = useState<{ where: "rules" | "stop"; text: string } | null>(null);
  const run = async (where: "rules" | "stop", work: () => Promise<Result>, done: string) => {
    setBusy(true);
    try {
      const result = await work();
      setNote({ where, text: result.ok ? done : `That did not work: ${result.message}` });
    } finally {
      setBusy(false);
      setConfirmStop(false);
    }
  };
  const { emergency, overrides, rules } = data;
  const stopped = emergency === "killed", paused = emergency === "paused";
  return <>
    {part !== "pause" && <section className="brief-group" aria-labelledby="authority-overrides-heading">
      <h2 className="brief-group-label" id="authority-overrides-heading">Overrides</h2>
      <ul className="brief-list brief-authority-overrides">
        {overrides === null && <li><div className="brief-row"><span className="brief-row-sub">Loading overrides…</span></div></li>}
        {overrides?.length === 0 && rules.length === 0 && <li><div className="brief-row">
          <span className="brief-row-sub">No overrides. The level and the switches above decide everything.</span>
        </div></li>}
        {overrides?.map((rule, index) => <li key={`${rule.action}:${rule.role_id ?? ""}:${index}`}><div className="brief-row">
          <span className="brief-row-copy">
            <span className="brief-row-title">{label(rule.action)}</span>
            <span className="brief-row-sub">{overrideText(rule)}</span>
          </span>
          <button type="button" className="brief-act" data-kind="plain" disabled={busy} aria-label={`Remove the override for ${label(rule.action)}`}
            onClick={() => void run("rules", () => data.removeOverride(index), "Override removed.")}>Remove</button>
        </div></li>)}
        {rules.map(rule => <li key={rule.id}><div className="brief-row">
          <span className="brief-row-copy">
            <span className="brief-row-title">{rule.description || label(rule.action)}</span>
            <span className="brief-row-sub">{label(rule.action)} · {ruleText(rule)}</span>
          </span>
          <button type="button" className="brief-act" data-kind="plain" disabled={busy} aria-label={`Remove the rule ${rule.description || label(rule.action)}`}
            onClick={() => void run("rules", () => data.removeRule(rule.id), "Rule removed.")}>Remove</button>
        </div></li>)}
        {overrides !== null && <li><div className="brief-row brief-authority-add">
          <BriefSelect label="Action" value={action} disabled={busy} onChange={event => setAction(event.target.value as ActionCategory)}>
            {ACTION_CATEGORIES.map(category => <option key={category} value={category}>{CATEGORY_LABELS[category]}</option>)}
          </BriefSelect>
          <BriefSelect label="Rule" value={allow ? "allow" : "deny"} disabled={busy} onChange={event => setAllow(event.target.value === "allow")}>
            <option value="allow">Always allow</option>
            <option value="deny">Never allow</option>
          </BriefSelect>
          <button type="button" className="brief-act" disabled={busy}
            onClick={() => void run("rules", () => data.setOverride(action, allow), "Override added.")}>Add override</button>
        </div></li>}
      </ul>
      <p className="brief-page-note" role="status" aria-live="polite">
        {note?.where === "rules" ? note.text : "An override decides one kind of action, whatever the level says. Never allow always wins over Always allow."}
      </p>
    </section>}
    {part !== "rules" && <section className="brief-group" aria-labelledby="authority-stop-heading">
      <h2 className="brief-group-label" id="authority-stop-heading">Pause or stop</h2>
      <ul className="brief-list">
        <li><div className="brief-row">
          <span className="brief-row-copy">
            <span className="brief-row-title">Pause Pillow</span>
            <span className="brief-row-sub">{paused ? "Paused. Tool actions wait until you resume."
              : stopped ? "Stopped. Reset below to use Pillow again."
              : "Holds every tool action until you resume."}</span>
          </span>
          <button type="button" className="brief-act" disabled={busy || stopped}
            onClick={() => void run("stop", () => data.setEmergency(paused ? "resume" : "pause"), paused ? "Pillow is running again." : "Pillow is paused.")}>
            {paused ? "Resume" : "Pause"}
          </button>
        </div></li>
        <li><div className="brief-row">
          <span className="brief-row-copy">
            <span className="brief-row-title">Stop everything</span>
            <span className="brief-row-sub">{stopped ? "Stopped. Tools are refused and agent runs are ended until you reset."
              : "Refuses every tool and ends agent runs until you reset."}</span>
          </span>
          {stopped
            ? <button type="button" className="brief-act" disabled={busy}
                onClick={() => void run("stop", () => data.setEmergency("reset"), "Pillow is running again.")}>Reset</button>
            : confirmStop
              ? <span className="brief-authority-confirm">
                  <button type="button" className="brief-act" data-kind="plain" disabled={busy} onClick={() => setConfirmStop(false)}>Cancel</button>
                  <button type="button" className="brief-act" data-kind="danger" disabled={busy}
                    onClick={() => void run("stop", () => data.setEmergency("kill"), "Pillow is stopped.")}>Stop now</button>
                </span>
              : <button type="button" className="brief-act" data-kind="danger" disabled={busy} onClick={() => setConfirmStop(true)}>Stop</button>}
        </div></li>
      </ul>
      <p className="brief-page-note" role="status" aria-live="polite">
        {note?.where === "stop" ? note.text : emergency === undefined ? "The current state could not be read." : ""}
      </p>
    </section>}
  </>;
}

/** The live groups. The reads and writes are the ones the old Authority screen made. */
export function AuthorityAdvanced({ part }: { part?: "pause" | "rules" }) {
  const data = useAuthorityLive();
  const config = data.config;
  return <AuthorityAdvancedView part={part} data={{
    emergency: data.status?.emergency_state,
    overrides: config ? config.overrides : null,
    rules: config?.context_rules ?? [],
    setEmergency: data.setEmergency,
    setOverride: (action, allow) => data.quickOverride(action as Parameters<typeof data.quickOverride>[0], allow),
    removeOverride: index => data.updateConfig({ overrides: (config?.overrides ?? []).filter((_, at) => at !== index) }),
    removeRule: id => data.updateConfig({ context_rules: (config?.context_rules ?? []).filter(rule => rule.id !== id) }),
  }} />;
}
