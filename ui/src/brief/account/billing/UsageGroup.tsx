import React from "react";
import { BriefSelect } from "../../components/controls";
import { useUsageData, type UsagePeriod, type UsageQueryResult } from "../../../v2/rooms/usage/useUsageData";

export type { UsagePeriod };

export interface UsageLine {
  /** The model's name. */
  model: string;
  /** Provider, or any short detail line, when known. */
  detail?: string;
  tokens: number;
}

/** What the Usage group reads. The live page fills it from the usage numbers the old Usage screen showed. */
export interface UsageGroupData {
  status: "loading" | "ready" | "error";
  period: UsagePeriod;
  setPeriod(period: UsagePeriod): void;
  lines: readonly UsageLine[];
  retry(): void;
}

export const USAGE_PERIODS: ReadonlyArray<readonly [UsagePeriod, string]> = [
  ["today", "Today"], ["7d", "Last 7 days"], ["30d", "Last 30 days"], ["this_month", "This month"], ["last_month", "Last month"],
];
const tokens = (n: number) => `${n.toLocaleString("en-US")} tokens`;

/** Tokens used per model, on the Billing page. */
export function UsageGroupView({ data }: { data: UsageGroupData }) {
  const { status, lines } = data;
  const total = lines.reduce((sum, line) => sum + line.tokens, 0);
  return <section className="brief-group" aria-labelledby="usage-heading">
    <div className="brief-group-label">
      <h2 id="usage-heading">Usage</h2>
      <BriefSelect label="Period" density="sm" value={data.period} onChange={event => data.setPeriod(event.target.value as UsagePeriod)}>
        {USAGE_PERIODS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </BriefSelect>
    </div>
    <ul className="brief-list">
      {status === "loading" && <li><div className="brief-row"><p className="brief-page-note" role="status">Loading usage…</p></div></li>}
      {status === "error" && <li><div className="brief-row">
        <p className="brief-page-note" data-error role="alert">Could not load usage.</p>
        <button type="button" className="brief-act" onClick={() => data.retry()}>Retry</button>
      </div></li>}
      {status === "ready" && lines.length === 0 && <li><div className="brief-row"><p className="brief-page-note">No usage in this period.</p></div></li>}
      {status === "ready" && lines.length > 0 && <>
        <li><div className="brief-row">
          <span className="brief-row-copy"><span className="brief-row-title">Total</span></span>
          <span className="brief-row-meta">{tokens(total)}</span>
        </div></li>
        {lines.map(line => <li key={line.model}><div className="brief-row">
          <span className="brief-row-copy">
            <span className="brief-row-title">{line.model}</span>
            {line.detail && <span className="brief-row-sub">{line.detail}</span>}
          </span>
          <span className="brief-row-meta">{tokens(line.tokens)}</span>
        </div></li>)}
      </>}
    </ul>
  </section>;
}

/** Every token counted: prompt, cached prompt and answer, as the old Usage screen's total did. */
const sumTokens = (row: UsageQueryResult["rows"][number]) =>
  row.input_tokens + row.cache_read_input_tokens + row.cache_creation_input_tokens + row.output_tokens;

/** The live group. It reads the grouped usage the old Usage screen read. */
export function UsageGroup() {
  const { filters, setFilter, result, loading, error, refresh } = useUsageData();
  const status = result ? "ready" : error ? "error" : "loading";
  void loading;
  return <UsageGroupView data={{
    status,
    period: filters.period === "custom" ? "30d" : filters.period,
    setPeriod: period => setFilter("period", period),
    lines: (result?.rows ?? []).map(row => ({
      model: row.key,
      detail: `${row.calls.toLocaleString("en-US")} ${row.calls === 1 ? "call" : "calls"}`,
      tokens: sumTokens(row),
    })).filter(line => line.tokens > 0).sort((a, b) => b.tokens - a.tokens),
    retry: refresh,
  }} />;
}
