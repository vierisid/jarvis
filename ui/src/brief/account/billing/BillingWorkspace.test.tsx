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
import {
  makeBillingFixture,
  BILLING_EXAMPLES,
  BILLING_LINKS,
} from "./fixtures";
import type { BillingFixture } from "./BillingWorkspace";
import { formatDate } from "../../../v2/billing/billing-view";
let React: typeof import("react"),
  createRoot: typeof import("react-dom/client").createRoot,
  Workspace: typeof import("./BillingWorkspace").BillingWorkspace,
  useBilling: typeof import("../../../v2/billing/useBilling").useBilling;
let root: Root,
  host: HTMLDivElement,
  fixture: BillingFixture,
  opened: string[],
  reads: number;
const originalFetch = globalThis.fetch;
let originalOpen: typeof window.open;
beforeAll(async () => {
  GlobalRegistrator.register();
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  ({ createRoot } = await import("react-dom/client"));
  ({ BillingWorkspace: Workspace } = await import("./BillingWorkspace"));
  ({ useBilling } = await import("../../../v2/billing/useBilling"));
});
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  opened = [];
  reads = 0;
  fixture = makeBillingFixture(
    "active",
    (url) => {
      opened.push(url);
      return true;
    },
    () => reads++,
  );
  globalThis.fetch = (() => {
    throw Error("Preview attempted a network request");
  }) as unknown as typeof fetch;
  originalOpen = window.open;
});
afterEach(async () => {
  await React.act(async () => root.unmount());
  host.remove();
  globalThis.fetch = originalFetch;
  window.open = originalOpen;
  delete window.__jarvisOpensExternally;
});
afterAll(() => GlobalRegistrator.unregister());
function shell(overrides: Partial<BriefShellPort> = {}): BriefShellPort {
  return {
    mode: "preview",
    route: { room: "billing", selection: {} },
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
async function render(
  overrides: Partial<BriefShellPort> = {},
  f: BillingFixture | undefined = fixture,
) {
  await React.act(async () =>
    root.render(<Workspace shell={shell(overrides)} fixture={f} />),
  );
}
function button(label: string) {
  const node = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (n) =>
      (
        n.querySelector(".brief-button__label")?.textContent ?? n.textContent
      )?.trim() === label,
  );
  if (!node) throw Error(`Missing ${label}`);
  return node;
}
async function click(label: string) {
  await React.act(async () => button(label).click());
}

test("plan, usage, payment and history use provided data and every action hands off exactly once", async () => {
  await render();
  expect([...host.querySelectorAll("h2")].map((n) => n.textContent)).toEqual([
    "Your plan",
    "AI usage",
    "Payment method",
    "Billing history",
    "Subscription",
  ]);
  expect(host.textContent).toContain("€85.00");
  expect(host.textContent).toContain("35%");
  expect(host.textContent).toContain("Includes €15.00 tax");
  expect(host.querySelectorAll("tbody tr")).toHaveLength(2);
  for (const [label, url] of [
    ["Change plan", BILLING_LINKS.changePlan],
    ["Update card", BILLING_LINKS.paymentMethod],
    ["Manage billing", BILLING_LINKS.manage],
    ["Cancel subscription", BILLING_LINKS.cancel],
    // The account page's deep links, never Stripe's expiring stored links.
    ["View", "https://billing.example.test/?invoice=preview-0&kind=hosted"],
    ["PDF", "https://billing.example.test/?invoice=preview-0&kind=pdf"],
  ]) {
    await click(label!);
    expect(opened.at(-1)).toBe(url);
  }
  expect(opened).toHaveLength(6);
  await click("Refresh billing");
  expect(reads).toBe(1);
  expect(host.textContent).not.toContain("520,000");
});
for (const example of BILLING_EXAMPLES)
  test(`${example} renders without requests or sample fallback`, async () => {
    fixture = makeBillingFixture(example);
    await render();
    expect(host.querySelector("h1")!.textContent).toBe("Billing");
    expect(host.textContent).not.toMatch(/NaN|Invalid Date|undefined/);
    if (["loading", "missing", "self-hosted"].includes(example)) {
      expect(host.querySelector("table")).toBeNull();
      expect(host.textContent).not.toContain("€85.00");
    }
  });
test("fixture/live mixing and preview without a fixture fail closed without requests", async () => {
  await render({ mode: "live" });
  expect(host.textContent).toContain("unavailable in this view");
  await React.act(async () => root.render(<Workspace shell={shell()} />));
  expect(host.textContent).toContain("unavailable in this view");
  expect(host.querySelector("table")).toBeNull();
});
test("restricted accounts never imply a reset restores service; missing session usage is never zero", async () => {
  fixture = makeBillingFixture("restricted");
  await render();
  expect(host.textContent).toContain("account is suspended");
  expect(host.textContent).toContain("support@example.test");
  expect(host.querySelectorAll('[role="meter"]')).toHaveLength(0);
  expect(host.textContent).not.toContain("Resets");
  fixture = makeBillingFixture("degraded");
  await render();
  expect(host.textContent).toContain("Showing the last available details");
  expect(host.textContent).toContain("unavailable");
  expect(host.querySelectorAll('[role="meter"]')).toHaveLength(1);
  expect(host.textContent).not.toContain("0%");
});
test("the session meter names the window length the meter carries, else Current window", async () => {
  const labels = () =>
    [...host.querySelectorAll(".brief-billing-meter > div:first-child > span")].map(
      (n) => n.textContent,
    );
  fixture.budget.meter!.sessionHours = 8;
  await render();
  expect(labels()).toEqual(["8-hour window", "This week"]);
  for (const bad of [undefined, null, 0, 25, 2.5]) {
    fixture.budget.meter!.sessionHours = bad as number;
    await render();
    expect(labels()).toEqual(["Current window", "This week"]);
  }
});
test("history expansion and focused control survive every shell combination", async () => {
  fixture = makeBillingFixture("long-history");
  await render();
  expect(host.querySelectorAll("tbody tr")).toHaveLength(12);
  await click("Show all 18 payments");
  const node = button("Show recent payments");
  node.focus();
  for (const theme of ["light", "dark"] as const)
    for (const sidebar of ["expanded", "rail"] as const)
      for (const chatOpen of [false, true]) {
        await render({ theme, sidebar, chatOpen });
        expect(host.querySelectorAll("tbody tr")).toHaveLength(18);
        expect(button("Show recent payments")).toBe(node);
        expect(document.activeElement).toBe(node);
      }
  await click("Show recent payments");
  expect(host.querySelectorAll("tbody tr")).toHaveLength(12);
});
test("blocked and throwing external openers show recovery, without claiming cancellation", async () => {
  fixture.open = () => false;
  await render();
  await click("Cancel subscription");
  expect(host.textContent).toContain("Allow pop-ups and try the action again");
  expect(host.textContent).not.toContain("subscription is canceled");
  fixture.open = () => {
    throw Error("blocked");
  };
  await render();
  await click("Cancel subscription");
  expect(host.textContent).toContain("Allow pop-ups");
  fixture.open = () => true;
  await render();
  await click("Cancel subscription");
  expect(host.textContent).not.toContain("Allow pop-ups");
});
test("malformed summaries and unsafe receipt links are unavailable", async () => {
  fixture.billing.summary = { plans: [] } as any;
  await render();
  expect(host.textContent).toContain("Billing is unavailable");
  expect(host.querySelector("table")).toBeNull();
  fixture = makeBillingFixture();
  fixture.billing.summary!.payments[0]!.invoiceLinks = {
    hosted: "javascript:alert(1)",
    pdf: "https://billing.example.test/?invoice=preview-0&kind=pdf",
  };
  fixture.billing.links!.cancel = "javascript:alert(1)";
  await render();
  expect(host.querySelector("tbody tr")!.textContent).toContain("Unavailable");
  expect(host.textContent).not.toContain("Cancel subscription");
});
test("Invoice and PDF show for every invoice the daemon linked, stored Stripe links or not, and never for a refund", async () => {
  fixture = makeBillingFixture("mixed-currency", (url) => {
    opened.push(url);
    return true;
  });
  const [first, , refund] = fixture.billing.summary!.payments;
  // Stripe's stored links are gone (expired, or never sent): the deep links still open.
  first!.invoiceUrl = null;
  first!.invoicePdfUrl = null;
  // The refund row carries links too: it still gets no buttons.
  expect(refund!.invoiceLinks).toBeTruthy();
  await render();
  const rows = [...host.querySelectorAll("tbody tr")];
  expect(rows).toHaveLength(3);
  expect(rows[0]!.querySelectorAll("button")).toHaveLength(2);
  expect(rows[2]!.textContent).toContain("Refund");
  expect(rows[2]!.querySelectorAll("button")).toHaveLength(0);
  expect(rows[2]!.textContent).toContain("Unavailable");
  await React.act(async () => rows[0]!.querySelectorAll("button")[0]!.click());
  expect(opened).toEqual([first!.invoiceLinks!.hosted]);
  // An older daemon sends no deep links: no buttons, not the stored ones.
  for (const p of fixture.billing.summary!.payments) delete p.invoiceLinks;
  first!.invoiceUrl = "https://billing.example.test/invoice/0";
  await render();
  expect(host.querySelectorAll("tbody button")).toHaveLength(0);
});
test("live room shares the canonical billing store, reads only GET and refreshes on return; desktop handoff is accepted", async () => {
  const requests: string[] = [];
  let failure = false;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(init?.method ?? "GET").toBe("GET");
    const url = String(input);
    requests.push(url);
    if (failure) return new Response("Unavailable", { status: 502 });
    return Response.json(
      url.startsWith("/api/billing")
        ? {
            ok: true,
            summary: fixture.billing.summary,
            links: fixture.billing.links,
          }
        : { ok: true, meter: fixture.budget.meter },
    );
  }) as typeof fetch;
  function SharedConsumer() {
    const value = useBilling({ refreshOnMount: false });
    return (
      <output>
        {value.stale ? "Shared stale bill" : value.summary?.plans[0]?.name}
      </output>
    );
  }
  await React.act(async () =>
    root.render(
      <>
        <SharedConsumer />
        <Workspace shell={shell({ mode: "live" })} />
      </>,
    ),
  );
  expect(requests.filter((url) => url.startsWith("/api/billing"))).toHaveLength(
    1,
  );
  expect(requests.filter((url) => url === "/api/llm/budget")).toHaveLength(1);
  expect(host.textContent).toContain("€85.00");
  expect(host.textContent).not.toContain("Illustrative data");
  const external: string[] = [];
  window.open = ((url: string) => {
    external.push(url);
    return null;
  }) as typeof window.open;
  await click("Cancel subscription");
  expect(host.textContent).toContain("Allow pop-ups");
  window.__jarvisOpensExternally = true;
  await click("Cancel subscription");
  expect(host.textContent).not.toContain("Allow pop-ups");
  expect(external).toEqual([BILLING_LINKS.cancel, BILLING_LINKS.cancel]);
  failure = true;
  await click("Refresh billing");
  expect(host.textContent).toContain("Shared stale bill");
  expect(host.textContent).toContain("Showing the last available details");
  expect(host.textContent).toContain("€85.00");
  failure = false;
  await React.act(async () => window.dispatchEvent(new Event("focus")));
  expect(requests.at(-1)).toBe("/api/billing?fresh=1");
  expect(host.textContent).not.toContain("Showing the last available details");
  expect(
    requests.every(
      (url) => url.startsWith("/api/billing") || url === "/api/llm/budget",
    ),
  ).toBe(true);
});

