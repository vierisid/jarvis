import React, { useRef, useState } from "react";
import { ArrowDown, Check, Copy } from "lucide-react";
import { StepsList, StepsSummary, WorkingLine, type SavedFact } from "../activity-renderers/ActivityList";
import { ApprovalCard } from "../../../v2/thread/ApprovalCard";
import { ReplyMarkdown } from "./ReplyMarkdown";
import { BriefBrand } from "../../styles/BriefBrand";
import { running, threadItems, type MessageBinding } from "./model";
import { useReadingPosition, type ThreadMemory } from "./reading";
import { useBriefReducedMotion } from "../../motion";
import { DESTINATIONS, targetHref } from "../../navigation/destinations";
// The .brief-sr-only helper on the approval waiting line (#1092).
import "../../components/controls/controls.css";
import "./messages.css";

const providerFailureCodes = new Set([
  'provider_background_throttled', 'provider_auth', 'provider_forbidden', 'provider_rate_limit',
  'provider_network', 'provider_bad_request', 'provider_unsupported_tools', 'provider_not_found',
  'provider_server', 'provider_quota_exhausted', 'provider_content_policy', 'provider_restricted',
  'provider_plan_inactive',
]);
// Where the person fixes each failure (src/brief/chat-failure.ts). Credentials
// and models are AI settings. Hosted usage and plans are Usage and Billing:
// the managed Pillow AI row in AI settings is read-only. A restriction is
// appealed to the contact its message names and a content policy block is
// changed in the request, so neither links anywhere.
export const failureLinks: Record<string, { label: string; target: (typeof DESTINATIONS)[keyof typeof DESTINATIONS]["legacy"] }> = {
  provider_auth: { label: "Open AI settings", target: DESTINATIONS.credentials.legacy },
  provider_forbidden: { label: "Open AI settings", target: DESTINATIONS.credentials.legacy },
  provider_rate_limit: { label: "Open AI settings", target: DESTINATIONS.credentials.legacy },
  provider_not_found: { label: "Open AI settings", target: DESTINATIONS.credentials.legacy },
  provider_unsupported_tools: { label: "Open AI settings", target: DESTINATIONS.credentials.legacy },
  provider_quota_exhausted: { label: "Open usage", target: DESTINATIONS.usage.legacy },
  provider_plan_inactive: { label: "Open billing", target: DESTINATIONS.billing.legacy },
};
// The daemon's other turn failures, each with copy it wrote itself (src/brief/chat-transport.ts,
// src/brief/chat-failure.ts, src/vault/chat-turns.ts): never an upstream body.
const authoredFailureCodes = new Set(['generation_failed', 'attachment_unavailable', 'interrupted']);
// Only classified codes carry authored recovery copy. A code this client does
// not know may carry raw detail and keeps the safe fallback.
function failureNotice(error?: { code?: string; message?: string }) {
  return error?.code && (providerFailureCodes.has(error.code) || authoredFailureCodes.has(error.code)) && error.message
    ? error.message : 'This response could not finish.';
}

const HALF_HOUR = 30 * 60 * 1000;
const millis = (time: number) => time < 1e12 ? time * 1000 : time;
/** "Today 13:04", "Yesterday 18:20", otherwise the date. */
export function timeLine(time: number, now = Date.now()): string {
  const at = new Date(millis(time)), day = new Date(now);
  const clock = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (at.toDateString() === day.toDateString()) return `Today ${clock}`;
  day.setDate(day.getDate() - 1);
  if (at.toDateString() === day.toDateString()) return `Yesterday ${clock}`;
  return at.toLocaleDateString([], { day: "numeric", month: "long", year: at.getFullYear() === new Date(now).getFullYear() ? undefined : "numeric" });
}

