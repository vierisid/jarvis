import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { SettingsHook } from "../useSettingsData";
import { formatDate } from "../../../billing/billing-view";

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

const lifetimeSummary = (lifetime: Record<string, unknown>, stripeManageable = false) =>
  summary({
    subscription: {
      status: lifetime.active ? "active" : "canceled",
      currentPeriodStart: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      cancelAt: null,
      graceUntil: null,
      startedAt: "2026-06-01T00:00:00.000Z",
    },
    // A preview must not show for a plan that never renews.
    upcomingInvoice: { amountDueCents: 999, currency: "usd", date: "2099-10-01T00:00:00.000Z" },
    lifetime,
    stripeManageable,
  });
const STRIPE_ACTIONS = ["Change plan", "Update card", "Cancel", "Resume subscription", "Open billing", "Update", "Add one", "Manage"];
const sublabels = () => [...host.querySelectorAll(".bl-sublabel")].map((n) => n.textContent);
const planCard = () => host.querySelector(".bl-plan")!;
/** The "Billing period" rows as [label, value], or null when the section is absent. */
const periodRows = () => {
  const label = [...host.querySelectorAll(".bl-sublabel")].find((n) => n.textContent === "Billing period");
  if (!label) return null;
  return [...(label.nextElementSibling as HTMLElement).querySelectorAll(".bl-receipt__row")].map((r) => [
    r.children[0]!.textContent ?? "",
    r.children[1]!.textContent ?? "",
  ]);
};

test("a lifetime plan shows Customer since and nothing of a period, even if the summary carries period dates", async () => {
  const s = lifetimeSummary({ active: true, tier: 2, changePlanUrl: null });
  body.summary = {
    ...s,
    subscription: { ...s.subscription, currentPeriodStart: "2026-09-01T00:00:00.000Z", currentPeriodEnd: "2099-10-01T00:00:00.000Z" },
  };
  await render();
  expect(periodRows()).toEqual([["Customer since", formatDate("2026-06-01T00:00:00.000Z") ?? ""]]);
});

test("an ended lifetime plan shows Customer since too", async () => {
  body.summary = lifetimeSummary({ active: false, tier: null, changePlanUrl: null });
  await render();
  expect(periodRows()).toEqual([["Customer since", formatDate("2026-06-01T00:00:00.000Z") ?? ""]]);
});

test("a Stripe plan keeps its full period block", async () => {
  await render();
  expect(periodRows()!.map(([k]) => k)).toEqual(["Current period", "Renews", "Customer since"]);
});

test("an active lifetime plan: Lifetime, never renews, no price or renewal, AppSumo's page and no Stripe actions", async () => {
  body.summary = lifetimeSummary({ active: true, tier: 2, changePlanUrl: "https://appsumo.com/account/products/" });
  await render();
  expect(planCard().querySelector(".bl-chip")!.textContent).toBe("Lifetime");
  expect(planCard().querySelector(".bl-plan__meta")!.textContent).toBe("Lifetime plan from AppSumo · never renews");
  expect(planCard().querySelector(".bl-plan__price")).toBeNull();
  expect(host.textContent).not.toContain("$9.99");
  expect(host.textContent).not.toContain("Next charge");
  expect(host.textContent).not.toContain("Renews");
  // The period block keeps only "Customer since": no period, renewal or charge.
  expect(periodRows()).toEqual([["Customer since", formatDate("2026-06-01T00:00:00.000Z") ?? ""]]);
  for (const a of STRIPE_ACTIONS) expect(buttons()).not.toContain(a);
  expect(host.textContent).not.toContain("You also have a Stripe subscription");
  await click("Change plan on AppSumo");
  expect(opened).toEqual(["https://appsumo.com/account/products/"]);
  expect(sublabels()).toContain("Payment method");
});

test("a lifetime plan with no change-plan page says where plan changes happen", async () => {
  body.summary = lifetimeSummary({ active: true, tier: 2, changePlanUrl: null });
  await render();
  expect(buttons()).not.toContain("Change plan on AppSumo");
  expect(planCard().textContent).toContain("Plan changes happen in your AppSumo account.");
});

