import { afterAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost:4397/" });
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => GlobalRegistrator.unregister());
beforeEach(() => window.localStorage.clear());
const SIZE = { initial: 300, min: 200, max: 500 };

async function mount(side: "left" | "right", closes = false) {
  const React = await import("react"), { createRoot } = await import("react-dom/client"), { PanelEdge, usePanelOpen, usePanelWidth } = await import("./PanelEdge");
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  function Panel() {
    const [width, setWidth] = usePanelWidth("test", SIZE), [open, onOpen] = usePanelOpen("test", true);
    return <div data-panel={open ? width : 0}><PanelEdge label="Test width" side={side} width={width} {...SIZE} onResize={setWidth} closing={closes ? { open, closed: 0, onOpen } : undefined} /></div>;
  }
  await React.act(async () => root.render(<Panel />));
  const edge = () => host.querySelector<HTMLElement>('[role="separator"]')!;
  const send = (event: Event) => React.act(async () => { edge().dispatchEvent(event); });
  return {
    edge, width: () => Number(host.firstElementChild!.getAttribute("data-panel")),
    drag: async (from: number, to: number) => {
      for (const [type, clientX] of [["pointerdown", from], ["pointermove", to], ["pointerup", to]] as const)
        await send(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX }));
    },
    key: (key: string) => send(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })),
    double: () => send(new MouseEvent("dblclick", { bubbles: true })),
    close: async () => { await React.act(async () => root.unmount()); host.remove(); },
  };
}

test("an edge follows the pointer on either side, stops at its limits and is remembered", async () => {
  const right = await mount("right");
  await right.drag(300, 360); expect(right.width()).toBe(360);
  await right.drag(360, 2000); expect(right.width()).toBe(500);
  await right.drag(500, 0); expect(right.width()).toBe(200);
  expect(document.documentElement.classList.contains("brief-resizing")).toBe(false);
  await right.close();
  const left = await mount("left"); expect(left.width()).toBe(200);
  await left.drag(800, 700); expect(left.width()).toBe(300);
  await left.drag(700, 640); await left.double(); expect(left.width()).toBe(300); expect(window.localStorage.getItem("brief.panel.test")).toBeNull();
  await left.close();
});

test("the keyboard can size it, and its value is announced", async () => {
  const panel = await mount("right");
  await panel.key("ArrowRight"); expect(panel.width()).toBe(316); expect(panel.edge().getAttribute("aria-valuenow")).toBe("316");
  await panel.key("ArrowLeft"); await panel.key("ArrowLeft"); expect(panel.width()).toBe(284);
  await panel.close();
});

test("a panel that can close shuts when dragged well under its smallest width, and keeps its old width", async () => {
  const panel = await mount("right", true);
  await panel.drag(300, 150); expect(panel.width()).toBe(200);
  await panel.drag(200, 40); expect(panel.width()).toBe(0);
  await panel.key("Enter"); expect(panel.width()).toBe(200);
  await panel.close();
});

test("a nonsense stored width is ignored", async () => {
  window.localStorage.setItem("brief.panel.test", "wide"); const panel = await mount("right"); expect(panel.width()).toBe(300); await panel.close();
});
