import { PageActions } from "../shell/navigation/header-slot";
import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ChevronDown, Lightbulb, RefreshCw } from "lucide-react";
import { isBriefCapabilityEnabled } from "../../../../src/brief/capabilities";
import type { BriefRoomModule, BriefShellPort } from "../contracts";
import { useBriefReducedMotion } from "../motion/hooks";
import { OpportunitiesController, type OpportunitiesSnapshot } from "./controller";
import { OPPORTUNITIES_OFF_REASON, opportunitiesOff } from "../today/opportunity-stack/model";
import {
  APPROVE_LABEL,
  approvalBlock,
  receiptMessage,
  resolvedReceipt,
  type FinishedOpportunity,
} from "./model";
import "./opportunities.css";

export interface OpportunitiesBinding {
  source: "fixture" | "live";
  scopeId: string;
  capabilities?: unknown;
  controller: OpportunitiesController;
}
export function opportunitiesAvailable(
  shell: BriefShellPort,
  binding?: OpportunitiesBinding,
) {
  return (
    !!binding &&
    !!binding.scopeId &&
    binding.source === (shell.mode === "preview" ? "fixture" : "live") &&
    binding.controller.source === binding.source &&
    binding.controller.scopeId === binding.scopeId &&
    (shell.mode === "preview" ||
      isBriefCapabilityEnabled(binding.capabilities, "preparedOpportunities"))
  );
}
export function OpportunitiesRoom({
  shell,
  binding,
  embedded = false,
}: {
  shell: BriefShellPort;
  binding?: OpportunitiesBinding;
  embedded?: boolean;
}) {
  const available = opportunitiesAvailable(shell, binding);
  const write =
    available &&
    (shell.mode === "preview" ||
      isBriefCapabilityEnabled(binding?.capabilities, "opportunityActivation"));
  useLayoutEffect(() => {
    binding?.controller.setAccess(available, write);
  }, [binding?.controller, available, write]);
  if (!available || !binding) {
    const notice =
      shell.mode !== "preview" && opportunitiesOff(binding?.capabilities)
        ? OPPORTUNITIES_OFF_REASON
        : "Prepared opportunities are unavailable.";
    if (embedded) {
      return (
        <section className="brief-page brief-opportunities-embedded" aria-label="Opportunities">
          <div className="brief-group">
            <div className="brief-group-label">
              <h2>Opportunities</h2>
            </div>
            <div className="brief-list">
              <div className="brief-row">
                <Lightbulb aria-hidden="true" />
                <span className="brief-row-copy">
                  <span className="brief-row-sub" role="status">{notice}</span>
                </span>
              </div>
            </div>
          </div>
        </section>
      );
    }
    return (
      <section className="brief-opportunities">
        <div className="brief-page">
          <header className="brief-page-head">
            <h1>Opportunities</h1>
          </header>
          <div className="brief-page-empty" role="status">
            <Lightbulb aria-hidden="true" />
            <p>{notice}</p>
          </div>
        </div>
      </section>
    );
  }
  return (
    <ConnectedOpportunities
      shell={shell}
      controller={binding.controller}
      write={write}
      embedded={embedded}
    />
  );
}
const same = (a: string, b: string) => {
  const plain = (text: string) =>
    text.toLowerCase().replace(/[\s.]+/g, " ").trim();
  return plain(a) === plain(b);
};
/** Keeps each text once, so a provider that repeats the title never prints it again. */
function unsaid(
  said: string[],
  text: string | null | undefined,
): string | null {
  if (!text?.trim() || said.some((x) => same(x, text))) return null;
  said.push(text);
  return text;
}
function rowStatus(
  item: FinishedOpportunity,
  state: OpportunitiesSnapshot,
): { label: string; tone?: "good" | "busy" | "wait" | "bad" } {
  const attempt = state.attempts.get(item.proposal.proposalId);
  const receipt = attempt?.receipt;
  if (receipt) {
    if (receipt.decision === "dismiss") return { label: "Dismissed" };
    return resolvedReceipt(receipt)
      ? { label: "Enabled", tone: "good" }
      : { label: "Approval saved", tone: "wait" };
  }
  if (attempt?.state === "refused")
    return { label: "Decision not saved", tone: "bad" };
  if (attempt) return { label: "Awaiting confirmation", tone: "busy" };
  if (state.read.status !== "ready")
    return { label: "Refresh needed", tone: "wait" };
  if (item.proposal.state === "preparing")
    return { label: "Preparing", tone: "busy" };
  return approvalBlock(item)
    ? { label: "Needs attention", tone: "wait" }
    : { label: "Ready to enable" };
}
const PREVIEW_BASIS: Record<string, string> = {
  verified_output: "Verified output",
  sandbox_sample: "Sample from a test run",
  illustrative_template: "Example only, not a finished result",
};
function ConnectedOpportunities({
  shell,
  controller,
  write,
  embedded = false,
}: {
  shell: BriefShellPort;
  controller: OpportunitiesController;
  write: boolean;
  embedded?: boolean;
}) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.snapshot,
    controller.snapshot,
  );
  const reduced = useBriefReducedMotion();
  const scroll = useRef<HTMLElement>(null),
    actions = useRef<HTMLDivElement>(null);
  // The selected row is open unless the user closed it.
  const [closedId, setClosedId] = useState<string | null>(null);
  const appliedRoute = useRef<string | undefined>(undefined);
  const moveFocus = useRef(false),
    previousId = useRef(state.selectedId);
  useLayoutEffect(() => {
    controller.setReduced(reduced);
  }, [controller, reduced]);
  useEffect(() => {
    if (controller.snapshot().read.status === "loading")
      void controller.refresh();
  }, [controller]);
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = controller.listScrollTop;
  }, [controller]);
  useLayoutEffect(() => {
    if (previousId.current === state.selectedId) return;
    previousId.current = state.selectedId;
    const pane = scroll.current;
    const selected = pane?.querySelector<HTMLButtonElement>(
      '.brief-idea-row[aria-expanded="true"]',
    );
    if (
      moveFocus.current &&
      (actions.current?.contains(document.activeElement) ||
        document.activeElement === document.body)
    )
      (selected ?? pane)?.focus({ preventScroll: true });
    moveFocus.current = false;
    // Closing the previous row can move the new one out of view.
    if (!pane || !selected || !pane.clientHeight) return;
    const row = selected.getBoundingClientRect(),
      view = pane.getBoundingClientRect();
    if (row.top < view.top) pane.scrollTop += row.top - view.top - 8;
    else if (row.bottom > view.top + pane.clientHeight)
      pane.scrollTop += row.bottom - view.top - pane.clientHeight + 8;
  }, [state.selectedId]);
  useEffect(() => {
    const id = shell.route.selection.opportunityId;
    if (
      id &&
      appliedRoute.current !== id &&
      state.rows.some((x) => x.proposal.proposalId === id)
    ) {
      appliedRoute.current = id;
      setClosedId(null);
      controller.select(id);
    }
  }, [shell.route.selection.opportunityId, state.rows, controller]);
  const item = state.rows.find(
    (x) => x.proposal.proposalId === state.selectedId,
  );
  const attempt = item && state.attempts.get(item.proposal.proposalId);
  const receipt = attempt?.receipt;
  const block = item ? approvalBlock(item) : null;
  const feedback = receipt
    ? receiptMessage(receipt)
    : attempt?.state === "refused"
      ? `${attempt.reason} Refresh before deciding again.`
      : attempt?.state === "unknown"
        ? "The result is not confirmed. Check the saved decision before trying anything else."
        : attempt
          ? "Saving your decision…"
          : !write
            ? "Approval and dismissal are unavailable until activation is connected."
            : state.read.status === "stale"
              ? "Refresh before approving or dismissing."
              : block;
  const unavailable = ["unavailable", "unsupported"].includes(
    state.read.status,
  );
  const act = (decision: "approve" | "dismiss") => {
    if (!item) return;
    moveFocus.current = true;
    void controller.act(item.proposal.proposalId, decision);
  };
  const reason = "reason" in state.read ? state.read.reason : null;
  const refreshButton = (
    <button
      type="button"
      className="brief-act"
      data-kind="plain"
      aria-label="Refresh opportunities"
      title="Refresh opportunities"
      disabled={state.refreshing}
      onClick={() => void controller.refresh()}
    >
      <RefreshCw aria-hidden="true" />
    </button>
  );
  const emptyTitle =
    state.read.status === "loading"
      ? "Loading opportunities…"
      : unavailable
        ? "Opportunities are unavailable"
        : "No ideas to review";
  const emptyDetail =
    state.read.status !== "loading"
      ? ((unavailable || state.read.status === "stale" ? reason : null) ||
          state.message ||
          (unavailable
            ? ""
            : "When Pillow finds something it could do for you, it appears here."))
      : "";
  const body = (
    <>
      {item && (state.read.status === "stale" || unavailable) && (
        <p className="brief-page-note brief-ideas-notice" role="status">
          {reason || "Opportunities are unavailable."}
        </p>
      )}
      {!item ? (
        embedded ? (
          <div className="brief-list" role="status">
            <div className="brief-row">
              <Lightbulb aria-hidden="true" />
              <div className="brief-row-copy">
                <strong className="brief-row-title">{emptyTitle}</strong>
                {emptyDetail && <span className="brief-row-sub">{emptyDetail}</span>}
              </div>
            </div>
          </div>
        ) : (
          <div className="brief-page-empty" role="status">
            <Lightbulb aria-hidden="true" />
            <strong>{emptyTitle}</strong>
            {emptyDetail && <span>{emptyDetail}</span>}
          </div>
        )
      ) : (
        <ul className="brief-list" aria-label="Available proposals">
          {state.rows.map((row) => {
            const id = row.proposal.proposalId;
            const selected = id === state.selectedId;
            const open = selected && closedId !== id;
            const status = rowStatus(row, state);
            const said = [row.title];
            const why =
              unsaid(said, row.listObservation) ??
              unsaid(said, row.observation) ??
              unsaid(said, row.proposal.goal?.rationale);
            const rowHeading = (
              <button
                type="button"
                className="brief-row brief-idea-row"
                aria-expanded={open}
                aria-controls={open ? "opportunity-details" : undefined}
                aria-label={row.title}
                aria-describedby={`opportunity-state-${id}`}
                onClick={() => {
                  moveFocus.current = false;
                  if (open) {
                    setClosedId(id);
                    return;
                  }
                  setClosedId(null);
                  controller.select(id);
                  shell.navigate({
                    room: embedded ? shell.route.room : "opportunities",
                    selection: { opportunityId: id },
                  });
                }}
              >
                <Lightbulb aria-hidden="true" />
                <span className="brief-row-copy">
                        <span className="brief-row-title">{row.title}</span>
                        {why && <span className="brief-row-sub">{why}</span>}
                      </span>
                      <span
                        id={`opportunity-state-${id}`}
                        className={
                          selected
                            ? "brief-state brief-finished-status"
                            : "brief-state"
                        }
                        data-tone={status.tone}
                      >
                        {status.label}
                      </span>
                <ChevronDown
                  className="brief-idea-chevron"
                  aria-hidden="true"
                />
              </button>
            );
            return (
              <li key={id}>
                {embedded ? (
                  <h3 className="brief-idea-heading">{rowHeading}</h3>
                ) : (
                  <h2 className="brief-idea-heading">{rowHeading}</h2>
                )}
                {open && (
                  <article
                    id="opportunity-details"
                    className="brief-finished"
                    data-proposal={id}
                    data-revision={row.proposal.revision}
                    data-phase={state.phase}
                    aria-label={row.title}
                  >
                    <IdeaDetails item={row} said={said} />
                    <div className="brief-finished-footer">
                      <div
                        className="brief-finished-feedback"
                        role="status"
                        aria-live="polite"
                      >
                        {feedback}
                      </div>
                      <div className="brief-page-actions" ref={actions}>
                        {attempt &&
                          attempt.state !== "sending" &&
                          attempt.state !== "refused" &&
                          (!receipt || !resolvedReceipt(receipt)) && (
                            <button
                              type="button"
                              className="brief-act"
                              aria-busy={attempt.checking || undefined}
                              aria-disabled={attempt.checking || undefined}
                              onClick={() => void controller.recover(id)}
                            >
                              Check result
                            </button>
                          )}
                        <button
                          type="button"
                          className="brief-act"
                          data-kind="plain"
                          disabled={!controller.canAct(id, "dismiss")}
                          onClick={() => act("dismiss")}
                        >
                          Dismiss
                        </button>
                        <button
                          type="button"
                          className="brief-act"
                          data-kind="primary"
                          disabled={!controller.canAct(id, "approve")}
                          onClick={() => act("approve")}
                        >
                          {APPROVE_LABEL}
                        </button>
                      </div>
                    </div>
                  </article>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
  if (embedded) {
    return (
      <section
        className="brief-page brief-opportunities-embedded"
        aria-labelledby="inbox-opportunities-heading"
        data-reduced={reduced}
      >
        <div className="brief-group">
          <div className="brief-group-label">
            <h2 id="inbox-opportunities-heading">Opportunities</h2>
            {refreshButton}
          </div>
          {body}
        </div>
      </section>
    );
  }
  return (
    <section
      ref={scroll}
      tabIndex={-1}
      aria-label="Opportunities"
      className="brief-opportunities"
      data-compact={shell.chatOpen}
      data-reduced={reduced}
      onScroll={(e) => {
        controller.listScrollTop = e.currentTarget.scrollTop;
      }}
    >
      <div className="brief-page">
        <header className="brief-page-head">
          <h1>Opportunities</h1>
          <PageActions>{refreshButton}</PageActions>
        </header>
        {body}
      </div>
    </section>
  );
}
/** `said` holds what the row above already shows. */
function IdeaDetails({
  item,
  said: shown,
}: {
  item: FinishedOpportunity;
  said: readonly string[];
}) {
  const said = [...shown];
  const observation = unsaid(said, item.observation);
  const source = unsaid(said, item.observationSource);
  const rationale = unsaid(said, item.proposal.goal?.rationale);
  const goal = unsaid(said, item.goalTitle);
  const runs = [item.schedule, item.target].filter(Boolean).join(" · ");
  const outputTitle = item.output && unsaid(said, item.output.title);
  return (
    <dl className="brief-idea-facts">
      {(observation || source) && (
        <div>
          <dt>Pillow noticed</dt>
          <dd>
            {observation && <p>{observation}</p>}
            {source && <p className="brief-idea-quiet">{source}</p>}
          </dd>
        </div>
      )}
      {(rationale || goal || !item.goalTitle) && (
        <div>
          <dt>Goal</dt>
          <dd>
            {goal && <p>{goal}</p>}
            {rationale && <p className={goal ? "brief-idea-quiet" : undefined}>{rationale}</p>}
            {!item.goalTitle && (
              <p className="brief-idea-quiet">No goal is linked.</p>
            )}
          </dd>
        </div>
      )}
      {item.steps.length > 0 && (
        <div>
          <dt>Steps</dt>
          <dd>
            <ol className="brief-idea-steps" aria-label="Prepared workflow steps">
              {item.steps.map((step) => (
                <li key={step.id}>{step.title}</li>
              ))}
            </ol>
          </dd>
        </div>
      )}
      <div>
        <dt>Runs</dt>
        <dd>
          <p className={runs ? undefined : "brief-idea-quiet"}>
            {runs || "When and where it runs is not available."}
          </p>
        </dd>
      </div>
      <div>
        <dt>Preview</dt>
        <dd>
          {item.output ? (
            <>
              {outputTitle && <p>{outputTitle}</p>}
              <ul className="brief-idea-output">
                {item.output.lines.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
                {item.output.emphasis && <li>{item.output.emphasis}</li>}
              </ul>
              <p className="brief-idea-quiet">
                {PREVIEW_BASIS[item.proposal.previewBasis ?? ""] ??
                  "Unverified preview"}
              </p>
            </>
          ) : (
            <p className="brief-idea-quiet">A preview is not available.</p>
          )}
        </dd>
      </div>
    </dl>
  );
}
/** Opt-in host seam. The released registry is deliberately unchanged. */
export function opportunitiesRegistration(
  useBinding: () => OpportunitiesBinding | undefined,
): BriefRoomModule {
  return {
    id: "opportunities",
    title: "Opportunities",
    legacyRoom: "workflows",
    Body: ({ shell }) => (
      <OpportunitiesRoom shell={shell} binding={useBinding()} />
    ),
  };
}
