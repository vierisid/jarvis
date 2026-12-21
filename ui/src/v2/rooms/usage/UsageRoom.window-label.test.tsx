import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

/* The Usage room's session meter names the window by the length the meter
   carries (sessionHours), falling back to "Current window" without one. */

let React: typeof import("react"), createRoot: typeof import("react-dom/client").createRoot;
let Strip: typeof import("./UsageRoom").HostedBudgetStrip;
let root: ReturnType<typeof createRoot>, host: HTMLDivElement, originalFetch: typeof fetch;
let meter: Record<string, unknown>;

beforeAll(async () => {
  GlobalRegistrator.register({ url: "https://instance.test/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  ({ createRoot } = await import("react-dom/client"));
  ({ HostedBudgetStrip: Strip } = await import("./UsageRoom"));
});
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  originalFetch = globalThis.fetch;
  meter = {
    entitled: true,
    blocked: false,
    sessionPct: 20,
    weekPct: 10,
    sessionResetsAt: "2099-01-01T00:00:00.000Z",
    weekResetsAt: "2099-01-05T00:00:00.000Z",
    restricted: null,
  };
  globalThis.fetch = (async () => Response.json({ ok: true, meter })) as unknown as typeof fetch;
});
afterEach(async () => {
  await React.act(async () => root.unmount());
  host.remove();
  globalThis.fetch = originalFetch;
});
afterAll(() => GlobalRegistrator.unregister());

async function labels(): Promise<string[]> {
  await React.act(async () => root.render(<Strip />));
  await React.act(async () => {});
  return [...host.querySelectorAll(".rk-meter__label")].map((n) => n.textContent ?? "");
}

test("the session meter is labelled with the window length the meter carries", async () => {
  meter.sessionHours = 4;
  expect(await labels()).toEqual(["4-hour window", "this week"]);
});

for (const bad of [undefined, 0, 25, 2.5])
  test(`the session meter reads "Current window" when sessionHours is ${String(bad)}`, async () => {
    meter.sessionHours = bad;
    expect(await labels()).toEqual(["Current window", "this week"]);
  });
