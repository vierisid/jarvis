import React from "react";
import { ChevronRight } from "lucide-react";
import type { BriefShellPort } from "../../contracts";
import { PageName } from "../../shell/navigation/header-slot";
import "./header.css";
/** Same native elements and bounds in Canvas/Runs; Context can reuse this in D-20.
 * Switching views is an immediate room navigation: a document-wide View Transition
 * would need unscoped `::view-transition-*` rules that reach the released dashboard. */
export function WorkflowViewHeader({
  shell,
  flowId,
  versionId,
  active,
  title,
  runAction,
  disabled = false,
  status,
  children,
}: {
  shell: BriefShellPort;
  flowId: string;
  versionId: string;
  active: "canvas" | "runs" | "context";
  title: React.ReactNode;
  runAction: React.ReactNode;
  disabled?: boolean;
  /** A short state beside the actions, for example "On". */
  status?: React.ReactNode;
  children?: React.ReactNode;
}) {
  function navigate(room: "workflow" | "workflow-runs" | "workflow-context") {
    shell.navigate({
      room,
      selection: { ...shell.route.selection, flowId, versionId },
    });
  }
  const tabs = [
    { id: "canvas", label: "Canvas", room: "workflow" },
    { id: "runs", label: "Runs", room: "workflow-runs" },
    { id: "context", label: "Context & rules", room: "workflow-context" },
  ] as const;
  return (
    <header className="brief-canvas-header brief-workflow-view-header">
      <PageName><div className="brief-canvas-heading">
        <button type="button" className="brief-workflow-view-back" disabled={disabled}
          title={disabled ? "Save or discard your changes first" : undefined}
          onClick={() => shell.navigate({ room: "workflows", selection: {} })}>Workflows</button>
        <ChevronRight size={14} className="brief-workflow-view-slash" aria-hidden="true" />
        <div className="brief-canvas-name">{title}</div>
      </div></PageName>
      <nav
        className="brief-workflow-view-tabs"
        aria-label="Workflow views"
        data-active={active}
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-current={active === tab.id ? "page" : undefined}
            disabled={disabled}
            title={disabled ? "Save or discard your changes first" : undefined}
            onClick={() => {
              if (active !== tab.id) navigate(tab.room);
            }}
          >
            {tab.label}
          </button>
        ))}
      </nav>
      <div className="brief-workflow-view-actions">{status}{runAction}</div>
      {children}
    </header>
  );
}