test("a new payment does not remount the focused invoice action", async () => {
  await render();
  const pdf = button("PDF");
  pdf.focus();
  fixture.billing.summary!.payments.unshift({
    ...fixture.billing.summary!.payments[0]!,
    id: "new-payment",
    invoiceNumber: "NEW",
    paidAt: "2026-10-14T12:00:00Z",
  });
  await render();
  expect(document.activeElement).toBe(pdf);
  expect(pdf.getAttribute("aria-label")).toContain("PREVIEW-1");
  expect(host.querySelectorAll("tbody tr")).toHaveLength(3);
});

test("trial, grace and scheduled cancellation keep their distinct labels and canonical actions", async () => {
  fixture = makeBillingFixture("trial");
  await render();
  expect(host.textContent).toContain("Trial ends");
  expect(host.querySelector(".brief-billing-chip")!.textContent).toBe("Trial");
  expect(button("Cancel subscription")).toBeDefined();
  fixture = makeBillingFixture("grace");
  await render();
  expect(host.textContent).toContain("Past due");
  expect(host.textContent).toContain("stays online until");
  expect(button("Update card")).toBeDefined();
  fixture = makeBillingFixture("canceling");
  await render();
  expect(host.textContent).toContain("Canceling");
  expect(button("Resume subscription")).toBeDefined();
  expect(host.textContent).not.toContain("Cancel subscription");
});

