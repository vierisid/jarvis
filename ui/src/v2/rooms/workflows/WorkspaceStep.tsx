import React, { createContext, useContext } from "react";
import { Handle, Position } from "@xyflow/react";
import { Bell, Box, CalendarClock, Code2, GitBranch, Play, Plus, Repeat2, ShieldAlert, ShieldCheck, Sparkles, SquareDashed, Webhook, Zap } from "lucide-react";
import type { StepCard, StepCardIcon } from "./workspace-card";

/** Adds a step at a free connection point. Absent on a read-only canvas, which then offers no plus buttons. */
export const AddStepAt = createContext<((stepName: string, handleId: string, at: { x: number; y: number }) => void) | null>(null);

export const STEP_ICONS: Record<StepCardIcon, typeof Box> = {
  manual: Play, schedule: CalendarClock, webhook: Webhook, event: Zap, ai: Sparkles, notify: Bell,
  app: Box, code: Code2, loop: Repeat2, branch: GitBranch, empty: SquareDashed,
};

function Port({ stepName, id, used, label }: { stepName: string; id: string; used: boolean; label: string }) {
  const add = useContext(AddStepAt);
  const free = !used && !!add;
  const open = (element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    add?.(stepName, id, { x: rect.right + 8, y: rect.top });
  };
  // Click adds a step; a drag connects to a loose one.
  return (
    <Handle
      type="source"
      position={Position.Right}
      id={id}
      className={`wf-handle wf-handle--source ${used ? "wf-handle--used" : ""} ${free ? "wf-handle--add" : ""}`}
      isConnectableStart={!used}
      isConnectableEnd={false}
      {...(free ? {
        role: "button", tabIndex: 0, title: label, "aria-label": label,
        onClick: (event: React.MouseEvent<HTMLDivElement>) => { event.stopPropagation(); open(event.currentTarget); },
        onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault(); event.stopPropagation(); open(event.currentTarget);
        },
      } : {})}
    >
      {free ? <Plus size={14} aria-hidden="true" /> : null}
    </Handle>
  );
}

export interface WorkspaceStepProps {
  stepName: string;
  card: StepCard;
  isTrigger: boolean;
  isOrphan: boolean;
  targetIsFree: boolean;
  selected: boolean;
  /** Labels of the required details that are still empty. */
  needs: readonly string[];
  used: (handleId: string) => boolean;
  runStatus: string | null;
  runTitle: string | null;
  /** How Pillow's permissions treat this step, when there is something to say. */
  authority: { label: string; tooltip: string; ungated: boolean } | null;
}

/** One step on the workspace canvas: its kind above, then a card saying what it does. */
export function WorkspaceStep({ stepName, card, isTrigger, isOrphan, targetIsFree, selected, needs, used, runStatus, runTitle, authority }: WorkspaceStepProps): React.ReactElement {
  const Glyph = STEP_ICONS[card.icon];
  const state = [
    selected && "wf-node--selected", isOrphan && "wf-node--orphan", card.icon === "empty" && "wf-node--unconfigured",
    runStatus && `wf-node--run-${runStatus}`,
  ].filter(Boolean).join(" ");
  return (
    <div className={`wf-node wf-step ${state}`}>
      <div className="wf-step__kind">
        <Glyph size={12} aria-hidden="true" />
        <span>{card.kind}</span>
        {isOrphan && targetIsFree ? <span className="wf-step__loose">Not connected</span> : null}
        {authority ? (
          <span className="wf-step__authority" role="note" data-ungated={authority.ungated || undefined} title={`${authority.label}. ${authority.tooltip}`}>
            {authority.ungated ? <ShieldAlert size={12} aria-hidden="true" /> : <ShieldCheck size={12} aria-hidden="true" />}
            <span className="wf-node__ungated-desc">{authority.label}. {authority.tooltip}</span>
          </span>
        ) : null}
      </div>
      <div className="wf-step__card">
        {!isTrigger ? (
          <Handle
            type="target"
            position={Position.Left}
            id="in"
            className={`wf-handle wf-handle--target ${targetIsFree ? "" : "wf-handle--used"}`}
            isConnectableEnd={targetIsFree}
            isConnectableStart={false}
          />
        ) : null}
        {card.paths.length === 0 ? <Port stepName={stepName} id="out" used={used("out")} label={`Add a step after ${card.title}`} /> : null}
        <div className="wf-step__head">
          <span className="wf-node__name">{card.title}</span>
          {runTitle ? <span className={`wf-node__run-pip wf-node__run-pip--${runStatus}`} title={runTitle} role="img" aria-label={runTitle} /> : null}
        </div>
        {card.text ? <div className="wf-node__body wf-step__field"><p>{card.text}</p></div> : null}
        {card.code ? <pre className="wf-step__field wf-step__code">{card.code}</pre> : null}
        {card.rows.length ? (
          <dl className="wf-step__field wf-step__rows">
            {card.rows.map((row) => <div key={row.label}><dt>{row.label}</dt><dd title={row.value}>{row.value}</dd></div>)}
          </dl>
        ) : null}
        {card.paths.length ? (
          <ul className="wf-step__paths">
            {card.paths.map((path) => (
              <li key={path.id} className="wf-step__field">
                <span>{path.label}</span>
                {path.test ? <small title={path.test}>{path.test}</small> : null}
                <Port stepName={stepName} id={path.id} used={used(path.id)} label={`Add a step to ${path.label}, ${card.title}`} />
              </li>
            ))}
          </ul>
        ) : null}
        {needs.length ? <div className="wf-step__needs" title={needs.join(", ")}><span>Needs {needs.join(", ")}</span></div> : null}
      </div>
    </div>
  );
}
