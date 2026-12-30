import { PageActions } from "../shell/navigation/header-slot";
import React, {
  useEffect,
  useId,
  useState,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { Check, ChevronRight, RefreshCw, Target } from "lucide-react";
import { isBriefCapabilityEnabled } from "../../../../src/brief/capabilities";
import type { BriefRoomModule, BriefShellPort } from "../contracts";
import { BriefIconButton } from "../components/controls";
import { BRIEF_EASE_OUT, BRIEF_MOTION, useBriefReducedMotion } from "../motion";
import { OutcomeNumber } from "../today/outcomes/Values";
import { formatNumber, qualified } from "../today/outcomes/model";
import { GoalsController } from "./controller";
import { LogProgress, type LogMode } from "./LogProgress";
import { AddGoal, RenameGoal } from "./AddGoal";
import {
  goalValue,
  measureKind,
  nextGoalRoute,
  visibleGoals,
  type GoalDatum,
  type GoalFilter,
  type GoalPath,
} from "./model";
import "../today/outcomes/outcomes.css";
import "./goals.css";

export interface GoalsBinding {
  source: "live" | "fixture";
  scopeId: string;
  capabilities?: unknown;
  controller: GoalsController;
  /** Host opens the existing goal-creation flow. No second writer in this room. */
  onCreate?: () => void;
}
export function goalsAvailable(shell: BriefShellPort, binding?: GoalsBinding) {
  return (
    !!binding &&
    !!binding.scopeId &&
    binding.source === (shell.mode === "preview" ? "fixture" : "live") &&
    binding.controller.scopeId === binding.scopeId &&
    binding.controller.source === binding.source &&
    (shell.mode === "preview" ||
      isBriefCapabilityEnabled(binding.capabilities, "goalMeasurements"))
  );
}
export function GoalsRoom({
  shell,
  binding,
}: {
  shell: BriefShellPort;
  binding?: GoalsBinding;
}) {
  const available = goalsAvailable(shell, binding);
  useLayoutEffect(() => {
    binding?.controller.setAccess(available);
  }, [available, binding?.controller]);
  if (!available || !binding)
    return (
      <section className="brief-page">
        <header className="brief-page-head">
          <h1>Goals</h1>
        </header>
        <p role="status" className="brief-page-note">Your goals are unavailable here.</p>
      </section>
    );
  return (
    <ConnectedGoals
      key={`${binding.source}:${binding.scopeId}`}
      shell={shell}
      binding={binding}
    />
  );
}
function ConnectedGoals({
  shell,
  binding,
}: {
  shell: BriefShellPort;
  binding: GoalsBinding;
}) {
  const controller = binding.controller;
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.snapshot,
    controller.snapshot,
  );
  const reduced = useBriefReducedMotion();
  const routeKey = useRef("");
  const pathElement = useRef<HTMLDivElement>(null);
  // The goal the user folded away. Choosing a goal, or arriving at one, opens it again.
  const [closedId, setClosedId] = useState<string | null>(null);
  const [logging, setLogging] = useState<{ goalId: string; mode: LogMode } | null>(null);
  const [saved, setSaved] = useState("");
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [activateError, setActivateError] = useState("");
  const [activating, setActivating] = useState(false);
  const all = controller.rows();
  const open = visibleGoals(all, "active", state.filter);
  const finished = visibleGoals(all, "completed", state.filter);
  const path = [...open, ...finished].find(
    (row) => row.goal.goalId === state.selectedId && row.goal.goalId !== closedId,
  );
  useEffect(() => {
    const key = `${shell.route.room}:${shell.route.selection.goalId ?? ""}`;
    if (routeKey.current === key) return;
    if (shell.route.selection.goalId) {
      if (!controller.open(shell.route.selection.goalId)) return;
    } else if (shell.route.room === "completed-goals")
      controller.setTab("completed");
    else if (shell.route.room === "goals") controller.setTab("active");
    routeKey.current = key;
    setClosedId(null);
  }, [shell.route, controller, state.read]);
  useEffect(() => {
    setLogging(null);
    setSaved("");
    setActivateError("");
  }, [state.selectedId]);
  // One local crossfade for changing goals. Progress changes use only shared glyph/segment motion.
  const previous = useRef(state.selectedId);
  useLayoutEffect(() => {
    const changed =
      previous.current !== null && previous.current !== state.selectedId;
    previous.current = state.selectedId;
    if (!changed || reduced || controller.snapshot().tab === "completed") return;
    const animation = pathElement.current?.animate?.(
      [{ opacity: 0.65 }, { opacity: 1 }],
      { duration: BRIEF_MOTION.selection.enter, easing: BRIEF_EASE_OUT },
    );
    void animation?.finished?.catch(() => {});
    return () => animation?.cancel();
  }, [state.selectedId, reduced, controller]);
  const toggle = ({ goal }: GoalPath) => {
    if (path?.goal.goalId === goal.goalId) {
      setLogging(null);
      setClosedId(goal.goalId);
      return;
    }
    if (!controller.open(goal.goalId)) return;
    setClosedId(null);
    shell.navigate({
      room: goal.status === "completed" ? "completed-goals" : "goals",
      selection: { goalId: goal.goalId },
    });
  };
  const canWrite = controller.canWrite;
  const drafts = all.filter((p) => p.goal.status === "draft");
  const draftsHidden = state.filter === "active" && drafts.length > 0;
  const activate = async (goal: GoalDatum) => {
    setActivating(true);
    setActivateError("");
    const result = await controller.activate(goal);
    setActivating(false);
    if (result.ok) setSaved(`"${goal.title}" is active.`);
    else setActivateError(result.message);
  };
  const startLog = (goalId: string, mode: LogMode) => {
    setSaved("");
    setLogging({ goalId, mode });
  };
  /** The buttons of one goal or key result, replaced in place by its form. */
  const measureControls = (goal: GoalDatum, main: boolean) => {
    if (logging?.goalId === goal.goalId)
      return (
        <LogProgress
          key={`${logging.goalId}:${logging.mode}`}
          goal={goal}
          mode={logging.mode}
          controller={controller}
          onCancel={() => setLogging(null)}
          onDone={(message) => {
            setLogging(null);
            setSaved(message);
          }}
        />
      );
    if (renaming === goal.goalId)
      return <RenameGoal goal={goal} controller={controller} onDone={(renamed) => { setRenaming(null); if (renamed) setSaved("Name saved."); }} />;
    if (!canWrite || goal.status === "completed") return null;
    const kind = measureKind(goal);
    return (
      <div className="brief-goal-stage-actions">
        {goal.status === "draft" && !main && (
          <button type="button" className="brief-act" disabled={activating} onClick={() => void activate(goal)}>
            Activate
          </button>
        )}
        <button type="button" className="brief-act" data-kind={main ? undefined : "plain"} onClick={() => startLog(goal.goalId, kind === "none" ? "define" : "log")}>
          {kind === "none" ? "Set how to measure this" : "Log progress"}
        </button>
        {/* A typed measure with logged values cannot be redefined without a new value; counted ones keep their entries. */}
        {(kind === "count" || (kind === "number" && !goal.measurement)) && (
          <button type="button" className="brief-act" data-kind="plain" onClick={() => startLog(goal.goalId, "define")}>
            Change how it is measured
          </button>
        )}
        {controller.canRename() && (
          <button type="button" className="brief-act" data-kind="plain" onClick={() => { setSaved(""); setLogging(null); setRenaming(goal.goalId); }}>
            Rename
          </button>
        )}
      </div>
    );
  };
  const fresh = state.read.status === "ready";
  const canReview =
    shell.mode === "preview" ||
    (isBriefCapabilityEnabled(binding.capabilities, "recommendations") &&
      isBriefCapabilityEnabled(binding.capabilities, "decisions"));
  const countsKnown = "data" in state.read || state.read.status === "empty";
  const count = (label: string, rows: readonly GoalPath[]) =>
    countsKnown ? `${label} · ${rows.length}` : label;
  const row = (item: GoalPath) => {
    const expanded = path?.goal.goalId === item.goal.goalId;
    return (
      <GoalRow
        key={item.goal.goalId}
        path={item}
        expanded={expanded}
        reduced={reduced}
        onToggle={() => toggle(item)}
      >
        {expanded && (
          <div ref={pathElement} className="brief-goal-path" data-goal-id={item.goal.goalId}>
            {item.goal.status === "completed" ? (
              <FinishedDetail path={item} />
            ) : (
              <>
                {item.goal.status === "draft" && (
                  <div className="brief-goal-draft" role="status">
                    <div>
                      <p className="brief-goal-strong">Draft: review and activate</p>
                      <p>It does not count until you activate it.</p>
                    </div>
                    {canWrite && (
                      <button type="button" className="brief-act" data-kind="primary" disabled={activating} onClick={() => void activate(item.goal)}>
                        {activating ? "Activating..." : "Activate goal"}
                      </button>
                    )}
                  </div>
                )}
                {activateError && (
                  <p role="alert" className="brief-goal-log-error">{activateError}</p>
                )}
                {item.goal.caption && item.goal.caption !== statusLabel(item.goal.status) && (
                  <p className="brief-goal-stage-caption">{item.goal.caption}</p>
                )}
                {measureControls(item.goal, true)}
                <KeyResults path={item} reduced={reduced} controls={(stage) => measureControls(stage, false)} />
                {saved && <p role="status" className="brief-goal-saved">{saved}</p>}
                {item.goal.status === "active" && (
                  <NextStep path={item} fresh={fresh && canReview} shell={shell} />
                )}
                <DataBasis goal={item.goal} />
              </>
            )}
          </div>
        )}
      </GoalRow>
    );
  };
  return (
    <section
      className="brief-page brief-goals-room"
      data-chat-open={shell.chatOpen}
      data-reduced={reduced}
      aria-label="Goals"
      aria-busy={state.read.status === "loading" || undefined}
    >
      <header className="brief-page-head">
        <h1>Goals</h1>
        <PageActions>
          {"reason" in state.read && <BriefIconButton
            label="Refresh goals"
            icon={<RefreshCw size={16} />}
            onClick={() => void controller.refresh()}
          />}
          {(controller.canCreate() || binding.onCreate) && (
            <button type="button" className="brief-act" aria-expanded={controller.canCreate() ? adding : undefined}
              onClick={controller.canCreate() ? () => { setSaved(""); setAdding(true); } : binding.onCreate}>
              Add a goal
            </button>
          )}
        </PageActions>
      </header>
      <div role="status" className="brief-goals-read-status brief-page-note" aria-live="polite">
        {state.read.status === "loading"
          ? "Loading your goals…"
          : "reason" in state.read
            ? state.read.reason
            : null}
      </div>
      {saved && !path && (
        <p role="status" className="brief-goal-saved brief-page-note">{saved}</p>
      )}
      {adding && (
        <AddGoal controller={controller} onDone={(added) => {
          setAdding(false);
          // A new goal starts as a draft, so show the drafts: under "Active" it would seem to vanish.
          if (added) { controller.setFilter("draft"); setSaved("Goal added as a draft. Activate it when you are ready."); }
        }} />
      )}
      {countsKnown && (
        <section className="brief-group" aria-label="Current goals">
          <div className="brief-group-label">
            <h2>{count(FILTER_LABELS[state.filter], open)}</h2>
            {/* With only active goals there is nothing to choose between. */}
            {(state.filter !== "active" || all.some(({ goal }) => goal.status !== "active" && goal.status !== "completed")) && <select
              className="brief-goals-filter"
              aria-label="Show goals by status"
              value={state.filter}
              onChange={(e) => controller.setFilter(e.target.value as GoalFilter)}
            >
              <option value="active">Active</option>
              <option value="all">All unfinished</option>
              <option value="paused">Paused</option>
              <option value="failed">Failed</option>
              <option value="draft">Draft</option>
              <option value="killed">Killed</option>
            </select>}
          </div>
          {open.length > 0 ? (
            <ul className="brief-list">{open.map(row)}</ul>
          ) : (
            <div className="brief-page-empty brief-goals-empty">
              <Target aria-hidden="true" />
              <strong>
                {state.filter === "all"
                  ? "No unfinished goals."
                  : `No ${state.filter} goals.`}
              </strong>
            </div>
          )}
          {draftsHidden && (
            <p className="brief-goals-drafts" role="status">
              <span>
                {drafts.length === 1 ? "1 draft waits for you to activate it." : `${drafts.length} drafts wait for you to activate them.`}
              </span>
              <button type="button" className="brief-act" data-kind="plain" onClick={() => controller.setFilter("draft")}>
                Review drafts
              </button>
            </p>
          )}
        </section>
      )}
      {(finished.length > 0 || (countsKnown && state.tab === "completed")) && (
        <section className="brief-group brief-goals-finished" aria-label="Completed goals">
          <div className="brief-group-label">
            <h2>{count("Completed", finished)}</h2>
          </div>
          {finished.length > 0 ? (
            <ul className="brief-list">{finished.map(row)}</ul>
          ) : (
            <p className="brief-page-note">No completed goals yet.</p>
          )}
        </section>
      )}
    </section>
  );
}
const FILTER_LABELS: Record<GoalFilter, string> = {
  active: "Active",
  all: "All unfinished",
  paused: "Paused",
  failed: "Failed",
  draft: "Draft",
  killed: "Killed",
};
const STATUS_TONE: Partial<Record<GoalDatum["status"], string>> = {
  active: "busy",
  completed: "good",
  paused: "wait",
  draft: "wait",
  failed: "bad",
};
function statusLabel(status: GoalDatum["status"]) {
  return status[0]!.toUpperCase() + status.slice(1);
}
const untouched = (goal: GoalDatum) => measureKind(goal) === "none" && goalValue(goal).fraction === 0;
/** The measured value in words, with only the changing figure animated. */
function GoalFigure({ goal, reduced }: { goal: GoalDatum; reduced: boolean }) {
  const value = goalValue(goal);
  if (value.kind === "unknown") return <>Not measured yet</>;
  // A score nobody has touched says nothing, so it is not shown as a result.
  if (value.kind === "score" && untouched(goal)) return goal.status === "completed" ? null : <>Not measured yet</>;
  if (value.kind === "score")
    return (
      <>
        Score{" "}
        <OutcomeNumber value={Math.round(value.fraction * 1000) / 10} reducedMotion={reduced} />%
      </>
    );
  const { measurement } = value;
  return (
    <>
      <OutcomeNumber value={measurement.value} reducedMotion={reduced} />
      {value.ordinaryCount ? " / " : ", target "}
      {formatNumber(measurement.target!)} {measurement.unit}
    </>
  );
}
function GoalLine({ goal, id }: { goal: GoalDatum; id?: string }) {
  const value = goalValue(goal);
  if (value.fraction === null || untouched(goal)) return null;
  return (
    <span
      id={id}
      className="brief-goal-line"
      role="img"
      aria-label={`${goal.title}: ${formatNumber(Math.round(value.fraction * 1000) / 10)}% ${value.kind === "score" ? "score" : "progress"}`}
    >
      <i style={{ transform: `scaleX(${value.fraction})` }} />
    </span>
  );
}
function GoalRow({
  path,
  expanded,
  reduced,
  onToggle,
  children,
}: {
  path: GoalPath;
  expanded: boolean;
  reduced: boolean;
  onToggle: () => void;
  children?: React.ReactNode;
}) {
  const { goal, change, completion } = path;
  const id = useId();
  const done = goal.status === "completed";
  const at = completion?.at;
  const dated = at !== null && at !== undefined && Number.isFinite(new Date(at).getTime());
  return (
    <li className="brief-goal-item" data-goal-id={goal.goalId} data-status={goal.status}>
      <button
        type="button"
        className="brief-row brief-goal-selector"
        aria-label={goal.title}
        aria-expanded={expanded}
        aria-controls={expanded ? `${id}-detail` : undefined}
        aria-describedby={`${id}-value ${id}-line ${id}-meta`}
        onClick={onToggle}
      >
        {done && <Check aria-hidden="true" />}
        <span className="brief-row-copy">
          <span className="brief-row-title">{goal.title}</span>
          <span id={`${id}-value`} className="brief-row-sub brief-goal-value">
            <GoalFigure goal={goal} reduced={reduced} />
          </span>
        </span>
        <span id={`${id}-meta`} className="brief-goal-meta">
          {change && qualified(change.measurement) && (
            <span className="brief-row-meta brief-goal-change" data-positive={change.measurement.value > 0}>
              {change.measurement.value > 0 ? "+" : ""}
              {formatNumber(change.measurement.value)} {change.label}
            </span>
          )}
          {done && dated && (
            <time className="brief-row-meta" dateTime={new Date(at!).toISOString()}>
              {new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(at!)}
            </time>
          )}
          {goal.status !== "active" && !done && (
            <span className="brief-state" data-tone={STATUS_TONE[goal.status]}>{statusLabel(goal.status)}</span>
          )}
        </span>
        {!done && <GoalLine goal={goal} id={`${id}-line`} />}
        <ChevronRight className="brief-goal-chevron" aria-hidden="true" />
      </button>
      {expanded && (
        <div id={`${id}-detail`} role="region" aria-label={path.pathTitle || goal.title}>
          {children}
        </div>
      )}
    </li>
  );
}
function KeyResults({
  path,
  reduced,
  controls,
}: {
  path: GoalPath;
  reduced: boolean;
  controls: (goal: GoalDatum) => React.ReactNode;
}) {
  // The goal's own value is already in its row.
  const stages = path.stages.filter((stage) => stage.goalId !== path.goal.goalId);
  if (!stages.length) return null;
  return (
    <ol className="brief-goal-stages" aria-label="Path to the goal">
      {stages.map((stage) => (
        <li key={stage.goalId} className="brief-goal-stage" data-goal-id={stage.goalId} data-status={stage.status} aria-label={stage.title}>
          <div className="brief-goal-stage-row">
            <span className="brief-row-copy">
              <span className="brief-goal-stage-title">{stage.pathLabel || stage.title}</span>
              <span className="brief-row-sub brief-goal-value">
                <GoalFigure goal={stage} reduced={reduced} />
              </span>
              {stage.caption && stage.caption !== statusLabel(stage.status) && (
                <span className="brief-goal-stage-caption">{stage.caption}</span>
              )}
            </span>
            {stage.status === "active" ? <span className="brief-sr-only">{statusLabel(stage.status)}</span>
              : <span className="brief-state brief-goal-stage-status" data-tone={STATUS_TONE[stage.status]}>
                {statusLabel(stage.status)}
              </span>}
            <GoalLine goal={stage} />
          </div>
          {controls(stage)}
          <DataBasis goal={stage} />
        </li>
      ))}
    </ol>
  );
}
function FinishedDetail({ path }: { path: GoalPath }) {
  return (
    <div className="brief-goal-completed">
      {path.completion && (
        <div className="brief-goal-completion-context">
          <p>{path.completion.summary}</p>
          {path.completion.supportedBy && <p>Supported by {path.completion.supportedBy}</p>}
        </div>
      )}
      {path.stages.length > 0 && (
        <ol className="brief-goal-milestones" aria-label="Milestones">
          {path.stages.map((stage) => (
            <li key={stage.goalId} data-complete={stage.status === "completed"}>
              <span className="brief-goal-milestone-mark" aria-hidden="true">
                {stage.status === "completed" ? <Check size={14} /> : "·"}
              </span>
              <span>
                {stage.title}
                <span className="brief-sr-only"> · {statusLabel(stage.status)}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
      <DataBasis goal={path.goal} />
    </div>
  );
}
function DataBasis({ goal }: { goal: GoalDatum }) {
  const value = goalValue(goal);
  if (value.kind !== "measurement") return null;
  const { measurement } = value;
  const asOf = new Date(measurement.asOf);
  return (
    <details className="brief-goal-basis">
      <summary>Where this number comes from</summary>
      <dl>
        <dt>Basis</dt>
        <dd>{measurement.qualification === "user_reported" ? "User reported" : "Measured"}</dd>
        <dt>Started at</dt>
        <dd>{formatNumber(measurement.baseline!)}</dd>
        <dt>As of</dt>
        <dd>
          <time dateTime={asOf.toISOString()}>
            {new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(asOf)}
          </time>
        </dd>
        <dt>Source</dt>
        <dd>
          {measurement.provenance.map((ref, i) => (
            <span key={i}>
              {ref.id}
              {ref.revision ? ` · ${ref.revision}` : ""}
              <br />
            </span>
          ))}
        </dd>
      </dl>
    </details>
  );
}
function NextStep({
  path,
  fresh,
  shell,
}: {
  path: GoalPath;
  fresh: boolean;
  shell: BriefShellPort;
}) {
  const route = nextGoalRoute(path, fresh);
  if (!path.next)
    return null;
  return (
    <section
      className="brief-goal-next"
      aria-label="Next step"
      data-decision-id={path.next.decisionId}
      data-work-item-id={path.next.workItemId}
    >
      <p>
        Next: <span className="brief-goal-strong">{path.next.title}</span>
        {path.next.context && <span className="brief-goal-next-context">{path.next.context}</span>}
        {!route && <span role="status" className="brief-goal-next-context">Refresh to review the current step.</span>}
      </p>
      <button
        type="button"
        className="brief-act"
        disabled={!route}
        onClick={() => {
          if (route) shell.navigate(route);
        }}
      >
        {path.next.label || "Review next step"}
      </button>
    </section>
  );
}
/** Optional registration. The default registry and legacy Goals remain untouched. */
export function goalsRegistrations(
  useBinding: () => GoalsBinding | undefined,
): readonly BriefRoomModule[] {
  const Body = ({ shell }: { shell: BriefShellPort }) => (
    <GoalsRoom shell={shell} binding={useBinding()} />
  );
  return [
    { id: "goals", title: "Goals", legacyRoom: "goals", Body },
    {
      id: "completed-goals",
      title: "Completed goals",
      legacyRoom: "goals",
      Body,
    },
  ];
}
