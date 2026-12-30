import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { badgeLabel, breadcrumbs, canMountNavigation, connectionLabel, connectionWord, menuRoom, navigationData, navigationRoute, pageTabs, planFromBilling, sectionPages, UNKNOWN_NAVIGATION, chatOwner, PILLOW } from "./model";
import type { BriefNavigationBinding } from "./model";
import type { BriefRoomId, BriefShellPort } from "../../contracts";
import type { BillingSnapshot } from "../../../v2/billing/useBilling";
import { BRIEF_ROOMS } from "../../rooms/registry";

GlobalRegistrator.register({ url: "http://localhost:4385/" });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let NavigationShell: typeof import("./NavigationShell").NavigationShell;
let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
let shell: BriefShellPort;
let binding: BriefNavigationBinding;
let destinations: string[];
const capability = { contractVersion: 1, asOf: 1, capabilities: {
  navigationCompatibility: { supported: true, ready: true, enabled: true, state: "ready", reason: null },
} };

beforeAll(async () => {
  React = await import("react"); ({ createRoot } = await import("react-dom/client"));
  ({ NavigationShell } = await import("./NavigationShell"));
});
beforeEach(() => {
  document.documentElement.dataset.theme = "light";
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  destinations = [];
  shell = { mode: "preview", route: { room: "workflow-runs", selection: { flowId: "flow-1", runId: "run-12" } }, sidebar: "expanded", chatOpen: true, theme: "light",
    setSidebar: value => { shell = { ...shell, sidebar: value }; }, setChatOpen: value => { shell = { ...shell, chatOpen: value }; },
    setTheme: value => { shell = { ...shell, theme: value }; }, navigate: route => { destinations.push(route.room); shell = { ...shell, route }; },
  };
  binding = { capabilities: capability, view: { source: "fixture", state: { status: "ready", data: {
    ...UNKNOWN_NAVIGATION, workspaceName: "Northwind workspace", account: { name: "Alex Morgan", plan: { status: "ready", data: "Business" } },
    badges: { workflows: 4, "needs-you": 1 },
  } } } };
});
afterEach(async () => { await React.act(async () => root.unmount()); host.remove(); });
afterAll(() => GlobalRegistrator.unregister());
async function render() {
  await React.act(async () => root.render(<div className="brief-root" data-brief-theme={shell.theme}>
    <NavigationShell shell={shell} binding={binding} rooms={BRIEF_ROOMS}><input aria-label="Kept draft" defaultValue="Keep me" /></NavigationShell>
  </div>));
}
const row = (name: string) => host.querySelector<HTMLButtonElement>(`.brief-nav-row[aria-label="${name}"]`)!;
/** The rows of the settings menu outside a hosted plan, where there is nothing to pay for. */
const SECTIONS = ["General", "AI model", "Authority", "Memory"];
const pages = () => [...host.querySelectorAll<HTMLButtonElement>(".brief-side-nav button")];
const tabs = () => [...host.querySelectorAll<HTMLButtonElement>(".brief-page-tabs button")];
async function click(element: HTMLElement) { await React.act(async () => element.click()); }
async function key(element: HTMLElement, value: string) {
  await React.act(async () => element.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true })));
}

test("live navigation requires the F-25 capability and rejects fixture data", () => {
  expect(canMountNavigation("live")).toBe(false);
  expect(canMountNavigation("live", binding)).toBe(false);
  binding.view.source = "live";
  expect(canMountNavigation("live", binding)).toBe(true);
  for (const patch of [{ enabled: false }, { state: "loading" }, { ready: false }, { reason: "disabled" }]) {
    const modified = { ...capability, capabilities: { navigationCompatibility: { ...capability.capabilities.navigationCompatibility, ...patch } } };
    expect(canMountNavigation("live", { ...binding, capabilities: modified })).toBe(false);
  }
  for (const snapshot of [null, {}, { ...capability, contractVersion: 2 }]) expect(canMountNavigation("live", { ...binding, capabilities: snapshot })).toBe(false);
});

