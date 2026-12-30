import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";
import type { ActivityData, ActivityItem } from "./ActivityWorkspace";

let React: typeof import("react"), createRoot: (typeof import("react-dom/client"))["createRoot"];
let ActivityView: (typeof import("./ActivityWorkspace"))["ActivityView"];
let host: HTMLElement, root: Root, reloads: number;
beforeAll(async () => {
  GlobalRegistrator.register();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  ({ createRoot } = await import("react-dom/client"));
  ({ ActivityView } = await import("./ActivityWorkspace"));
});
afterAll(() => GlobalRegistrator.unregister());
beforeEach(() => { host = document.body.appendChild(document.createElement("div")); root = createRoot(host); reloads = 0; });
afterEach(async () => { await React.act(async () => root.unmount()); host.remove(); });

const NOW = new Date(2026, 11, 19, 16, 0).getTime();
const at = (day: number, h: number, m: number) => new Date(2026, 11, day, h, m).getTime();
const items: ActivityItem[] = [
  { id: "a", source: "tasks", title: "Send the report", detail: "failed · failed", failed: true, at: at(19, 15, 17) },
  { id: "b", source: "agents", title: "Researcher", detail: "done", failed: false, at: at(19, 9, 5) },
  { id: "c", source: "authority", title: "Researcher: search web", detail: "allowed", failed: false, at: at(18, 22, 30) },
  { id: "d", source: "tasks", title: "Plan the week", failed: false, at: at(17, 8, 0) },
];
const data = (over: Partial<ActivityData> = {}): ActivityData => ({ status: "ready", items, now: NOW, reload: () => { reloads++; }, ...over });
const show = (over?: Partial<ActivityData>) => React.act(async () => root.render(<div className="brief-root"><ActivityView data={data(over)} /></div>));
const tab = (label: string) => [...host.querySelectorAll(".brief-page-tabs button")].find(node => node.textContent === label) as HTMLButtonElement;
const click = (node: Element) => React.act(async () => { (node as HTMLElement).click(); await Promise.resolve(); });
const titles = () => [...host.querySelectorAll(".brief-row-title")].map(node => node.textContent);

test("entries are grouped by day with a 24 hour time", async () => {
  await show();
  expect([...host.querySelectorAll(".brief-group-label")].map(node => node.textContent)).toEqual(["Today", "Yesterday", "17 December"]);
  expect(host.querySelectorAll(".brief-group")[0]!.querySelectorAll(".brief-row").length).toBe(2);
  expect(host.querySelector(".brief-row-meta")!.textContent).toBe("15:17");
  expect(host.textContent).not.toMatch(/[–—]/);
});

test("filter buttons list only the sources that exist and narrow the list", async () => {
  await show();
  expect([...host.querySelectorAll(".brief-page-tabs button")].map(node => node.textContent)).toEqual(["All", "Authority", "Agents", "Tasks"]);
  expect(tab("All").getAttribute("aria-pressed")).toBe("true");
  await click(tab("Tasks"));
  expect(tab("Tasks").getAttribute("aria-pressed")).toBe("true");
  expect(titles()).toEqual(["Send the report", "Plan the week"]);
  expect(host.querySelectorAll(".brief-group").length).toBe(2);
  await click(tab("All"));
  expect(titles().length).toBe(4);
});

test("only failures carry the Failed mark", async () => {
  await show();
  const marks = [...host.querySelectorAll(".brief-state")];
  expect(marks.length).toBe(1);
  expect(marks[0]!.textContent).toBe("Failed");
  expect(marks[0]!.getAttribute("data-tone")).toBe("bad");
});

test("loading, empty and error states, and Retry reloads", async () => {
  await show({ status: "loading", items: [] });
  expect(host.textContent).toContain("Loading activity…");
  await show({ items: [] });
  expect(host.textContent).toContain("No activity yet");
  await show({ status: "error", items: [] });
  expect(host.textContent).toContain("Could not load activity");
  await click([...host.querySelectorAll("button")].find(node => node.textContent === "Retry")!);
  expect(reloads).toBe(1);
});

test("Show more appears only when the source can page", async () => {
  await show();
  expect(host.textContent).not.toContain("Show more");
  let more = 0;
  await show({ showMore: () => { more++; } });
  await click([...host.querySelectorAll("button")].find(node => node.textContent === "Show more")!);
  expect(more).toBe(1);
});
