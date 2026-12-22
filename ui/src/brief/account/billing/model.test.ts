import { test, expect } from "bun:test";
import { readableSummary, readableMeter, externalUrl } from "./model";
import { makeBillingFixture, BILLING_NOW } from "./fixtures";
import {
  formatMoney,
  formatPrice,
  recurringTotal,
  paymentRow,
  planMeta,
  billingState,
  type BillingSummary,
} from "../../../v2/billing/billing-view";
import { parseHostedBillingSummary } from "../../../../../src/daemon/hosted-billing";

test("actual daemon parser and Brief tolerate sparse older provider responses", () => {
  const wire = { plans: [{ name: "Older plan", prices: [] }], payments: [] };
  const canonical = parseHostedBillingSummary(wire);
  expect(canonical).not.toBeNull();
  const view = readableSummary(canonical)!;
  expect(view.paymentMethods).toBeNull();
  expect(view.upcomingInvoice).toBeNull();
  expect(view.account.email).toBe("");
  expect(view.plans[0]!.prices).toEqual([]);
  expect(
    readableSummary(makeBillingFixture("old-response").billing.summary)
      ?.paymentMethods,
  ).toBeNull();
});
test("currency exponent, quantity, mixed currencies and refunds remain canonical", () => {
  expect(formatMoney(1200, "JPY")).toBe("¥1,200");
  expect(formatMoney(1200, "KWD")).toContain("1.200");
  const view = readableSummary(
    makeBillingFixture("mixed-currency").billing.summary,
  )!;
  expect(recurringTotal(view.plans)).toBeNull();
  expect(paymentRow(view.payments.at(-1)!)).toMatchObject({
    refund: true,
    amount: "-¥1,200",
    tax: null,
  });
  view.plans = [
    {
      key: "a",
      name: "Quantity",
      quantity: 2,
      prices: [{ unitAmount: 1200, currency: "JPY", interval: "year" }],
    },
  ];
  expect(formatPrice(recurringTotal(view.plans)!)).toBe("¥2,400 / yr");
});
test("missing or malformed values cannot become live prices, empty history or unrenderable fields", () => {
  for (const bad of [
    null,
    {},
    [],
    { plans: [], payments: null },
    { plans: null, payments: [] },
  ])
    expect(readableSummary(bad)).toBeNull();
  for (const patch of [
    { unitAmount: NaN },
    { unitAmount: Infinity },
    { currency: null },
    { currency: "" },
    { interval: {} },
  ]) {
    const summary = makeBillingFixture().billing.summary!;
    Object.assign(summary.plans[0]!.prices[0]!, patch);
    expect(readableSummary(summary)).toBeNull();
  }
  const summary = makeBillingFixture().billing.summary!;
  summary.payments[0]!.paidAt = "bad date";
  expect(readableSummary(summary)).toBeNull();
});
test("invalid optional dates and expiry are unavailable, not misleading calendar values", () => {
  const summary = makeBillingFixture().billing.summary!;
  summary.subscription!.currentPeriodEnd = "bad date";
  summary.paymentMethods![0]!.expMonth = 13;
  const view = readableSummary(summary)!;
  expect(view.subscription!.currentPeriodEnd).toBeNull();
  expect(view.paymentMethods![0]!.expMonth).toBeNull();
});
test("grace expiry and scheduled cancellation follow existing policy decisions", () => {
  expect(
    planMeta(
      readableSummary(makeBillingFixture("grace").billing.summary)!,
      BILLING_NOW,
    ),
  ).toContain("stays online until");
  expect(
    planMeta(
      readableSummary(makeBillingFixture("past-due").billing.summary)!,
      BILLING_NOW,
    ),
  ).not.toContain("stays online until");
  expect(
    billingState(makeBillingFixture("canceling").billing.summary!.subscription),
  ).toBe("canceling");
});
test("untrusted document and action URLs cannot execute or expose embedded credentials", () => {
  for (const bad of [
    "javascript:alert(1)",
    "data:text/html,hello",
    "file:///etc/passwd",
    "https://",
    "https://user:password@example.test",
    {},
  ])
    expect(externalUrl(bad)).toBeNull();
  expect(externalUrl("http://localhost/billing")).toBe(
    "http://localhost/billing",
  );
  expect(externalUrl("http://localhost/invoice", true)).toBeNull();
  const summary = makeBillingFixture().billing.summary!;
  summary.payments[0]!.invoicePdfUrl = "javascript:alert(1)";
  expect(readableSummary(summary)!.payments[0]!.invoicePdfUrl).toBeNull();
});
test("invoice deep links are carried when both are http(s), else dropped together", () => {
  const summary = makeBillingFixture().billing.summary!;
  expect(readableSummary(summary)!.payments[0]!.invoiceLinks).toEqual(
    summary.payments[0]!.invoiceLinks,
  );
  for (const bad of [
    { hosted: "javascript:alert(1)", pdf: "https://billing.example.test/" },
    { hosted: "https://billing.example.test/", pdf: "data:text/html,x" },
    { hosted: "https://user:pw@billing.example.test/", pdf: "https://billing.example.test/" },
    { hosted: "https://billing.example.test/" },
    "https://billing.example.test/",
    null,
    undefined,
  ]) {
    (summary.payments[0] as unknown as Record<string, unknown>).invoiceLinks = bad;
    expect(readableSummary(summary)!.payments[0]!.invoiceLinks).toBeNull();
  }
});
test("usage null is unknown, legacy restrictions are optional, invalid readings fail closed", () => {
  const meter = makeBillingFixture("degraded").budget.meter!;
  delete (meter as Partial<typeof meter>).restricted;
  expect(readableMeter(meter)).toMatchObject({
    sessionPct: null,
    restricted: null,
  });
  for (const patch of [
    { weekPct: NaN },
    { sessionPct: -1 },
    { weekPct: null },
    { restricted: { reason: "unrecognized" } },
  ])
    expect(readableMeter({ ...meter, ...patch })).toBeNull();
});
test("the window length is carried through when it is an integer 1-24, else null", () => {
  const meter = makeBillingFixture().budget.meter!;
  const cases: Array<[unknown, number | null]> = [
    [6, 6],
    [1, 1],
    [24, 24],
    [7, 7],
    [undefined, null],
    [null, null],
    [0, null],
    [25, null],
    [2.5, null],
    ["6", null],
  ];
  for (const [raw, expected] of cases)
    expect(readableMeter({ ...meter, sessionHours: raw })?.sessionHours).toBe(
      expected,
    );
});
test("lifetime and stripeManageable are read when present, and absent reads as a Stripe plan", () => {
  const plain = readableSummary(makeBillingFixture().billing.summary)!;
  expect(plain.lifetime).toBeNull();
  expect(plain.stripeManageable).toBe(false);
  const summary = makeBillingFixture("lifetime").billing.summary!;
  expect(readableSummary(summary)).toMatchObject({
    lifetime: {
      active: true,
      tier: 2,
      changePlanUrl: "https://appsumo.example.test/account/products/",
    },
    stripeManageable: false,
  });
  for (const url of [
    "http://appsumo.example.test/x",
    "javascript:alert(1)",
    "https://user:pw@appsumo.example.test/",
    null,
  ]) {
    summary.lifetime = { active: true, tier: 2, changePlanUrl: url };
    expect(readableSummary(summary)!.lifetime!.changePlanUrl).toBeNull();
  }
  summary.lifetime = {
    active: false,
    tier: 2,
    changePlanUrl: "https://appsumo.example.test/x",
  };
  expect(readableSummary(summary)!.lifetime).toEqual({
    active: false,
    tier: null,
    changePlanUrl: null,
  });
  for (const bad of ["x", 7, {}, { active: "yes" }]) {
    (summary as unknown as Record<string, unknown>).lifetime = bad;
    expect(readableSummary(summary)!.lifetime).toBeNull();
  }
  summary.stripeManageable = "true" as unknown as boolean;
  expect(readableSummary(summary)!.stripeManageable).toBe(false);
});