test("unavailable and stale reads never invent healthy connection, plan or zero counts", () => {
  expect(navigationData({ source: "live", state: { status: "loading" } })).toBe(UNKNOWN_NAVIGATION);
  if (binding.view.state.status !== "ready") throw Error("fixture");
  const stale = navigationData({ source: "live", state: { status: "stale", data: { ...binding.view.state.data, connection: "connected" }, reason: "Offline" } });
  expect(stale.connection).toBe("unknown"); expect(stale.badges).toEqual({}); expect(stale.account.plan.status).toBe("unavailable");
  expect(connectionLabel(stale)).toBe("Connection status unavailable");
  expect(connectionLabel({ ...stale, hosting: "self", connection: "connected" })).toBe("Pillow connected");
});

test("actual billing names are retained; outages and self-hosted are distinct", () => {
  const bill: BillingSnapshot = { state: "ready", stale: false, readAt: 1, links: null,
    summary: { plans: [{ name: "Business", key: "b", quantity: 1, prices: [] }], account: { email: "private@example.com" }, subscription: null, upcomingInvoice: null, paymentMethods: null, payments: [] } };
  expect(planFromBilling(bill)).toEqual({ status: "ready", data: "Business" });
  expect(planFromBilling({ ...bill, stale: true }).status).toBe("unavailable");
  expect(planFromBilling({ ...bill, state: "unknown", summary: null }).status).toBe("loading");
  expect(planFromBilling({ ...bill, state: "self", summary: null })).toEqual({ status: "ready", data: "Self-hosted" });
  expect(planFromBilling({ ...bill, summary: { ...bill.summary!, plans: [] } })).toEqual({ status: "ready", data: "No active plan" });
  expect(planFromBilling({ ...bill, summary: { ...bill.summary!, plans: null as never } }).status).toBe("unavailable");
});

test("bounded counts and real parent links do not conflate object IDs and titles", () => {
  expect([undefined, -1, 1.5, NaN, Infinity].map(badgeLabel)).toEqual([null, null, null, null, null]);
  expect([0, 4, 99, 100].map(badgeLabel)).toEqual(["0", "4", "99", "99+"]);
  expect(breadcrumbs(shell.route, "Runs", "Meeting follow-ups")).toEqual({ parent: { label: "Workflows", route: { room: "workflows", selection: {} } }, current: "Meeting follow-ups" });
  expect(breadcrumbs({ room: "today", selection: {} }, "Today").parent).toBeNull();
  expect(navigationRoute("workflow-runs", shell.route)).toBe(shell.route);
  expect(navigationRoute("workflows", shell.route)).toEqual({ room: "workflows", selection: {} });
});

test("disabled rollout renders existing children without a replacement shell", async () => {
  shell = { ...shell, mode: "live" };
  await render(); expect(host.querySelector("aside")).toBeNull(); expect(host.querySelector("input")?.value).toBe("Keep me");
  binding.view.source = "live";
  await render(); expect(host.querySelector("aside")).not.toBeNull();
});

test("the rail has no collapse control, and shell changes retain the actual body DOM, draft, room, selection and chat", async () => {
  await render();
  // Pages are an icon rail without a button to collapse it; its edge does that.
  expect(host.querySelector(".brief-collapse")).toBeNull();
  const input = host.querySelector("input")!; input.value = "Changed draft";
  for (let i = 0; i < 20; i++) {
    // A stored sidebar preference from the old layout must not remount or move anything.
    shell = { ...shell, sidebar: i % 2 ? "expanded" : "rail" }; await render();
    expect(host.querySelector("input")).toBe(input); expect(input.value).toBe("Changed draft");
    expect(shell.route.selection.runId).toBe("run-12"); expect(shell.chatOpen).toBe(true);
    expect(host.querySelector<HTMLElement>(".brief-sidebar")!.style.width).toBe("");
  }
  expect(destinations).toEqual([]);
  expect(host.querySelector('[aria-current="page"].brief-nav-row')?.getAttribute("aria-label")).toBe("Workflows");
});