test("a single plan retains every reported price interval and currency", async () => {
  const plan = fixture.billing.summary!.plans[0]!;
  plan.quantity = 2;
  plan.prices.push({ unitAmount: 85000, currency: "EUR", interval: "year" });
  await render();
  expect(
    host.querySelector(".brief-billing-plan-lines")!.textContent,
  ).toContain("€85.00 / mo · €850.00 / yr each");
  plan.prices[1] = { unitAmount: 1200, currency: "JPY", interval: "year" };
  await render({ chatOpen: true });
  expect(
    host.querySelector(".brief-billing-plan-lines")!.textContent,
  ).toContain("€85.00 / mo · ¥1,200 / yr each");
});

test("no-plan and ended subscriptions open the billing page while payment recovery keeps its portal", async () => {
  const subscription = fixture.billing.summary!.subscription!;
  fixture.billing.summary!.subscription = null;
  fixture.billing.summary!.plans = [];
  await render();
  await click("Open billing");
  expect(opened).toEqual([BILLING_LINKS.page]);
  fixture.billing.summary!.subscription = {
    ...subscription,
    status: "canceled",
  };
  await render();
  await click("Open billing");
  expect(opened.at(-1)).toBe(BILLING_LINKS.page);
  for (const [status, label] of [
    ["incomplete", "Complete payment"],
    ["past_due", "Open billing"],
  ]) {
    fixture.billing.summary!.subscription.status = status!;
    await render();
    await click(label!);
    expect(opened.at(-1)).toBe(BILLING_LINKS.manage);
  }
});

