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
import type { BriefShellPort } from "../contracts";
import { AUTHORITY_SCOPE, makeAuthorityFixture } from "./fixtures";
import { ACTION_CATEGORIES, CATEGORY_LABELS } from "./model";
import type { AuthorityBinding } from "./AuthorityWorkspace";
import { BRIEF_CONTRACT_VERSION } from "../../../../src/brief/contracts";
let React: typeof import("react"),
  createRoot: (typeof import("react-dom/client"))["createRoot"],
  Workspace: (typeof import("./AuthorityWorkspace"))["AuthorityWorkspace"];
let host: HTMLDivElement,
  root: Root,
  fixture: ReturnType<typeof makeAuthorityFixture>;
const wait = () => new Promise((r) => setTimeout(r, 20));
beforeAll(async () => {
  GlobalRegistrator.register();
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  ({ createRoot } = await import("react-dom/client"));
  ({ AuthorityWorkspace: Workspace } = await import("./AuthorityWorkspace"));
});
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  fixture = makeAuthorityFixture();
});
afterEach(async () => {
  await React.act(async () => {
    root.unmount();
    fixture.controller.retire();
  });
  host.remove();
});
afterAll(() => GlobalRegistrator.unregister());
function shell(overrides: Partial<BriefShellPort> = {}): BriefShellPort {
  return {
    mode: "preview",
    route: { room: "authority", selection: {} },
    theme: "light",
    sidebar: "expanded",
    chatOpen: false,
    setTheme() {},
    setSidebar() {},
    setChatOpen() {},
    navigate() {},
    ...overrides,
  };
}
function binding(): AuthorityBinding {
  return {
    source: "fixture",
    scopeId: AUTHORITY_SCOPE,
    controller: fixture.controller,
  };
}
async function render(
  overrides: Partial<BriefShellPort> = {},
  bind: AuthorityBinding | undefined = binding(),
  key = "room",
) {
  await React.act(async () => {
    root.render(
      <Workspace key={key} shell={shell(overrides)} binding={bind} />,
    );
    await wait();
  });
  await React.act(settle);
}
const radios = () => [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
/** The answer that is chosen now, or null when the saved level is none of the three. */
const chosen = () => radios().find((radio) => radio.checked)?.closest("label")?.querySelector(".brief-row-title")?.textContent ?? null;
const bar = () => host.querySelector<HTMLElement>(".brief-authority-save")!;
function button(label: string) {
  const result = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (n) =>
      (
        n.getAttribute("aria-label") ??
        n.querySelector(".brief-button__label")?.textContent ??
        n.textContent
      )?.trim() === label,
  );
  if (!result) throw Error(`Missing ${label}`);
  return result;
}
async function settle() {
  await wait();
  for (
    let i = 0;
    i < 100 &&
    (fixture.controller.snapshot().reading ||
      fixture.controller.snapshot().phase === "saving");
    i++
  )
    await wait();
  expect(fixture.controller.snapshot().reading).toBe(false);
  expect(fixture.controller.snapshot().phase).not.toBe("saving");
}
async function click(label: string) {
  await React.act(async () => {
    button(label).click();
    await settle();
  });
}
async function pick(name: "Careful" | "Balanced" | "Full") {
  await React.act(async () => {
    radios().find((radio) => radio.closest("label")!.querySelector(".brief-row-title")!.textContent === name)!.click();
    await settle();
  });
}
const row = (label: string) => button(label).closest(".brief-row")!.textContent!;
/** The eight less used actions sit behind the "More" row. */
async function openMore() {
  const more = [...host.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")].find((n) => n.textContent?.startsWith("More"))!;
  await React.act(async () => { more.click(); await settle(); });
}
test("five main categories show at once, and all thirteen are readable with distinct on/off semantics once More is open", async () => {
  await render();
  expect(host.querySelector("h1")?.textContent).toBe("Authority");
  expect([...host.querySelectorAll('[role="switch"]')].map((n) => n.getAttribute("aria-label")))
    .toEqual(["Delete data", "Send messages", "Send email", "Run commands", "Make payments"].filter((label) => Object.values(CATEGORY_LABELS).includes(label)));
  await openMore();
  expect(host.querySelectorAll('[role="switch"]')).toHaveLength(13);
  for (const category of ACTION_CATEGORIES)
    expect(button(CATEGORY_LABELS[category]).getAttribute("aria-checked")).toBe(
      String(fixture.current().governed_categories.includes(category)),
    );
  expect(chosen()).toBe("Careful");
  expect(host.querySelector('[role="tablist"]')).toBeNull();
  expect(host.textContent).not.toMatch(/Add a rule|Oct 12|always require/i);
});
test("a choice is saved as it is made, without a save bar, and stands after the page is opened again", async () => {
  await render();
  expect(bar().hidden).toBe(true);
  await pick("Balanced");
  expect(chosen()).toBe("Balanced");
  expect(fixture.current().default_level).toBe(5);
  expect(bar().hidden).toBe(true);
  await click("Send email");
  expect(fixture.current().governed_categories).not.toContain("send_email");
  expect(fixture.writes).toHaveLength(2);
  await render({}, binding(), "remounted");
  expect(chosen()).toBe("Balanced");
  expect(button("Send email").getAttribute("aria-checked")).toBe("false");
});
test("Full is never one click away: it asks once more, and Cancel changes nothing", async () => {
  await render();
  await pick("Full");
  expect(host.querySelector('[role="alertdialog"]')?.textContent).toContain("pay, delete and change settings without asking");
  expect(chosen()).toBe("Careful");
  await click("Cancel");
  expect(host.querySelector('[role="alertdialog"]')).toBeNull();
  expect(fixture.writes).toHaveLength(0);
  await pick("Full");
  await click("Choose Full");
  expect(chosen()).toBe("Full");
  expect(fixture.current().default_level).toBe(10);
});
test("a change made while another is being saved is saved after it, and no control is greyed out meanwhile", async () => {
  await render();
  await React.act(async () => {
    button("Send email").click();
    expect(fixture.controller.snapshot().phase).toBe("saving");
    button("Delete data").click();
    await wait();
    await settle();
  });
  await React.act(settle);
  expect(button("Delete data").disabled).toBe(false);
  expect(fixture.current().governed_categories).toContain("delete_data");
  expect(fixture.current().governed_categories).not.toContain("send_email");
});
test("a level set somewhere else keeps its value and is named until one of the three is chosen", async () => {
  for (const [level, name] of [[1, null], [3, "Careful"], [4, "Careful"], [5, "Balanced"], [6, "Balanced"], [7, null], [8, null], [9, "Full"], [10, "Full"]] as const) {
    fixture.change({ default_level: level });
    await render({}, binding(), `level-${level}`);
    await React.act(async () => { await fixture.controller.refresh(); });
    expect(chosen()).toBe(name);
    expect(host.textContent!.includes(`Level ${level} was set somewhere else`)).toBe(name === null);
  }
  expect(fixture.writes).toHaveLength(0);
});
test("read-only keeps on/off values visible but all write controls disabled", async () => {
  fixture.controller.retire();
  fixture = makeAuthorityFixture("read-only");
  await render();
  expect(radios().every((radio) => radio.disabled)).toBe(true);
  expect(button("Send email").disabled).toBe(true);
  expect(button("Send email").getAttribute("aria-checked")).toBe("true");
  await openMore();
  expect(button("Read data").getAttribute("aria-checked")).toBe("false");
  expect(button("Save changes").disabled).toBe(true);
  expect(chosen()).toBe("Careful");
  // Overrides and pause or stop are on the page itself now; nothing here opens the old dashboard.
  expect([...host.querySelectorAll("button")].some((n) => /Emergency controls|Advanced overrides/.test(n.textContent ?? ""))).toBe(false);
  expect(fixture.navigations).toEqual([]);
});
test("review regression: read-only reports stale values and recovers without enabling writes", async () => {
  fixture.controller.retire();
  fixture = makeAuthorityFixture("read-only");
  await render();
  await React.act(async () => {
    fixture.failReads(true);
    await fixture.controller.refresh();
  });
  expect(host.textContent).toContain("Read-only settings");
  expect(host.textContent).toContain("Could not load current settings");
  expect(chosen()).toBe("Careful");
  expect(radios().every((radio) => radio.disabled)).toBe(true);
  expect(button("Save changes").disabled).toBe(true);
  fixture.failReads(false);
  await click("Reload settings");
  expect(host.textContent).not.toContain("Could not load current settings");
  expect(host.textContent).toContain("Read-only settings");
  expect(radios().every((radio) => radio.disabled)).toBe(true);
  fixture.host.request = async () => new Response(null, { status: 403 });
  await click("Reload settings");
  expect(radios()).toHaveLength(0);
});
for (const example of [
  "save-failure",
  "persistence-failure",
  "lost-response",
  "conflict",
] as const)
  test(`${example} leaves the chosen value visible without claiming it was saved`, async () => {
    fixture.controller.retire();
    fixture = makeAuthorityFixture(example);
    await render();
    await pick("Balanced");
    expect(chosen()).toBe("Balanced");
    expect(radios().every((radio) => radio.disabled)).toBe(true);
    expect(bar().hidden).toBe(false);
    expect(bar().querySelector("p")?.textContent).toMatch(/not confirmed|changed elsewhere/);
    expect(button(example === "conflict" ? "Save changes" : "Retry save").disabled).toBe(true);
    await click("Reload settings");
    expect(radios().some((radio) => radio.disabled)).toBe(false);
    if (example !== "conflict") {
      expect(chosen()).toBe("Balanced");
      expect(button("Discard retry").disabled).toBe(false);
      expect(fixture.writes).toHaveLength(1);
      fixture.recoverWrites();
      await click("Retry save");
      expect(bar().hidden).toBe(true);
      expect(fixture.current().default_level).toBe(5);
      expect(fixture.writes).toHaveLength(2);
    }
  });
test("pause keeps the settings open, and an emergency stop freezes them until Reset", async () => {
  await render();
  for (const state of ["paused", "normal", "killed", "normal"] as const) {
    await React.act(async () => {
      fixture.changeEmergency(state);
      await fixture.controller.refresh();
    });
    expect(host.textContent!.includes("Paused: tool actions are held until you resume.")).toBe(state === "paused");
    expect(host.textContent!.includes("Emergency stop is active: tools are refused")).toBe(state === "killed");
    expect(host.textContent!.includes("Settings cannot be changed until you reset.")).toBe(state === "killed");
    expect(radios().every((radio) => radio.disabled)).toBe(state === "killed");
    expect(button("Send email").disabled).toBe(state === "killed");
  }
  expect(fixture.writes).toHaveLength(0);
});
test("an action the choice does not cover says which one it needs, and how to be asked instead", async () => {
  await render();
  expect(row("Send email")).toContain("Needs Full.");
  expect(row("Send email")).not.toContain("switch this on");
  await click("Send email");
  expect(row("Send email")).toContain("Needs Full. Or switch this on to be asked.");
  expect(row("Run commands")).toContain("Needs Balanced.");
  await pick("Balanced");
  expect(row("Run commands")).not.toContain("Needs");
  await pick("Full");
  await click("Choose Full");
  expect(host.textContent).not.toContain("Needs ");
  // Below the level writing data needs, turning the switch on would not make Pillow ask.
  fixture.change({ default_level: 1 });
  await React.act(async () => { await fixture.controller.refresh(true); });
  expect(row("Send email")).toContain("Needs Full.");
  expect(row("Send email")).not.toContain("switch this on");
});
test("discard retry remains an explicit alternative without displaying Saved", async () => {
  fixture.controller.retire();
  fixture = makeAuthorityFixture("persistence-failure");
  await render();
  await pick("Balanced");
  await click("Reload settings");
  await click("Discard retry");
  expect(chosen()).toBe("Balanced");
  expect(bar().hidden).toBe(true);
  expect(host.textContent).not.toContain("Changes saved and checked.");
  expect(fixture.writes).toHaveLength(1);
});
test("stale values are non-editable and permission loss removes their content", async () => {
  await render();
  await React.act(async () => {
    fixture.failReads(true);
    await fixture.controller.refresh();
  });
  expect(radios().every((radio) => radio.disabled)).toBe(true);
  expect(host.textContent).toContain("Refresh before editing");
  fixture.host.request = async () => new Response(null, { status: 403 });
  await click("Reload settings");
  expect(radios()).toHaveLength(0);
  expect(host.querySelectorAll('[role="switch"]')).toHaveLength(0);
});
test("live activation rejects fixtures, scope mismatches and a missing F-25 gate or destinations", async () => {
  await render({ mode: "live" });
  expect(radios()).toHaveLength(0);
  await render({}, { ...binding(), scopeId: "different" });
  expect(radios()).toHaveLength(0);
  fixture.controller.retire();
  const { AuthorityController } = await import("./controller");
  fixture.controller = new AuthorityController({
    ...fixture.port,
    source: "live",
  });
  const live: AuthorityBinding = { ...binding(), source: "live" };
  await render({ mode: "live" }, live);
  expect(radios()).toHaveLength(0);
  live.capabilities = {
    contractVersion: BRIEF_CONTRACT_VERSION,
    capabilities: {
      navigationCompatibility: {
        supported: true,
        ready: true,
        enabled: true,
        state: "ready",
        reason: null,
      },
    },
  };
  await render({ mode: "live" }, live);
  expect(radios()).toHaveLength(3);
  (fixture.port.destinations as Record<string, boolean>)["emergency-controls"] =
    false;
  await render({ mode: "live" }, live);
  expect(radios()).toHaveLength(0);
  expect(fixture.controller.snapshot().saved).toBeNull();
});
test("replacing the scope binding purges and disables the old controller", async () => {
  await render();
  const old = fixture;
  fixture = makeAuthorityFixture("read-only");
  await render();
  expect(old.controller.snapshot().saved).toBeNull();
  expect(old.controller.editable()).toBe(false);
  expect(radios().every((radio) => radio.disabled)).toBe(true);
  old.controller.retire();
});

test("a background read waits while a control has the focus, and shows what changed once it is left", async () => {
  await render();
  const control = button("Send email");
  control.focus();
  await React.act(async () => {
    fixture.change({ default_level: 5 });
    window.dispatchEvent(new Event("focus"));
    await wait();
  });
  expect(document.activeElement).toBe(control);
  expect(chosen()).toBe("Careful");
  control.blur();
  await React.act(async () => {
    window.dispatchEvent(new Event("focus"));
    await wait();
  });
  expect(chosen()).toBe("Balanced");
});
test("Activity opens from the page", async () => {
  const went: string[] = [];
  await render({ navigate: (route) => { went.push(route.room); } });
  await React.act(async () => { [...host.querySelectorAll<HTMLButtonElement>("button.brief-row")].find((n) => n.textContent?.startsWith("Activity"))!.click(); });
  expect(went).toEqual(["activity"]);
});
