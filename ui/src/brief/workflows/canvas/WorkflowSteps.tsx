import React, { useMemo } from "react";
import { flattenSteps } from "../../../v2/rooms/workflows/tree";
import type { FlowStepNode, PieceCatalogEntry } from "../../../v2/rooms/workflows/useWorkflowEditor";
import { describeStepCard, stepTitle, type StepTitles } from "../../../v2/rooms/workflows/workspace-card";
import { STEP_ICONS } from "../../../v2/rooms/workflows/WorkspaceStep";
import "./steps.css";

interface StepsContext {
  catalog: PieceCatalogEntry[];
  titles: StepTitles;
  /** What a step still misses, by its internal name. */
  needs: Readonly<Record<string, readonly string[]>>;
  setUp?: (step: string) => void;
}
/**
 * What a workflow does, read from top to bottom. Nothing is edited here: it is changed by saying so in the chat
 * beside it, or by hand in the editor this view stands in front of.
 */
export function WorkflowSteps({ trigger, catalog, gaps, setUp, editByHand }: {
  trigger: FlowStepNode; catalog: PieceCatalogEntry[];
  gaps: readonly { stepName: string; fieldLabel: string }[];
  setUp?: (step: string) => void;
  editByHand?: () => void;
}) {
  const titles = useMemo(() => Object.fromEntries(flattenSteps(trigger).map(({ step }) => [step.name, stepTitle(step)])), [trigger]);
  const needs = useMemo(() => {
    const found: Record<string, string[]> = {};
    for (const gap of gaps) (found[gap.stepName] ??= []).push(gap.fieldLabel);
    return found;
  }, [gaps]);
  return (
    <div className="brief-steps">
      <Chain head={trigger} context={{ catalog, titles, needs, setUp }} />
      {!trigger.nextAction && <p className="brief-steps-none">It has no steps yet. Say what it should do.</p>}
      {editByHand && <button type="button" className="brief-act brief-steps-by-hand" onClick={editByHand}>Edit by hand</button>}
    </div>
  );
}
function Chain({ head, context }: { head: FlowStepNode; context: StepsContext }) {
  const steps: FlowStepNode[] = [];
  for (let step: FlowStepNode | undefined = head; step; step = step.nextAction) steps.push(step);
  return <ol className="brief-steps-list">{steps.map(step => <Step key={step.name} step={step} context={context} />)}</ol>;
}
function Step({ step, context }: { step: FlowStepNode; context: StepsContext }) {
  const card = describeStepCard(step, context.catalog, context.titles), Icon = STEP_ICONS[card.icon];
  const missing = context.needs[step.name];
  const isTrigger = card.kind === "Trigger";
  // A trigger is what starts the workflow, so its own line ("Every Monday at 9:00") is its name.
  const title = isTrigger && card.text ? card.text : card.title, text = isTrigger ? "" : card.text;
  // What a notification does by itself says nothing about this workflow.
  const rows = card.icon === "notify" ? card.rows.filter(row => row.value !== "Auto" && row.value !== "Normal") : card.rows;
  const yesNo = card.kind === "If";
  const paths = card.paths.flatMap(path => {
    if (path.id === "out") return [];
    if (path.id === "loop-body") return [{ ...path, head: step.firstLoopAction }];
    const at = (step.settings?.branches ?? []).findIndex((branch, i) => `branch:${branch?.branchName ?? `branch_${i}`}` === path.id);
    return [{ ...path, head: step.children?.[at] ?? undefined }];
  });
  return (
    <li className="brief-step" data-kind={card.icon}>
      <span className="brief-step-icon" aria-hidden="true"><Icon size={16} strokeWidth={1.65} /></span>
      <div className="brief-step-body">
        <span className="brief-step-kind">{isTrigger ? "Starts" : card.kind}</span>
        <strong>{title}</strong>
        {text && <p>{text}</p>}
        {card.code && <pre>{card.code}</pre>}
        {rows.length > 0 && <dl>{rows.map(row => <div key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}</dl>}
        {missing && <p className="brief-step-missing">Still needs {missing.join(", ")}.{context.setUp && <> <button type="button" onClick={() => context.setUp!(step.name)}>Fill in</button></>}</p>}
        {paths.map(path => (
          <section key={path.id} className="brief-step-path" aria-label={path.label}>
            <h3>{yesNo ? path.test ? `If ${path.test}` : "Otherwise" : <>{path.label}{path.test && <span> {path.test}</span>}</>}</h3>
            {path.head ? <Chain head={path.head} context={context} /> : <p>Does nothing.</p>}
          </section>
        ))}
      </div>
    </li>
  );
}
