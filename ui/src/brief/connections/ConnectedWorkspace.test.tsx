import {
  beforeAll,
  beforeEach,
  afterEach,
  afterAll,
  expect,
  test,
} from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";
import type { BriefRoute, BriefShellPort } from "../contracts";
import type { SetupCall } from "./setup-calls";
import { BRIEF_CONTRACT_VERSION } from "../../../../src/brief/contracts";
import { CONNECTION_SCOPE, makeConnectionsFixture } from "./fixtures";
import type { ConnectionsBinding } from "./ConnectedWorkspace";
let React: typeof import("react"),
  createRoot: (typeof import("react-dom/client"))["createRoot"],
  Workspace: (typeof import("./ConnectedWorkspace"))["ConnectedWorkspace"];
let host: HTMLDivElement,
  root: Root,
  fixture: ReturnType<typeof makeConnectionsFixture>;
const wait = () => new Promise((resolve) => setTimeout(resolve, 15));
beforeAll(async () => {
  // Pictures are not fetched: the test reads where a logo points, not the network.
  GlobalRegistrator.register({ url: "http://localhost/", settings: { enableImageFileLoading: false } });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  ({ createRoot } = await import("react-dom/client"));
  ({ ConnectedWorkspace: Workspace } = await import("./ConnectedWorkspace"));
});
beforeEach(() => {
  host = document.createElement("div");
  host.className = "brief-workspace-content";
  document.body.append(host);
  root = createRoot(host);
  fixture = makeConnectionsFixture();
});
afterEach(async () => {
  await React.act(async () => {
    root.unmount();
    fixture.controller.retire();
  });
  host.remove();
});
afterAll(() => GlobalRegistrator.unregister());
/** Every place visited, as the top bar arrows see them. */
let places: BriefRoute[] = [], at = 0, current: { overrides: Partial<BriefShellPort>; bind: ConnectionsBinding | undefined };
const place = (section?: "phone" | "ai" | "computers", open?: string): BriefRoute =>
  ({ room: "connected-workspace", selection: { ...(section ? { section } : {}), ...(open ? { open } : {}) } });
const binding = (more: Partial<ConnectionsBinding> = {}): ConnectionsBinding =>
  ({ controller: fixture.controller, source: "fixture", scopeId: CONNECTION_SCOPE, ...more });
let redraw = () => {};
/** The dashboard around the page: it keeps the address and draws the page for it. */
function Dashboard() {
  const [, drawn] = React.useState(0);
  redraw = () => drawn((count) => count + 1);
  const { overrides, bind } = current;
  const shell: BriefShellPort = { mode: "preview", route: places[at]!, theme: "light", sidebar: "expanded", chatOpen: false, setTheme() {}, setSidebar() {}, setChatOpen() {},
    navigate(route) { places = [...places.slice(0, at + 1), route]; at++; redraw(); }, ...overrides };
  return <Workspace shell={shell} binding={bind} />;
}
let drawing = 0;
async function render(bind: ConnectionsBinding | undefined = binding(), start: BriefRoute = place(), overrides: Partial<BriefShellPort> = {}) {
  places = [start]; at = 0; current = { bind, overrides };
  await React.act(async () => { root.render(<Dashboard key={++drawing} />); await wait(); });
  await React.act(wait);
}
async function arrow(step: -1 | 1) {
  await React.act(async () => { at += step; redraw(); await wait(); });
  await React.act(wait);
}
const heading = () => host.querySelector("h1")?.textContent;
const text = () => host.textContent ?? "";
function button(label: string) {
  const found = [...host.querySelectorAll<HTMLButtonElement>("button")].find((node) =>
    (node.getAttribute("aria-label") ?? node.querySelector(".brief-button__label")?.textContent ?? node.textContent)?.trim() === label);
  if (!found) throw Error(`Missing button ${label}`);
  return found;
}
async function click(target: string | HTMLElement) {
  await React.act(async () => { (typeof target === "string" ? button(target) : target).click(); await wait(); });
  await React.act(wait);
}
const cardButton = (name: string) => [...host.querySelectorAll<HTMLLIElement>(".brief-app-card")]
  .find((node) => node.querySelector("strong")?.textContent === name)!.querySelector("button")!;