export interface EmptyChat { avatar: React.ReactNode; name: string; line?: string }
const clock = (time: number) => Number.isFinite(time) ? new Date(millis(time)).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="brief-message-copy brief-meta-quiet" aria-label={done ? "Copied" : "Copy message"}
    onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, () => {}); }}>
    {done ? <Check size={14} strokeWidth={1.65} aria-hidden="true" /> : <Copy size={14} strokeWidth={1.65} aria-hidden="true" />}</button>;
}
/** What only the host knows about the open chat: whose it is, what was saved, and the way to a saved fact. */
export interface ThreadExtras { avatar?: React.ReactNode; memories?: Readonly<Record<string, readonly SavedFact[]>>; openMemory?: (factId: string) => void }
export function ConversationMessages({ mode, binding, panelId, labelledBy, reducedMotion = false, empty, ...extras }: ThreadExtras & {
  mode: "preview" | "live"; binding?: MessageBinding; panelId: string; labelledBy?: string; reducedMotion?: boolean;
  /** A named agent's empty chat shows its own face, name and job. Without it the chat is Pillow's. */
  empty?: EmptyChat;
}) {
  // Workspace key retires view preferences at the authentication boundary.
  const valid = binding?.source === (mode === "preview" ? "fixture" : "live");
  if (!valid || binding.mode !== "scoped" || !binding.scopeId) return <div className="brief-message-unavailable" role="status">
    {valid && binding.mode === "loading" ? "Loading conversation…" : "Conversation history is unavailable."}</div>;
  return <WorkspaceMessages key={binding.scopeId} binding={binding} panelId={panelId} labelledBy={labelledBy} reducedMotion={reducedMotion} empty={empty} {...extras}/>;
}
function WorkspaceMessages(props: ThreadExtras & { binding: MessageBinding; panelId: string; labelledBy?: string; reducedMotion: boolean; empty?: EmptyChat }) {
  const memory = useRef(new Map<string, ThreadMemory>());
  const { binding } = props, id = binding.conversationId;
  if (!id || !binding.chat) return <div className="brief-message-unavailable">Open a chat to get started.</div>;
  if (!memory.current.has(id)) memory.current.set(id, { reading: { ...binding.chat.scroll }, expanded: {} });
  return <Thread key={id} {...props} memory={memory.current.get(id)!}/>;
}
function Thread({ binding, panelId, labelledBy, reducedMotion, memory, empty, avatar, memories, openMemory }: ThreadExtras & {
  binding: MessageBinding; panelId: string; labelledBy?: string; reducedMotion: boolean; memory: ThreadMemory; empty?: EmptyChat;
}) {
  const viewport = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null);
  const [version, setVersion] = useState(0), [historyFailed, setHistoryFailed] = useState(false), [loading, setLoading] = useState(false);
  // Why a decision did not go through, by approval id: the card stays and says so. The dashboard
  // notes only a refused approve; here a refused cancel or an unreachable daemon is said too.
  const [approvalNotes, setApprovalNotes] = useState<Record<string, string>>({});
  const generation = useRef(0);
  React.useEffect(() => () => { generation.current++; }, []);
  const reduced = useBriefReducedMotion(reducedMotion);
  const items = threadItems(binding);
  const history = binding.chat!.history;
  const historyReady = history.state !== "idle" && (items.length > 0 || history.state === "ready");
  const scroll = useReadingPosition(viewport, content, memory, binding.saveScroll, items, historyReady);
  const loadOlder = async () => {
    if (loading || !binding.loadOlder) return;
    const mine = generation.current; setLoading(true); setHistoryFailed(false);
    try { await binding.loadOlder(); } catch { if (mine === generation.current) setHistoryFailed(true); }
    finally { if (mine === generation.current) setLoading(false); }
  };
  // The same routes and decider as the dashboard card (#1075). A fixture never decides.
  const decide = binding.source !== "live" ? undefined : async (approvalId: string, decision: "approve" | "deny") => {
    const mine = generation.current;
    let note: string | undefined;
    try {
      const response = await fetch(`/api/authority/approvals/${encodeURIComponent(approvalId)}/${decision}`, { method: "POST" });
      if (!response.ok) note = ((await response.json().catch(() => null)) as { error?: string } | null)?.error ?? `${decision === "approve" ? "Approve" : "Cancel"} failed: ${response.status}`;
    } catch { note = "Pillow could not be reached. Try again."; }
    if (mine !== generation.current) return;
    setApprovalNotes(prev => {
      if (note) return { ...prev, [approvalId]: note };
      if (!(approvalId in prev)) return prev;
      const { [approvalId]: _cleared, ...rest } = prev; return rest;
    });
  };
  return <section className="brief-messages" id={panelId} role="tabpanel" aria-labelledby={labelledBy} data-conversation-id={binding.conversationId} data-view-version={version}>
    <div ref={viewport} className="brief-message-scroll" tabIndex={0} role="region" aria-label="Conversation messages" onScroll={scroll.onScroll}>
      <div ref={content} className="brief-message-content">
        {history.cursor && binding.loadOlder && <button type="button" className="brief-history-button" disabled={loading || history.state === "loading"} onClick={loadOlder}>{loading || history.state === "loading" ? "Loading earlier messages…" : "Load earlier messages"}</button>}
        {(historyFailed || history.state === "error") && <p className="brief-message-notice">{items.length ? "Earlier messages could not be loaded. Your current messages are still here." : "Conversation history could not be loaded."}</p>}
        {!items.length && history.state !== "error" && <h2 className="brief-type-section-heading brief-message-empty">{history.state === "idle" || history.state === "loading" ? "Loading conversation…" : <>
          {empty ? empty.avatar : <span className="brief-mark" aria-hidden="true"><BriefBrand /></span>}{empty ? empty.name : "Pillow"}
          {(!empty || empty.line) && <span className="brief-message-empty-hint">{empty ? empty.line : "Ask for anything, or start with one of these."}</span>}</>}</h2>}
        {items.map((item, index) => {
          // A quiet time line opens the thread and marks every pause longer than half an hour.
          const previous = items[index - 1];
          const stamp = Number.isFinite(item.time) && (!previous || millis(item.time) - millis(previous.time) > HALF_HOUR)
            ? <p key={`time:${item.key}`} className="brief-message-time">{timeLine(item.time)}</p> : null;
          if (item.kind === "user") return <React.Fragment key={item.key}>{stamp}<div className="brief-message-row" data-side="user">
            <article data-thread-item={item.key} className="brief-user-message" aria-label="Your message"><p data-reading-anchor="user">{item.message.content}</p></article>
            <div className="brief-message-meta"><time className="brief-meta-quiet">{clock(item.message.created_at)}</time><CopyButton text={item.message.content} /></div>
          </div></React.Fragment>;
          const { turn, activities, message } = item;
          const expanded = memory.expanded[item.key] ?? false, listId = `${panelId}-steps-${index}`;
          const saved = (turn && memories?.[turn.turnId]) || [];
          const toggleSteps = () => { scroll.beforeToggle(viewport.current?.querySelector<HTMLElement>(`[data-thread-item="${CSS.escape(item.key)}"] .brief-activity-toggle`) ?? undefined); memory.expanded[item.key] = !expanded; setVersion(v => v + 1); };
          const failed = turn?.state === "failed", cancelled = turn?.state === "cancelled";
          return <React.Fragment key={item.key}>{stamp}<article data-thread-item={item.key} className="brief-assistant-reply" aria-label="Pillow response" data-running={running(turn)}>
            {/* Say why the turn waits instead of "working", then the existing dashboard card for it (#1075). */}
            {/* The cards are regions, not dialogs (#1092): this line names the action, and liveNotice says the
                same in the thread's one status region, which changes in place when another one arrives or a
                card's details land (#1162). The card below already shows the action, so the naming part is for
                screen readers only. */}
            {item.awaitingApproval && <p className="brief-message-notice" data-reading-anchor="approval">Waiting for your approval before continuing.{" "}
              <span className="brief-sr-only">{waitingDetail(item.pendingApprovalIds, binding.approvalCards)}</span></p>}
            {item.pendingApprovalIds.map(approvalId => {
              const card = binding.approvalCards?.[approvalId];
              return card ? <div key={approvalId} className="brief-message-approval" data-approval-id={approvalId}>
                <ApprovalCard intent={card.intent} reason={card.intentReason} category={card.category} impact={card.impact} note={approvalNotes[approvalId]}
                  onApprove={decide && (() => void decide(approvalId, "approve"))} onCancel={decide && (() => void decide(approvalId, "deny"))}/>
              </div> : null;
            })}
            {message?.content && <ReplyMarkdown text={message.content}/>}
            {(failed || cancelled) && <p className="brief-message-notice" data-error={failed} data-reading-anchor="terminal">
              {failed ? failureNotice(turn.error) : "Response stopped."}{message?.content ? " The partial answer is kept above." : ""}</p>}
            {failed && Object.hasOwn(failureLinks, turn.error?.code ?? '') &&
              <a data-failure-link href={targetHref(window.location.href, failureLinks[turn.error!.code!]!.target)}>{failureLinks[turn.error!.code!]!.label}</a>}
            {turn?.state === "completed" && !message?.content && <p className="brief-message-notice" data-reading-anchor="terminal">Finished without a text reply.</p>}
            {/* Under way: one line under whatever has streamed in. Done: a quiet row with copy, the time and what the turn did. */}
            {running(turn) ? (!item.awaitingApproval || activities.length > 0) && <WorkingLine paused={item.awaitingApproval} avatar={avatar ?? <span className="brief-mark"><BriefBrand /></span>} activities={activities} turn={turn}
                connected={binding.connected} reduced={reduced} expanded={expanded} toggle={toggleSteps} listId={listId} />
              : <div className="brief-message-meta">
                {/* First, so a reply that saved something says so at its own left edge, not after hidden buttons. */}
                <StepsSummary activities={activities} saved={saved} expanded={expanded} toggle={toggleSteps} listId={listId} />
                {message?.content && <CopyButton text={message.content} />}
                {message && <time className="brief-meta-quiet">{clock(message.created_at)}</time>}
              </div>}
            {expanded && (activities.length > 0 || saved.length > 0) && <StepsList id={listId} activities={activities} saved={saved} openMemory={openMemory} running={running(turn)} />}
          </article></React.Fragment>;
        })}
      </div>
    </div>
    {/* One persistent live region (#1162): a status region inserted together with its text is
        announced unreliably, so the notices above are plain text and this one changes in place. */}
    <p className="brief-sr-only" role="status">{liveNotice(items, binding, historyFailed || history.state === "error")}</p>
    {!scroll.following && items.length > 0 && <button className="brief-reply-latest" type="button" onClick={scroll.toLatest}><ArrowDown size={14} aria-hidden="true"/>Latest messages</button>}
  </section>;
}