test("an ended lifetime plan says so and offers only the account page, no Stripe action", async () => {
  body.summary = lifetimeSummary({ active: false, tier: null, changePlanUrl: null });
  await render();
  expect(planCard().querySelector(".bl-chip")!.textContent).toBe("Ended");
  expect(planCard().querySelector(".bl-plan__meta")!.textContent).toBe("Lifetime plan ended");
  // The account page, where the dashboard offers reactivation (owner, 15 Dec 2026).
  expect(buttons(planCard().querySelector(".bl-plan__act")!)).toEqual(["Open billing"]);
  for (const a of [...STRIPE_ACTIONS.filter((a) => a !== "Open billing"), "Change plan on AppSumo"]) {
    expect(buttons()).not.toContain(a);
  }
  await click("Open billing");
  expect(opened).toEqual([LINKS.page]);
});

test("a lifetime plan with a live Stripe subscription keeps the lifetime card and adds the Stripe line and portal", async () => {
  body.summary = lifetimeSummary({ active: true, tier: 2, changePlanUrl: "https://appsumo.com/account/products/" }, true);
  await render();
  expect(planCard().querySelector(".bl-chip")!.textContent).toBe("Lifetime");
  expect(planCard().textContent).toContain(
    "You also have a Stripe subscription. Cancel it there if you don't need it, so you aren't billed for both.",
  );
  await click("Manage Stripe subscription");
  expect(opened).toEqual([LINKS.manage]);
  // Update card and the portal home come back; the card's own Change plan and Cancel stay AppSumo's.
  expect(buttons()).toContain("Update");
  expect(buttons()).toContain("Manage");
  expect(buttons()).not.toContain("Change plan");
  expect(buttons()).not.toContain("Cancel");
});

// One test per shape: the shared billing store reads again on mount, not on a re-render.
for (const [name, extra] of [
  ["without the new fields", {}],
  ["with lifetime null", { lifetime: null, stripeManageable: false }],
] as const)
  test(`a Stripe plan ${name} keeps every Stripe action`, async () => {
    body.summary = summary(extra);
    await render();
    for (const a of ["Change plan", "Update card", "Cancel", "Update", "Manage"]) expect(buttons()).toContain(a);
    expect(planCard().querySelector(".bl-chip")!.textContent).toBe("Active");
    expect(planCard().querySelector(".bl-plan__price")?.textContent).toContain("9.99");
  });

// ── A lifetime plan beside Stripe (coexistence, 2026-12-16) ──

const ALSO_STRIPE =
  "You also have a Stripe subscription. Cancel it there if you don't need it, so you aren't billed for both.";
const LIFE = { active: true, tier: 2, changePlanUrl: "https://appsumo.com/account/products/" };
const renewal = (over: Record<string, unknown> = {}) => ({
  status: "active",
  renews: true,
  cancelAtPeriodEnd: false,
  cancelAt: null,
  currentPeriodEnd: "2099-10-01T00:00:00.000Z",
  endsAt: null,
  base: { key: "base", name: "Base", quantity: 1, prices: [{ interval: "month", unitAmount: 999, currency: "usd" }] },
  addOns: [{ key: "tokens", name: "Tokens" }],
  addOnsAlsoEnd: true,
  ...over,
});
const coexist = (over: Record<string, unknown> = {}) => ({
  base: "stripe",
  lifetime: { tier: 2, state: "on_hold" },
  stripeBaseRenewal: renewal(),
  stripeAddOns: true,
  stranded: false,
  ...over,
});
const notice = () => host.querySelector<HTMLElement>(".bl-bnr--card");
/** A card that outlives the next charge, so nothing else holds back "All good". */
const LASTING_CARD = [{ brand: "visa", last4: "4242", expMonth: 8, expYear: 2100, isDefault: true }];

test("lifetime + Stripe add-ons only: the lifetime card, add-ons billed monthly and Manage Stripe subscription, with no warning", async () => {
  body.summary = {
    ...lifetimeSummary(LIFE, true),
    stripeBase: false,
    coexistence: coexist({ base: "lifetime", lifetime: { tier: 2, state: "in_use" }, stripeBaseRenewal: null }),
  };
  await render();
  expect(planCard().querySelector(".bl-chip")!.textContent).toBe("Lifetime");
  expect(planCard().textContent).toContain("Plus add-ons, billed monthly through Stripe.");
  expect(host.textContent).not.toContain("You also have a Stripe subscription");
  expect(notice()).toBeNull();
  await click("Manage Stripe subscription");
  expect(opened).toEqual([LINKS.manage]);
  expect(buttons()).toContain("Update");
  expect(buttons()).not.toContain("Cancel");
});

