import React from "react";
import { ChevronRight, GitBranch } from "lucide-react";
import { runPresentation, type RecentWorkflow, type RecentWorkflowBinding } from "./model";

const STATE_TONES: Record<string, string> = { success: "good", running: "busy", attention: "wait", error: "bad" };

export function RecentWorkflows({ mode, binding, selectedRunId, onOpen, onAll }: {
  mode: "live" | "preview"; binding?: RecentWorkflowBinding; selectedRunId: string | null;
  onOpen(row: RecentWorkflow): void; onAll(): void;
}) {
  const state = binding?.source === (mode === "live" ? "live" : "fixture") ? binding.state : { status: "unsupported" as const };
  const rows = "data" in state ? state.data : [];
  return <section className="brief-group brief-recent-workflows" aria-labelledby="brief-recent-workflows-title">
    <div className="brief-group-label">
      <h2 id="brief-recent-workflows-title">Recently run</h2>
      <button type="button" className="brief-recent-all" onClick={onAll}>See all workflows</button>
    </div>
    {state.status === "stale" && <p className="brief-workflow-notice" role="status">Recent results may be incomplete or out of date. {binding?.refresh && <button type="button" className="brief-act" data-kind="plain" onClick={binding.refresh}>Refresh</button>}</p>}
    {rows.length > 0 ? <ul className="brief-list">{rows.map(row => {
        const status = runPresentation(row.status);
        return <li key={row.runId}><button type="button" className="brief-row brief-recent-row" data-selected={row.runId === selectedRunId}
          data-run-id={row.runId} aria-label={`Open ${row.name}, ${status.label.toLowerCase()}`} onClick={() => onOpen(row)}>
          <GitBranch aria-hidden="true" />
          <span className="brief-row-copy"><span className="brief-row-title" title={row.name}>{row.name}</span>
            {row.environment === "TESTING" && <span className="brief-row-sub">Test run</span>}</span>
          <span className="brief-state brief-recent-status" data-tone={STATE_TONES[status.tone]}>{status.label}</span>
          <time className="brief-row-meta" dateTime={new Date(row.at).toISOString()} title={new Date(row.at).toLocaleString()}>{new Intl.DateTimeFormat(undefined, { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit" }).format(row.at)}</time>
          <ChevronRight aria-hidden="true" />
        </button></li>;
      })}</ul> : <p className="brief-workflow-notice" role="status">{state.status === "loading" ? "Loading recent runs…" : state.status === "empty" || state.status === "ready" ? "Your recent runs will appear here." : "Recent runs are unavailable."}
      {(state.status === "unavailable" || state.status === "stale") && binding?.refresh && <> <button type="button" className="brief-act" data-kind="plain" onClick={binding.refresh}>Retry</button></>}
    </p>}
  </section>;
}
