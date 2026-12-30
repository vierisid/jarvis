import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Check, ChevronDown, CircleHelp, Clock, LoaderCircle, Minus, Pause, X, type LucideIcon } from "lucide-react";
import type {
  BriefReadState,
  BriefRoomModule,
  BriefShellPort,
} from "../../contracts";
import { isBriefCapabilityEnabled } from "../../../../../src/brief/capabilities";
import { PageState } from "../../components/PageState";
import { WorkflowViewHeader } from "./WorkflowViewHeader";
import { WorkflowRunsController } from "./controller";
import { STATUS, type RunDetail, type RunStatus } from "./model";
import "../canvas/canvas.css";
import "./runs.css";
export interface WorkflowRunsBinding {
  source: "live" | "fixture";
  scopeId: string;
  flowId: string;
  versionId: string;
  title: string;
  capabilities: unknown;
  controller: WorkflowRunsController;
  /** Set when this locked version is no longer the published one: the published version's
   * ID. The room is read only then and offers the current version instead of Run. */
  supersededBy?: string;
}
export function runsAvailable(
  shell: BriefShellPort,
  b?: WorkflowRunsBinding,
): b is WorkflowRunsBinding {
  return (
    !!b &&
    !!b.scopeId.trim() &&
    !!b.flowId.trim() &&
    !!b.versionId.trim() &&
    !!b.title.trim() &&
    b.source === (shell.mode === "preview" ? "fixture" : "live") &&
    shell.route.selection.flowId === b.flowId &&
    (!shell.route.selection.versionId ||
      shell.route.selection.versionId === b.versionId) &&
    b.controller.scope.scopeId === b.scopeId &&
    b.controller.scope.flowId === b.flowId &&
    b.controller.scope.versionId === b.versionId &&
    isBriefCapabilityEnabled(b.capabilities, "workflowContext")
  );
}
export function WorkflowRunsRoom({
  shell,
  binding,
}: {
  shell: BriefShellPort;
  binding?: WorkflowRunsBinding;
}) {
  if (!runsAvailable(shell, binding))
    return (
      <section className="brief-page">
        <header className="brief-page-head">
          <h1>Runs</h1>
        </header>
        <p role="status" className="brief-page-sub">Run inspection is unavailable for this workflow.</p>
      </section>
    );
  return (
    <BoundRuns
      key={JSON.stringify([binding.scopeId, binding.flowId, binding.versionId])}
      shell={shell}
      binding={binding}
    />
  );
}
function BoundRuns({
  shell,
  binding: b,
}: {
  shell: BriefShellPort;
  binding: WorkflowRunsBinding;
}) {
  const store = b.controller,
    state = useSyncExternalStore(
      store.subscribe,
      store.getSnapshot,
      store.getSnapshot,
    );
  const list = useRef<HTMLDivElement>(null),
    shown = useRef(state.selectedId);
  // The selected run's details open under its row; pressing the row again folds them.
  const [folded, setFolded] = useState<string | null>(null);
  const history =
    state.history.status === "ready" || state.history.status === "stale"
      ? state.history.data
      : null;
  const inspected =
    state.detail.status === "ready" || state.detail.status === "stale"
      ? state.detail.data
      : null;
  useEffect(() => {
    if (store.getSnapshot().history.status === "loading")
      void store.load(shell.route.selection.runId);
  }, [store]);
  useEffect(() => {
    if (shell.route.selection.runId) store.select(shell.route.selection.runId);
  }, [store, shell.route.selection.runId]);
  // Poll read projections only. Never repeat a command, and retain the selected ID.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "hidden") void store.refresh();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [store]);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = store.position("history");
  }, [store]);
  // Details above a newly opened run fold away, so keep the opened row in sight.
  useLayoutEffect(() => {
    if (shown.current === state.selectedId) return;
    shown.current = state.selectedId;
    list.current
      ?.querySelector<HTMLElement>('[data-selected="true"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [state.selectedId]);
  /** A run opens with the version it ran on: the inspection answers a run only for its own
   * version, so after an edit the runs of earlier versions would otherwise not open. */
  function select(id: string, versionId: string = b.versionId) {
    setFolded(null);
    store.select(id);
    shell.navigate({
      room: "workflow-runs",
      selection: { flowId: b.flowId, versionId, runId: id },
    });
  }
  async function start() {
    await store.start();
    const latest = store.getSnapshot();
    if (latest.submission === "accepted" && latest.selectedId) {
      // The originating room owns this navigation; a later owner/room must not
      // be pulled back by a slow command acknowledgement.
      if (mounted.current) select(latest.selectedId);
    }
  }
  /** Read an unconfirmed request's outcome back by its ID; never re-send it (#1093). */
  async function check() {
    await store.check();
    const latest = store.getSnapshot();
    if (latest.submission === "accepted" && latest.selectedId && mounted.current)
      select(latest.selectedId);
  }
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // Only a version this room can start says it would run once while the workflow is off.
  const runOnce = store.workflowOff && !!store.port.start;
  const listed = !!history?.items.some((r) => r.runId === state.selectedId);
  const details = (
    <article
      className="brief-run-detail"
      data-listed={listed}
      aria-label="Selected run details"
      aria-busy={state.detail.status === "loading"}
    >
      {inspected && inspected.runId === state.selectedId ? (
        <RunDocument key={inspected.runId} run={inspected} />
      ) : (
        <div className="brief-run-placeholder">
          {!listed && <h2>Run details</h2>}
          <ReadFeedback
            state={state.detail}
            empty="Select a run to see what happened."
            replaces
            retry={() => void store.refresh()}
          />
        </div>
      )}
      {state.detail.status === "stale" && (
        <p role="status" className="brief-runs-notice">
          These details may be out of date. Refresh to check.
        </p>
      )}
    </article>
  );
  return (
    <section className="brief-workflow-runs" aria-label="Workflow run history">
      <WorkflowViewHeader
        shell={shell}
        flowId={b.flowId}
        versionId={b.versionId}
        active="runs"
        title={<h1>{b.title}</h1>}
        runAction={
          b.supersededBy ? (
            <button
              type="button"
              className="brief-act"
              data-kind="primary"
              onClick={() =>
                shell.navigate({
                  room: "workflow-runs",
                  selection: { flowId: b.flowId, versionId: b.supersededBy },
                })
              }
            >
              Open current version
            </button>
          ) : !store.port.start ? null : (
            <button
              type="button"
              className="brief-act"
              data-kind="primary"
              onClick={() => void start()}
              disabled={!store.canRun}
              aria-describedby={runOnce ? "brief-run-off-note" : undefined}
            >
              {state.submission === "pending" ? "Requesting…" : runOnce ? "Run once" : "Run now"}
            </button>
          )
        }
      />
      {runOnce && (
        <p id="brief-run-off-note" className="brief-sr-only">
          This workflow is off. You can still run it once yourself; it stays off afterwards.
        </p>
      )}
      {b.supersededBy && (
        <p className="brief-runs-superseded" role="note">
          This is an earlier version of this workflow, shown read only. Runs
          start from the current version.
        </p>
      )}
      <div className="brief-runs-feedback" role="status">
        {state.message}
      </div>
      {(store.canCheck || state.submission === "checking") && (
        <div className="brief-runs-check">
          <button
            type="button"
            className="brief-act"
            onClick={() => void check()}
            disabled={!store.canCheck}
          >
            {state.submission === "checking" ? "Checking..." : "Check result"}
          </button>
        </div>
      )}
      <div
        ref={list}
        className="brief-runs-scroll"
        onScroll={(e) =>
          store.rememberPosition("history", e.currentTarget.scrollTop)
        }
      >
        <section className="brief-runs-history" aria-label="Run history">
          {/* A run outside the loaded list, such as one opened from a link. */}
          {state.selectedId && !listed && details}
          {!!history?.items.length && (
            <div className="brief-list">
              {history.items.map((run) => {
                const selected = state.selectedId === run.runId,
                  open = selected && folded !== run.runId;
                return (
                  <div key={run.runId} className="brief-run-item">
                    <button
                      type="button"
                      className="brief-row brief-runs-row"
                      data-selected={selected}
                      aria-current={selected ? "true" : undefined}
                      aria-expanded={open}
                      aria-label={`Open ${run.label}`}
                      title={run.runId}
                      onClick={() =>
                        open
                          ? setFolded(run.runId)
                          : select(run.runId, run.versionId)
                      }
                    >
                      <Mark status={run.status} size={18} />
                      <span className="brief-row-copy">
                        <time className="brief-row-title">{when(run.startedAt)}</time>
                        <span className="brief-row-sub">
                          <Status status={run.status} />
                          {run.note && <span>{run.note}</span>}
                        </span>
                      </span>
                      <ChevronDown aria-hidden="true" />
                    </button>
                    {open && details}
                  </div>
                );
              })}
            </div>
          )}
          {state.history.status !== "ready" && (
            <ReadFeedback
              state={state.history}
              empty="No runs yet."
              replaces={!history?.items.length}
              retry={() => void store.refresh()}
            />
          )}
          {history?.items.length === 0 && (
            <PageState title="No runs yet" />
          )}
          {history?.nextCursor && (
            <button
              type="button"
              className="brief-act brief-runs-more"
              onClick={() => void store.more()}
              disabled={state.loadingMore}
            >
              {state.loadingMore ? "Loading…" : "Load earlier runs"}
            </button>
          )}
        </section>
      </div>
    </section>
  );
}
// An unknown effect may have reached its provider. Say so rather than "failed"
// or "not sent": recovery is read-only here and nothing is re-sent (Q-07).
const EFFECT_LABEL: Record<RunDetail["effects"][number]["status"], string> = {
  pending: "Not started",
  dispatching: "In progress",
  succeeded: "Completed",
  failed: "Failed",
  blocked: "Blocked",
  unknown: "Uncertain, may have taken effect",
};
function date(value: number | null) {
  return value === null
    ? "Not started"
    : new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(value);
}
/** The day the way a person says it, then the time. */
function when(value: number | null) {
  if (value === null) return "Not started";
  const day = (time: number) => new Date(time).setHours(0, 0, 0, 0);
  const ago = Math.round((day(Date.now()) - day(value)) / 86_400_000);
  const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(value);
  return `${ago === 0 ? "Today" : ago === 1 ? "Yesterday"
    : new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" }).format(value)}, ${time}`;
}
const MARKS: Record<RunStatus | "not_run", LucideIcon> = {
  queued: Clock, running: LoaderCircle, paused: Pause, failed: X, cancelled: Minus, uncertain: CircleHelp, succeeded: Check, not_run: Minus,
};
/** How it went, as one small sign. The word for it stands beside it. */
function Mark({ status, size }: { status: RunStatus | "not_run"; size: number }) {
  const Icon = MARKS[status];
  return <span className="brief-run-mark" data-tone={STATUS[status].tone} aria-hidden="true"><Icon size={size} strokeWidth={1.8} /></span>;
}
const DOT: Record<string, string | undefined> = {
  success: "good",
  running: "busy",
  attention: "wait",
  error: "bad",
};
export function Status({ status }: { status: RunStatus | "not_run" }) {
  return (
    <span
      className="brief-state brief-run-status"
      data-tone={DOT[STATUS[status].tone]}
    >
      {STATUS[status].label}
    </span>
  );
}
/** What the server says of every run and every step, which tells a person nothing about this one. */
const STOCK: ReadonlySet<string> = new Set(["Recorded execution evidence; success alone does not verify goal progress.", "Recorded step input and output."]);
function RunDocument({ run }: { run: RunDetail }) {
  return (
    <div className="brief-run-document" data-run-id={run.runId}>
      <div className="brief-run-document-heading">
        <h2 title={run.runId}>{run.label}</h2>
        <Status status={run.status} />
      </div>
      {/* A step that failed says it itself, at the place where it went wrong. */}
      {!STOCK.has(run.summary) && !run.steps.some((step) => step.status === "failed" && step.description?.startsWith(run.summary)) && <p className="brief-run-summary">
        {run.summary || "No outcome recorded yet."}
      </p>}
      <h3 className="brief-sr-only">Steps</h3>
      <ol className="brief-run-steps">
        {run.steps.map((step) => {
          // An empty value says nothing, so it is left out.
          const fields = step.fields.filter((field) => field.redacted || !/^\s*(\{\s*\}|\[\s*\]|null|""|)\s*$/.test(String(field.value ?? "")));
          const readable = fields.some((field) => !field.redacted);
          const name = <span className="brief-run-step-title">
            <strong>{step.title}</strong>
            {step.status === "succeeded" ? <span className="brief-sr-only">{STATUS.succeeded.label}</span> : <Status status={step.status} />}
          </span>;
          return <li key={step.id}>
            <Mark status={step.status} size={14} />
            <div>
              {/* The name opens what went in and out of the step. */}
              {readable ? (
                <details>
                  <summary>{name}<ChevronDown size={14} aria-hidden="true" /></summary>
                  <dl>
                    {fields.map((field, i) => (
                      <React.Fragment key={i}>
                        <dt>{field.label}</dt>
                        <dd>
                          <pre>{field.redacted ? "Redacted" : field.value}</pre>
                        </dd>
                      </React.Fragment>
                    ))}
                  </dl>
                </details>
              ) : name}
              {step.description && !STOCK.has(step.description) && <p>{step.description}</p>}
            </div>
          </li>;
        })}
      </ol>
      {run.steps.length === 0 && (
        <p className="brief-runs-muted">No step results to show.</p>
      )}
      {run.effects.length > 0 && (
        <section className="brief-run-evidence">
          <h3>Actions</h3>
          {run.effects.map((effect) => (
            <div key={effect.id} className="brief-run-receipt">
              <div>
                <strong>{effect.label}</strong>
                <span>{EFFECT_LABEL[effect.status]}</span>
              </div>
              <p>{effect.description}</p>
              <small>Receipt {effect.id}</small>
            </div>
          ))}
        </section>
      )}
      {run.waits.length > 0 && (
        <section className="brief-run-evidence">
          <h3>Waits</h3>
          {run.waits.map((wait) => (
            <div key={wait.id} className="brief-run-receipt">
              <div>
                <strong>{wait.label}</strong>
                <span>{wait.status === "waiting" ? "Waiting" : "Resolved"}</span>
              </div>
              <p>{wait.stepName}</p>
              <small>{wait.id}</small>
            </div>
          ))}
        </section>
      )}
      {run.context.length > 0 && (
        <section className="brief-run-evidence">
          <h3>Context used</h3>
          <dl>
            {run.context.map((c, i) => (
              <React.Fragment key={`${c.kind}:${c.id}:${i}`}>
                <dt>{c.kind}</dt>
                <dd>
                  {c.availability === "redacted" ? "Redacted" : c.label}
                  {c.availability === "removed" ? " · No longer available" : ""}
                  <small>{c.id}</small>
                </dd>
              </React.Fragment>
            ))}
          </dl>
        </section>
      )}
      <details className="brief-run-more">
      <summary>Technical details</summary>
      <dl className="brief-run-metadata">
        <dt>Trigger</dt>
        <dd>{run.trigger ?? "Unknown"}</dd>
        <dt>Started</dt>
        <dd>{date(run.startedAt)}</dd>
        <dt>Run ID</dt>
        <dd>{run.runId}</dd>
        <dt>Version</dt>
        <dd>{run.versionId}</dd>
      </dl>
      {run.inspection.status === "partial" && <p>{run.inspection.note || "Some details are unavailable."}</p>}
      </details>
    </div>
  );
}
function ReadFeedback({
  state,
  empty,
  retry,
  replaces = false,
}: {
  state: BriefReadState<unknown>;
  empty: string;
  retry: () => void;
  /** True when nothing else is shown in its place; false when it is a note above content that is still shown. */
  replaces?: boolean;
}) {
  if (state.status === "ready") return null;
  const refresh = (
    <button type="button" className="brief-act" onClick={retry}>
      Refresh
    </button>
  );
  const message =
    state.status === "stale"
      ? "History may be out of date."
      : state.status === "unsupported"
        ? "Run inspection is not supported by this connection."
        : "This information could not be loaded.";
  if (replaces) {
    if (state.status === "loading")
      return <PageState kind="loading" title="Loading…" />;
    if (state.status === "empty") return <PageState title={empty} />;
    return <PageState kind="error" title={message} action={refresh} />;
  }
  return (
    <div className="brief-runs-read-state" role="status">
      {state.status === "loading" ? (
        <p className="brief-page-note">Loading…</p>
      ) : state.status === "empty" ? (
        <p className="brief-page-note">{empty}</p>
      ) : (
        <>
          <p className="brief-page-note">{message}</p>
          {refresh}
        </>
      )}
    </div>
  );
}
export function workflowRunsRegistration(
  useBinding: (shell: BriefShellPort) => WorkflowRunsBinding | undefined,
): BriefRoomModule {
  return {
    id: "workflow-runs",
    title: "Runs",
    legacyRoom: "workflows",
    Body: ({ shell }) => (
      <WorkflowRunsRoom shell={shell} binding={useBinding(shell)} />
    ),
  };
}