const rail = () => host.querySelector<HTMLElement>(".brief-sidebar")!;
const edge = () => rail().querySelector<HTMLElement>('[role="separator"]')!;
async function pointer(type: string, clientX: number) {
  await React.act(async () => { edge().dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX })); });
}
const press = async () => { await pointer("pointerdown", 52); await pointer("pointerup", 52); };

test("hovering never moves the rail; a click on its edge opens the page names and it stays that way", async () => {
  window.localStorage.clear(); await render();
  expect(rail().dataset.open).toBe("false"); expect(edge().getAttribute("aria-label")).toBe("Menu width");
  for (const target of [edge(), host.querySelector<HTMLElement>(".brief-nav-row")!])
    await React.act(async () => { target.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); await new Promise(resolve => setTimeout(resolve, 150)); });
  expect(rail().dataset.open).toBe("false");
  await press(); expect(rail().dataset.open).toBe("true"); expect(rail().style.width).toBe("200px");
  expect([...host.querySelectorAll(".brief-nav-label")].map(label => label.textContent)).toEqual(["Pillow", "Workflows", "Connections", "Settings"]);
  await click(row("Connections")); await render();
  expect(destinations).toEqual(["connected-workspace"]); expect(rail().dataset.open).toBe("true");
  expect(window.localStorage.getItem("brief.panel.rail.open")).toBe("true");
  await press(); expect(rail().dataset.open).toBe("false"); expect(rail().style.width).toBe("");
});

test("dragging the rail's edge sizes it within its limits, and dragging it shut closes it", async () => {
  window.localStorage.clear(); await render();
  await pointer("pointerdown", 60); await pointer("pointermove", 232);
  expect(rail().dataset.open).toBe("true"); expect(rail().style.width).toBe("232px");
  await pointer("pointermove", 900); expect(rail().style.width).toBe("280px");
  await pointer("pointerup", 900); expect(rail().dataset.open).toBe("true"); expect(window.localStorage.getItem("brief.panel.rail")).toBe("280");
  await pointer("pointerdown", 280); await pointer("pointermove", 60); await pointer("pointerup", 60);
  expect(rail().dataset.open).toBe("false");
  window.localStorage.clear();
});

test("new destinations start at the top but shell changes and same-room selection retain scroll", async () => {
  await render();
  const content = host.querySelector<HTMLElement>("main")!;
  content.scrollTop = 320; content.scrollLeft = 48;
  shell = { ...shell, sidebar: "rail", chatOpen: false, theme: "dark" };
  await render();
  expect(host.querySelector("main")).toBe(content);
  expect(content.scrollTop).toBe(320); expect(content.scrollLeft).toBe(48);
  shell = { ...shell, route: { ...shell.route, selection: { flowId: "flow-1", runId: "run-11" } } };
  await render(); expect(content.scrollTop).toBe(320);
  await click(host.querySelector<HTMLButtonElement>('[aria-label="Workflows"]')!); await render();
  expect(content.scrollTop).toBe(0); expect(content.scrollLeft).toBe(0);
  content.scrollTop = 150;
  await click(row("Settings")); await render();
  await click(pages().find(page => page.textContent === "Authority")!); await render();
  expect(shell.route.room).toBe("authority"); expect(content.scrollTop).toBe(0);
  content.scrollTop = 90;
  // Covers external/Back navigation as well as sidebar and account origins.
  shell = { ...shell, route: { room: "memory", selection: {} } }; await render();
  expect(content.scrollTop).toBe(0);
});