for (const status of ["active", "trialing"])
  test(`${status} retains a known upcoming amount without a charge date`, async () => {
    const summary = fixture.billing.summary!;
    summary.subscription!.status = status;
    summary.upcomingInvoice = {
      amountDueCents: 10370,
      currency: "EUR",
      date: null,
    };
    for (const periodEnd of [summary.subscription!.currentPeriodEnd, null]) {
      summary.subscription!.currentPeriodEnd = periodEnd;
      await render();
      const copy = host.querySelector(".brief-billing-plan")!.textContent!;
      expect(copy).toContain("Next charge €103.70");
      expect(copy).toContain("Charge date unavailable");
      expect(copy.match(/€103\.70/g)).toHaveLength(1);
    }
    summary.upcomingInvoice.date = "bad date";
    summary.upcomingInvoice.amountDueCents = 1200;
    summary.upcomingInvoice.currency = "JPY";
    await render();
    expect(host.querySelector(".brief-billing-plan")!.textContent).toContain(
      "Next charge ¥1,200",
    );
    expect(host.textContent).not.toContain("Invalid Date");
  });

test("a known charge date keeps the canonical next-charge copy without duplication", async () => {
  const date = "2026-11-01T12:00:00Z";
  fixture.billing.summary!.upcomingInvoice = {
    amountDueCents: 10370,
    currency: "EUR",
    date,
  };
  await render();
  const copy = host.querySelector(".brief-billing-plan")!.textContent!;
  expect(copy).toContain(`Next charge €103.70 on ${formatDate(date)}`);
  expect(copy.match(/€103\.70/g)).toHaveLength(1);
  expect(copy).not.toContain("Charge date unavailable");
});

test("an undated preview cannot promise a charge for a non-renewing subscription", async () => {
  fixture.billing.summary!.upcomingInvoice = {
    amountDueCents: 10370,
    currency: "EUR",
    date: null,
  };
  for (const status of ["canceled", "past_due", "incomplete"]) {
    fixture.billing.summary!.subscription!.status = status;
    await render();
    expect(
      host.querySelector(".brief-billing-plan")!.textContent,
    ).not.toContain("Next charge");
  }
  fixture.billing.summary!.subscription!.status = "active";
  fixture.billing.summary!.subscription!.cancelAtPeriodEnd = true;
  await render();
  expect(host.querySelector(".brief-billing-plan")!.textContent).not.toContain(
    "Next charge",
  );
});

