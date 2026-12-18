import { PageActions } from "../shell/navigation/header-slot";
import React, {
  useEffect,
  useLayoutEffect,
  useContext,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { StoredNoticesContext } from "../navigation/StoredNoticesContext";
import { CalendarDays, ChevronDown, FileText, Mail, RefreshCw } from "lucide-react";
import { isBriefCapabilityEnabled } from "../../../../src/brief/capabilities";
import type { BriefRoomModule, BriefShellPort } from "../contracts";
import { BriefIconButton } from "../components/controls";
import { useBriefReducedMotion } from "../motion/hooks";
import { decisionStatus } from "../today/hero-paper/model";
import { DecisionsController } from "./controller";
import {
  actionLabel,
  decisionId,
  documentError,
  fields,
  receiptMessage,
  revision,
  type DecisionDocument,
  type DecisionView,
  type DocumentAction,
} from "./model";
import "./decisions.css";
type QueueGroup = "waiting" | "kept" | "done";
const GROUPS: readonly { id: QueueGroup; label: string }[] = [
  { id: "waiting", label: "Waiting for you" },
  { id: "kept", label: "Kept as drafts" },
  { id: "done", label: "Done" },
];
function queueGroup(row: DecisionView): QueueGroup {
  if (row.state === "deferred") return "kept";
  const approval = row.paper.decision.approval;
  return approval?.status === "denied" ||
    approval?.executionOutcome === "committed"
    ? "done"
    : "waiting";
}
export interface DecisionsBinding {
  source: "fixture" | "live";
  scopeId: string;
  capabilities?: unknown;
  controller: DecisionsController;
}
export function decisionsAvailable(
  shell: BriefShellPort,
  binding?: DecisionsBinding,
) {
  return (
    !!binding &&
    !!binding.scopeId &&
    binding.source === (shell.mode === "preview" ? "fixture" : "live") &&
    binding.controller.source === binding.source &&
    binding.controller.scopeId === binding.scopeId &&
    (shell.mode === "preview" ||
      isBriefCapabilityEnabled(binding.capabilities, "decisions"))
  );
}
export function DecisionsRoom({
  shell,
  binding,
}: {
  shell: BriefShellPort;
  binding?: DecisionsBinding;
}) {
  const available = decisionsAvailable(shell, binding);
  useLayoutEffect(() => {
    binding?.controller.setAccess(available);
  }, [available, binding?.controller]);
  if (!available || !binding)
    return (
      <section className="brief-page">
        <header className="brief-page-head">
          <h1>Needs you</h1>
        </header>
        <div className="brief-page-empty" role="status">
          <FileText />
          <strong>Your decisions are unavailable here.</strong>
        </div>
      </section>
    );
  return <ConnectedDecisions shell={shell} controller={binding.controller} />;
}
function ConnectedDecisions({
  shell,
  controller,
}: {
  shell: BriefShellPort;
  controller: DecisionsController;
}) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.snapshot,
    controller.snapshot,
  );
  const reduced = useBriefReducedMotion();
  const stored = useContext(StoredNoticesContext);
  const list = useRef<HTMLDivElement>(null),
    paper = useRef<HTMLElement>(null),
    actions = useRef<HTMLDivElement>(null);
  // The open row can be folded away; choosing it again, or any new selection, opens it.
  const [folded, setFolded] = useState<string | null>(null);
  const previous = useRef(state.selectedId),
    intent = useRef(false),
    appliedRoute = useRef("");
  useLayoutEffect(() => {
    controller.setReduced(reduced);
  }, [reduced, controller]);
  useEffect(() => {
    if (controller.snapshot().read.status === "loading")
      void controller.refresh();
  }, [controller]);
  useLayoutEffect(() => {
    if (paper.current) paper.current.scrollTop = controller.scrollTop;
    if (list.current) {
      list.current.scrollLeft = controller.listScrollLeft;
    }
    // The page scrolls as one, so its reading position is what returning restores.
    const page = list.current?.closest<HTMLElement>(".brief-workspace-content");
    if (!page) return;
    page.scrollTop = controller.listScrollTop;
    const remember = () => {
      controller.listScrollTop = page.scrollTop;
    };
    page.addEventListener("scroll", remember, { passive: true });
    return () => page.removeEventListener("scroll", remember);
  }, [controller]);
  useLayoutEffect(() => {
    if (state.selectedId !== previous.current) {
      // Keep the route aligned after local settlement, including deferred items that
      // remain in the queue. Otherwise returning can reselect the old approval.
      if (previous.current !== null) {
        const next = state.rows.find(
          (row) => decisionId(row) === state.selectedId,
        );
        const old = shell.route.selection;
        appliedRoute.current = `${old.approvalId || ""}:${old.workItemId || ""}`;
        shell.navigate({
          room: "needs-you",
          selection: next?.paper.decision.approval
            ? { approvalId: next.paper.decision.approval.approvalId }
            : next?.paper.decision.workItemId
              ? { workItemId: next.paper.decision.workItemId }
              : {},
        });
      }
      setFolded(null);
      if (paper.current) paper.current.scrollTop = 0;
      controller.scrollTop = 0;
      if (
        intent.current &&
        (actions.current?.contains(globalThis.document.activeElement) ||
          globalThis.document.activeElement === globalThis.document.body)
      )
        (
          list.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ||
          paper.current
        )?.focus({ preventScroll: true });
      if (previous.current !== null || shell.route.selection.approvalId || shell.route.selection.workItemId)
        list.current
          ?.querySelector<HTMLElement>('[aria-pressed="true"]')
          ?.scrollIntoView?.({ block: "nearest" });
      intent.current = false;
      previous.current = state.selectedId;
    }
  }, [state.selectedId, !!state.rows.length, controller]);
  useEffect(() => {
    const selection = shell.route.selection;
    const key = `${selection.approvalId || ""}:${selection.workItemId || ""}`;
    if (key === ":" || appliedRoute.current === key) return;
    const match = state.rows.find((x) =>
      selection.approvalId
        ? x.paper.decision.approval?.approvalId === selection.approvalId
        : x.paper.decision.workItemId === selection.workItemId,
    );
    if (match && controller.select(decisionId(match))) {
      appliedRoute.current = key;
      setFolded(null);
    }
  }, [shell.route.selection, state.rows, controller]);
  const found = state.rows.find((x) => decisionId(x) === state.selectedId);
  // A link that names a request this list does not hold selects nothing, never the first row.
  const named = shell.route.selection.approvalId || shell.route.selection.workItemId;
  const gone =
    !!named &&
    ["ready", "empty", "stale"].includes(state.read.status) &&
    !state.rows.some((x) =>
      shell.route.selection.approvalId
        ? x.paper.decision.approval?.approvalId === shell.route.selection.approvalId
        : x.paper.decision.workItemId === shell.route.selection.workItemId,
    );
  const item =
    gone || (found && decisionId(found) === folded && !state.draft)
      ? undefined
      : found;
  const id = item ? decisionId(item) : "";
  const attempt = state.attempts.get(id),
    editing = state.draft?.id === id;
  const document = editing ? state.draft!.document : item?.document;
  const draftChanged =
    editing &&
    (state.read.status !== "ready" ||
      !state.read.data.some(
        (x) => decisionId(x) === id && revision(x) === state.draft!.revision,
      ));
  const frozen =
    attempt?.state === "sending" ||
    attempt?.state === "unknown" ||
    !!attempt?.checking ||
    state.phase !== "rest";
  const feedback =
    attempt?.state === "sending"
      ? "Saving your decision…"
      : attempt?.state === "unknown"
        ? "The result is not confirmed. Check the result before trying again."
        : attempt?.state === "refused"
          ? `${attempt.reason} Refresh to review the current decision.`
          : draftChanged
            ? "This decision changed. Your unsaved text is preserved. Cancel editing and refresh before acting."
            : editing && document
              ? documentError(document) || "Review your changes before saving."
              : attempt?.receipt
                ? receiptMessage(attempt.receipt)
                : item?.reason || "";
  const act = (action: DocumentAction) => {
    intent.current = true;
    void controller.act(id, action, revision(item!));
  };
  const statusOf = (row: DecisionView) => {
    const a = state.attempts.get(decisionId(row));
    return a?.state === "sending" || a?.state === "unknown"
      ? "Checking decision"
      : a?.receipt && revision(row) === a.request.revision
        ? "Decision saved"
        : row.state === "deferred"
          ? "Draft kept"
          : decisionStatus(row.paper);
  };
  const toneOf = (status: string) =>
    status === "Checking decision" || status === "In progress"
      ? "busy"
      : status === "Decision saved" || status === "Execution confirmed"
        ? "good"
        : status === "Needs attention"
          ? "bad"
          : undefined;
  // A request that moves to another group is mounted again there, so focus follows it.
  const group = item ? queueGroup(item) : null;
  useLayoutEffect(() => {
    if (
      !intent.current ||
      globalThis.document.activeElement !== globalThis.document.body
    )
      return;
    list.current
      ?.querySelector<HTMLElement>('[aria-pressed="true"]')
      ?.focus({ preventScroll: true });
  }, [group]);
  const primary: DocumentAction = editing
    ? "save"
    : item?.actions.includes("reopen")
      ? "reopen"
      : "approve";
  const details = item && (
          <article
            ref={paper}
            tabIndex={-1}
            className="brief-decision-detail"
            data-decision={id}
            data-revision={revision(item)}
            data-phase={state.phase}
            aria-label={item.paper.title}
          >
            <div className="brief-decision-document">
              {document ? (
                fields(item.document || document).map((original) => {
                  const field = fields(document).find(
                    (f) => f.key === original.key,
                  ) || { ...original, value: "" };
                  return (
                    <DocumentField
                      key={`${id}:${field.key}`}
                      label={field.label}
                      value={field.value}
                      multiline={field.multiline}
                      editable={!!editing}
                      frozen={frozen}
                      attention={item.paper.document.attention}
                      onChange={(value) => {
                        const addresses = [
                          "to",
                          "cc",
                          "bcc",
                          "attendees",
                        ].includes(field.key);
                        controller.change({
                          ...document,
                          [field.key]: addresses
                            ? value
                                .split(",")
                                .map((v) => v.trim())
                                .filter(Boolean)
                            : value,
                        });
                      }}
                    />
                  );
                })
              ) : (
                <>
                  {item.paper.document.recipient && (
                    <p className="brief-decision-recipient">
                      {item.paper.document.recipient}
                    </p>
                  )}
                  {item.paper.document.subject !== item.paper.title && (
                    <h3>{item.paper.document.subject}</h3>
                  )}
                  {item.paper.document.paragraphs.map((text, i) => (
                    <p key={i}>{text}</p>
                  ))}
                  {item.paper.document.attention && (
                    <mark>{item.paper.document.attention}</mark>
                  )}
                </>
              )}
              {item.options.length > 0 && (
                <dl className="brief-decision-options">
                  {item.options.map((option) => (
                    <div key={option.label}>
                      <dt>{option.label}</dt>
                      <dd>{option.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
            <div
              className="brief-decision-feedback"
              role="status"
              aria-live="polite"
            >
              <span>
                {feedback ||
                  (!item.editable && !item.actions.length
                    ? "This decision is read-only here."
                    : "")}
              </span>
              {attempt &&
                !attempt.settled &&
                ["unknown", "confirmed"].includes(attempt.state) &&
                state.phase === "rest" && (
                  <button
                    type="button"
                    className="brief-act"
                    disabled={attempt.checking}
                    onClick={() => void controller.recover(id)}
                  >
                    Check result
                  </button>
                )}
            </div>
            <div ref={actions} className="brief-decision-actions">
              <button
                type="button"
                className="brief-act"
                data-kind="primary"
                disabled={!controller.canAct(id, primary)}
                onClick={() => act(primary)}
              >
                {actionLabel(item, primary)}
              </button>
              <button
                type="button"
                className="brief-act"
                disabled={!controller.canAct(id, "reject")}
                onClick={() => act("reject")}
              >
                {actionLabel(item, "reject")}
              </button>
              <span className="brief-decision-gap" />
              {item.paper.decision.workflow && (
                <button
                  type="button"
                  className="brief-act"
                  data-kind="plain"
                  onClick={() =>
                    shell.navigate({
                      room: "workflow",
                      selection: {
                        flowId: item.paper.decision.workflow!.flowId,
                        versionId:
                          item.paper.decision.workflow!.versionId || undefined,
                        runId: item.paper.decision.run?.runId,
                      },
                    })
                  }
                >
                  Open workflow
                </button>
              )}
              <button
                type="button"
                className="brief-act"
                data-kind="plain"
                disabled={!controller.canAct(id, "keep_draft")}
                onClick={() => act("keep_draft")}
              >
                {actionLabel(item, "keep_draft")}
              </button>
              <button
                type="button"
                className="brief-act"
                data-kind="plain"
                disabled={editing ? frozen : !controller.canBeginEdit(id)}
                onClick={() =>
                  editing ? controller.cancelEdit() : controller.edit(id)
                }
              >
                {editing ? "Cancel edit" : "Edit draft"}
              </button>
            </div>
          </article>
  );
  return (
    <section className="brief-page brief-decisions" data-reduced={reduced}>
      <header className="brief-page-head">
        <h1>Needs you</h1>
        <PageActions><BriefIconButton
          label="Refresh decisions"
          icon={<RefreshCw size={16} strokeWidth={1.65} />}
          disabled={state.refreshing || state.phase !== "rest"}
          onClick={() => void controller.refresh()}
        /></PageActions>
      </header>
      {state.read.status !== "ready" && "reason" in state.read && (
        <p className="brief-decision-notice" role="status">
          {state.read.reason}
        </p>
      )}
      {stored.list}
      {!found ? (
        <div className="brief-page-empty brief-decisions-empty" role="status">
          <FileText />
          <strong>
            {state.read.status === "loading"
              ? "Loading decisions…"
              : ["unavailable", "unsupported"].includes(state.read.status)
                ? "Decisions are unavailable"
                : stored.count
                  ? "No requests waiting"
                  : "Nothing needs your review"}
          </strong>
          <span>{stored.count && !["loading", "unavailable", "unsupported"].includes(state.read.status)
            ? `${stored.count} new ${stored.count === 1 ? "message" : "messages"} from your workflows.`
            : state.message}</span>
        </div>
      ) : (
        <div
          ref={list}
          className="brief-decision-queue"
          role="region"
          aria-label="Decisions to review"
        >
          {GROUPS.map(({ id: name, label }) => {
            const rows = state.rows.filter((row) => queueGroup(row) === name);
            if (!rows.length) return null;
            return (
              <section className="brief-group" key={name} aria-label={label}>
                <h2 className="brief-group-label">{label}</h2>
                <ul className="brief-list">
                  {rows.map((row) => {
                    const rowId = decisionId(row),
                      open = rowId === id,
                      status = statusOf(row);
                    const Icon =
                      row.document?.kind === "email"
                        ? Mail
                        : row.document?.kind === "calendar"
                          ? CalendarDays
                          : FileText;
                    return (
                      <li key={rowId}>
                        <button
                          type="button"
                          className="brief-row brief-decision-choice"
                          aria-label={row.paper.title}
                          aria-describedby={`decision-about-${rowId}`}
                          aria-pressed={open}
                          aria-expanded={open}
                          disabled={!!state.draft || state.phase !== "rest"}
                          onClick={() => {
                            intent.current = false;
                            if (open) {
                              setFolded(rowId);
                              return;
                            }
                            if (controller.select(rowId)) {
                              setFolded(null);
                              shell.navigate({
                                room: "needs-you",
                                selection: row.paper.decision.approval
                                  ? {
                                      approvalId:
                                        row.paper.decision.approval.approvalId,
                                    }
                                  : row.paper.decision.workItemId
                                    ? {
                                        workItemId:
                                          row.paper.decision.workItemId,
                                      }
                                    : {},
                              });
                            }
                          }}
                        >
                          <Icon aria-hidden="true" />
                          <span className="brief-row-copy">
                            <span className="brief-row-title">
                              {row.paper.title}
                            </span>
                            <span
                              className="brief-row-sub"
                              id={`decision-about-${rowId}`}
                            >
                              {[row.paper.description, row.context]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          </span>
                          {status !== "Needs your review" && (
                            <span
                              className="brief-state"
                              data-tone={toneOf(status)}
                            >
                              {status}
                            </span>
                          )}
                          <ChevronDown
                            className="brief-decision-chevron"
                            aria-hidden="true"
                          />
                        </button>
                        {open && details}
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}
function DocumentField({
  label,
  value,
  multiline,
  editable,
  frozen,
  attention,
  onChange,
}: {
  label: string;
  value: string;
  multiline?: boolean;
  editable: boolean;
  frozen: boolean;
  attention?: string;
  onChange: (v: string) => void;
}) {
  const [raw, setRaw] = useState(value);
  useEffect(() => {
    if (!editable) setRaw(value);
  }, [editable, value]);
  const parts = attention && !editable ? value.split(attention) : [value];
  return (
    <div
      className="brief-document-field"
      data-field={label}
      data-multiline={!!multiline}
      data-editing={editable}
    >
      <label>{label}</label>
      <div className="brief-document-value">
        <span className="brief-document-mirror" aria-hidden="true">
          {value || " "}
          {"\n"}
        </span>
        {editable ? (
          <textarea
            aria-label={label}
            value={raw}
            disabled={frozen}
            spellCheck
            rows={1}
            onChange={(e) => {
              setRaw(e.target.value);
              onChange(e.target.value);
            }}
          />
        ) : (
          <div className="brief-document-read">
            {parts.map((part, i) => (
              <React.Fragment key={i}>
                {i > 0 && <mark>{attention}</mark>}
                {part}
              </React.Fragment>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
/** Optional mount only. Live registration waits for the F-12/F-14 authenticated owner. */
export function decisionsRegistration(
  useBinding: () => DecisionsBinding | undefined,
): BriefRoomModule {
  return {
    id: "needs-you",
    title: "Needs you",
    legacyRoom: "authority",
    Body: ({ shell }) => <DecisionsRoom shell={shell} binding={useBinding()} />,
  };
}
