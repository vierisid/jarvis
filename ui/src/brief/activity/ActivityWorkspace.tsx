import React, { useEffect, useState } from "react";
import { Activity, Eye, FileText, ShieldAlert, Users, type LucideIcon } from "lucide-react";
import { PageState } from "../components/PageState";
import { useLogsFeed, type LogEntry, type LogSource } from "../../v2/rooms/logs/useLogsFeed";
import "./activity.css";

export type ActivitySource = LogSource;

export interface ActivityItem {
  id: string;
  source: ActivitySource;
  /** What happened, one line. */
  title: string;
  /** More detail, one line. */
  detail?: string;
  failed: boolean;
  /** Milliseconds since the epoch. */
  at: number;
}

/** What the page reads. The live page fills it from the feed the old Logs screen used. */
export interface ActivityData {
  status: "loading" | "ready" | "error";
  /** Newest first. */
  items: readonly ActivityItem[];
  reload(): void;
  /** Only when the source can load older entries. */
  showMore?(): void;
  /** For tests: the moment treated as now. */
  now?: number;
}

const ORDER: ActivitySource[] = ["authority", "agents", "tasks", "awareness", "sidecar"];
const LABEL: Record<ActivitySource, string> = { authority: "Authority", agents: "Agents", tasks: "Tasks", awareness: "Memory", sidecar: "Notices" };
const ICON: Record<ActivitySource, LucideIcon> = { authority: ShieldAlert, agents: Users, tasks: FileText, awareness: Eye, sidecar: Activity };

const dayStart = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
const time = (ms: number) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
function dayLabel(day: number, now: number) {
  const today = dayStart(now);
  if (day === today) return "Today";
  const yesterday = new Date(today); yesterday.setDate(yesterday.getDate() - 1);
  if (day === yesterday.getTime()) return "Yesterday";
  const year = new Date(day).getFullYear() === new Date(now).getFullYear();
  return new Date(day).toLocaleDateString("en-GB", { day: "numeric", month: "long", ...(year ? {} : { year: "numeric" }) });
}

/** A flat list of what happened, by day, with a filter for where it came from. */
export function ActivityView({ data }: { data: ActivityData }) {
  const [filter, setFilter] = useState<ActivitySource | "all">("all");
  const now = data.now ?? Date.now();
  const present = ORDER.filter(source => data.items.some(item => item.source === source));
  const active = filter === "all" || present.includes(filter) ? filter : "all";
  const shown = data.items.filter(item => active === "all" || item.source === active);
  const days: { day: number; items: ActivityItem[] }[] = [];
  for (const item of shown) {
    const day = dayStart(item.at);
    const last = days[days.length - 1];
    if (last && last.day === day) last.items.push(item); else days.push({ day, items: [item] });
  }
  return <section className="brief-page brief-activity">
    <header className="brief-page-head"><h1>Activity</h1></header>
    {data.status === "loading" && data.items.length === 0 ? <PageState kind="loading" title="Loading activity…" />
      : data.status === "error" && data.items.length === 0
        ? <PageState kind="error" title="Could not load activity" action={<button type="button" className="brief-act" onClick={data.reload}>Retry</button>} />
        : data.items.length === 0 ? <PageState title="No activity yet" icon={<Activity aria-hidden="true" />}>What your assistant does will show up here.</PageState>
        : <>
          <div className="brief-page-bar">
            <div className="brief-page-tabs" role="group" aria-label="Filter by source">
              <button type="button" aria-pressed={active === "all"} onClick={() => setFilter("all")}>All</button>
              {present.map(source => <button type="button" key={source} aria-pressed={active === source} onClick={() => setFilter(source)}>{LABEL[source]}</button>)}
            </div>
          </div>
          {days.map(({ day, items }) => <section className="brief-group" key={day}>
            <h2 className="brief-group-label">{dayLabel(day, now)}</h2>
            <ul className="brief-list">
              {items.map(item => { const SourceIcon = ICON[item.source]; return <li key={item.id}><div className="brief-row">
                <SourceIcon size={16} aria-label={LABEL[item.source]} role="img" />
                <span className="brief-row-copy">
                  <span className="brief-row-title">{item.title}</span>
                  {item.detail ? <span className="brief-row-sub">{item.detail}</span> : null}
                </span>
                {item.failed ? <span className="brief-state" data-tone="bad">Failed</span> : null}
                <span className="brief-row-meta">{time(item.at)}</span>
              </div></li>; })}
            </ul>
          </section>)}
          {data.showMore ? <button type="button" className="brief-act" onClick={data.showMore}>Show more</button> : null}
        </>}
  </section>;
}

const plain = (text: string) => text.replace(/_/g, " ").replace(/\s*→\s*/g, ": ");
function toItem(entry: LogEntry): ActivityItem {
  const task = (entry.raw as { task?: { status?: string } }).task;
  const failed = entry.source === "authority" ? entry.tone === "accent" : entry.source === "tasks" && task?.status === "failed";
  return { id: entry.id, source: entry.source, title: plain(entry.title), detail: entry.summary ? plain(entry.summary) : undefined, failed, at: entry.timestamp };
}

/** The live page. It reads the same feed, and the same endpoints, as the old Logs screen. */
export function ActivityWorkspace() {
  const feed = useLogsFeed();
  const { setTimeWindow } = feed;
  useEffect(() => { setTimeWindow("all"); }, [setTimeWindow]);
  return <ActivityView data={{
    status: feed.error && feed.entries.length === 0 ? "error" : feed.loading ? "loading" : "ready",
    items: feed.entries.map(toItem),
    reload: () => void feed.refresh(),
  }} />;
}