function buttonLabels() {
  return [...host.querySelectorAll<HTMLButtonElement>("button")].map((n) =>
    (
      n.querySelector(".brief-button__label")?.textContent ?? n.textContent
    )?.trim(),
  );
}
const STRIPE_ACTIONS = [
  "Change plan",
  "Update card",
  "Manage billing",
  "Cancel subscription",
  "Resume subscription",
  "Open billing",
];
function lifetimeFixture(
  example:
    | "lifetime"
    | "lifetime-ended"
    | "lifetime-addons"
    | "double-base"
    | "double-base-ending"
    | "double-base-past-due"
    | "stranded"
    | "org-seat"
    | "org-seat-held"
    | "org-seat-addons",
) {
  return makeBillingFixture(example, (url) => {
    opened.push(url);
    return true;
  });
}

test("an active lifetime plan reads as one: Lifetime, never renews, no price, AppSumo's change-plan page and no Stripe actions", async () => {
  fixture = lifetimeFixture("lifetime");
  // A renewal preview must not show for a plan that never renews.
  fixture.billing.summary!.upcomingInvoice = {
    amountDueCents: 10370,
    currency: "EUR",
    date: null,
  };
  await render();
  const plan = host.querySelector(".brief-billing-plan")!;
  expect(plan.querySelector(".brief-billing-chip")!.textContent).toBe(
    "Lifetime",
  );
  expect(plan.textContent).toContain(
    "Lifetime plan from AppSumo · never renews",
  );
  expect(plan.querySelector(".brief-billing-price")).toBeNull();
  expect(plan.textContent).not.toContain("€");
  expect(plan.textContent).not.toContain("Next charge");
  expect(plan.textContent).not.toContain("Renews");
  for (const label of STRIPE_ACTIONS)
    expect(buttonLabels()).not.toContain(label);
  expect(host.textContent).not.toContain("You also have a Stripe subscription");
  await click("Change plan on AppSumo");
  expect(opened).toEqual(["https://appsumo.example.test/account/products/"]);
});

test("a lifetime plan without an https change-plan page says where plan changes happen", async () => {
  for (const url of [null, "http://appsumo.example.test/x"]) {
    fixture = lifetimeFixture("lifetime");
    fixture.billing.summary!.lifetime!.changePlanUrl = url;
    await render();
    expect(buttonLabels()).not.toContain("Change plan on AppSumo");
    expect(host.textContent).toContain(
      "Plan changes happen in your AppSumo account.",
    );
  }
});

test("an ended lifetime plan says so and offers only the account page, no Stripe action", async () => {
  fixture = lifetimeFixture("lifetime-ended");
  await render();
  const plan = host.querySelector(".brief-billing-plan")!;
  expect(plan.querySelector(".brief-billing-chip")!.textContent).toBe("Ended");
  expect(plan.textContent).toContain("Lifetime plan ended");
  expect(plan.textContent).not.toContain("AppSumo account");
  expect(buttonLabels()).not.toContain("Change plan on AppSumo");
  for (const label of STRIPE_ACTIONS.filter((l) => l !== "Open billing"))
    expect(buttonLabels()).not.toContain(label);
  // The account page, where the dashboard offers reactivation (owner, 15 Dec 2026).
  await click("Open billing");
  expect(opened).toEqual([BILLING_LINKS.page]);
});

test("a lifetime plan with a live Stripe subscription keeps the lifetime card and offers the Stripe portal", async () => {
  fixture = lifetimeFixture("lifetime");
  fixture.billing.summary!.stripeManageable = true;
  await render();
  const plan = host.querySelector(".brief-billing-plan")!;
  expect(plan.querySelector(".brief-billing-chip")!.textContent).toBe(
    "Lifetime",
  );
  expect(plan.textContent).toContain(
    "You also have a Stripe subscription. Cancel it there if you don't need it, so you aren't billed for both.",
  );
  await click("Manage Stripe subscription");
  expect(opened).toEqual([BILLING_LINKS.manage]);
  // The other Stripe actions come back; the plan's own Change plan and Cancel stay the lifetime card's.
  expect(buttonLabels()).toContain("Update card");
  expect(buttonLabels()).toContain("Manage billing");
  expect(buttonLabels()).not.toContain("Change plan");
  expect(buttonLabels()).not.toContain("Cancel subscription");
});

