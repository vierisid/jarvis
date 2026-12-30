import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";
import type { UsageGroupData } from "./UsageGroup";

let React: typeof import("react"), createRoot: (typeof import("react-dom/client"))["createRoot"];
let UsageGroupView: (typeof import("./UsageGroup"))["UsageGroupView"];
let host: HTMLElement, root: Root, calls: string[];
beforeAll(async () => {
  GlobalRegistrator.register();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  ({ createRoot } = await import("react-dom/client"));
  ({ UsageGroupView } = await import("./UsageGroup"));
});
afterAll(() => GlobalRegistrator.unregister());
beforeEach(() => { host = document.body.appendChild(document.createElement("div")); root = createRoot(host); calls = []; });
afterEach(async () => { await React.act(async () => root.unmount()); host.remove(); });
const data = (over: Partial<UsageGroupData> = {}): UsageGroupData => ({
  status: "ready", period: "30d", setPeriod: period => { calls.push(`period:${period}`); }, retry: () => { calls.push("retry"); },
  lines: [{ model: "claude-sonnet", detail: "12 calls", tokens: 1234567 }, { model: "claude-haiku", tokens: 800 }], ...over,
});
const show = (value: UsageGroupData) => React.act(async () => root.render(<div className="brief-root"><UsageGroupView data={value} /></div>));

test("a Total row first, then one row per model with separated token counts", async () => {
  await show(data());
  expect(host.querySelector("h2")?.textContent).toBe("Usage");
  const rows = [...host.querySelectorAll(".brief-row")];
  expect(rows).toHaveLength(3);
  expect(rows.map(row => row.querySelector(".brief-row-title")?.textContent)).toEqual(["Total", "claude-sonnet", "claude-haiku"]);
  expect(rows.map(row => row.querySelector(".brief-row-meta")?.textContent)).toEqual(["1,235,367 tokens", "1,234,567 tokens", "800 tokens"]);
  expect(rows[1]!.querySelector(".brief-row-sub")?.textContent).toBe("12 calls");
  expect(host.textContent).not.toMatch(/[\u2013\u2014]/);
});

test("the period select lists plain words and calls its setter", async () => {
  await show(data());
  const select = host.querySelector("select")!;
  expect([...select.options].map(option => option.textContent)).toEqual(["Today", "Last 7 days", "Last 30 days", "This month", "Last month"]);
  expect(select.value).toBe("30d");
  await React.act(async () => { select.value = "7d"; select.dispatchEvent(new Event("change", { bubbles: true })); await Promise.resolve(); });
  expect(calls).toEqual(["period:7d"]);
});

test("empty, loading and failure", async () => {
  await show(data({ lines: [] }));
  expect(host.querySelector(".brief-page-note")?.textContent).toBe("No usage in this period.");
  await show(data({ status: "loading", lines: [] }));
  expect(host.textContent).toContain("Loading usage…");
  await show(data({ status: "error", lines: [] }));
  expect(host.querySelector(".brief-page-note[data-error]")?.textContent).toBe("Could not load usage.");
  const retry = [...host.querySelectorAll("button")].find(node => node.textContent?.trim() === "Retry")!;
  await React.act(async () => { retry.click(); await Promise.resolve(); });
  expect(calls).toEqual(["retry"]);
});