test("a Stripe base renewing beside a lifetime plan on hold: an amber notice, the held plan in sight, the Stripe card as it was", async () => {
  body.summary = summary({
    lifetime: null,
    stripeManageable: true,
    stripeBase: true,
    coexistence: coexist(),
    paymentMethods: LASTING_CARD,
  });
  await render();
  const n = notice()!;
  expect(n.classList.contains("warn")).toBe(true);
  expect(n.getAttribute("role")).toBe("status");
  expect(n.textContent).toContain(
    "You're paying for Base; your lifetime Tier 2 plan is on hold and takes over when it ends. Stopping its renewal also ends Tokens, on the same subscription.",
  );
  expect(planCard().querySelector(".bl-plan__held")!.textContent).toBe(
    "Your lifetime Tier 2 plan from AppSumo is on hold while your Stripe plan is in use.",
  );
  expect(planCard().querySelector(".bl-chip")!.textContent).toBe("Active");
  expect(host.querySelector(".bl-allgood")).toBeNull();
  expect(host.textContent).not.toContain("You also have a Stripe subscription");
  expect(buttons()).not.toContain("Manage Stripe subscription");
  for (const a of ["Change plan", "Update card", "Cancel"]) expect(buttons()).toContain(a);
  await click("Manage renewal");
  expect(opened).toEqual([LINKS.page]);
});

test("a Stripe base set to end beside a lifetime plan on hold: a neutral notice with the takeover date and no action", async () => {
  const ends = "2099-10-01T00:00:00.000Z";
  body.summary = summary({
    subscription: { ...summary().subscription, cancelAtPeriodEnd: true },
    lifetime: null,
    stripeManageable: true,
    stripeBase: true,
    coexistence: coexist({ stripeBaseRenewal: renewal({ renews: false, cancelAtPeriodEnd: true, endsAt: ends }) }),
  });
  await render();
  const n = notice()!;
  expect(n.classList.contains("neutral")).toBe(true);
  expect(n.textContent).toBe(`Your lifetime Tier 2 plan takes over on ${formatDate(ends)}. Tokens ends with Base.`);
  expect(n.querySelector("button")).toBeNull();
  expect(planCard().querySelector(".bl-plan__held")).not.toBeNull();
  expect(buttons()).toContain("Resume subscription");
});

test("stranded add-ons: a red notice that opens the billing page to add a hosting plan", async () => {
  body.summary = summary({
    lifetime: null,
    stripeManageable: true,
    stripeBase: false,
    coexistence: coexist({ base: "none", lifetime: null, stripeBaseRenewal: null, stranded: true }),
  });
  await render();
  const n = notice()!;
  expect(n.classList.contains("danger")).toBe(true);
  expect(n.textContent).toContain("Your add-ons need a hosting plan.");
  await click("Add a hosting plan");
  expect(opened).toEqual([LINKS.page]);
});

test("a Stripe base beside a lifetime plan the summary still shows: the line and its portal stay", async () => {
  body.summary = { ...lifetimeSummary(LIFE, true), stripeBase: true, coexistence: coexist({ stripeBaseRenewal: null }) };
  await render();
  expect(planCard().textContent).toContain(ALSO_STRIPE);
  await click("Manage Stripe subscription");
  expect(opened).toEqual([LINKS.manage]);
});

test("an older control plane: a double base reads as a plain Stripe plan, with no notice and no held plan", async () => {
  // What an older control plane sends for the same account: neither field.
  body.summary = summary({ lifetime: null, stripeManageable: true, paymentMethods: LASTING_CARD });
  await render();
  expect(notice()).toBeNull();
  expect(host.querySelector(".bl-plan__held")).toBeNull();
  expect(planCard().querySelector(".bl-chip")!.textContent).toBe("Active");
  expect(host.querySelector(".bl-allgood")).not.toBeNull();
});

test("an older control plane: a lifetime plan with any live Stripe subscription keeps the warning line", async () => {
  body.summary = lifetimeSummary(LIFE, true);
  await render();
  expect(planCard().textContent).toContain(ALSO_STRIPE);
  expect(planCard().textContent).not.toContain("Plus add-ons");
  expect(buttons()).toContain("Manage Stripe subscription");
});