test("each page belongs to one menu row, and only pages that share a row get tabs", () => {
  expect((["today", "needs-you", "opportunities", "workflows", "workflow-runs", "memory", "memory-detail", "goals", "completed-goals",
    "connected-workspace", "settings", "ai", "authority", "profile", "billing"] as const).map(menuRoom)).toEqual(["today", "today", "today", "workflows", "workflows",
    "settings", "settings", "settings", "settings", "connected-workspace", "settings", "settings", "settings", "settings", "settings"]);
  expect([pageTabs("authority"), pageTabs("goals"), pageTabs("billing")]).toEqual([null, ["memory", "goals"], null]);
  // Only a hosted plan has something to pay for.
  expect([sectionPages(["billing"], "self", "settings"), sectionPages(["billing"], "hosted", "settings"), sectionPages(["billing"], "self", "billing")]).toEqual([[], ["billing"], ["billing"]]);
  // Activity is opened from Authority, and an old link to the profile opens General: both keep their menu entry marked.
  expect([menuRoom("activity"), menuRoom("profile"), pageTabs("activity"), pageTabs("profile")]).toEqual(["settings", "settings", null, null]);
  // A page that stands alone, and a detail page behind a tabbed one, show no tabs.
  expect([pageTabs("settings"), pageTabs("ai"), pageTabs("workflows"), pageTabs("needs-you"), pageTabs("opportunities"), pageTabs("connected-workspace"), pageTabs("completed-goals"), pageTabs("memory-detail"), pageTabs("today")]).toEqual([null, null, null, null, null, null, null, null, null]);
});

test("the Inbox and opportunities stand behind Pillow's page, which stays marked in the menu", async () => {
  for (const room of ["needs-you", "opportunities"] as const) {
    shell = { ...shell, route: { room, selection: {} } }; await render();
    expect(row("Pillow").getAttribute("aria-current")).toBe("page"); expect(row("Inbox")).toBeNull();
    expect(tabs()).toHaveLength(0);
    await click(row("Pillow")); await render(); expect(shell.route.room).toBe("today");
  }
});

test("a page shows Pillow's chat, except an open workflow, which has its own", () => {
  const owner = (room: BriefRoomId, flowId?: string) => chatOwner({ room, selection: flowId ? { flowId } : {} });
  expect((["workflow", "workflow-runs", "workflow-context"] as const).map(room => owner(room, "flow-1"))).toEqual(["flow-1", "flow-1", "flow-1"]);
  expect([owner("today"), owner("workflows"), owner("workflow"), owner("goals", "flow-1")]).toEqual([PILLOW, PILLOW, PILLOW, PILLOW]);
});

test("Settings at the foot of the rail opens a second menu that holds the AI model, permissions and memory", async () => {
  for (const theme of ["light", "dark"] as const) {
    shell = { ...shell, theme, route: { room: "today", selection: {} } }; await render();
    await click(row("Settings")); await render();
    expect(shell.route.room).toBe("settings"); expect(pages().map(page => page.textContent)).toEqual(SECTIONS);
    for (const [index, room] of (["settings", "ai", "authority", "memory"] as const).entries()) {
      await click(pages()[index]!); await render();
      expect(pages().map(page => page.getAttribute("aria-current") === "page").indexOf(true)).toBe(index);
      expect(shell.route.room).toBe(room); expect(row("Settings").getAttribute("aria-current")).toBe("page");
      expect(host.querySelectorAll('.brief-nav-row[aria-current="page"]')).toHaveLength(1);
    }
  }
  // The rail no longer carries a separate account menu.
  expect(host.querySelector(".brief-account-origin")).toBeNull(); expect(document.querySelector('[role="menu"]')).toBeNull();
});

test("Connections is one page, without a second menu or tabs", async () => {
  shell = { ...shell, route: { room: "today", selection: {} } }; await render();
  await click(row("Connections")); await render();
  expect(shell.route).toEqual({ room: "connected-workspace", selection: {} });
  expect(pages()).toHaveLength(0); expect(tabs()).toHaveLength(0);
  expect(row("Connections").getAttribute("aria-current")).toBe("page");
  expect(host.querySelector(".brief-breadcrumb strong")!.textContent).toBe("Connections");
});