/** What the region says now: the latest reply's state, else a history failure. */
function liveNotice(items: ReturnType<typeof threadItems>, binding: MessageBinding, historyFailed: boolean): string {
  const latest = [...items].reverse().find(item => item.kind !== "user");
  if (latest?.kind === "reply") {
    const turn = latest.turn;
    if (latest.awaitingApproval) return `Waiting for your approval before continuing. ${waitingDetail(latest.pendingApprovalIds, binding.approvalCards)}`.trim();
    if (turn?.state === "failed") return `${failureNotice(turn.error)}${latest.message?.content ? " The partial answer is kept above." : ""}`;
    if (turn?.state === "cancelled") return `Response stopped.${latest.message?.content ? " The partial answer is kept above." : ""}`;
    if (running(turn) && !latest.activities.length)
      return binding.connected ? (turn?.state === "queued" ? "Waiting to respond…" : "Preparing your response…") : "Reconnecting…";
  }
  if (historyFailed) return items.length ? "Earlier messages could not be loaded. Your current messages are still here." : "Conversation history could not be loaded.";
  return "";
}

function waitingDetail(ids: readonly string[], cards: MessageBinding["approvalCards"]): string {
  const shown = ids.flatMap(id => cards?.[id] ? [cards[id]!] : []);
  if (shown.length > 1) return `${shown.length} actions are waiting.`;
  if (shown.length === 1) return `Action: ${shown[0]!.intent}`;
  return "";
}
