import React, {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { RefreshCw, Search, Trash2, Workflow } from "lucide-react";
import type { BriefRoomModule, BriefShellPort } from "../../contracts";
import { workflowStatusWords } from "../status-words";
import { isBriefCapabilityEnabled } from "../../../../../src/brief/capabilities";
import {
  BriefButton,
  BriefIconButton,
  BriefSwitch,
} from "../../components/controls";
import { PageState } from "../../components/PageState";
import { PAGE_SIZE, STATE_FILTERS, buildListView } from "./list-view";
import type {
  ManagementSlot,
  WorkflowManagementController,
} from "./controller";
import type { ManagedWorkflow } from "./model";
import "./management.css";
export interface WorkflowManagementBinding {
  source: "fixture" | "live";
  scopeId: string;
  capabilities: unknown;
  controller: WorkflowManagementController;
}
export function managementAvailable(
  shell: BriefShellPort,
  b?: WorkflowManagementBinding,
): b is WorkflowManagementBinding {
  return (
    !!b &&
    !!b.scopeId.trim() &&
    b.scopeId === b.controller.scopeId &&
    b.controller.active &&
    b.source === b.controller.source &&
    b.source === (shell.mode === "preview" ? "fixture" : "live") &&
    isBriefCapabilityEnabled(b.capabilities, "workflowRemoval")
  );
}
/** What is worth knowing about the last run. One that went well needs no words. */
function lastRun(label: string | undefined): string {
  if (!label || label === "SUCCEEDED" || label === "STOPPED" || label === "CANCELED") return "";
  if (label === "QUEUED" || label === "RUNNING") return "Running now";
  if (label === "PAUSED") return "Waiting for you";
  return /^[A-Z_]+$/.test(label) ? "Last run failed" : label;
}
export function WorkflowManagementRoom({
  shell,
  binding,
  embedded = false,
}: {
  shell: BriefShellPort;
  binding?: WorkflowManagementBinding;
  embedded?: boolean;
}) {
  const available = managementAvailable(shell, binding);
  useLayoutEffect(() => {
    binding?.controller.setAccess(available);
  }, [binding?.controller, available]);
  if (!available)
    return (
      <section className={embedded ? "brief-management brief-management--embedded" : "brief-page"}>
        {!embedded && (
          <header className="brief-page-head">
            <h1>All workflows</h1>
          </header>
        )}
        <PageState kind="error" title="Workflow management is unavailable." />
      </section>
    );
  return (
    <BoundManagement key={binding.scopeId} shell={shell} binding={binding} embedded={embedded} />
  );
}
function BoundManagement({
  shell,
  binding: b,
  embedded,
}: {
  shell: BriefShellPort;
  binding: WorkflowManagementBinding;
  embedded: boolean;
}) {
  const store = b.controller,
    state = useSyncExternalStore(
      store.subscribe,
      store.getSnapshot,
      store.getSnapshot,
    );
  const searchId = useId();
  const root = useRef<HTMLElement>(null),
    restore = useRef({ done: false, top: state.scrollTop });
  const [now, setNow] = useState(Date.now);
  const { query, filter, limit, keep } = state.view;
  const removed = state.rows.filter((r) => r.removed),
    visible = state.rows.filter((r) => !r.removed);
  const view = buildListView(state.rows, query, filter, limit, new Set(keep)),
    narrowed = !!query.trim() || filter !== "all";
  useEffect(() => {
    void store.load();
  }, [store]);
  useEffect(() => {
    if (!removed.length) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [removed.length]);
  useLayoutEffect(() => {
    const scroll = root.current?.querySelector<HTMLElement>(
      ".brief-management-scroll",
    );
    if (!scroll) return;
    const save = () => {
      if (restore.current.done) store.savePosition(scroll.scrollTop);
    };
    scroll.addEventListener("scroll", save, { passive: true });
    return () => scroll.removeEventListener("scroll", save);
  }, [store]);
  useLayoutEffect(() => {
    const scroll = root.current?.querySelector<HTMLElement>(
      ".brief-management-scroll",
    );
    if (
      !scroll ||
      restore.current.done ||
      !["ready", "stale", "empty"].includes(state.read.status)
    )
      return;
    const frame = requestAnimationFrame(() => {
      scroll.scrollTop = restore.current.top;
      restore.current.done = true;
      if (state.selectedId)
        root.current
          ?.querySelector<HTMLElement>(
            `[data-flow="${CSS.escape(state.selectedId)}"] .brief-management-open`,
          )
          ?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [state.read.status, store]);
  function open(item: ManagedWorkflow) {
    store.savePosition(
      root.current?.querySelector<HTMLElement>(".brief-management-scroll")
        ?.scrollTop ?? 0,
      item.flowId,
    );
    shell.navigate({
      room: "workflow",
      selection: {
        flowId: item.flowId,
        ...(item.versionId ? { versionId: item.versionId } : {}),
      },
    });
  }
  const focusOwner = useRef<string | null>(null);
  function recordFocus(e: React.SyntheticEvent) {
    const el = e.target as HTMLElement;
    focusOwner.current =
      el.closest<HTMLElement>("[data-flow]")?.dataset.flow ??
      el.closest<HTMLElement>("[data-undo]")?.dataset.undo ??
      null;
  }
  function restoreFocus(id: string, target: "undo" | "open" | "bin") {
    const active = document.activeElement;
    const activeId =
      (active as HTMLElement | null)?.closest<HTMLElement>("[data-flow]")
        ?.dataset.flow ??
      (active as HTMLElement | null)?.closest<HTMLElement>("[data-undo]")
        ?.dataset.undo;
    if (
      focusOwner.current !== id ||
      (active !== document.body && activeId !== id)
    )
      return;
    const selector =
      target === "undo"
        ? `[data-undo="${CSS.escape(id)}"] button`
        : `[data-flow="${CSS.escape(id)}"] .brief-management-${target}`;
    const control = root.current?.querySelector<HTMLElement>(selector);
    control?.focus({ preventScroll: true });
    if (target === "undo" && control) {
      const list = control.closest<HTMLElement>(".brief-management-undo-list");
      if (list) {
        const a = control.getBoundingClientRect(),
          b = list.getBoundingClientRect();
        if (a.bottom > b.bottom) list.scrollTop += a.bottom - b.bottom;
        else if (a.top < b.top) list.scrollTop += a.top - b.top;
      }
    }
  }
  return (
    <section
      ref={root}
      onFocusCapture={recordFocus}
      onClickCapture={recordFocus}
      className={embedded ? "brief-management brief-management--embedded" : "brief-management brief-page"}
      aria-labelledby={embedded ? undefined : "brief-management-title"}
      aria-label={embedded ? "Workflows" : undefined}
    >
      {!embedded && (
        <header className="brief-page-head">
          <h1 id="brief-management-title">All workflows</h1>
        </header>
      )}
      <div
        className="brief-page-bar"
        role={visible.length > 1 || narrowed ? "search" : undefined}
        aria-label={visible.length > 1 || narrowed ? "Find a workflow" : undefined}
      >
        {(visible.length > 1 || narrowed) && (
          <>
            <div className="brief-page-search">
              <Search size={16} strokeWidth={1.65} aria-hidden="true" />
              <label className="brief-sr-only" htmlFor={searchId}>
                Search workflows
              </label>
              <input
                id={searchId}
                type="search"
                placeholder="Search"
                maxLength={200}
                value={query}
                onChange={(e) => store.setView({ query: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && query) {
                    e.preventDefault();
                    store.setView({ query: "" });
                  }
                }}
              />
            </div>
            <div className="brief-page-tabs" role="group" aria-label="Show">
              {STATE_FILTERS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  aria-pressed={filter === f.value}
                  onClick={() => store.setView({ filter: f.value })}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </>
        )}
        {/* The list keeps itself up to date. A button for it appears only when that did not work. */}
        <span className="brief-sr-only" aria-live="polite">{["ready", "empty"].includes(state.read.status) && (narrowed ? `${view.matching} of ${visible.length} workflows` : `${visible.length} ${visible.length === 1 ? "workflow" : "workflows"}`)}</span>
        {!["ready", "empty", "loading"].includes(state.read.status) && <BriefIconButton label="Refresh workflows" icon={<RefreshCw size={16} strokeWidth={1.65} />}
          disabled={!store.canRefresh || state.refreshing} onClick={() => void store.refresh()} />}
      </div>
      {state.read.status === "loading" && (
        <PageState kind="loading" title="Loading the list…" />
      )}
      {state.read.status === "stale" && (
        <p role="status" className="brief-page-note brief-management-notice">
          This list may be out of date. Refresh before making changes.
        </p>
      )}
      {(state.read.status === "unsupported" || state.read.status === "unavailable") && (
        <PageState
          kind="error"
          title={
            state.read.status === "unsupported"
              ? "This connection does not support workflow management."
              : "Workflows could not be loaded. Your pending changes are kept."
          }
        />
      )}
      {state.skipped > 0 && (
        <div role="status" className="brief-page-note brief-management-notice">
          <p>
            {state.skipped === 1
              ? "One workflow could not be shown."
              : `${state.skipped} workflows could not be shown.`}{" "}
            {state.broken.length
              ? "Open it to check its name and steps, then refresh."
              : "Refresh the list. If it stays, open the workflow from Workflows to repair it."}
          </p>
          {state.broken.map((flowId, i) => (
            <button
              type="button"
              className="brief-act"
              key={flowId}
              data-broken-flow={flowId}
              onClick={() =>
                shell.navigate({ room: "workflow", selection: { flowId } })
              }
            >
              {state.broken.length === 1
                ? "Open the workflow that could not be shown"
                : `Open workflow ${i + 1} that could not be shown`}
            </button>
          ))}
        </div>
      )}
      <div
        className="brief-management-scroll"
        tabIndex={0}
        aria-label="Workflow list"
      >
        <div
          className="brief-management-table brief-list"
          role="table"
          aria-label="Workflow management"
        >
          <div className="brief-sr-only" role="row">
            <span role="columnheader">Workflow</span>
            <span role="columnheader">Runs when</span>
            <span role="columnheader">Latest run</span>
            <span role="columnheader">Status</span>
            <span role="columnheader">Actions</span>
          </div>
          <div role="rowgroup" className="brief-management-rows">
            {view.rows.map((r) => (
              <WorkflowRow
                key={r.item.flowId}
                row={r}
                store={store}
                open={() => open(r.item)}
                openConnections={() =>
                  shell.navigate({ room: "connected-workspace", selection: {} })
                }
                remove={() => void store.remove(r.item.flowId)}
                restoreFocus={restoreFocus}
              />
            ))}
          </div>
        </div>
        {(state.read.status === "empty" || state.read.status === "ready") &&
          !visible.length && (
            <div className="brief-page-empty">
              <Workflow aria-hidden="true" />
              <strong>No workflows in this list.</strong>
            </div>
          )}
        {visible.length > 0 && !view.matching && (
          <div className="brief-page-empty" role="status">
            <strong>No workflows match.</strong>
            <button
              type="button"
              className="brief-act"
              onClick={() => store.setView({ query: "", filter: "all" })}
            >
              Clear search and filter
            </button>
          </div>
        )}
        {view.matching > limit && (
          <div className="brief-management-more">
            <button type="button" className="brief-act" onClick={() => store.showMore(PAGE_SIZE)}>
              {`Show ${Math.min(PAGE_SIZE, view.matching - limit)} more (${view.matching - limit} left)`}
            </button>
          </div>
        )}
      </div>
      <div
        className="brief-management-undo-list"
        aria-label="Recently deleted workflows"
      >
        {removed.map((r) => (
          <div
            key={r.item.flowId}
            className="brief-row brief-management-undo"
            data-undo={r.item.flowId}
          >
            <div>
              <strong>{r.item.name}</strong>
              <p role="status">
                {r.phase === "uncertain"
                  ? r.message
                  : r.phase === "pending"
                    ? "Checking restoration…"
                    : r.receipt && r.receipt.expiresAt <= now
                      ? "Deleted. Undo has expired."
                      : r.message}
              </p>
            </div>
            {r.phase === "uncertain" ? (
              <button
                type="button"
                className="brief-act"
                disabled={!store.canReconcile(r.item.flowId)}
                onClick={() => void store.reconcile(r.item.flowId)}
              >
                Check result
              </button>
            ) : (
              <BriefButton
                size="sm"
                disabled={
                  !store.canChange(r.item.flowId) ||
                  !r.receipt ||
                  r.receipt.expiresAt <= now
                }
                state={r.phase === "pending" ? "pending" : "idle"}
                onClick={() => {
                  store.keepInView(r.item.flowId);
                  void store.restore(r.item.flowId);
                }}
                aria-label={`Undo delete ${r.item.name}`}
              >
                Undo
              </BriefButton>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
/** The person's own time zone goes without saying; another one is said. */
export function localTime(trigger: string | null | undefined, zone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  return trigger?.endsWith(` ${zone}`) ? trigger.slice(0, -zone.length - 1) : trigger;
}
function WorkflowRow({
  row: r,
  store,
  open,
  openConnections,
  remove,
  restoreFocus,
}: {
  row: ManagementSlot;
  store: WorkflowManagementController;
  open: () => void;
  openConnections: () => void;
  remove: () => void;
  restoreFocus: (id: string, target: "undo" | "open" | "bin") => void;
}) {
  const ref = useRef<HTMLDivElement>(null),
    cancel = useRef<HTMLButtonElement>(null);
  const previous = useRef({ confirming: r.confirming, removed: r.removed });
  useLayoutEffect(() => {
    const old = previous.current;
    previous.current = { confirming: r.confirming, removed: r.removed };
    if (r.removed && !old.removed) restoreFocus(r.item.flowId, "undo");
    else if (!r.removed && old.removed) restoreFocus(r.item.flowId, "open");
    else if (r.confirming && !old.confirming)
      cancel.current?.focus({ preventScroll: true });
    else if (!r.confirming && old.confirming && !r.removed)
      restoreFocus(r.item.flowId, "bin");
  }, [r.confirming, r.removed, r.item.flowId]);
  function cancelDelete() {
    store.cancel(r.item.flowId);
  }
  const w = r.item,
    locked = !store.canChange(w.flowId),
    words = workflowStatusWords({
      activation: w.activation,
      draftChangesNotLive: false,
      readiness: w.readiness.state,
    });
  return (
    <div
      className="brief-management-collapse"
      data-removed={r.removed}
      aria-hidden={r.removed || undefined}
      inert={r.removed || undefined}
    >
      <div className="brief-management-clip">
        <div
          ref={ref}
          role="row"
          data-flow={w.flowId}
          data-confirming={r.confirming}
          className="brief-management-row"
          onKeyDown={(e) => {
            if (e.key === "Escape" && r.confirming && r.phase === "idle") {
              e.preventDefault();
              cancelDelete();
            }
          }}
        >
          <div role="cell" className="brief-management-name">
            {r.confirming ? (
              <strong>{w.name}</strong>
            ) : (
              <button
                type="button"
                className="brief-management-open"
                onClick={open}
              >
                {w.name}
              </button>
            )}
            <p className="brief-management-description">
              {r.confirming ? "Delete this workflow?" : w.description}
            </p>
            {!r.confirming && words.note && (
              <p className="brief-management-readiness">
                <mark className="brief-marker">{words.note === "Needs setup"
                  ? w.readiness.fix?.kind === "connections"
                    ? (w.readiness.reason ?? words.note)
                    : words.note
                  : words.note}</mark>
                {w.readiness.state === "blocked" &&
                  w.readiness.fix?.kind === "connections" && (
                    <>
                      {" "}
                      <BriefButton size="sm" onClick={openConnections}>
                        {w.readiness.fix.label}
                      </BriefButton>
                    </>
                  )}
              </p>
            )}
          </div>
          {r.confirming ? (
            <div role="cell" className="brief-management-confirm">
              <button
                type="button"
                className="brief-act"
                ref={cancel}
                disabled={r.phase !== "idle"}
                onClick={cancelDelete}
              >
                Cancel
              </button>
              <BriefButton
                size="sm"
                variant="danger"
                disabled={locked}
                state={r.phase === "pending" ? "pending" : "idle"}
                stateLabels={{ pending: "Deleting…" }}
                onClick={remove}
              >
                Delete
              </BriefButton>
            </div>
          ) : (
            <>
              <div role="cell" className="brief-management-trigger">
                {localTime(w.trigger) || "Not configured"}
              </div>
              <div role="cell" className="brief-management-latest" data-failed={lastRun(w.latestRun?.label) === "Last run failed" || undefined}>
                {lastRun(w.latestRun?.label)}
              </div>
              <div role="cell" className="brief-management-actions">
                <BriefIconButton
                  label={`Delete ${w.name}`}
                  className="brief-management-bin"
                  icon={<Trash2 size={16} />}
                  intent="destructive"
                  disabled={locked}
                  onClick={() => store.confirm(w.flowId)}
                />
              </div>
              <div role="cell" className="brief-management-activation">
                <BriefSwitch
                  label={`Enable ${w.name}`}
                  checked={w.activation === "ENABLED"}
                  hint={w.activation === "ENABLED" ? "Turning a workflow off stops its queued and waiting runs." : undefined}
                  onCheckedChange={(v) => {
                    store.keepInView(w.flowId);
                    void store.activate(w.flowId, v);
                  }}
                  disabled={locked}
                />
              </div>
            </>
          )}
          <div className="brief-management-row-feedback" role="cell">
            <span role="status">
              {r.phase === "pending"
                ? r.command?.action === "activation"
                  ? "Updating status…"
                  : "Waiting for confirmation…"
                : !r.confirming &&
                    w.readiness.state === "blocked" &&
                    w.readiness.fix?.kind === "connections" &&
                    r.message === w.readiness.reason
                  ? ""
                  : r.message}
            </span>
            {r.phase === "uncertain" && (
              <button
                type="button"
                className="brief-act"
                disabled={!store.canReconcile(w.flowId)}
                onClick={() => void store.reconcile(w.flowId)}
              >
                Check result
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
export function workflowManagementRegistration(
  useBinding: (shell: BriefShellPort) => WorkflowManagementBinding | undefined,
): BriefRoomModule {
  return {
    id: "all-workflows",
    title: "All workflows",
    legacyRoom: "workflows",
    Body: ({ shell }) => (
      <WorkflowManagementRoom shell={shell} binding={useBinding(shell)} />
    ),
  };
}