test("the appearance menu is on every page and offers light, dark and the computer's own", async () => {
  localStorage.clear();
  for (const room of ["today", "workflows", "billing"] as const) {
    shell = { ...shell, route: { room, selection: {} } }; await render();
    expect(host.querySelector('.brief-frame-bar button[aria-label="Appearance"]')).not.toBeNull();
  }
  const open = async () => { await click(host.querySelector<HTMLElement>('button[aria-label="Appearance"]')!); return [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')]; };
  let items = await open();
  expect(items.map(item => [item.textContent, item.getAttribute("aria-checked")])).toEqual([["Light", "false"], ["Dark", "false"], ["System", "true"]]);
  await click(items[1]!);
  expect(document.documentElement.dataset.theme).toBe("dark"); expect(localStorage.getItem("jarvis-theme")).toBe("dark");
  items = await open(); expect(items[1]!.getAttribute("aria-checked")).toBe("true");
  await click(items[2]!); expect(localStorage.getItem("jarvis-theme")).toBeNull();
});

test("Goals is a tab of Memory in Settings, and the pages behind them keep their row marked", async () => {
  const marked = () => pages().filter(page => page.getAttribute("aria-current") === "page").map(page => page.textContent);
  shell = { ...shell, route: { room: "goals", selection: {} } }; await render();
  expect(row("Settings").getAttribute("aria-current")).toBe("page"); expect(marked()).toEqual(["Memory"]);
  expect(tabs().map(tab => tab.textContent)).toEqual(["Memory", "Goals"]);
  shell = { ...shell, route: { room: "completed-goals", selection: {} } }; await render();
  expect(marked()).toEqual(["Memory"]); expect(tabs()).toHaveLength(0);
  await click(pages().find(page => page.textContent === "Memory")!); expect(shell.route.room).toBe("memory");
  shell = { ...shell, route: { room: "memory-detail", selection: {} } }; await render();
  expect(row("Settings").getAttribute("aria-current")).toBe("page"); expect(marked()).toEqual(["Memory"]);
  expect(host.querySelector(".brief-breadcrumb button")).toBeNull();
});

test("rail focus names its icon and dismissal leaves focus on that same destination", async () => {
  shell = { ...shell, sidebar: "rail" }; await render();
  const destination = host.querySelector<HTMLButtonElement>('[aria-label="Workflows"]')!;
  await React.act(async () => destination.focus());
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Workflows");
  expect(document.querySelector('[data-placement="right"]')).not.toBeNull();
  await key(destination, "Escape"); expect(document.activeElement).toBe(destination);
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
  await click(destination); expect(shell.route.room).toBe("workflows");
});

test("status targets the connected workspace and unknown state remains explicitly named", async () => {
  await render();
  const status = host.querySelector<HTMLButtonElement>(".brief-connection")!;
  expect(status.getAttribute("aria-label")).toBe("Connection status unavailable. Open Connections");
  await click(status); expect(shell.route.room).toBe("connected-workspace"); expect(shell.chatOpen).toBe(true);
});

test("the connection indicator names its state in visible text and shape, not colour alone", async () => {
  binding = { ...binding, view: { source: "fixture", state: { status: "ready", data: { ...(binding.view.state as any).data, connection: "offline", hosting: "self" } } } } as BriefNavigationBinding;
  await render();
  const status = host.querySelector<HTMLButtonElement>(".brief-connection")!;
  expect(status.getAttribute("aria-label")).toBe("Pillow offline. Open Connections");
  expect(status.querySelector(".brief-connection-text")?.textContent).toBe("Offline");
  expect(status.querySelector(".brief-connection-dot")?.getAttribute("data-state")).toBe("offline");
  expect(connectionWord("connected")).toBe("");
  expect(new Set(["reconnecting", "offline", "unknown"].map(state => connectionWord(state as any))).size).toBe(3);
});
