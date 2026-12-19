import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";
import type { AuthorityAdvancedData } from "./AuthorityAdvanced";

let React: typeof import("react"), createRoot: (typeof import("react-dom/client"))["createRoot"];
let AuthorityAdvancedView: (typeof import("./AuthorityAdvanced"))["AuthorityAdvancedView"];
let AppSettingsView: (typeof import("../account/settings/AppSettings"))["AppSettingsView"];
let DesktopControlView: (typeof import("./DesktopControl"))["DesktopControlView"];
let host: HTMLElement, root: Root, calls: string[];
beforeAll(async () => {
  GlobalRegistrator.register();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  ({ createRoot } = await import("react-dom/client"));
  ({ AuthorityAdvancedView } = await import("./AuthorityAdvanced"));
  ({ AppSettingsView } = await import("../account/settings/AppSettings"));
  ({ DesktopControlView } = await import("./DesktopControl"));
});
afterAll(() => GlobalRegistrator.unregister());
beforeEach(() => { host = document.body.appendChild(document.createElement("div")); root = createRoot(host); calls = []; });
afterEach(async () => { await React.act(async () => root.unmount()); host.remove(); });
const ok = (call: string) => async () => { calls.push(call); return { ok: true, message: "" }; };
const text = (node: Element) => (node.getAttribute("aria-label") ?? node.querySelector(".brief-button__label")?.textContent ?? node.textContent)?.trim();
const button = (label: string) => {
  const found = [...host.querySelectorAll("button")].find(node => text(node) === label);
  if (!found) throw Error(`Missing ${label}`);
  return found;
};
const click = (label: string) => React.act(async () => { button(label).click(); await Promise.resolve(); });
const data = (over: Partial<AuthorityAdvancedData> = {}): AuthorityAdvancedData => ({
  emergency: "normal", rules: [],
  overrides: [{ action: "send_email", allowed: true, requires_approval: true }, { action: "make_payment", allowed: false }],
  setEmergency: transition => ok(`emergency:${transition}`)(),
  setOverride: (action, allow) => ok(`override:${action}:${allow}`)(),
  removeOverride: index => ok(`remove:${index}`)(),
  removeRule: id => ok(`rule:${id}`)(),
  ...over,
});
const show = (node: import("react").ReactNode) => React.act(async () => root.render(<div className="brief-root">{node}</div>));

test("overrides are listed in plain words, removed and added on the page, with no link out", async () => {
  await show(<AuthorityAdvancedView data={data()} />);
  expect([...host.querySelectorAll("h2")].map(node => node.textContent)).toEqual(["Overrides", "Pause or stop"]);
  expect(host.textContent).toContain("Allowed after you approve");
  expect(host.textContent).toContain("Never allowed");
  expect(host.querySelector("a")).toBeNull();
  await click("Remove the override for Make payments");
  await click("Add override");
  expect(calls).toEqual(["remove:1", "override:send_email:true"]);
  expect(host.textContent).toContain("Override added.");
});

test("pause is one click, stop asks once more, and a stopped Pillow offers only reset", async () => {
  await show(<AuthorityAdvancedView data={data()} />);
  await click("Pause");
  await click("Stop");
  expect(calls).toEqual(["emergency:pause"]);
  await click("Cancel");
  await click("Stop");
  await click("Stop now");
  expect(calls).toEqual(["emergency:pause", "emergency:kill"]);
  await show(<AuthorityAdvancedView data={data({ emergency: "paused" })} />);
  await click("Resume");
  await show(<AuthorityAdvancedView data={data({ emergency: "killed" })} />);
  expect(button("Pause").disabled).toBe(true);
  await click("Reset");
  expect(calls.slice(2)).toEqual(["emergency:resume", "emergency:reset"]);
});

test("a failed change says so and unread overrides offer nothing to add", async () => {
  await show(<AuthorityAdvancedView data={data({ overrides: null, setEmergency: async () => ({ ok: false, message: "HTTP 500" }) })} />);
  expect(host.textContent).toContain("Loading overrides");
  expect([...host.querySelectorAll("button")].some(node => text(node) === "Add override")).toBe(false);
  await click("Pause");
  expect(host.textContent).toContain("That did not work: HTTP 500");
});

test("Desktop control is one switch on the Authority page and says when it cannot be read", async () => {
  await show(<DesktopControlView data={{ desktop: true, setDesktop: on => ok(`desktop:${on}`)() }} />);
  expect(host.querySelector("h2")?.textContent).toBe("This computer");
  await click("Desktop control");
  expect(calls).toEqual(["desktop:false"]);
  expect(host.textContent).toContain("Desktop control is off.");
  await show(<DesktopControlView data={{ desktop: null, setDesktop: on => ok(`desktop:${on}`)() }} />);
  expect(button("Desktop control").disabled).toBe(true);
  expect(host.textContent).toContain("This setting could not be read.");
});

test("General shows startup and the spoken language, restarts only after a second click, and hides what it cannot read", async () => {
  const app = { startsAtLogin: true, canRestart: true, restart: ok("restart"), language: "", setLanguage: (code: string) => ok(`language:${code}`)() };
  await show(<AppSettingsView data={app} />);
  expect([...host.querySelectorAll("h2")].map(node => node.textContent)).toEqual(["Startup", "Voice"]);
  expect(host.textContent).toContain("Pillow starts when you sign in and keeps running.");
  await click("Restart");
  expect(calls).toEqual([]);
  await click("Restart now");
  const select = host.querySelector("select")!;
  await React.act(async () => { select.value = "de"; select.dispatchEvent(new Event("change", { bubbles: true })); await Promise.resolve(); });
  expect(calls).toEqual(["restart", "language:de"]);
  expect(host.textContent).toContain("Language saved.");
  await show(<AppSettingsView data={{ ...app, startsAtLogin: null, canRestart: false, language: null }} />);
  expect(host.querySelector("h2, button, select")).toBeNull();
});
