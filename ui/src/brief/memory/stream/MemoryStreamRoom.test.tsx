import {
  beforeAll,
  beforeEach,
  afterEach,
  afterAll,
  test,
  expect,
} from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";
import type { BriefShellPort } from "../../contracts";
import { BriefCapabilities } from "../../../../../src/brief/capabilities";
import {
  makeMemoryFixture,
  MEMORY_SCOPE,
  type MemoryExample,
} from "./fixtures";
import type { MemoryBinding } from "./MemoryStreamRoom";
let React: typeof import("react"),
  createRoot: typeof import("react-dom/client").createRoot,
  Room: typeof import("./MemoryStreamRoom").MemoryStreamRoom;
let host: HTMLDivElement,
  root: Root,
  fixture: ReturnType<typeof makeMemoryFixture>,
  shell: BriefShellPort;
const wait = () => new Promise((resolve) => setTimeout(resolve, 12));
beforeAll(async () => {
  GlobalRegistrator.register();
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  ({ createRoot } = await import("react-dom/client"));
  ({ MemoryStreamRoom: Room } = await import("./MemoryStreamRoom"));
});
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  fixture = makeMemoryFixture();
  shell = {
    mode: "preview",
    theme: "light",
    sidebar: "expanded",
    chatOpen: false,
    setTheme() {},
    setSidebar() {},
    setChatOpen() {},
    navigate() {},
    route: { room: "memory", selection: {} },
  };
});
afterEach(async () => {
  await React.act(async () => {
    root.unmount();
    fixture.controller.retire();
  });
  host.remove();
});
afterAll(() => GlobalRegistrator.unregister());
const binding = (): MemoryBinding => ({
  source: "fixture",
  scopeId: MEMORY_SCOPE,
  controller: fixture.controller,
});
async function render(
  b: MemoryBinding | undefined = binding(),
  key = "memory",
) {
  await React.act(async () => {
    root.render(<Room key={key} shell={shell} binding={b} />);
    await wait();
  });
}
test("aligned control names, grouped dates, long readable row targets; no Add or category tabs", async () => {
  await render();
  expect(
    [...host.querySelectorAll("label")].map((label) => label.textContent),
  ).toEqual(["Search", "Source", "Used in", "Updated"]);
  expect(host.querySelectorAll(".brief-memory-group")).toHaveLength(3);
  expect(host.querySelectorAll(".brief-memory-row")).toHaveLength(6);
  expect(host.querySelector('[role="tablist"]')).toBeNull();
  expect(host.textContent).not.toContain("Add memory");
  expect(host.textContent).toContain("For work");
  expect(host.textContent).not.toContain("No retained use recorded");
});
test("filters survive all eight shell layouts and a host room remount", async () => {
  await render();
  await React.act(async () => {
    fixture.controller.setFilters(
      { search: "pilot", source: "Meeting notes" },
      0,
    );
    await wait();
  });
  for (const theme of ["light", "dark"] as const)
    for (const sidebar of ["expanded", "rail"] as const)
      for (const chatOpen of [false, true]) {
        shell = { ...shell, theme, sidebar, chatOpen };
        await render();
        expect(
          (host.querySelector('input[type="search"]') as HTMLInputElement)
            .value,
        ).toBe("pilot");
        expect(host.querySelectorAll(".brief-memory-row")).toHaveLength(2);
      }
  await render(binding(), "remount");
  expect(
    (host.querySelector('input[type="search"]') as HTMLInputElement).value,
  ).toBe("pilot");
  expect(fixture.requests).toHaveLength(2);
});
test("whole row passes canonical identity only; no correction/forget controls", async () => {
  let selected = "";
  await render({
    ...binding(),
    onOpen: (id) => {
      selected = id;
    },
  });
  await React.act(async () =>
    (host.querySelector(".brief-memory-row") as HTMLButtonElement).click(),
  );
  expect(selected).toBe("fixture-memory-0");
  expect(host.textContent).not.toContain("Forget");
  expect(host.textContent).not.toContain("Edit memory");
});
for (const example of [
  "loading",
  "empty",
  "stale",
  "error",
  "unavailable",
  "unsupported",
] as MemoryExample[])
  test(`${example} keeps controls and result-count space`, async () => {
    fixture.controller.retire();
    fixture = makeMemoryFixture(example);
    await render();
    expect(
      host.querySelectorAll(".brief-memory-filters .brief-field"),
    ).toHaveLength(3);
    expect(host.querySelector('input[type="search"]')).not.toBeNull();
    expect(host.querySelector(".brief-memory-results-line")).not.toBeNull();
    expect(host.querySelectorAll(".brief-memory-row")).toHaveLength(0);
    if (example !== "empty")
      expect(
        host.querySelector(".brief-memory-results-line [role=status]")
          ?.textContent,
      ).toBe("");
  });
