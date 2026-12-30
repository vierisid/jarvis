import React from "react";
import type { BriefShellPort } from "../../contracts";
import { PageName } from "../../shell/navigation/header-slot";
import "./header.css";
/** Same native elements and bounds in Steps/Runs; Context can reuse this in D-20.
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
      // Which run or which way of editing was open belongs to the page that is left.
      selection: { flowId, versionId },
    });
  }
  const tabs = [
    { id: "canvas", label: "Steps", room: "workflow" },
    { id: "runs", label: "Runs", room: "workflow-runs" },
  ] as const;
  return (
    <header className="brief-canvas-header brief-workflow-view-header">
      <PageName><div className="brief-canvas-heading">
        <div className="brief-canvas-name">{title}</div>
      </div></PageName>
      <nav
        className="brief-page-tabs brief-workflow-view-tabs"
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
              // Steps is also the way back from editing them by hand.
              if (active !== tab.id || shell.route.selection.open) navigate(tab.room);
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
