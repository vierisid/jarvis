import type {
  BillingSummary,
  BillingLinks,
} from "../../../v2/billing/billing-view";
import type { BillingFixture } from "./BillingWorkspace";

/** Synthetic preview values only; never a live fallback. */
export const BILLING_EXAMPLES = [
  "active",
  "trial",
  "grace",
  "past-due",
  "canceling",
  "incomplete",
  "restricted",
  "blocked",
  "no-plan",
  "self-hosted",
  "loading",
  "missing",
  "degraded",
  "old-response",
  "mixed-currency",
  "multiple-prices",
  "undated-charge",
  "long-history",
  "lifetime",
  "lifetime-ended",
  "lifetime-addons",
  "double-base",
  "double-base-ending",
  "double-base-past-due",
  "stranded",
  "org-seat",
  "org-seat-held",
  "org-seat-addons",
] as const;
export type BillingExample = (typeof BILLING_EXAMPLES)[number];
export const BILLING_NOW = Date.parse("2026-10-13T12:00:00Z");
export const BILLING_LINKS: BillingLinks = {
  page: "https://billing.example.test/",
  manage: "https://billing.example.test/?action=manage",
  paymentMethod: "https://billing.example.test/?action=payment-method",
  changePlan: "https://billing.example.test/?action=change-plan",
  cancel: "https://billing.example.test/?action=cancel",
};
export function makeBillingFixture(
  example: BillingExample = "active",
  open: (url: string) => boolean = () => true,
  refresh = () => {},
): BillingFixture {
  const summary: BillingSummary = {
    account: { email: "alex.morgan@northwind.example" },
    subscription: {
      status: "active",
      currentPeriodStart: "2026-10-01T12:00:00Z",
      currentPeriodEnd: "2026-11-01T12:00:00Z",
      startedAt: "2026-09-01T12:00:00Z",
      cancelAtPeriodEnd: false,
      cancelAt: null,
      graceUntil: null,
    },
    plans: [
      {
        key: "preview",
        name: "Preview plan",
        quantity: 1,
        prices: [{ unitAmount: 8500, currency: "EUR", interval: "month" }],
      },
    ],
    upcomingInvoice: null,
    paymentMethods: [
      {
        brand: "visa",
        last4: "4242",
        expMonth: 8,
        expYear: 2028,
        isDefault: true,
      },
    ],
    payments: [0, 1].map((i) => ({
      id: `preview-${i}`,
      amountCents: 7000,
      taxCents: 1500,
      currency: "EUR",
      paidAt: `2026-${String(10 - i).padStart(2, "0")}-01T12:00:00Z`,
      invoiceNumber: `PREVIEW-${i + 1}`,
      invoiceUrl: `https://billing.example.test/invoice/${i}`,
      invoicePdfUrl: `https://billing.example.test/invoice/${i}.pdf`,
      invoiceLinks: {
        hosted: `https://billing.example.test/?invoice=preview-${i}&kind=hosted`,
        pdf: `https://billing.example.test/?invoice=preview-${i}&kind=pdf`,
      },
    })),
  };
  const fixture: BillingFixture = {
    source: "fixture",
    now: BILLING_NOW,
    open,
    refresh,
    billing: {
      state: "ready",
      summary,
      links: { ...BILLING_LINKS },
      stale: false,
      readAt: BILLING_NOW,
    },
    budget: {
      state: "hosted",
      readAt: BILLING_NOW,
      meter: {
        entitled: true,
        blocked: false,
        sessionPct: 35,
        weekPct: 62,
        sessionResetsAt: "2026-10-13T16:00:00Z",
        weekResetsAt: "2026-10-19T00:00:00Z",
        restricted: null,
      },
    },
  };
  switch (example) {
    case "trial":
      summary.subscription!.status = "trialing";
      break;
    case "grace":
      summary.subscription!.status = "past_due";
      summary.subscription!.graceUntil = "2026-10-20T12:00:00Z";
      break;
    case "past-due":
      summary.subscription!.status = "unpaid";
      summary.subscription!.graceUntil = "2026-10-10T12:00:00Z";
      break;
    case "canceling":
      summary.subscription!.cancelAtPeriodEnd = true;
      break;
    case "incomplete":
      summary.subscription!.status = "incomplete";
      break;
    case "restricted":
      fixture.budget.meter!.restricted = {
        reason: "account_suspended",
        contact: "support@example.test",
      };
      fixture.budget.meter!.entitled = false;
      break;
    case "blocked":
      fixture.budget.meter!.blocked = true;
      break;
    case "no-plan":
      summary.plans = [];
      summary.subscription = null;
      summary.payments = [];
      summary.paymentMethods = [];
      fixture.budget.meter!.entitled = false;
      break;
    case "self-hosted":
      fixture.billing = {
        state: "self",
        summary: null,
        links: null,
        readAt: BILLING_NOW,
        stale: false,
      };
      fixture.budget = { state: "self", meter: null, readAt: BILLING_NOW };
      break;
    case "loading":
      fixture.billing = {
        state: "unknown",
        summary: null,
        links: null,
        readAt: 0,
        stale: false,
      };
      break;
    case "missing":
      fixture.billing.state = "unavailable";
      fixture.billing.summary = null;
      break;
    case "degraded":
      fixture.billing.stale = true;
      fixture.budget.meter!.sessionPct = null;
      break;
    case "old-response":
      delete (summary as Partial<BillingSummary>).paymentMethods;
      delete (summary as Partial<BillingSummary>).upcomingInvoice;
      fixture.budget.meter = null;
      break;
    case "mixed-currency":
      summary.plans.push({
        key: "addon",
        name: "Additional workspace",
        quantity: 2,
        prices: [{ unitAmount: 1200, currency: "JPY", interval: "year" }],
      });
      summary.payments.push({
        ...summary.payments[0]!,
        id: "refund",
        amountCents: -1200,
        taxCents: 0,
        currency: "JPY",
        invoiceNumber: null,
      });
      break;
    case "long-history":
      summary.account.email =
        "averylongworkspaceowneraddressforlayouttesting@example.test";
      summary.plans[0]!.name =
        "A longer workspace plan name with multiple words and averylongunbrokenidentifierforlayouttesting";
      summary.payments = Array.from({ length: 18 }, (_, i) => ({
        ...summary.payments[i % 2]!,
        id: `history-${i}`,
        invoiceNumber: `PREVIEW-LONG-INVOICE-IDENTIFIER-${i}`,
      }));
      break;
    case "multiple-prices":
      summary.plans[0]!.prices.push({
        unitAmount: 85000,
        currency: "EUR",
        interval: "year",
      });
      break;
    case "lifetime":
    case "lifetime-ended": {
      // An AppSumo lifetime plan: no period, no renewal, nothing at Stripe.
      const active = example === "lifetime";
      summary.subscription = {
        ...summary.subscription!,
        status: active ? "active" : "canceled",
        currentPeriodStart: null,
        currentPeriodEnd: null,
      };
      summary.lifetime = active
        ? { active, tier: 2, changePlanUrl: "https://appsumo.example.test/account/products/" }
        : { active, tier: null, changePlanUrl: null };
      summary.stripeManageable = false;
      summary.paymentMethods = [];
      break;
    }
    case "lifetime-addons":
      // A lifetime plan in use with Stripe add-ons stacked on it: no warning.
      summary.subscription = {
        ...summary.subscription!,
        currentPeriodStart: null,
        currentPeriodEnd: null,
      };
      summary.lifetime = {
        active: true,
        tier: 2,
        changePlanUrl: "https://appsumo.example.test/account/products/",
      };
      summary.stripeManageable = true;
      summary.stripeBase = false;
      // The add-ons' own renewal: the only thing this account is charged.
      summary.upcomingInvoice = {
        amountDueCents: 1500,
        currency: "EUR",
        date: "2026-11-01T12:00:00Z",
      };
      summary.coexistence = {
        base: "lifetime",
        lifetime: { tier: 2, state: "in_use" },
        stripeBaseRenewal: null,
        stripeAddOns: true,
        stranded: false,
      };
      break;
    case "double-base":
    case "double-base-ending":
    case "double-base-past-due": {
      // A Stripe base in use, the lifetime plan on hold: `lifetime` describes
      // the plan in use, so it is null.
      const ending = example === "double-base-ending";
      const pastDue = example === "double-base-past-due";
      if (ending) summary.subscription!.cancelAtPeriodEnd = true;
      if (pastDue) {
        summary.subscription!.status = "past_due";
        summary.subscription!.graceUntil = "2026-10-20T12:00:00Z";
      }
      summary.lifetime = null;
      summary.stripeManageable = true;
      summary.stripeBase = true;
      summary.coexistence = {
        base: "stripe",
        lifetime: { tier: 2, state: "on_hold" },
        stripeBaseRenewal: {
          status: pastDue ? "past_due" : "active",
          renews: !ending && !pastDue,
          cancelAtPeriodEnd: ending,
          cancelAt: null,
          currentPeriodEnd: summary.subscription!.currentPeriodEnd,
          endsAt: ending ? summary.subscription!.currentPeriodEnd : null,
          base: summary.plans[0]!,
          addOns: [{ key: "tokens", name: "Extra tokens" }],
          addOnsAlsoEnd: true,
        },
        stripeAddOns: true,
        stranded: false,
      };
      break;
    }
    case "stranded":
      // Stripe add-ons with no base left (the lifetime plan ended).
      summary.plans = [
        {
          key: "tokens",
          name: "Extra tokens",
          quantity: 1,
          prices: [{ unitAmount: 1500, currency: "EUR", interval: "month" }],
        },
      ];
      summary.lifetime = null;
      summary.stripeManageable = true;
      summary.stripeBase = false;
      summary.coexistence = {
        base: "none",
        lifetime: null,
        stripeBaseRenewal: null,
        stripeAddOns: true,
        stranded: true,
      };
      break;
    case "org-seat":
    case "org-seat-held":
    case "org-seat-addons": {
      // An organization seat in use: the organization pays, so the plan comes
      // with no prices and `subscription` describes the seat.
      const held = example === "org-seat-held";
      const addOns = example === "org-seat-addons";
      summary.plans = [{ key: "team", name: "Team", quantity: 1, prices: [] }];
      summary.orgSeat = { orgName: "Northwind" };
      summary.lifetime = null;
      summary.stripeManageable = held || addOns;
      summary.stripeBase = held;
      // The person's own Stripe subscription renews: the on-hold plan, or the add-ons.
      summary.upcomingInvoice =
        held || addOns
          ? {
              amountDueCents: held ? 8500 : 1500,
              currency: "EUR",
              date: "2026-11-01T12:00:00Z",
            }
          : null;
      if (!held && !addOns) {
        summary.paymentMethods = [];
        summary.payments = [];
      }
      summary.coexistence = {
        base: "org",
        lifetime: null,
        orgSeat: { orgName: "Northwind", planName: "Team" },
        stripeBaseRenewal: held
          ? {
              onHold: true,
              status: "active",
              renews: true,
              cancelAtPeriodEnd: false,
              cancelAt: null,
              currentPeriodEnd: "2026-11-01T12:00:00Z",
              endsAt: null,
              base: {
                key: "preview",
                name: "Preview plan",
                quantity: 1,
                prices: [{ unitAmount: 8500, currency: "EUR", interval: "month" }],
              },
              addOns: [],
              addOnsAlsoEnd: false,
            }
          : null,
        stripeAddOns: addOns,
        stranded: false,
      };
      break;
    }
    case "undated-charge":
      summary.subscription!.currentPeriodEnd = null;
      summary.upcomingInvoice = {
        amountDueCents: 10370,
        currency: "EUR",
        date: null,
      };
      break;
  }
  return fixture;
}