function field(label: string) {
  const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)
    ?? [...host.querySelectorAll("label")].find((node) => node.textContent === label)?.parentElement?.querySelector<HTMLInputElement>("input,textarea,select");
  if (!input) throw Error(`No field ${label}`);
  return input;
}
async function type(label: string, value: string) {
  const input = field(label);
  await React.act(async () => {
    const proto = input.tagName === "TEXTAREA" ? HTMLTextAreaElement : input.tagName === "SELECT" ? HTMLSelectElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
    await wait();
  });
}
/** A stand-in server: answers by "METHOD path", and remembers every write. */
function server(answers: Record<string, unknown>) {
  const writes: { call: string; body: any }[] = [];
  const call = (async (path: string, method = "GET", body?: unknown) => {
    const key = `${method} ${path}`;
    if (method !== "GET") writes.push({ call: key, body });
    const answer = typeof answers[key] === "function" ? (answers[key] as (body: unknown) => unknown)(body) : answers[key];
    if (answer === undefined) throw Error(`No answer for ${key}`);
    if (answer instanceof Error) throw answer;
    return structuredClone(answer);
  }) as SetupCall;
  return { call, writes };
}

test("the list shows accounts and real computer status", async () => {
  await render();
  expect(text()).toContain("alex.morgan@northwind.example");
  await render(binding(), place("computers"));
  expect(text()).toContain("Travel laptop");
  expect(text()).toContain("Offline");
});
test("a thing's page is in the address: the arrows leave and reopen it, with search, scroll and focus kept", async () => {
  await render();
  await type("Search apps", "gmail");
  host.scrollTop = 85;
  await click(cardButton("Gmail"));
  expect(places[at]!.selection).toEqual({ open: "service:gmail" });
  expect(heading()).toBe("Gmail");
  expect(document.activeElement).toBe(host.querySelector("h1"));
  expect(text()).not.toMatch(/All apps|All categories/);
  await arrow(-1);
  expect(heading()).toBe("Apps");
  expect(field("Search apps").value).toBe("gmail");
  expect(host.scrollTop).toBe(85);
  expect((document.activeElement as HTMLElement).dataset.opens).toBe("service:gmail");
  await arrow(1);
  expect(heading()).toBe("Gmail");
});
test("a page whose thing is gone says so and leads back to the list", async () => {
  await render(binding({ call: server({}).call }), place(undefined, "service:removed"));
  expect(text()).toContain("This is not here any more");
  await click("Show apps");
  expect(heading()).toBe("Apps");
});
test("a preview never offers a form, and a mismatched scope never leaks its accounts", async () => {
  await render(binding(), place(undefined, "service:gmail"));
  expect(host.querySelector("form")).toBeNull();
  await render(binding(), place(), { mode: "live" });
  expect(text()).toContain("unavailable");
  expect(text()).not.toContain("northwind.example");
  await render({ ...binding(), scopeId: "another-scope" });
  expect(text()).not.toContain("northwind.example");
});
test("a live page needs both the connections and the navigation gates", async () => {
  fixture.controller.retire();
  fixture.port.source = "live";
  const { ConnectionsController } = await import("./controller");
  fixture.controller = new ConnectionsController(fixture.port);
  const enabled = { supported: true, ready: true, enabled: true, state: "ready", reason: null };
  const gates = (capabilities: object) => binding({ source: "live", custom: { read: async () => ({ localPrograms: true, connectors: [] }) } as any,
    capabilities: { contractVersion: BRIEF_CONTRACT_VERSION, capabilities } });
  await render(gates({ connections: enabled }), place(), { mode: "live" });
  expect(text()).toContain("unavailable");
  await render(gates({ connections: enabled, navigationCompatibility: enabled }), place(), { mode: "live" });
  expect(text()).toContain("alex.morgan@northwind.example");
  await render(gates({ connections: enabled }), place(), { mode: "live" });
  expect(text()).not.toContain("alex.morgan@northwind.example");
});
test("nothing yet, partly checked and out of date each say what they are", async () => {
  const with_ = async (example: "empty" | "partial" | "stale", start = place()) => {
    await React.act(async () => fixture.controller.retire());
    fixture = makeConnectionsFixture(example);
    await render(binding(), start);
  };
  await with_("empty", place("computers"));
  expect(text()).toContain("No computers yet");
  await with_("partial");
  expect(text()).toContain("Could not check your Google, saved accounts just now");
  await with_("stale");
  expect(text()).toContain("What you see may be out of date");
});

