import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";
import type { ProfilePort } from "../profile/model";

let React: typeof import("react"), createRoot: (typeof import("react-dom/client"))["createRoot"], YourName: (typeof import("./YourName"))["YourName"];
let host: HTMLElement, root: Root;
beforeAll(async () => {
  GlobalRegistrator.register(); (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react"); ({ createRoot } = await import("react-dom/client")); ({ YourName } = await import("./YourName"));
});
afterAll(() => GlobalRegistrator.unregister());
beforeEach(() => { host = document.body.appendChild(document.createElement("div")); root = createRoot(host); });
afterEach(async () => { await React.act(async () => root.unmount()); host.remove(); });

function port(answers: Record<string, string>, fails = false) {
  const saves: unknown[] = []; let revision = 1;
  const data = () => ({ revision: String(revision), answers: { ...answers } });
  return { saves, learn: (key: string, value: string) => { answers[key] = value; revision++; }, answers,
    port: { scopeId: "s", source: "live", canWrite: true, read: async () => ({ state: "ready", data: data() }),
      save: async (at: string, patch: Record<string, string | null>) => {
        saves.push([at, patch]); if (fails || at !== String(revision)) return { state: "conflict" };
        for (const [key, value] of Object.entries(patch)) if (value === null) delete answers[key]; else answers[key] = value;
        revision++; return { state: "confirmed", data: data() };
      } } as unknown as ProfilePort };
}
const show = (value: ProfilePort) => React.act(async () => { root.render(<YourName port={value} />); await Bun.sleep(5); });
const input = () => host.querySelector("input")!;
const type = (value: string) => React.act(async () => {
  input().focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), value);
  input().dispatchEvent(new Event("input", { bubbles: true }));
});
const enter = () => React.act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await Bun.sleep(5); });

test("the name is saved on Enter, and only the name, on top of what Pillow learned meanwhile", async () => {
  const at = port({ preferred_name: "Sam", company: "Northwind" });
  await show(at.port);
  expect(input().value).toBe("Sam");
  at.learn("company", "Northwind Trading");
  await type("  Sammy "); await enter();
  expect(at.saves).toEqual([["2", { preferred_name: "Sammy" }]]);
  expect(at.answers).toEqual({ preferred_name: "Sammy", company: "Northwind Trading" });
  expect(host.textContent).toContain("Saved.");
});

test("leaving the field unchanged saves nothing, and a save that fails says so and keeps what was typed", async () => {
  const at = port({ preferred_name: "Sam" }, true);
  await show(at.port);
  await type("Sam"); await enter();
  expect(at.saves).toHaveLength(0);
  await type("Alex"); await enter();
  expect(host.textContent).toContain("That was not saved. Try again.");
  expect(input().value).toBe("Alex");
});
