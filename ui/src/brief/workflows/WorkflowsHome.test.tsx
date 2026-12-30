import { afterAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register({ url: "http://localhost:3199/" });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const React = await import("react"), { createRoot } = await import("react-dom/client");
const { WorkflowsHome } = await import("./WorkflowsHome"), { makeManagementFixture, MANAGEMENT_CAPABILITY, MANAGEMENT_SCOPE } = await import("./manage-list/fixtures");
afterAll(() => GlobalRegistrator.unregister());

test("the box on the list asks Pillow and goes to its chat; when that fails, the words stay", async () => {
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const went: string[] = [], asked: string[] = []; let fail = true;
  const shell = { mode: "live", route: { room: "workflows", selection: {} }, theme: "light", sidebar: "expanded", chatOpen: false, navigate: (route: { room: string }) => { went.push(route.room); }, setTheme() {}, setSidebar() {}, setChatOpen() {} } as any;
  const { controller } = makeManagementFixture() as any;
  await React.act(async () => root.render(<WorkflowsHome shell={shell} workflows={{ source: "live", scopeId: MANAGEMENT_SCOPE, capabilities: MANAGEMENT_CAPABILITY, controller } as any}
    pillow={{ scopeId: MANAGEMENT_SCOPE, connected: true, ask: async (text) => { asked.push(text); if (fail) throw new Error("down"); } }} />));
  const box = host.querySelector("textarea")!; const button = (name: string) => [...host.querySelectorAll("button")].find((node) => (node.getAttribute("aria-label") ?? node.textContent) === name);
  // There is nothing to attach here: files belong in the chat itself.
  expect(host.querySelector('.brief-composer-surface [aria-label*="ttach"]')).toBeNull();
  const send = async () => { await React.act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await Bun.sleep(5); }); };
  await React.act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Send me a weekly brief"); box.dispatchEvent(new Event("input", { bubbles: true })); });
  await send(); expect(asked).toEqual(["Send me a weekly brief"]); expect(went).toEqual([]);
  expect(host.textContent).toContain("Your words are still here."); expect(box.value).toBe("Send me a weekly brief");
  fail = false; await send(); expect(went).toEqual(["today"]);
  expect(button("Summarise my inbox")).toBeTruthy();
  await React.act(async () => root.unmount()); host.remove();
});
