import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";
import type { AuthorityHistoryData, HistoryEntry } from "./AuthorityHistory";

let React: typeof import("react"), createRoot: (typeof import("react-dom/client"))["createRoot"];
let AuthorityHistoryView: (typeof import("./AuthorityHistory"))["AuthorityHistoryView"];
let host: HTMLElement, root: Root, retries: number;
beforeAll(async () => {
  GlobalRegistrator.register();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  ({ createRoot } = await import("react-dom/client"));
  ({ AuthorityHistoryView } = await import("./AuthorityHistory"));
});
afterAll(() => GlobalRegistrator.unregister());
beforeEach(() => { host = document.body.appendChild(document.createElement("div")); root = createRoot(host); retries = 0; });
afterEach(async () => { await React.act(async () => root.unmount()); host.remove(); });
const entry = (n: number, outcome: HistoryEntry["outcome"] = "allowed"): HistoryEntry =>
  ({ id: `e${n}`, title: `Send email ${n}`, source: "Inbox helper", outcome, at: new Date(2026, 11, 18, 15, 17).getTime() });
const data = (over: Partial<AuthorityHistoryData> = {}): AuthorityHistoryData => ({
  status: "ready", entries: [entry(1), entry(2, "denied"), entry(3, "asked")], retry: () => { retries++; }, ...over,
});
const show = (value: AuthorityHistoryData) => React.act(async () => root.render(<div className="brief-root"><AuthorityHistoryView data={value} /></div>));
const button = (label: string) => {
  const found = [...host.querySelectorAll("button")].find(node => node.textContent?.trim() === label);
  if (!found) throw Error(`Missing ${label}`);
  return found;
};
const click = (label: string) => React.act(async () => { button(label).click(); await Promise.resolve(); });

test("rows show what was asked, who asked, the outcome in words and the date", async () => {
  await show(data());
  expect(host.querySelector("section")?.getAttribute("aria-labelledby")).toBe(host.querySelector("h2")?.id);
  expect(host.querySelector("h2")?.textContent).toBe("History");
  expect(host.querySelectorAll(".brief-row")).toHaveLength(3);
  expect(host.querySelector(".brief-row-title")?.textContent).toBe("Send email 1");
  expect(host.querySelector(".brief-row-sub")?.textContent).toBe("Inbox helper");
  expect([...host.querySelectorAll(".brief-state")].map(node => [node.textContent, node.getAttribute("data-tone")]))
    .toEqual([["Allowed", "good"], ["Denied", "bad"], ["Asked first", "wait"]]);
  expect(host.querySelector(".brief-row-meta")?.textContent).toBe("18 Dec, 15:17");
  expect(host.textContent).not.toMatch(/[\u2013\u2014]/);
  expect(host.querySelector(".brief-act")).toBeNull();
});

test("empty and loading say so in one line", async () => {
  await show(data({ entries: [] }));
  expect(host.querySelector(".brief-page-note")?.textContent).toBe("No decisions yet.");
  await show(data({ status: "loading", entries: [] }));
  expect(host.textContent).toContain("Loading history…");
});

test("a failure offers Retry", async () => {
  await show(data({ status: "error", entries: [] }));
  expect(host.querySelector(".brief-page-note[data-error]")?.textContent).toBe("Could not load history.");
  await click("Retry");
  expect(retries).toBe(1);
});

test("twenty rows first, then twenty more with Show more", async () => {
  await show(data({ entries: Array.from({ length: 45 }, (_, i) => entry(i)) }));
  expect(host.querySelectorAll(".brief-row")).toHaveLength(20);
  await click("Show more");
  expect(host.querySelectorAll(".brief-row")).toHaveLength(40);
  await click("Show more");
  expect(host.querySelectorAll(".brief-row")).toHaveLength(45);
  expect(host.querySelector(".brief-act")).toBeNull();
});
