import { FlowPermissions } from '../../../v2/rooms/workflows/FlowPermissions';
import { flattenSteps } from "../../../v2/rooms/workflows/tree";
import type { Flow } from '../../../v2/rooms/workflows/useWorkflowsData';
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { BriefShellPort, BriefRoomModule } from "../../contracts";
import { BriefButton } from "../../components/controls";
import { PageState } from "../../components/PageState";
import { isBriefCapabilityEnabled } from "../../../../../src/brief/capabilities";
import {
  WorkflowEditor,
  EditableTitle,
  type WorkflowEditorControls,
} from "../../../v2/rooms/workflows/WorkflowEditor";
import {
  WorkflowEditorEnvironment,
  type WorkflowRequest,
} from "../../../v2/rooms/workflows/WorkflowEditorEnvironment";
import { versionBoundRequest } from "./request";
import { cardName, issueLine, refusalMessage } from "../../../v2/rooms/workflows/readiness-text";
import { TimeSavedPerRun } from "./TimeSavedPerRun";
import "./canvas.css";
import { workflowStatusWords, WORKFLOW_TURN_ON_ACTION, WORKFLOW_USE_DRAFT_ACTION } from "../status-words";
import { WorkflowViewHeader } from "../runs/WorkflowViewHeader";
import { WorkflowSummary } from "./WorkflowSummary";
import { WorkflowSteps } from "./WorkflowSteps";
import { WorkflowOptions } from "./WorkflowOptions";

