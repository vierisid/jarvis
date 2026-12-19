import React, { useState } from "react";
import type { AuditEntry } from "../../v2/rooms/authority/useAuthorityData";
import { useAuthorityLive } from "./live";
import { CATEGORY_LABELS, type ActionCategory } from "./model";

export interface HistoryEntry {
  id: string;
  /** What was asked, in plain words. */
  title: string;
  /** Who asked: the agent or workflow name, when known. */
  source?: string;
  outcome: "allowed" | "denied" | "asked";
  /** Milliseconds since 1970. */
  at: number;
}

/** What the History group reads. The live page fills it from the audit list the old Authority screen showed. */
export interface AuthorityHistoryData {
  status: "loading" | "ready" | "error";
  /** Newest first. */
  entries: readonly HistoryEntry[];
  retry(): void;
}

const PAGE = 20;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const OUTCOME = { allowed: ["good", "Allowed"], denied: ["bad", "Denied"], asked: ["wait", "Asked first"] } as const;

/** "18 Dec, 15:17" in the person's own time zone. */
export function formatWhen(at: number): string {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getDate()} ${MONTHS[date.getMonth()]}, ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Past decisions at the foot of the Authority page: what was asked, and whether it was allowed. */
export function AuthorityHistoryView({ data }: { data: AuthorityHistoryData }) {
  const [shown, setShown] = useState(PAGE);
  const { status, entries } = data;
  const visible = entries.slice(0, shown);
  return <section className="brief-group" aria-labelledby="authority-history-heading">
    <div className="brief-group-label"><h2 id="authority-history-heading">History</h2></div>
    <ul className="brief-list">
      {status === "loading" && <li><div className="brief-row"><p className="brief-page-note" role="status">Loading history…</p></div></li>}
      {status === "error" && <li><div className="brief-row">
        <p className="brief-page-note" data-error role="alert">Could not load history.</p>
        <button type="button" className="brief-act" onClick={() => data.retry()}>Retry</button>
      </div></li>}
      {status === "ready" && entries.length === 0 && <li><div className="brief-row"><p className="brief-page-note">No decisions yet.</p></div></li>}
      {status === "ready" && visible.map(entry => {
        const [tone, word] = OUTCOME[entry.outcome];
        return <li key={entry.id}><div className="brief-row">
          <span className="brief-row-copy">
            <span className="brief-row-title">{entry.title}</span>
            {entry.source && <span className="brief-row-sub">{entry.source}</span>}
          </span>
          <span className="brief-state" data-tone={tone}>{word}</span>
          <span className="brief-row-meta">{formatWhen(entry.at)}</span>
        </div></li>;
      })}
    </ul>
    {status === "ready" && entries.length > shown &&
      <button type="button" className="brief-act" data-kind="plain" onClick={() => setShown(count => count + PAGE)}>Show more</button>}
  </section>;
}

const plain = (value: string) => value.replace(/_/g, " ").replace(/^./, letter => letter.toUpperCase());
const toEntry = (entry: AuditEntry): HistoryEntry => ({
  id: entry.id,
  title: CATEGORY_LABELS[entry.action_category as ActionCategory] ?? plain(String(entry.action_category)),
  source: entry.agent_name || undefined,
  outcome: entry.authority_decision === "allowed" ? "allowed" : entry.authority_decision === "denied" ? "denied" : "asked",
  at: entry.created_at,
});

/** The live group. It reads the audit list the old Authority screen's Audit tab read. */
export function AuthorityHistory() {
  const { sections, auditEntries } = useAuthorityLive();
  const audit = sections.audit;
  const status = audit.availability === "loading" ? "loading" : audit.availability === "unavailable" ? "error" : "ready";
  return <AuthorityHistoryView data={{
    status,
    entries: [...auditEntries].sort((a, b) => b.created_at - a.created_at).map(toEntry),
    retry: () => void audit.refresh(),
  }} />;
}
