import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";
import type { PermissionsData, SetupData, SpeechProviderData } from "./GeneralExtras";

let React: typeof import("react"), createRoot: (typeof import("react-dom/client"))["createRoot"];
let SpeechProviderRowsView: (typeof import("./GeneralExtras"))["SpeechProviderRowsView"];
let PermissionsGroupView: (typeof import("./GeneralExtras"))["PermissionsGroupView"];
let SetupGroupView: (typeof import("./GeneralExtras"))["SetupGroupView"];
let host: HTMLElement, root: Root, calls: unknown[];
beforeAll(async () => {
  GlobalRegistrator.register();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  ({ createRoot } = await import("react-dom/client"));
  ({ SpeechProviderRowsView, PermissionsGroupView, SetupGroupView } = await import("./GeneralExtras"));
});
afterAll(() => GlobalRegistrator.unregister());
beforeEach(() => { host = document.body.appendChild(document.createElement("div")); root = createRoot(host); calls = []; });
afterEach(async () => { await React.act(async () => root.unmount()); host.remove(); });
const text = (node: Element) => (node.getAttribute("aria-label") ?? node.textContent)?.trim();
const button = (label: string) => {
  const found = [...host.querySelectorAll("button")].find(node => text(node) === label);
  if (!found) throw Error(`Missing ${label}`);
  return found;
};
const hasButton = (label: string) => [...host.querySelectorAll("button")].some(node => text(node) === label);
const click = (label: string) => React.act(async () => { button(label).click(); await Promise.resolve(); });
const show = (node: import("react").ReactNode) => React.act(async () => root.render(<div className="brief-root">{node}</div>));
const type = (input: HTMLInputElement | HTMLSelectElement, value: string, event = "input") =>
  React.act(async () => {
    const proto = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event(event, { bubbles: true }));
    await Promise.resolve();
  });
const select = (label: string) => host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"], select`)!;
const field = (label: string) => [...host.querySelectorAll<HTMLInputElement>("input")].find(node => node.getAttribute("aria-label") === label || node.labels?.[0]?.textContent?.trim() === label)!;

const speech = (over: Partial<SpeechProviderData> = {}): SpeechProviderData => ({
  provider: "openai", includedAvailable: false, hasKey: { openai: true, groq: false, sarvam: false },
  endpoint: "http://localhost:8080", serverType: "whisper_cpp",
  save: async (provider, extras) => { calls.push([provider, extras]); return { ok: true, message: "" }; }, ...over,
});

test("a saved key is never shown, and the provider decides whether a key field appears", async () => {
  await show(<ul><SpeechProviderRowsView data={speech()} /></ul>);
  expect(host.textContent).toContain("Key saved");
  expect(host.querySelector("input")).toBeNull();
  expect(button("Save").disabled).toBe(true);
  await click("Replace key");
  expect(field("Key").type).toBe("password");
  expect(field("Key").value).toBe("");
  await type(select("Speech to text"), "local", "change");
  expect(field("Key")).toBeUndefined();
  expect(field("Server address").value).toBe("http://localhost:8080");
  await type(select("Speech to text"), "groq", "change");
  expect(button("Save").disabled).toBe(true);
  await type(field("Key"), "gsk-secret");
  expect(button("Save").disabled).toBe(false);
});

test("Save sends the provider with its key, or with the local server details, and says so", async () => {
  await show(<ul><SpeechProviderRowsView data={speech()} /></ul>);
  await type(select("Speech to text"), "groq", "change");
  await type(field("Key"), "gsk-secret");
  await click("Save");
  expect(calls).toEqual([["groq", { api_key: "gsk-secret" }]]);
  expect(host.textContent).toContain("Saved.");
  expect(host.textContent).not.toContain("gsk-secret");
  await type(select("Speech to text"), "local", "change");
  await type(field("Server address"), "http://box:9000");
  await type(host.querySelectorAll("select")[1] as HTMLSelectElement, "openai_compatible", "change");
  await click("Save");
  expect(calls[1]).toEqual(["local", { endpoint: "http://box:9000", server_type: "openai_compatible" }]);
});

