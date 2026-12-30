import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";
import { PageActions, PageActionsSlot, PageName, PageNameSlot } from "./header-slot";

let React: typeof import("react"), createRoot: typeof import("react-dom/client").createRoot;
let host: HTMLDivElement, slot: HTMLDivElement, root: Root;
beforeAll(async () => {
  GlobalRegistrator.register();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react"); ({ createRoot } = await import("react-dom/client"));
});
beforeEach(() => { host = document.createElement("div"); slot = document.createElement("div"); document.body.append(host, slot); root = createRoot(host); });
afterEach(async () => { await React.act(async () => root.unmount()); host.remove(); slot.remove(); });
afterAll(() => GlobalRegistrator.unregister());

test("a page's name and buttons go to the frame when it has a place for them", async () => {
  await React.act(async () => root.render(
    <PageNameSlot.Provider value={slot}><PageActionsSlot.Provider value={slot}>
      <PageName><b>Weekly brief</b></PageName><PageActions><button>New goal</button></PageActions>
    </PageActionsSlot.Provider></PageNameSlot.Provider>));
  expect(host.textContent).toBe("");
  expect(slot.querySelector("b")!.textContent).toBe("Weekly brief");
  expect(slot.querySelector(".brief-page-actions button")!.textContent).toBe("New goal");
});

test("without a frame they stay on the page, so neither is ever lost", async () => {
  await React.act(async () => root.render(<><PageName><b>Weekly brief</b></PageName><PageActions><button>New goal</button></PageActions></>));
  expect(host.querySelector("b")!.textContent).toBe("Weekly brief");
  expect(host.querySelector(".brief-page-actions button")!.textContent).toBe("New goal");
});