export interface WorkflowCanvasBinding {
  source: "live" | "fixture";
  scopeId: string;
  flowId: string;
  /** F-21 owner must bind requests to the selected editable version and redact inspector data. */
  versionId: string;
  capabilities: unknown;
  request: WorkflowRequest;
  /** Host uses this to guard room/account navigation while draft edits exist. */
  onDirtyChange?: (dirty: boolean) => void;
  /** Explicit, owner-bounded manual-run command. No automatic retry. */
  run?: () => Promise<{ ok: boolean; message: string }>;
  readOnly?: boolean;
  permissions?: Flow;
  permissionsChanged?: () => Promise<void>;
  publish?: () => Promise<void>;
  edit?: () => Promise<void>;
  /** Set when this locked version is no longer the published one: the published version's
   * ID. The host then offers neither Run nor Edit; the room offers the current version. */
  supersededBy?: string;
  /** The steps to read come first and the canvas is for editing by hand. Without it there is only the canvas. */
  byHand?: { on: boolean; set: (on: boolean) => void };
  /** Changes when this version was changed elsewhere, so the page reads it again. */
  revision?: number;
}
export function canvasAvailable(
  shell: BriefShellPort,
  binding?: WorkflowCanvasBinding,
): binding is WorkflowCanvasBinding {
  return (
    !!binding &&
    !!binding.scopeId.trim() &&
    !!binding.flowId.trim() &&
    !!binding.versionId.trim() &&
    binding.source === (shell.mode === "preview" ? "fixture" : "live") &&
    shell.route.selection.flowId === binding.flowId &&
    (!shell.route.selection.versionId ||
      shell.route.selection.versionId === binding.versionId) &&
    isBriefCapabilityEnabled(binding.capabilities, "workflowContext")
  );
}
export function WorkflowCanvasRoom({
  shell,
  binding,
}: {
  shell: BriefShellPort;
  binding?: WorkflowCanvasBinding;
}) {
  if (!canvasAvailable(shell, binding))
    return (
      <section className="brief-page brief-workflow-canvas-unavailable">
        <header className="brief-page-head"><h1>Workflow</h1></header>
        <PageState kind="error" title="The selected workflow editor is unavailable." />
      </section>
    );
  // Layout/theme are deliberately absent from the key. Changing ownership or the
  // selected version MUST retire the edit buffer; the host owns unsaved navigation.
  return (
    <BoundCanvas
      key={JSON.stringify([binding.scopeId, binding.flowId, binding.versionId, binding.revision])}
      shell={shell}
      binding={binding}
    />
  );
}
function BoundCanvas({
  shell,
  binding,
}: {
  shell: BriefShellPort;
  binding: WorkflowCanvasBinding;
}) {
  const sampleDrafts = useRef(new Map<string, string>());
  const [portalHost, setPortalHost] = useState<HTMLDivElement | null>(null);
  const request = useMemo(
    () =>
      versionBoundRequest(binding.request, binding.flowId, binding.versionId, binding.readOnly),
    [binding.request, binding.flowId, binding.versionId, binding.readOnly],
  );
  // Unsaved edits are copied into this tab (not shared storage: a draft may hold secrets), so a
  // reload or a session that ended does not lose them. Fixtures and blocked storage get none.
  const editCopy = useMemo(() => {
    if (binding.source !== "live" || binding.readOnly) return undefined;
    const key = `jarvis:brief:workflow-edits:v1:${binding.scopeId}:${binding.flowId}:${binding.versionId}`;
    return {
      read: () => { try { return window.sessionStorage.getItem(key); } catch { return null; } },
      write: (value: string) => { try { window.sessionStorage.setItem(key, value); } catch { /* full or blocked */ } },
      clear: () => { try { window.sessionStorage.removeItem(key); } catch { /* blocked */ } },
    };
  }, [binding.source, binding.readOnly, binding.scopeId, binding.flowId, binding.versionId]);
  const environment = useMemo(
    () => ({
      request,
      portalHost,
      workspace: true,
      sampleDrafts: sampleDrafts.current,
      editCopy,
    }),
    [request, portalHost, editCopy],
  );
  const { byHand } = binding, steps = !!byHand && !byHand.on;
  return (
    <div className="brief-workflow-canvas" data-view={steps ? "steps" : undefined}>
      <WorkflowEditorEnvironment.Provider value={environment}>
        <WorkflowEditor
          flowId={binding.flowId}
          workspace
          readOnly={binding.readOnly}
          onDirtyChange={binding.onDirtyChange}
          onClose={() => {}}
          renderHeader={(controls) => (
            <CanvasHeader {...controls} shell={shell} binding={binding} selectSetupStep={(name) => { byHand?.set(true); controls.selectSetupStep(name); }} />
          )}
          renderInstead={({ editor, selectSetupStep }) => !steps || !editor.draftTrigger || editor.error ? null : (
            <WorkflowSteps trigger={editor.draftTrigger} catalog={editor.catalog} gaps={editor.validationGaps}
              setUp={binding.readOnly ? undefined : (name) => { byHand.set(true); selectSetupStep(name); }}
              // What runs is never edited: by hand too, a change starts on a draft beside it.
              editByHand={binding.supersededBy ? undefined : () => { if (binding.edit) void binding.edit().catch(() => { /* The steps stay as they are. */ }); else byHand.set(true); }} />
          )}
        />
        <div className="brief-workflow-portals" ref={setPortalHost} />
      </WorkflowEditorEnvironment.Provider>
    </div>
  );
}
function CanvasHeader({
  editor,
  save,
  saving,
  discard,
  selectSetupStep,
  message,
  shell,
  binding,
}: WorkflowEditorControls & {
  shell: BriefShellPort;
  binding: WorkflowCanvasBinding;
}) {
  const steps = !!binding.byHand && !binding.byHand.on;
  const [running, setRunning] = useState(false),
    [runMessage, setRunMessage] = useState("");
  const busy = useRef(false);
  const [changing, setChanging] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  // Save is replaced by the next action once the edits are in; keep the keyboard there.
  const actions = useRef<HTMLDivElement>(null);
  const savedHere = useRef(false);
  useEffect(() => {
    if (editor.dirty || !savedHere.current) return;
    savedHere.current = false;
    if (document.activeElement === document.body) actions.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [editor.dirty]);
  // Titles for the steps the server's readiness issues name by their internal id.
  const stepTitles = useMemo(() => new Map([editor.draftTrigger, ...editor.draftOrphans.map(o => o.node)]
    .flatMap(root => root ? flattenSteps(root).map(({ step }) => [step.name, step.displayName ?? step.name] as const) : [])),
  [editor.draftTrigger, editor.draftOrphans]);
  const nameOf = (name: string) => stepTitles.get(name);
  async function change(action: () => Promise<void>, doing: string) {
    if (busy.current || editor.dirty) return;
    busy.current = true; setChanging(true); setRunMessage('');
    try { await action(); }
    catch (error) {
      // A refusal says what is wrong (a step reads a deleted step's result, a field is empty): say it.
      const refused = error as { body?: unknown; status?: unknown } | null;
      const reason = refusalMessage(refused?.body, nameOf, typeof refused?.status === 'number' ? refused.status : undefined);
      setRunMessage(reason ? `${doing} stopped. ${reason}` : 'The version change could not be confirmed. Reopen this workflow to check before trying again.');
    }
    finally { setChanging(false); busy.current = false; }
  }
  // What the server says is wrong with the saved version, read after every save.
  const [serverIssues, setServerIssues] = useState<unknown[]>([]);
  const savedVersionId = editor.version?.id, savedAt = editor.version?.updated;
  useEffect(() => {
    if (binding.source !== 'live' || !savedVersionId || editor.dirty || editor.loading || savedVersionId !== binding.versionId) return;
    const abort = new AbortController();
    void binding.request(`/api/workflows/${encodeURIComponent(binding.flowId)}/versions/${encodeURIComponent(savedVersionId)}/readiness`, { signal: abort.signal })
      .then(response => response.ok ? response.json() : null)
      .then(body => { if (!abort.signal.aborted) setServerIssues(body && body.ready === false && Array.isArray(body.issues) ? body.issues : []); })
      // The notice is extra (the server still refuses what is not ready), but a list from an
      // earlier save must not stay up as if it were this one's.
      .catch(() => { if (!abort.signal.aborted) setServerIssues([]); });
    return () => abort.abort();
  }, [binding.source, binding.request, binding.flowId, binding.versionId, savedVersionId, savedAt, editor.dirty, editor.loading]);
  const setupSteps = [...new Set(editor.validationGaps.map(gap => gap.stepName))].map(name => ({
    name, gaps: editor.validationGaps.filter(gap => gap.stepName === name),
  }));
  const needsSetup = setupSteps.length > 0;
  const hasCode = editor.allSteps.some(({ step }) => step.type === 'CODE');
  const codeBlocked = hasCode && binding.permissions?.codeSteps?.enabled !== true;
  const flow = binding.permissions;
  const words = flow
    ? workflowStatusWords({
        activation: flow.status,
        draftChangesNotLive: editor.version?.state === "DRAFT" && !!flow.publishedVersionId,
        readiness: needsSetup ? "blocked" : "ready",
      })
    : null;
  // The button beside it already says "Turn on", so being off needs no word of its own.
  const savedLine = words ? words.state === "Off" ? words.note ?? "" : words.line : needsSetup ? "Needs setup" : "Saved";
  const versionMatches = editor.version?.id === binding.versionId;
  // Fixing what the editor already flags comes first, so these are the rest.
  const blockers = serverIssues.filter((issue): issue is Record<string, unknown> => typeof issue === 'object' && issue !== null
    && !(needsSetup && (issue as { code?: unknown }).code === 'SETUP_REQUIRED'));
  const runBlockedBy = !binding.run && !binding.publish && !binding.edit ? '' // read-only view elsewhere
    : codeBlocked ? 'Code steps are not allowed yet. Allow them in Workflow options.'
    : needsSetup ? 'Finish setup first: some steps still need details.'
    : editor.dirty ? 'Save your changes to run this workflow.'
    : !versionMatches ? 'This page now shows a different version. Reopen the workflow from Workflows.'
    : !binding.run ? (binding.publish ? (blockers.length ? 'This draft cannot be turned on yet. See what to fix on this page.' : 'Turn on this workflow to run it.') : 'This version cannot be run from here.')
    : '';
  async function run() {
    if (busy.current || !binding.run || codeBlocked || editor.dirty || !versionMatches) return;
    busy.current = true;
    setRunning(true);
    setRunMessage("");
    try {
      const result = await binding.run();
      setRunMessage(result.message);
    } catch {
      setRunMessage(
        "Run request could not be confirmed. Check Runs before trying again.",
      );
    } finally {
      busy.current = false;
      setRunning(
        false,
      ); /* An uncertain submission must not be retried here. F-21 owns reconciliation. */
    }
  }
  // One line for the state of the draft. A failed save keeps "Unsaved changes" beside its reason:
  // the reason alone would read as if the edits were safe.
  const keptAt = editor.restored ? new Date(editor.restored.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  const restored = !editor.restored ? ""
    : editor.restored.stale ? (editor.dirty ? "" : `Unsaved edits from ${keptAt} were not restored: this draft changed since.`)
    : !editor.dirty ? ""
    : `Restored your unsaved edits from ${keptAt}.${editor.restored.credentialsDropped ? " Enter again any secret or password typed since the last save; they are not kept in the tab." : ""}`;
  const note = runMessage || message?.text || restored;
  const feedback = editor.loading ? "Loading workflow…"
    : editor.error ? "Workflow unavailable"
    : !versionMatches && editor.version ? "Version changed. Reopen from Workflows before editing."
    : note ? (editor.dirty && !runMessage ? `${note} Unsaved changes` : note)
    : editor.dirty ? editor.invalidJsonMessage ?? "Unsaved changes"
    : binding.supersededBy && editor.version?.state === "LOCKED" ? "Earlier version (read only)"
    : savedLine;
  // One main action at a time: save the edits, then turn the draft on, then run it.
  const editing = editor.dirty || saving;
  const reason = runBlockedBy && !editor.loading && !editor.error ? runBlockedBy : "";
  const described = reason ? { "aria-describedby": "brief-run-reason", title: reason } : {};
  const mainActions = binding.supersededBy ? (
    <BriefButton variant="primary" disabled={editor.dirty}
      onClick={() => shell.navigate({ room: "workflow", selection: { flowId: binding.flowId, versionId: binding.supersededBy } })}>
      Open current version
    </BriefButton>
  ) : editing ? (
    <>
      <BriefButton onClick={discard} disabled={!editor.dirty || saving}>Discard</BriefButton>
      <BriefButton variant="primary" onClick={() => { savedHere.current = true; void save(); }}
        disabled={!editor.dirty || editor.hasInvalidJson || saving || !versionMatches || editor.workflowRemoved}
        title={editor.invalidJsonMessage ?? undefined}>
        {saving ? "Saving…" : "Save changes"}
      </BriefButton>
    </>
  ) : binding.publish ? (
    <BriefButton variant="primary" disabled={codeBlocked || needsSetup || changing || !versionMatches} {...described}
      onClick={() => void change(binding.publish!, "Turning on")}>
      {words?.state === "On" ? WORKFLOW_USE_DRAFT_ACTION : WORKFLOW_TURN_ON_ACTION}
    </BriefButton>
  ) : (
    <>
      {binding.edit && !steps && <BriefButton disabled={changing} onClick={() => void change(binding.edit!, "Starting a new draft")}>Edit</BriefButton>}
      <BriefButton variant="primary" disabled={codeBlocked || !binding.run || needsSetup || running || !versionMatches || busy.current}
        {...described} onClick={() => void run()}>
        {running ? "Queueing…" : "Run workflow"}
      </BriefButton>
    </>
  );
  return (
    <WorkflowViewHeader
      shell={shell}
      flowId={binding.flowId}
      versionId={binding.versionId}
      active="canvas"
      disabled={editor.dirty}
      title={
        editor.version ? (
          <EditableTitle
            value={editor.version.displayName}
            disabled={saving || editor.version.state === "LOCKED"}
            onCommit={editor.setVersionDisplayName}
          />
        ) : (
          <h1>Workflow</h1>
        )
      }
      status={
        <span className="brief-canvas-feedback" role={message?.tone === "warn" ? "alert" : "status"}
          data-tone={message?.tone} data-long={feedback.length > 44 || undefined}>
          {feedback}
        </span>
      }
      runAction={
        <>
          {binding.permissions && (
            <WorkflowOptions open={optionsOpen} onOpenChange={setOptionsOpen}>
              <WorkflowSummary trigger={editor.draftTrigger} catalog={editor.catalog} />
              <TimeSavedPerRun key={`time-${binding.flowId}`} flow={binding.permissions} request={binding.request as typeof fetch}
                onChanged={() => { void binding.permissionsChanged?.().catch(() => setRunMessage("Time saved could not be refreshed. Reopen this workflow to check.")); }} />
              <button type="button" className="brief-workflow-more" onClick={() => shell.navigate({ room: "workflow-context", selection: { flowId: binding.flowId, versionId: binding.versionId } })}>
                What it knows and may do<ChevronRight size={16} strokeWidth={1.65} aria-hidden="true" /></button>
              <details className="brief-workflow-access">
              <summary>Permissions<ChevronDown size={16} strokeWidth={1.65} aria-hidden="true" /></summary>
              <FlowPermissions key={binding.flowId} flow={binding.permissions} request={binding.request as typeof fetch}
                onChanged={() => { void binding.permissionsChanged?.().catch(() => setRunMessage("Permission state could not be refreshed. Reopen this workflow to check.")); }} />
              </details>
            </WorkflowOptions>
          )}
          <div ref={actions} className="brief-canvas-actions">
            {binding.byHand?.on && !editing && <BriefButton onClick={() => binding.byHand!.set(false)}>Back to steps</BriefButton>}
            {mainActions}
          </div>
        </>
      }
    >
      {editor.workflowRemoved && <div className="brief-banner brief-canvas-removed" data-tone="bad" role="alert">
        <p><strong>This workflow was deleted in another tab or window.</strong> Your edits are still here but cannot be saved to it. Copy anything you want to keep, then go back to All workflows.</p>
        <button type="button" className="brief-act" onClick={() => { discard(); window.setTimeout(() => shell.navigate({ room: "workflows", selection: {} }), 50); }}>Discard edits and go to Workflows</button>
      </div>}
      {reason && <p className="brief-sr-only brief-canvas-run-reason" id="brief-run-reason">{reason}</p>}
      {/* What is still missing, over the top of the canvas. The cards say it too. */}
      <div className="brief-canvas-notices">
        {codeBlocked && !optionsOpen && <BriefButton size="sm" onClick={() => setOptionsOpen(true)}>Allow code steps</BriefButton>}
        {!editor.dirty && blockers.length > 0 && <details className="brief-canvas-setup" open>
          <summary>{binding.readOnly ? "Not ready to run" : "Not ready to turn on"}</summary>
          <ul>{blockers.map((issue, index) => <li key={index}>
            {typeof issue.node === "string" && stepTitles.has(issue.node) && <BriefButton size="sm" onClick={() => selectSetupStep(issue.node as string)}>{cardName(stepTitles.get(issue.node))}</BriefButton>}
            <span>{issueLine(issue, nameOf)}</span>
          </li>)}</ul>
        </details>}
        {needsSetup && !steps && <details className="brief-canvas-setup">
          <summary>Needs setup</summary>
          <ul>{setupSteps.map(({ name, gaps }) => <li key={name}>
            <BriefButton size="sm" onClick={() => selectSetupStep(name)}>{gaps[0]!.stepDisplayName}</BriefButton>
            <span>{gaps.map(gap => gap.fieldLabel).join(", ")}</span>
          </li>)}</ul>
        </details>}
      </div>
    </WorkflowViewHeader>
  );
}
/** Opt-in only. No change to the production registry or legacy workflow route. */
export function workflowCanvasRegistration(
  useBinding: () => WorkflowCanvasBinding | undefined,
  id: "workflow" | "workflow-draft" = "workflow",
): BriefRoomModule {
  return {
    id,
    title: "Workflow",
    legacyRoom: "workflows",
    Body: ({ shell }) => (
      <WorkflowCanvasRoom shell={shell} binding={useBinding()} />
    ),
  };
}