const PIECES = [{ name: "notion", auth: { type: "SECRET_TEXT", displayName: "Integration secret", description: "Find it in **Settings**." } }];
test("an app's key is saved from its own page and never shown again", async () => {
  const { call, writes } = server({ "GET /api/workflows/pieces": PIECES, "POST /api/workflows/connections": { id: "new" } });
  await render(binding({ call }));
  await click(cardButton("Notion"));
  expect(heading()).toBe("Notion");
  expect(text()).toContain("Find it in Settings.");
  expect(field("Integration secret").type).toBe("password");
  await click("Connect Notion");
  expect(text()).toContain("Fill in Integration secret.");
  expect(writes).toEqual([]);
  await type("Name", "Team pages");
  await type("Integration secret", "top-secret");
  await click("Connect Notion");
  expect(writes[0]!.call).toBe("POST /api/workflows/connections");
  expect(writes[0]!.body).toEqual({ externalId: expect.stringMatching(/^team-pages-[0-9a-f]{8}$/), displayName: "Team pages", type: "SECRET_TEXT",
    pieceName: "notion", pieceVersion: "1.0.0", value: { type: "SECRET_TEXT", secret_text: "top-secret" } });
  expect(heading()).toBe("Apps");
  expect(host.innerHTML).not.toContain("top-secret");
});
test("a saved account can be renamed without its key, gets a new key with a warning, and is removed only after a second click", async () => {
  fixture.data.connections.find((row) => row.setupServiceId === "notion")!.identity.accountId = "acc-1";
  const path = "/api/workflows/connections/acc-1";
  const { call, writes } = server({ "GET /api/workflows/pieces": PIECES, [`GET ${path}/rotation-impact`]: { message: "Daily digest pauses until you publish it again." },
    [`PATCH ${path}`]: {}, [`DELETE ${path}`]: { deleted: true } });
  await render(binding({ call }));
  await click("Reconnect");
  expect(places[at]!.selection.open).toBe("account:notion-project");
  expect(field("Name").value).toBe("Northwind workspace");
  expect(text()).not.toContain("Daily digest pauses");
  await type("Name", "Renamed");
  await click("Save");
  expect(writes.at(-1)).toEqual({ call: `PATCH ${path}`, body: { displayName: "Renamed" } });
  await type("Integration secret", "next");
  expect(text()).toContain("Daily digest pauses");
  await click("Save");
  expect(writes.at(-1)!.body).toEqual({ displayName: "Renamed", value: { type: "SECRET_TEXT", secret_text: "next" }, status: "ACTIVE" });
  await click("Remove account");
  expect(writes).toHaveLength(2);
  await click("Remove");
  expect(writes.at(-1)!.call).toBe(`DELETE ${path}`);
  expect(heading()).toBe("Apps");
});
test("an installed app shows as waiting for an account only until it has one", async () => {
  const account = fixture.data.connections.find((row) => row.setupServiceId === "notion")!;
  const installed = { ...structuredClone(account), name: "Notion", accountLabel: null, detail: "Installed, no account yet" };
  installed.identity = { ...installed.identity, sourceId: "piece:notion", kind: "library_piece", accountId: null, authenticated: null };
  fixture.data.connections = fixture.data.connections.filter((row) => row !== account).concat(installed);
  await render();
  expect(text()).toContain("Installed, no account yet");
  fixture.data.connections.push(account);
  await React.act(async () => { await fixture.controller.refresh(true); });
  expect(text()).not.toContain("Installed, no account yet");
  expect(text()).toContain("Northwind workspace");
});
test("a refused save shows the server's words and keeps what was typed", async () => {
  const { call } = server({ "GET /api/workflows/pieces": PIECES, "POST /api/workflows/connections": Error("That name is taken.") });
  await render(binding({ call }), place(undefined, "service:notion"));
  await type("Integration secret", "kept");
  await click("Connect Notion");
  expect(text()).toContain("That name is taken.");
  expect(field("Integration secret").value).toBe("kept");
});