test("a Stripe plan from a control plane without the lifetime fields keeps every Stripe action", async () => {
  delete fixture.billing.summary!.lifetime;
  delete fixture.billing.summary!.stripeManageable;
  await render();
  for (const label of [
    "Change plan",
    "Update card",
    "Manage billing",
    "Cancel subscription",
  ])
    expect(buttonLabels()).toContain(label);
  expect(host.querySelector(".brief-billing-chip")!.textContent).toBe(
    "Active",
  );
});

const ALSO_STRIPE =
  "You also have a Stripe subscription. Cancel it there if you don't need it, so you aren't billed for both.";
const coexistNotice = () =>
  host.querySelector<HTMLElement>(".brief-banner");

test("lifetime + Stripe add-ons only: the lifetime card, the add-ons and their next charge, Manage Stripe subscription, with no warning", async () => {
  fixture = lifetimeFixture("lifetime-addons");
  await render();
  const plan = host.querySelector(".brief-billing-plan")!;
  expect(plan.querySelector(".brief-billing-chip")!.textContent).toBe(
    "Lifetime",
  );
  expect(plan.textContent).toContain(
    "Lifetime plan from AppSumo · never renews",
  );
  expect(plan.textContent).toContain(
    `Plus add-ons billed through Stripe · next charge €15.00 on ${formatDate("2026-11-01T12:00:00Z")}`,
  );
  expect(plan.textContent).not.toContain("monthly");
  expect(host.textContent).not.toContain("You also have a Stripe subscription");
  expect(coexistNotice()).toBeNull();
  await click("Manage Stripe subscription");
  expect(opened).toEqual([BILLING_LINKS.manage]);
  // Stripe bills the add-ons, so its card and portal stay reachable.
  expect(buttonLabels()).toContain("Update card");
  expect(buttonLabels()).toContain("Manage billing");
  expect(buttonLabels()).not.toContain("Cancel subscription");
});

test("lifetime + Stripe add-ons: a card expiring before the add-ons renew is flagged", async () => {
  fixture = lifetimeFixture("lifetime-addons");
  fixture.billing.summary!.paymentMethods = [
    { brand: "visa", last4: "4242", expMonth: 10, expYear: 2026, isDefault: true },
  ];
  await render();
  expect(host.textContent).toContain("Expires before the next charge");
});

test("a Stripe base renewing beside a lifetime plan on hold: amber notice, the held plan in sight, the Stripe card as it was", async () => {
  fixture = lifetimeFixture("double-base");
  await render();
  const notice = coexistNotice()!;
  expect(notice.dataset.tone).toBe("wait");
  expect(notice.getAttribute("role")).toBe("status");
  expect(notice.textContent).toContain(
    "You're paying for Preview plan, so your lifetime Tier 2 plan is on hold. To use the lifetime plan instead, stop the renewal of Preview plan; the lifetime plan takes over when the current period ends.",
  );
  expect(notice.textContent).toContain(
    "Stopping it also ends the add-ons on the same Stripe subscription (Extra tokens).",
  );
  expect(notice.querySelector("strong")!.textContent).toBe("Preview plan");
  const plan = host.querySelector(".brief-billing-plan")!;
  expect(plan.querySelector(".brief-billing-held")!.textContent).toBe(
    "Lifetime Tier 2 plan from AppSumo: on hold.",
  );
  expect(plan.querySelector(".brief-billing-chip")!.textContent).toBe("Active");
  expect(host.textContent).not.toContain("You also have a Stripe subscription");
  expect(buttonLabels()).not.toContain("Manage Stripe subscription");
  for (const label of ["Change plan", "Update card", "Manage billing", "Cancel subscription"])
    expect(buttonLabels()).toContain(label);
  await click("Manage renewal");
  expect(opened).toEqual([BILLING_LINKS.page]);
});

