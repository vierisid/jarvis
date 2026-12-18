import React, {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  BadgeCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  History,
  MessageSquare,
  Play,
  Sparkles,
} from "lucide-react";
import { isSingleValued } from "../../../../../src/vault/fact-policy";
import { BriefTextarea } from "../../components/controls";
import {
  BRIEF_MOTION,
  BRIEF_EASE_OUT,
  useBriefReducedMotion,
} from "../../motion";
import {
  basisWords,
  sourceWords,
  usageLabel,
  validityWords,
} from "../stream/model";
import { MemoryDetailController } from "./controller";
import "./detail.css";
const date = (at: number | null) =>
  at === null ? "Not recorded" : new Date(at).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      });
export function MemoryDetailRoom({
  controller,
  onBack,
  onInspect,
}: {
  controller: MemoryDetailController;
  onBack(): void;
  onInspect(id: string): void;
}) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.snapshot,
    controller.snapshot,
  );
  const { read, panel, phase } = state;
  const data = read.state === "ready" ? read.data : null;
  const sentence = useRef<HTMLHeadingElement>(null),
    heading = useRef<HTMLHeadingElement>(null);
  const panelRef = useRef<HTMLDivElement>(null),
    controls = useRef<HTMLDivElement>(null);
  const previousPanel = useRef(panel),
    animated = useRef<string | null>(null);
  const assertion = useRef<HTMLDivElement>(null),
    editNote = useRef<HTMLParagraphElement>(null);
  const [editGeometry, setEditGeometry] = useState({
    assertion: 0,
    actions: 0,
    note: 0,
  });
  const reduced = useBriefReducedMotion();
  useLayoutEffect(() => {
    if (!panel) {
      setEditGeometry({ assertion: 0, actions: 0, note: 0 });
    } else if (data) {
      // Keep the editor anchored when a conflict removes stale canonical content.
      setEditGeometry({
        assertion: assertion.current?.getBoundingClientRect().height ?? 0,
        actions: controls.current?.getBoundingClientRect().height ?? 0,
        note: editNote.current?.getBoundingClientRect().height ?? 0,
      });
    }
  }, [panel, data]);
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [state.factId]);
  useLayoutEffect(() => {
    const old = previousPanel.current;
    previousPanel.current = panel;
    if (panel)
      panelRef.current
        ?.querySelector<HTMLElement>("textarea")
        ?.focus({ preventScroll: true });
    else if (old)
      controls.current
        ?.querySelector<HTMLElement>("button:not(:disabled)")
        ?.focus({ preventScroll: true });
  }, [panel]);
  useLayoutEffect(() => {
    const node = sentence.current,
      origin = controller.origin;
    if (
      !node ||
      !data ||
      !origin ||
      origin.factId !== data.item.factId ||
      animated.current === data.item.factId
    )
      return;
    animated.current = data.item.factId;
    const start = origin.sentence;
    delete origin.sentence;
    if (reduced || typeof node.animate !== "function" || !start) return;
    const rect = node.getBoundingClientRect();
    // Carry the sentence position, never scale text. The canonical read must settle first.
    const animation = node.animate(
      [
        {
          transform: `translate(${start.left - rect.left}px, ${start.top - rect.top}px)`,
        },
        { transform: "translate(0px, 0px)" },
      ],
      { duration: BRIEF_MOTION.transfer.enter, easing: BRIEF_EASE_OUT },
    );
    void animation.finished.catch(() => {});
    return () => animation.cancel();
  }, [data?.item.factId, reduced, controller]);
  const locked = phase === "pending";
  const editable =
    !!data?.item.permissions.canCorrect && data.item.status !== "superseded";
  return (
    <section
      className="brief-page brief-memory-detail"
      aria-labelledby="brief-memory-detail-title"
      aria-busy={locked || read.state === "loading"}
    >
      <button
        type="button"
        className="brief-act brief-memory-detail-back"
        data-kind="plain"
        disabled={phase === "pending"}
        onClick={() => {
          if (controller.canLeave()) onBack();
          else
            panelRef.current
              ?.querySelector<HTMLElement>("textarea")
              ?.focus({ preventScroll: true });
        }}
      >
        <ChevronLeft aria-hidden="true" />
        All memories
      </button>
      <h1
        id="brief-memory-detail-title"
        className="brief-memory-detail-title"
        tabIndex={-1}
        ref={heading}
      >
        Memory
      </h1>
      <div
        className="brief-memory-detail-assertion"
        ref={assertion}
        style={
          panel ? { minHeight: editGeometry.assertion || undefined } : undefined
        }
      >
        {data ? (
          <>
            <h2
              className="brief-memory-detail-sentence"
              ref={sentence}
              data-fact-id={data.item.factId}
            >
              {data.item.sentence}
            </h2>
            <p className="brief-memory-detail-qualification">
              {[
                basisWords(data.item.basis),
                data.item.status === "contested" && "Contested",
                data.item.status === "superseded" && "Earlier value",
                data.fact.is_private === 1 && "Private",
                data.item.scope && `For ${data.item.scope}`,
                validityWords(data.item.validity),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </>
        ) : (
          <div className="brief-memory-detail-unavailable" role="status">
            <h2>
              {read.state === "loading" || read.state === "idle"
                ? "Loading memory…"
                : read.state === "conflict"
                  ? "Memory has changed"
                  : "Memory unavailable"}
            </h2>
            {"reason" in read && <p>{read.reason}</p>}
          </div>
        )}
      </div>
      <div
        className="brief-memory-detail-actions"
        ref={controls}
        style={
          panel ? { minHeight: editGeometry.actions || undefined } : undefined
        }
      >
        <button
              type="button"
              className="brief-act"
          disabled={!editable || !!panel}
          onClick={() => controller.begin("correct")}
        >
          Edit memory
        </button>
        {data &&
          (data.item.basis !== "confirmed" ||
            data.item.status === "contested") && (
            <button
              type="button"
              className="brief-act"
              disabled={!editable || !!panel}
              onClick={() => controller.begin("confirm")}
            >
              Confirm fact
            </button>
          )}
        {data && data.item.status !== "superseded" && (
          <button
              type="button"
              className="brief-act"
            disabled={locked || !!panel}
            aria-describedby="brief-memory-private-note"
            onClick={() => void controller.togglePrivate()}
          >
            {data.fact.is_private === 1
              ? "Allow in AI context"
              : "Keep private"}
          </button>
        )}
        {data?.item.supersededBy && (
          <button
              type="button"
              className="brief-act"
            onClick={() => {
              if (controller.canLeave()) onInspect(data.item.supersededBy!);
            }}
          >
            View current value
          </button>
        )}
      </div>
      {data && data.item.status !== "superseded" && (
        <p className="brief-memory-detail-note" id="brief-memory-private-note">
          {data.fact.is_private === 1
            ? "Private: this stays in your Memory but is never sent to the AI model."
            : "Keep private leaves this fact out of everything sent to the AI model. It stays visible here."}
        </p>
      )}
      {data && !editable && (
        <p className="brief-memory-detail-note">
          {data.item.status === "superseded"
            ? "This is an earlier value. Open the current value to make a decision."
            : "Editing is not available for this fact."}
        </p>
      )}
      <div
        className="brief-memory-detail-feedback"
        data-editing={panel === "correct" || panel === "confirm" || undefined}
        role={state.message ? "status" : undefined}
        aria-live="polite"
      >
        {state.message || "\u00a0"}
      </div>
      {panel && (
        <div className="brief-memory-detail-panel" ref={panelRef} tabIndex={-1}>
          <form
            aria-label={
              panel === "correct" ? "Correct memory" : "Confirm memory"
            }
            onSubmit={(event) => {
              event.preventDefault();
              void controller.save();
            }}
          >
            <h3>
              {panel === "correct" ? "Correct this value" : "Confirm this fact"}
            </h3>
            <p
              className="brief-memory-detail-note"
              ref={editNote}
              style={{ minHeight: editGeometry.note || undefined }}
            >
              {data ? (
                <>
                  About: {data.fact.predicate.replace(/[_-]+/g, " ")}.{" "}
                  {isSingleValued(data.fact.predicate)
                    ? "Confirming this value replaces competing values in the same scope and period."
                    : "Other facts are kept."}
                </>
              ) : (
                "\u00a0"
              )}
            </p>
            {panel === "correct" && (
              <BriefTextarea
                label="Correct value"
                rows={3}
                maxLength={4000}
                required
                value={state.object}
                disabled={locked || phase === "unknown"}
                onChange={(event) =>
                  controller.setDraft({ object: event.target.value })
                }
              />
            )}
            <BriefTextarea
              label="Reason or source"
              rows={2}
              maxLength={1000}
              required
              value={state.reason}
              disabled={locked || phase === "unknown"}
              onChange={(event) =>
                controller.setDraft({ reason: event.target.value })
              }
            />
            <div className="brief-memory-detail-actions">
              <button className="brief-act"
                type="submit"
                aria-busy={phase === "pending"}
                data-kind="primary"
                disabled={!editable || locked || phase === "unknown"}
              >
                Save confirmed value
              </button>
              <button
              type="button"
              className="brief-act"
                disabled={locked || phase === "unknown"}
                onClick={() => controller.cancelPanel()}
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}
      {read.state !== "loading" && read.state !== "ready" && (
        <button type="button" className="brief-act" disabled={locked} onClick={() => void controller.reload()}>
          Reload current fact
        </button>
      )}
      {data && (
        <div className="brief-memory-detail-context">
          <section className="brief-group" aria-labelledby="memory-source-heading">
            <h3 className="brief-group-label" id="memory-source-heading">
              Where it came from
            </h3>
            <ul className="brief-list">
              {data.fact.evidence.length ? (
                data.fact.evidence.map((evidence) => (
                  <li className="brief-row" key={evidence.id}>
                    <FileText aria-hidden="true" />
                    <div className="brief-row-copy">
                      <span className="brief-row-title">
                        {evidence.source
                          ? sourceWords(evidence.source)
                          : "Source not recorded"}
                      </span>
                      <span className="brief-row-sub">
                        {basisWords(evidence.basis)}
                      </span>
                      {evidence.quote && (
                        <blockquote>{evidence.quote}</blockquote>
                      )}
                      {evidence.source_ref && (
                        <details>
                          <summary>Source reference</summary>
                          <p>{evidence.source_ref}</p>
                        </details>
                      )}
                    </div>
                    <span className="brief-row-meta">
                      {date(evidence.recorded_at)}
                    </span>
                  </li>
                ))
              ) : (
                <li className="brief-row">
                  <FileText aria-hidden="true" />
                  <span className="brief-row-sub">No source is recorded.</span>
                </li>
              )}
            </ul>
          </section>
          <section className="brief-group" aria-labelledby="memory-use-heading">
            <h3 className="brief-group-label" id="memory-use-heading">
              Where it helps
            </h3>
            <ul className="brief-list">
              <li className="brief-row">
                <Sparkles aria-hidden="true" />
                <span className="brief-row-copy">{usageLabel(data.item)}</span>
              </li>
              {data.item.uses?.map((use) => (
                <li className="brief-row" key={use.useId}>
                  {use.runId ? (
                    <Play aria-hidden="true" />
                  ) : (
                    <MessageSquare aria-hidden="true" />
                  )}
                  <div className="brief-row-copy">
                    <span className="brief-row-title">
                      {use.runId
                        ? `Run ${use.runId}`
                        : use.turn
                          ? `Conversation ${use.turn.conversationId}`
                          : "Place not recorded"}
                    </span>
                    <span className="brief-row-sub">
                      {use.stage === "selected"
                        ? "Considered, but not sent to the AI"
                        : "Sent to the AI"}
                    </span>
                  </div>
                  <span className="brief-row-meta">{date(use.at)}</span>
                </li>
              ))}
            </ul>
            <p className="brief-page-note">
              This shows when the memory was sent to the AI. It does not mean
              the AI relied on it, and older use may be missing.
            </p>
          </section>
          <section
            className="brief-group"
            aria-labelledby="memory-history-heading"
          >
            <h3 className="brief-group-label" id="memory-history-heading">
              History
            </h3>
            <ul className="brief-list">
              <li className="brief-row">
                <Clock aria-hidden="true" />
                <span className="brief-row-copy">Recorded</span>
                <span className="brief-row-meta">
                  {date(data.fact.created_at)}
                </span>
              </li>
              {data.fact.verified_at !== null && (
                <li className="brief-row">
                  <BadgeCheck aria-hidden="true" />
                  <span className="brief-row-copy">Confirmed</span>
                  <span className="brief-row-meta">
                    {date(data.fact.verified_at)}
                  </span>
                </li>
              )}
              {state.history.state === "ready" &&
                state.history.items
                  .filter((item) => item.factId !== data.item.factId)
                  .map((item) => (
                    <li key={item.factId}>
                      <button
                        type="button"
                        className="brief-row"
                        onClick={() => {
                          if (controller.canLeave()) onInspect(item.factId);
                        }}
                      >
                        <History aria-hidden="true" />
                        <span className="brief-row-copy">
                          <span className="brief-row-title">
                            {item.sentence}
                          </span>
                          <span className="brief-row-sub">
                            {[
                              item.status === "superseded"
                                ? "Earlier value"
                                : item.status === "contested"
                                  ? "Contested"
                                  : "Current value",
                              basisWords(item.basis),
                              item.scope && `For ${item.scope}`,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </span>
                        <ChevronRight aria-hidden="true" />
                      </button>
                    </li>
                  ))}
              <li>
                <button
                  type="button"
                  className="brief-row"
                  onClick={() => void controller.loadHistory()}
                  disabled={state.history.state === "loading"}
                >
                  <History aria-hidden="true" />
                  <span className="brief-row-copy">Show earlier values</span>
                </button>
              </li>
            </ul>
            {state.history.state === "loading" && (
              <p className="brief-page-note" role="status">
                Loading earlier values…
              </p>
            )}
            {"reason" in state.history && (
              <p className="brief-page-note" role="status">
                {state.history.reason}
              </p>
            )}
            {state.history.state === "ready" && (
              <p className="brief-page-note">
                {state.history.items.length <= 1
                  ? "No earlier linked values."
                  : "Shows linked corrections, which may not be every confirmation."}
              </p>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