const google = (more: object) => ({ status: "credentials_saved", is_authenticated: false, can_send: false, ...more });
test("Google asks for a client once, signs in on Google's page, and reports success only from the server", async () => {
  let status: object = google({ status: "not_configured" });
  const { call, writes } = server({ "GET /api/auth/google/status": () => status, "GET /api/system/external-origin": { google_callback: "https://pillow.test/api/auth/google/callback" },
    "POST /api/config/google": () => { status = google({}); return { ok: true }; }, "POST /api/auth/google/init": { auth_url: "https://accounts.google.com/o/oauth2?x=1" },
    "POST /api/auth/google/disconnect": { ok: true } });
  const opened: string[] = [], open = window.open;
  window.open = ((url: string) => { opened.push(url); return null; }) as typeof window.open;
  try {
    await render(binding({ call }), place(undefined, "service:gmail"));
    expect(text()).toContain("https://pillow.test/api/auth/google/callback");
    await type("Client ID", "id.apps"); await type("Client secret", "shh");
    await click("Save and continue");
    expect(writes[0]).toEqual({ call: "POST /api/config/google", body: { client_id: "id.apps", client_secret: "shh" } });
    expect(host.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("false");
    await click("Sign in with Google");
    expect(writes[1]!.body).toEqual({ send: false });
    expect(opened).toEqual(["https://accounts.google.com/o/oauth2?x=1"]);
    const told = () => React.act(async () => { window.dispatchEvent(new MessageEvent("message", { data: "google-auth-complete", origin: window.location.origin })); await wait(); });
    await told();
    expect(text()).toContain("Finish signing in with Google");
    expect(text()).not.toContain("Google is connected.");
    status = google({ status: "connected", is_authenticated: true });
    await told();
    expect(text()).toContain("Google is connected.");
    expect(text()).toContain("Cannot send or change anything.");
    // Asking for more access is not done until Google grants it, although the account is already connected.
    await click(host.querySelector<HTMLElement>('[aria-label="Send mail"]')!);
    expect(writes.at(-1)!.body).toEqual({ send: true });
    await told();
    expect(text()).toContain("Finish signing in with Google");
    status = google({ status: "connected", is_authenticated: true, can_send: true });
    await told();
    expect(text()).toContain("Saved.");
    expect(text()).toContain("sends mail after you approve it");
    await click("Disconnect Google");
    expect(writes).toHaveLength(3);
    await click("Disconnect");
    expect(writes.at(-1)!.call).toBe("POST /api/auth/google/disconnect");
  } finally { window.open = open; }
});
test("a hosted Google or app opens only a plain https sign-in page, and never asks for a key", async () => {
  fixture.data.catalog.push({ id: "dropbox", name: "Dropbox", icon: "service", description: "Files", kind: "native_service", target: { kind: "hosted_integration", provider: "dropbox" } });
  for (const [page, path, safe] of [["service:gmail", "/api/auth/google/status", "https://account.test/google"], ["service:dropbox", "/api/integrations/dropbox", "https://account.test/dropbox"]] as const) {
    const shown = async (connect_url: string) => {
      await render(binding({ call: server({ [`GET ${path}`]: { ...google({ managed: true }), connected: false, connect_url }, "GET /api/system/external-origin": {} }).call }), place(undefined, page));
      expect(host.querySelector("input")).toBeNull();
      return host.querySelector<HTMLAnchorElement>("a.brief-act")?.getAttribute("href") ?? null;
    };
    expect(await shown(safe)).toBe(safe);
    expect(await shown("javascript:alert(1)")).toBeNull();
    expect(await shown("http://account.test/")).toBeNull();
  }
});

const channel = (more: object = {}) => ({ enabled: false, has_token: false, allowed_users: [], allowed_users_entries: [], owner_id: null, ...more });
test("a chat app needs your own ID first, keeps a saved token that is left empty, and can be switched off", async () => {
  let telegram: object = channel();
  const { call, writes } = server({ "GET /api/config/channels": () => ({ telegram, discord: channel() }), "GET /api/channels/status": { channels: { telegram: true } },
    "POST /api/config/channels": () => { telegram = channel({ enabled: true, has_token: true, allowed_users: [111, 222], allowed_users_entries: ["111", "222"], owner_id: 111 }); return { ok: true }; } });
  await render(binding({ call }), place("phone"));
  await click(cardButton("Telegram"));
  expect(button("Connect Telegram").disabled).toBe(true);
  await type("Bot token", "bot:1"); await type("Other people (optional)", "222");
  await click("Connect Telegram");
  expect(text()).toContain("Enter your own user ID");
  expect(writes).toEqual([]);
  await type("Your user ID", "111");
  await click("Connect Telegram");
  expect(writes[0]!.body).toEqual({ telegram: { allowed_users: [111, 222], bot_token: "bot:1", enabled: true } });
  expect(host.innerHTML).not.toContain("bot:1");
  expect(field("Your user ID").value).toBe("111");
  await click("Save");
  expect(writes[1]!.body).toEqual({ telegram: { allowed_users: [111, 222] } });
  await click(host.querySelector<HTMLElement>('[role="switch"]')!);
  expect(writes[2]!.body).toEqual({ telegram: { enabled: false } });
});

const CONFIG = { capabilities: ["terminal", "browser"], terminal: { blocked_commands: ["rm -rf"], default_shell: "/bin/zsh", timeout_ms: 30000 }, filesystem: { blocked_paths: [], max_file_size_kb: 100 } };
const laptop = (more: object = {}) => ({ id: "preview-laptop", name: "Travel laptop", enrolled_at: "2026-01-01", last_seen_at: null, status: "enrolled", connected: true, version: "1.0.0", ...more });
test("a computer's page sets what Pillow may use, saves only what changed, updates it and removes it", async () => {
  const path = "/api/sidecars/preview-laptop";
  const { call, writes } = server({ "GET /api/sidecars": [laptop({ update_available: true, latest_version: "2.0.0", features: ["update_prompt"], unavailable_capabilities: [{ name: "desktop", reason: "Needs a permission on this computer" }] })],
    [`GET ${path}/config`]: CONFIG, [`PATCH ${path}/config`]: CONFIG, [`POST ${path}/update-prompt`]: { ok: true }, [`DELETE ${path}`]: { success: true } });
  await render(binding({ call }), place("computers"));
  await click("Manage Travel laptop");
  expect(text()).toContain("Needs a permission on this computer");
  await click(host.querySelector<HTMLElement>('[aria-label="Clipboard"]')!);
  expect(writes[0]).toEqual({ call: `PATCH ${path}/config`, body: { capabilities: ["terminal", "browser", "clipboard"] } });
  await click(host.querySelector<HTMLElement>("[data-fold]")!);
  await type("Stop a command after (ms)", "soon");
  await click("Save limits");
  expect(text()).toContain("must be a number");
  expect(writes).toHaveLength(1);
  await type("Stop a command after (ms)", "5000"); await type("Blocked commands, one per line", "rm -rf\n\nsudo");
  await click("Save limits");
  expect(writes[1]!.body).toEqual({ terminal: { blocked_commands: ["rm -rf", "sudo"], timeout_ms: 5000 } });
  await click("Update");
  expect(text()).toContain("The update prompt is open on Travel laptop.");
  await click("Remove computer");
  expect(writes).toHaveLength(3);
  await click("Remove");
  expect(writes.at(-1)!.call).toBe(`DELETE ${path}`);
  expect(heading()).toBe("Computers");
});
test("an offline computer shows no switches, and can still be removed", async () => {
  await render(binding({ call: server({ "GET /api/sidecars": [laptop({ connected: false })] }).call }), place("computers", "computer:preview-laptop"));
  expect(text()).toContain("can be changed while it is connected");
  expect(host.querySelector('[role="switch"]')).toBeNull();
  expect(button("Remove computer")).toBeTruthy();
});
test("adding a computer shows its command once; a hosted Pillow asks for a sign-in there instead", async () => {
  const { call, writes } = server({ "POST /api/sidecars/enroll": { token: "one-time", sidecar: { name: "work-laptop" } } });
  await render(binding({ call }), place("computers"));
  await click("Add a computer");
  await type("Name", "work-laptop");
  await click("Get the command");
  expect(writes).toEqual([{ call: "POST /api/sidecars/enroll", body: { name: "work-laptop" } }]);
  expect(host.querySelector(".brief-setup-code")?.textContent).toBe("jarvis --token one-time");
  await arrow(-1); await arrow(1);
  expect(text()).not.toContain("one-time");
  fixture.data.addComputer = "hosted_sign_in";
  await React.act(async () => { await fixture.controller.refresh(true); });
  expect(text()).toContain("Sign in there with the same account");
  expect(host.querySelector("input")).toBeNull();
});

const entry = (more: object = {}): any => ({ id: "hubspot", npmPackage: "@activepieces/piece-hubspot", displayName: "HubSpot", description: "CRM platform", iconUrl: "/app-icons/hubspot-00000000.webp",
  categories: ["SALES_AND_CRM"], tier: "community", versionRange: "1.0.0", vettedVersion: "1.0.0", sourceUrl: "https://github.com/activepieces/activepieces", licenseSpdx: "MIT", installed: null, ...more });
test("an app from the list is added, a refusal is shown, and its sign-in form opens without connecting anything", async () => {
  let installed: object | null = null, refuse = true;
  const asked: string[] = [], { call, writes } = server({ "GET /api/workflows/pieces": [] });
  await render(binding({ call, library: {
    read: async () => ({ managed: false, entries: [entry({ installed })] }),
    install: async (id) => {
      asked.push(id);
      if (refuse) return { ok: false, message: "Installation is not permitted by Authority" };
      installed = { resolvedVersion: "1.0.0", installedAt: 1, source: "user" };
      fixture.data.catalog.push({ id: "hubspot", name: "HubSpot", icon: "service", description: "Connect HubSpot", kind: "workflow_connection",
        target: { kind: "piece_credentials", pieceName: "hubspot", pieceVersion: "1.0.0", authType: "SECRET_TEXT" } });
      return { ok: true, message: "Installed" };
    },
    uninstall: async () => { installed = null; return { ok: true, message: "" }; },
  } }));
  await type("Search apps", "HubSpot");
  expect(host.querySelector<HTMLImageElement>(".brief-app-card img")?.getAttribute("src")).toBe("/app-icons/hubspot-00000000.webp");
  await click(cardButton("HubSpot"));
  expect(text()).toContain("Made by the community");
  await click("Add app");
  expect(text()).toContain("Installation is not permitted by Authority");
  refuse = false;
  await click("Add app");
  expect(asked).toEqual(["hubspot", "hubspot"]);
  expect(places[at]!.selection.open).toBe("service:hubspot");
  expect(field("API key").value).toBe("");
  expect(writes).toEqual([]);
  await click("Remove app");
  expect(installed).not.toBeNull();
  await click("Remove");
  expect(installed).toBeNull();
  expect(heading()).toBe("Apps");
});
test("an installed app with a newer checked version offers that update", async () => {
  await render(binding({ call: server({}).call, library: { read: async () => ({ managed: false, entries: [entry({ vettedVersion: "1.10.0", installed: { resolvedVersion: "1.9.0", installedAt: 1, source: "user" } })] }),
    install: async () => ({ ok: true, message: "" }) } }), place(undefined, "app:hubspot"));
  expect(button("Update to 1.10.0")).toBeTruthy();
});

test("Apps, Phone, AI and Computers are separate pages", async () => {
  await render();
  expect([...host.querySelectorAll(".brief-apps-category-title")].map((node) => node.textContent?.replace(/\s+\d+$/, ""))).toEqual(["Productivity", "Communication"]);
  await render(binding(), place("phone"));
  expect([heading(), text().includes("Telegram")]).toEqual(["Phone", true]);
  await render(binding(), place("computers"));
  expect([heading(), text().includes("Pillow desktop")]).toEqual(["Computers", true]);
  await render(binding(), place("ai"));
  await click("Open AI model settings");
  expect(places[at]!.room).toBe("ai");
});

test("Add custom sits beside search, saves a connector, and lists it under Your apps", async () => {
  const sent: { input: any; id: string | null }[] = [];
  let connectors: any[] = [];
  const custom: ConnectionsBinding["custom"] = {
    read: async () => ({ localPrograms: true, connectors }),
    test: async () => ({ ok: true, tools: 2 }),
    save: async (input, id) => {
      sent.push({ input, id });
      if (input.transport !== "http" || !input.headers.length) return { ok: false, kind: "refused", message: "This server asks for a key." };
      const connector = { id: "c1", name: input.name, transport: "http" as const, url: input.url, headers: ["Authorization"],
        tools: [{ name: "find_note", description: "Find a note", readOnly: true }, { name: "add_note", description: "", readOnly: false }] };
      connectors = [connector];
      return { ok: true, connector };
    },
    remove: async () => { connectors = []; return true; },
  };
  await render(binding({ custom }));
  const search = host.querySelector(".brief-connections-search")!;
  expect(search.lastElementChild?.textContent).toContain("Add custom");
  await click("Add custom");
  expect(heading()).toBe("Add a custom connector");
  expect(button("Add connector").disabled).toBe(true);

  // An address pasted as the command is a server URL.
  await React.act(async () => { host.querySelector<HTMLInputElement>('input[type="radio"][value="stdio"]')!.click(); await wait(); });
  await type("Command", "https://notes.example/mcp");
  await type("Name", "Notes");
  await click("Add connector");
  expect(sent.at(-1)).toEqual({ id: null, input: { name: "Notes", transport: "http", url: "https://notes.example/mcp", headers: [] } });
  expect(host.querySelector(".brief-custom-actions p")?.textContent).toBe("This server asks for a key.");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Header 1 value");
  await type("Header 1 value", "Bearer abc");
  await click("Add connector");
  expect(sent.at(-1)!.input.headers).toEqual([{ key: "Authorization", value: "Bearer abc" }]);

  // Its own page: the saved key is named, never shown, and stays when nothing is typed.
  expect(heading()).toBe("Notes");
  expect(host.innerHTML).not.toContain("Bearer abc");
  expect(host.querySelector<HTMLInputElement>('[aria-label="Header 1 value"]')?.placeholder).toBe("Saved");
  await click("Save");
  expect(sent.at(-1)).toEqual({ id: "c1", input: { name: "Notes", transport: "http", url: "https://notes.example/mcp", headers: [{ key: "Authorization" }] } });
  await arrow(-1); await arrow(-1);
  expect(text()).toContain("Notes");
  await click("Manage Notes");
  await click("Remove connector");
  expect(host.querySelector('[role="alertdialog"]')?.textContent).toContain("Remove Notes?");
  await click("Remove");
  expect(heading()).toBe("Apps");
  expect(host.querySelector('[aria-label="Manage Notes"]')).toBeNull();
});

test("a Pillow that starts no programs offers only a server URL", async () => {
  await render(binding({ custom: { read: async () => ({ localPrograms: false, connectors: [] }), test: async () => ({ ok: true, tools: 1 }),
    save: async () => ({ ok: false, message: "" }), remove: async () => true } }));
  await click("Add custom");
  expect(host.querySelector(".brief-segments")).toBeNull();
  expect(text()).not.toContain("This program runs on your computer");
});