test("stripeBase and coexistence are read when present, part by part, and absent reads as an older control plane", () => {
  const plain = readableSummary(makeBillingFixture().billing.summary)!;
  expect(plain.stripeBase).toBeNull();
  expect(plain.coexistence).toBeNull();
  const summary = makeBillingFixture("double-base-ending").billing.summary!;
  expect(readableSummary(summary)).toMatchObject({
    lifetime: null,
    stripeBase: true,
    coexistence: {
      base: "stripe",
      lifetime: { tier: 2, state: "on_hold" },
      stripeBaseRenewal: {
        renews: false,
        endsAt: "2026-11-01T12:00:00Z",
        base: { name: "Preview plan" },
        addOns: [{ key: "tokens", name: "Extra tokens" }],
        addOnsAlsoEnd: true,
      },
      stripeAddOns: true,
      stranded: false,
    },
  });
  // The real daemon parser and this reader agree on the wire shape.
  const wire = {
    ...summary,
    coexistence: { ...summary.coexistence, base: "lifetime" },
  };
  const daemon = parseHostedBillingSummary(wire)!;
  expect(readableSummary(daemon)!.coexistence).toEqual(
    readableSummary(wire)!.coexistence,
  );
  const raw = summary as unknown as Record<string, unknown>;
  const c = summary.coexistence as unknown as Record<string, unknown>;
  const read = () => readableSummary(summary)!;
  for (const bad of ["true", 1, null, undefined]) {
    raw.stripeBase = bad;
    expect(read().stripeBase).toBeNull();
  }
  raw.stripeBase = false;
  expect(read().stripeBase).toBe(false);
  // A malformed part drops alone; the summary never fails over it.
  c.base = "appsumo";
  c.lifetime = { tier: 1.5, state: "on_hold" };
  c.stranded = "yes";
  expect(read().coexistence).toMatchObject({
    base: null,
    lifetime: { tier: null, state: "on_hold" },
    stranded: false,
  });
  c.lifetime = { tier: 2, state: "waiting" };
  expect(read().coexistence!.lifetime).toBeNull();
  c.stripeBaseRenewal = {
    renews: true,
    endsAt: "2026-11-01T12:00:00Z",
    base: { key: "b" },
    addOns: [{ key: "x" }, 7],
    addOnsAlsoEnd: true,
  };
  expect(read().coexistence!.stripeBaseRenewal).toMatchObject({
    renews: true,
    endsAt: null,
    base: null,
    addOns: [],
    addOnsAlsoEnd: false,
  });
  c.stripeBaseRenewal = { renews: "no" };
  expect(read().coexistence!.stripeBaseRenewal).toBeNull();
  for (const bad of ["x", 7, []]) {
    raw.coexistence = bad;
    expect(read().coexistence).toBeNull();
  }
  expect(read().plans.length).toBe(1);
});