test("a saved key lets the provider change without typing it again, and a failure is said plainly", async () => {
  await show(<ul><SpeechProviderRowsView data={speech({ provider: "groq", hasKey: { openai: true, groq: false, sarvam: false },
    save: async () => ({ ok: false, message: "HTTP 500" }) })} /></ul>);
  await type(select("Speech to text"), "openai", "change");
  await click("Save");
  expect(host.textContent).toContain("That did not work: HTTP 500");
});

test("the included voice is offered only when the plan has one", async () => {
  await show(<ul><SpeechProviderRowsView data={speech()} /></ul>);
  expect([...host.querySelectorAll("option")].some(node => node.value === "usejarvis")).toBe(false);
  await show(<ul><SpeechProviderRowsView data={speech({ includedAvailable: true })} /></ul>);
  expect([...host.querySelectorAll("option")].some(node => node.value === "usejarvis")).toBe(true);
});

const perms = (over: Partial<PermissionsData> = {}): PermissionsData => ({
  rows: [
    { name: "screen", label: "Screen recording", sub: "Lets Pillow see your screen.", allowed: false, grant: "pane" },
    { name: "accessibility", label: "Accessibility", sub: "Lets Pillow use keyboard shortcuts.", allowed: true },
    { name: "notifications", label: "Notifications", sub: "Lets Pillow tell you.", allowed: false, grant: "prompt" },
    { name: "automation", label: "Browsers", sub: "Lets Pillow see the site.", allowed: false, waitingFor: "Open a browser first" },
  ],
  pending: null, error: null,
  request: async (name, label) => { calls.push([name, label]); }, ...over,
});

test("permissions say Allowed or Not allowed and offer one button only when something can be done", async () => {
  await show(<PermissionsGroupView data={perms()} />);
  expect(host.querySelector("h2")?.textContent).toBe("Permissions");
  const states = [...host.querySelectorAll(".brief-state")].map(node => node.textContent);
  expect(states).toEqual(["Not allowed", "Allowed", "Not allowed", "Not allowed"]);
  expect(host.querySelectorAll("button").length).toBe(2);
  expect(host.textContent).toContain("Open a browser first");
  await click("Open settings: Screen recording");
  await click("Allow: Notifications");
  expect(calls).toEqual([["screen", "Screen recording"], ["notifications", "Notifications"]]);
  await show(<PermissionsGroupView data={perms({ error: "Pillow could not open System Settings." })} />);
  expect(host.textContent).toContain("Pillow could not open System Settings.");
});

test("with nothing to manage the permissions group is empty", async () => {
  await show(<PermissionsGroupView data={perms({ rows: [] })} />);
  expect(host.innerHTML).toBe('<div class="brief-root"></div>');
});

const setup = (over: Partial<SetupData> = {}): SetupData => ({ runAgain: async () => { calls.push("reset"); return { ok: true, message: "" }; }, ...over });

test("setup asks first, Cancel does nothing, and the second click runs it", async () => {
  await show(<SetupGroupView data={setup()} />);
  expect(host.querySelector("h2")?.textContent).toBe("Setup");
  await click("Run again");
  expect(calls).toEqual([]);
  expect(button("Run setup again").getAttribute("data-kind")).toBe("danger");
  await click("Cancel");
  expect(calls).toEqual([]);
  expect(hasButton("Run again")).toBe(true);
  await click("Run again");
  await click("Run setup again");
  expect(calls).toEqual(["reset"]);
});

test("a failed setup reset says so in plain words", async () => {
  await show(<SetupGroupView data={setup({ runAgain: async () => ({ ok: false, message: "HTTP 500" }) })} />);
  await click("Run again");
  await click("Run setup again");
  expect(host.textContent).toContain("That did not work: HTTP 500");
});
