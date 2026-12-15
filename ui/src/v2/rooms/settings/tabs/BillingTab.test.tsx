import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { SettingsHook } from "../useSettingsData";

/* Settings -> Billing, rendered from GET /api/billing as the daemon serves it. */

let React: typeof import("react"), createRoot: typeof import("react-dom/client").createRoot;
let BillingTab: typeof import("./BillingTab").BillingTab;
let root: ReturnType<typeof createRoot>, host: HTMLDivElement, originalFetch: typeof fetch, originalOpen: typeof window.open;
let body: Record<string, unknown>;
let opened: string[];

const LINKS = {
  page: "https://app.example/billing",
  manage: "https://app.example/billing?action=manage",
  paymentMethod: "https://app.example/billing?action=payment-method",
  changePlan: "https://app.example/billing?action=change-plan",
  cancel: "https://app.example/billing?action=cancel",
};
const deep = (id: string) => ({
  hosted: `https://app.example/billing?invoice=${id}&kind=hosted`,
  pdf: `https://app.example/billing?invoice=${id}&kind=pdf`,
});
const payment = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  amountCents: 833,
  taxCents: 166,
  currency: "usd",
  paidAt: "2026-09-01T00:00:00.000Z",
  invoiceNumber: `AB-${id}`,
  invoiceUrl: `https://invoice.stripe.com/i/${id}`,
  invoicePdfUrl: `https://pay.stripe.com/${id}/pdf`,
  invoiceLinks: deep(id),
  ...over,
});
function summary(over: Record<string, unknown> = {}) {
  return {
    account: { email: "o@example.com" },
    subscription: {
      status: "active",
      currentPeriodStart: "2026-09-01T00:00:00.000Z",
      currentPeriodEnd: "2099-10-01T00:00:00.000Z",
      cancelAtPeriodEnd: false,
      cancelAt: null,
      graceUntil: null,
      startedAt: "2026-06-01T00:00:00.000Z",
    },
    plans: [{ key: "base", name: "Base", quantity: 1, prices: [{ interval: "month", unitAmount: 999, currency: "usd" }] }],
    upcomingInvoice: null,
    paymentMethods: [{ brand: "visa", last4: "4242", expMonth: 8, expYear: 2099, isDefault: true }],
    payments: [],
    ...over,
  };
}

beforeAll(async () => {
  GlobalRegistrator.register({ url: "https://instance.test/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  ({ createRoot } = await import("react-dom/client"));
  ({ BillingTab } = await import("./BillingTab"));
});
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  originalFetch = globalThis.fetch;
  originalOpen = window.open;
  opened = [];
  window.open = ((url: string) => {
    opened.push(url);
    return {} as Window;
  }) as typeof window.open;
  body = { ok: true, summary: summary(), links: LINKS };
  globalThis.fetch = (async () => Response.json(body)) as unknown as typeof fetch;
});
afterEach(async () => {
  await React.act(async () => root.unmount());
  host.remove();
  globalThis.fetch = originalFetch;
  window.open = originalOpen;
});
afterAll(() => GlobalRegistrator.unregister());

async function render() {
  await React.act(async () => root.render(<BillingTab data={{} as SettingsHook} onToast={() => {}} />));
  await React.act(async () => {});
  await React.act(async () => {});
}
const buttons = (scope: ParentNode = host) =>
  [...scope.querySelectorAll("button")].map((b) => b.textContent?.trim() ?? "");
async function click(label: string, scope: ParentNode = host) {
  const b = [...scope.querySelectorAll("button")].find((n) => n.textContent?.trim() === label);
  if (!b) throw new Error(`Missing ${label}`);
  await React.act(async () => b.click());
}
const historyRows = () => {
  const label = [...host.querySelectorAll(".bl-sublabel")].find((n) => n.textContent === "Billing history")!;
  return [...(label.nextElementSibling as HTMLElement).querySelectorAll(".bl-receipt__row")];
};

test("Invoice and PDF open the account page deep links for every invoice, and never show on a refund", async () => {
  body.summary = summary({
    payments: [
      payment("p1"),
      // Stripe's stored links are gone; the invoice still opens through the page.
      payment("p2", { invoiceUrl: null, invoicePdfUrl: null }),
      payment("r1", { amountCents: -833, taxCents: -166, invoiceNumber: null }),
      // An older daemon: no deep links, so no buttons, not the stored ones.
      payment("p3", { invoiceLinks: undefined }),
    ],
  });
  await render();
  const rows = historyRows();
  expect(rows).toHaveLength(4);
  expect(buttons(rows[0]!)).toEqual(["Invoice", "PDF"]);
  expect(buttons(rows[1]!)).toEqual(["Invoice", "PDF"]);
  expect(rows[2]!.textContent).toContain("Refund");
  expect(buttons(rows[2]!)).toEqual([]);
  expect(buttons(rows[3]!)).toEqual([]);
  await click("Invoice", rows[0]!);
  await click("PDF", rows[1]!);
  expect(opened).toEqual([deep("p1").hosted, deep("p2").pdf]);
});