test("empty search keeps applied filter and distinguishes it from an empty vault", async () => {
  await render();
  await React.act(async () => {
    fixture.controller.setFilters({ search: "nonexistent" }, 0);
    await wait();
  });
  expect(host.textContent).toContain("No matching memories");
  expect(host.textContent).not.toContain("No memories yet");
  expect(
    (host.querySelector('input[type="search"]') as HTMLInputElement).value,
  ).toBe("nonexistent");
});
test("missing and fixture providers cannot leak into live mode", async () => {
  shell = { ...shell, mode: "live" };
  await render();
  expect(fixture.requests).toHaveLength(0);
  expect(host.querySelectorAll(".brief-memory-row")).toHaveLength(0);
});
test("both F17/F18 capabilities and source/scope identity are required", async () => {
  const { memoryAvailable } = await import("./MemoryStreamRoom");
  shell = { ...shell, mode: "live" };
  const { MemoryController } = await import("./controller");
  const controller = new MemoryController({ ...fixture.port, source: "live" });
  const b: MemoryBinding = {
    source: "live",
    scopeId: MEMORY_SCOPE,
    controller,
  };
  const provider = { readiness: () => "ready" as const };
  b.capabilities = new BriefCapabilities(
    [
      { id: "memoryStream", provider },
      { id: "memoryUsage", provider },
    ],
    ["memoryStream"],
  ).snapshot();
  expect(memoryAvailable(shell, b)).toBe(false);
  b.capabilities = new BriefCapabilities(
    [
      { id: "memoryStream", provider },
      { id: "memoryUsage", provider },
    ],
    ["memoryStream", "memoryUsage"],
  ).snapshot();
  expect(memoryAvailable(shell, b)).toBe(true);
  expect(memoryAvailable(shell, { ...b, scopeId: "other" })).toBe(false);
  controller.retire();
});
test("long facts retain complete text, scope and qualifications without markup execution", async () => {
  fixture.controller.retire();
  fixture = makeMemoryFixture("long");
  await render();
  expect(
    host.querySelector(".brief-memory-sentence")!.textContent!.length,
  ).toBeGreaterThan(3000);
  expect(host.textContent).toContain("Contested");
  expect(host.textContent).toContain("Inferred");
});
test("clearing filters is a real control and does not remount the search field", async () => {
  await render();
  const input = host.querySelector('input[type="search"]');
  await React.act(async () => {
    fixture.controller.setFilters({ search: "pilot" }, 0);
    await wait();
  });
  const clear = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Clear",
  )!;
  await React.act(async () => {
    clear.click();
    await wait();
  });
  expect(host.querySelector('input[type="search"]')).toBe(input);
  expect((input as HTMLInputElement).value).toBe("");
  expect(host.querySelectorAll(".brief-memory-row")).toHaveLength(6);
});
test("Source dropdown preserves canonical whitespace and keeps a selected value outside a changing catalog", async () => {
  const source = " \tSource\n ";
  await render({ ...binding(), sourceOptions: [source] });
  const select = [...host.querySelectorAll("select")].find(
    (node) => node.value === "any",
  )!;
  await React.act(async () => {
    select.value = `value:${source}`;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await wait();
  });
  expect(fixture.requests.at(-1)!.source).toBe(source);
  await render({ ...binding(), sourceOptions: [] });
  expect(
    [...host.querySelectorAll("option")].some(
      (option) => option.value === `value:${source}`,
    ),
  ).toBe(true);
});
test("one Filter button opens the three filters and counts the active ones", async () => {
  await render();
  const panel = host.querySelector<HTMLElement>(".brief-memory-filters")!;
  const button = host.querySelector<HTMLButtonElement>(
    `[aria-controls="${panel.id}"]`,
  )!;
  expect(panel.hidden).toBe(true);
  expect(button.textContent).toBe("Filter");
  await React.act(async () => button.click());
  expect(panel.hidden).toBe(false);
  expect(button.getAttribute("aria-expanded")).toBe("true");
  await React.act(async () => {
    fixture.controller.setFilters({ updated: "week" }, 0);
    await wait();
  });
  expect(button.textContent).toContain("1 active");
});
test("exact filter entry applies with Enter, cancels with Escape, and restores focus", async () => {
  await render();
  const label = [...host.querySelectorAll("label")].find(
    (node) => node.textContent === "Used in",
  )!;
  let select = document.getElementById(label.htmlFor) as HTMLSelectElement;
  await React.act(async () => {
    select.value = "exact";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await wait();
  });
  const input = host.querySelector(
    'input[placeholder="conversation:<id> or run:<id>"]',
  ) as HTMLInputElement;
  expect(input).not.toBeNull();
  await React.act(async () => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await wait();
  });
  expect(fixture.requests).toHaveLength(1);
  expect(document.activeElement?.tagName).toBe("SELECT");
});