test("a Stripe base set to end beside a lifetime plan on hold: a neutral notice, no action, and a card that agrees", async () => {
  fixture = lifetimeFixture("double-base-ending");
  await render();
  const notice = coexistNotice()!;
  expect(notice.dataset.tone).toBeUndefined();
  const on = formatDate("2026-11-01T12:00:00Z");
  expect(notice.textContent).toBe(
    `Your lifetime Tier 2 plan takes over on ${on}. The add-ons on the same Stripe subscription (Extra tokens) end then too.`,
  );
  expect(notice.querySelector("button")).toBeNull();
  const plan = host.querySelector(".brief-billing-plan")!;
  expect(plan.querySelector(".brief-billing-held")).not.toBeNull();
  // Deliberately changed: the card no longer promises "you keep everything until then".
  expect(plan.textContent).toContain(`Ends ${on} · your lifetime plan takes over then`);
  expect(plan.textContent).not.toContain("you keep everything");
  // Resuming the Stripe plan stays possible.
  expect(buttonLabels()).toContain("Resume subscription");
});

test("a past_due Stripe base beside a lifetime plan on hold: amber, a failed payment, Update card and the billing page, and nothing says Pillow stops", async () => {
  fixture = lifetimeFixture("double-base-past-due");
  await render();
  const notice = coexistNotice()!;
  expect(notice.dataset.tone).toBe("wait");
  expect(notice.textContent).toContain("A payment for Preview plan failed.");
  expect(notice.textContent).toContain(
    `takes over when the grace period ends on ${formatDate("2026-10-20T12:00:00Z")}`,
  );
  expect(notice.textContent).not.toContain("takes over on");
  expect(host.textContent).not.toContain("keep Pillow running");
  expect(host.textContent).not.toContain("stays online");
  expect(host.querySelector(".brief-billing-plan")!.textContent).toContain(
    "Payment failed · your lifetime plan takes over if it stays unpaid after",
  );
  const labels = [...notice.querySelectorAll("button")].map((b) =>
    (b.querySelector(".brief-button__label")?.textContent ?? b.textContent)?.trim(),
  );
  expect(labels).toEqual(["Update card", "Manage renewal"]);
  for (const b of notice.querySelectorAll("button")) await React.act(async () => b.click());
  expect(opened).toEqual([BILLING_LINKS.paymentMethod, BILLING_LINKS.page]);
});

test("stranded add-ons: a red notice that opens the billing page to add a hosting plan", async () => {
  fixture = lifetimeFixture("stranded");
  await render();
  const notice = coexistNotice()!;
  expect(notice.dataset.tone).toBe("bad");
  expect(notice.textContent).toContain("Your add-ons need a hosting plan.");
  await click("Add a hosting plan");
  expect(opened).toEqual([BILLING_LINKS.page]);
  expect(host.querySelector(".brief-billing-held")).toBeNull();
});

test("a Stripe subscription Stripe still retries beside a lifetime plan (no base, no add-ons): a warning and its portal", async () => {
  fixture = lifetimeFixture("lifetime-addons");
  fixture.billing.summary!.coexistence!.stripeAddOns = false;
  fixture.billing.summary!.upcomingInvoice = null;
  await render();
  expect(host.querySelector(".brief-billing-plan")!.textContent).toContain(
    "Stripe is still trying to charge you for a subscription. Cancel it if you don't need it.",
  );
  expect(host.textContent).not.toContain("Plus add-ons");
  await click("Manage Stripe subscription");
  expect(opened).toEqual([BILLING_LINKS.manage]);
});

test("an older control plane without stripeBase or coexistence keeps today's behaviour", async () => {
  // A double base read through an older control plane: a plain Stripe plan.
  fixture = lifetimeFixture("double-base");
  delete fixture.billing.summary!.stripeBase;
  delete fixture.billing.summary!.coexistence;
  await render();
  expect(coexistNotice()).toBeNull();
  expect(host.querySelector(".brief-billing-held")).toBeNull();
  expect(host.querySelector(".brief-billing-chip")!.textContent).toBe("Active");
  // A lifetime plan with any live Stripe subscription keeps the warning line.
  fixture = lifetimeFixture("lifetime-addons");
  delete fixture.billing.summary!.stripeBase;
  delete fixture.billing.summary!.coexistence;
  await render();
  expect(host.querySelector(".brief-billing-plan")!.textContent).toContain(
    ALSO_STRIPE,
  );
  expect(host.textContent).not.toContain("Plus add-ons");
  expect(host.textContent).not.toContain("Expires before the next charge");
  expect(buttonLabels()).toContain("Manage Stripe subscription");
});