test("an organization seat is read when present; absent reads as an older control plane, and a bad name still a seat", () => {
  expect(readableSummary(makeBillingFixture().billing.summary)!.orgSeat).toBeNull();
  const summary = makeBillingFixture("org-seat-held").billing.summary!;
  const view = readableSummary(summary)!;
  expect(view.orgSeat).toEqual({ orgName: "Northwind" });
  expect(view.plans).toEqual([{ key: "team", name: "Team", quantity: 1, prices: [] }]);
  expect(view.coexistence).toMatchObject({
    base: "org",
    orgSeat: { orgName: "Northwind", planName: "Team" },
    stripeBaseRenewal: { onHold: true, renews: true, base: { name: "Preview plan" } },
  });
  // Seat in use, as the brain sees it.
  expect(planMeta(view, BILLING_NOW)).toBe("Seat from Northwind · paid by your organization");
  // The real daemon parser and this reader agree on the wire shape.
  const daemon = parseHostedBillingSummary(summary)!;
  expect(readableSummary(daemon)!.orgSeat).toEqual(view.orgSeat);
  expect(readableSummary(daemon)!.coexistence).toEqual(view.coexistence);
  const raw = summary as unknown as Record<string, unknown>;
  const c = summary.coexistence as unknown as Record<string, unknown>;
  for (const bad of ["Northwind", 7, [], null, undefined]) {
    raw.orgSeat = bad;
    expect(readableSummary(summary)!.orgSeat).toBeNull();
  }
  raw.orgSeat = { orgName: " " };
  expect(readableSummary(summary)!.orgSeat).toEqual({ orgName: "your organization" });
  c.orgSeat = { orgName: "Northwind", planName: 7 };
  (c.stripeBaseRenewal as Record<string, unknown>).onHold = "true";
  expect(readableSummary(summary)!.coexistence).toMatchObject({
    orgSeat: { orgName: "Northwind", planName: null },
    stripeBaseRenewal: { onHold: false },
  });
  c.orgSeat = "Northwind";
  expect(readableSummary(summary)!.coexistence!.orgSeat).toBeNull();
  // An older daemon or control plane: the seat reads as a plan with no price, as before.
  const old = makeBillingFixture("org-seat").billing.summary!;
  delete (old as Partial<BillingSummary>).orgSeat;
  delete (old as Partial<BillingSummary>).coexistence;
  const oldView = readableSummary(old)!;
  expect(oldView.orgSeat).toBeNull();
  expect(recurringTotal(oldView.plans)).toBeNull();
  expect(planMeta(oldView, BILLING_NOW)).toContain("Renews");
});