async function openExactFilter(label: "Source" | "Used in") {
  const fieldLabel = [...host.querySelectorAll("label")].find(
    (node) => node.textContent === label,
  )!;
  const select = document.getElementById(
    fieldLabel.htmlFor,
  ) as HTMLSelectElement;
  await React.act(async () => {
    select.value = "exact";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  return host.querySelector(
    label === "Source"
      ? '[placeholder="Exact source label"]'
      : '[placeholder="conversation:<id> or run:<id>"]',
  ) as HTMLInputElement | HTMLTextAreaElement;
}
async function enterExactText(
  editor: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  await React.act(async () => {
    const prototype =
      editor.tagName === "TEXTAREA"
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(
      editor,
      value,
    );
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
test("exact Source entry preserves multiline whitespace without a source catalog", async () => {
  await render();
  const source = " \tLine 1\nLine 2\n ";
  const editor = await openExactFilter("Source");
  await enterExactText(editor, source);
  expect(editor.value).toBe(source);
  await React.act(async () => {
    editor.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    await wait();
  });
  expect(fixture.requests.at(-1)!.source).toBe(source);
  expect(document.activeElement?.tagName).toBe("SELECT");
  const reopened = await openExactFilter("Source");
  expect(reopened.value).toBe(source);
  await React.act(async () =>
    reopened.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  expect(fixture.controller.snapshot().filters.source).toBe(source);
  expect(document.activeElement?.tagName).toBe("SELECT");
});
test("Shift+Enter in Source permits a newline without submitting the filter", async () => {
  await render();
  const editor = await openExactFilter("Source");
  await enterExactText(editor, "Line 1");
  const event = new KeyboardEvent("keydown", {
    key: "Enter",
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
  await React.act(async () => {
    editor.dispatchEvent(event);
    await wait();
  });
  expect(editor.tagName).toBe("TEXTAREA");
  expect(event.defaultPrevented).toBe(false);
  expect(editor.isConnected).toBe(true);
  expect(fixture.requests).toHaveLength(1);
});
for (const label of ["Source", "Used in"] as const)
  for (const key of ["Enter", "Escape"] as const)
    test(`${label} ignores ${key} during IME composition and applies after composition`, async () => {
      await render();
      const editor = await openExactFilter(label);
      const value = label === "Source" ? "会議メモ" : "run:会議";
      await enterExactText(editor, value);
      const event = new KeyboardEvent("keydown", {
        key,
        isComposing: true,
        bubbles: true,
        cancelable: true,
      });
      await React.act(async () => {
        editor.dispatchEvent(event);
        await wait();
      });
      expect(event.defaultPrevented).toBe(false);
      expect(editor.isConnected).toBe(true);
      expect(fixture.requests).toHaveLength(1);
      await React.act(async () => {
        editor.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
        await wait();
      });
      expect(
        fixture.requests.at(-1)![label === "Source" ? "source" : "usedIn"],
      ).toBe(value);
      expect(document.activeElement?.tagName).toBe("SELECT");
    });
test("legacy IME key code does not apply Source when isComposing is false", async () => {
  await render();
  const editor = await openExactFilter("Source");
  await enterExactText(editor, "会議メモ");
  const event = new KeyboardEvent("keydown", {
    key: "Enter",
    keyCode: 229,
    bubbles: true,
    cancelable: true,
  });
  await React.act(async () => {
    editor.dispatchEvent(event);
    await wait();
  });
  expect(event.defaultPrevented).toBe(false);
  expect(editor.isConnected).toBe(true);
  expect(fixture.requests).toHaveLength(1);
});