test("a seat in use: Team seat, Seat from the org, no price, no renewal, no card prompt and no Stripe action", async () => {
  fixture = lifetimeFixture("org-seat");
  await render();
  const plan = host.querySelector(".brief-billing-plan")!;
  expect(plan.querySelector("h3")!.textContent).toBe("Team");
  expect(plan.querySelector(".brief-billing-chip")!.textContent).toBe("Team seat");
  expect(plan.textContent).toContain("Seat from Northwind · paid by your organization");
  expect(plan.textContent).toContain("Plan changes are made by your team's admin.");
  expect(plan.querySelector(".brief-billing-price")).toBeNull();
  expect(plan.textContent).not.toContain("Price unavailable");
  expect(plan.textContent).not.toContain("Renews");
  expect(plan.textContent).not.toContain("€");
  for (const label of [...STRIPE_ACTIONS, "Manage Stripe subscription"])
    expect(buttonLabels()).not.toContain(label);
  expect(coexistNotice()).toBeNull();
});

test("a seat with a personal Stripe plan on hold: amber, still paying, Stop renewal opens the billing page, and its portal", async () => {
  fixture = lifetimeFixture("org-seat-held");
  await render();
  const notice = coexistNotice()!;
  expect(notice.dataset.tone).toBe("wait");
  expect(notice.querySelector("strong")!.textContent).toBe(
    "Northwind covers your Pillow now; you're still paying for Preview plan.",
  );
  expect(notice.textContent).toContain(
    `Preview plan is on hold and gives you nothing while it renews (next on ${formatDate("2026-11-01T12:00:00Z")}). Stop its renewal and nothing more is charged.`,
  );
  const plan = host.querySelector(".brief-billing-plan")!;
  expect(plan.querySelector(".brief-billing-chip")!.textContent).toBe("Team seat");
  expect(plan.textContent).toContain("Seat from Northwind · paid by your organization");
  expect(plan.textContent).toContain(
    "Your own Pillow plan at Stripe is on hold while the seat covers you.",
  );
  expect(plan.textContent).not.toContain("Next charge");
  for (const label of ["Change plan", "Cancel subscription", "Resume subscription"])
    expect(buttonLabels()).not.toContain(label);
  await click("Stop renewal");
  await click("Manage Stripe subscription");
  expect(opened).toEqual([BILLING_LINKS.page, BILLING_LINKS.manage]);
  // The held plan is the person's own: its card and portal stay reachable.
  expect(buttonLabels()).toContain("Update card");
  expect(buttonLabels()).toContain("Manage billing");
});

test("a seat with Stripe add-ons: the seat card, the add-ons line and Manage Stripe subscription, with no warning", async () => {
  fixture = lifetimeFixture("org-seat-addons");
  await render();
  expect(coexistNotice()).toBeNull();
  const plan = host.querySelector(".brief-billing-plan")!;
  expect(plan.querySelector(".brief-billing-chip")!.textContent).toBe("Team seat");
  expect(plan.textContent).toContain("Your add-ons are billed to you through Stripe.");
  await click("Manage Stripe subscription");
  expect(opened).toEqual([BILLING_LINKS.manage]);
  expect(buttonLabels()).toContain("Update card");
  expect(buttonLabels()).not.toContain("Cancel subscription");
  expect(buttonLabels()).not.toContain("Change plan");
});

test("an older control plane without orgSeat: a seat reads as before, a plan with no price", async () => {
  fixture = lifetimeFixture("org-seat");
  delete fixture.billing.summary!.orgSeat;
  delete fixture.billing.summary!.coexistence;
  await render();
  expect(host.querySelector(".brief-billing-chip")!.textContent).toBe("Active");
  expect(host.textContent).not.toContain("Seat from");
  expect(buttonLabels()).toContain("Change plan");
});
