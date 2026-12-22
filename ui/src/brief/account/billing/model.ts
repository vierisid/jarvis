import type {
  BillingCoexistence,
  BillingSummary,
} from "../../../v2/billing/billing-view";
import type { HostedMeter } from "../../../v2/rooms/usage/hosted-budget";
import { UNNAMED_ORG } from "../../../../../src/daemon/org-seat-name.ts";

const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const finite = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const text = (v: unknown): v is string => typeof v === "string";
const date = (v: unknown): string | null =>
  text(v) && Number.isFinite(Date.parse(v)) ? v : null;
const currency = (v: unknown): v is string => text(v) && /^[a-z]{3}$/i.test(v);

/** Validate at the presentation boundary too: the shared hook accepts old daemon responses. */
export function readableSummary(value: unknown): BillingSummary | null {
  if (
    !record(value) ||
    !Array.isArray(value.plans) ||
    !Array.isArray(value.payments)
  )
    return null;
  const plans: BillingSummary["plans"] = [];
  for (const p of value.plans) {
    if (
      !record(p) ||
      !text(p.name) ||
      !Array.isArray(p.prices) ||
      !finite(p.quantity) ||
      p.quantity < 1
    )
      return null;
    const prices: BillingSummary["plans"][number]["prices"] = [];
    for (const price of p.prices) {
      if (
        !record(price) ||
        !finite(price.unitAmount) ||
        !currency(price.currency) ||
        !text(price.interval) ||
        !price.interval
      )
        return null;
      prices.push({
        unitAmount: price.unitAmount,
        currency: price.currency.toUpperCase(),
        interval: price.interval,
      });
    }
    plans.push({
      key: text(p.key) ? p.key : "",
      name: p.name,
      quantity: p.quantity,
      prices,
    });
  }
  const payments: BillingSummary["payments"] = [];
  for (const p of value.payments) {
    if (
      !record(p) ||
      !finite(p.amountCents) ||
      !finite(p.taxCents ?? 0) ||
      !currency(p.currency) ||
      !date(p.paidAt)
    )
      return null;
    if (!Number.isFinite(p.amountCents + Number(p.taxCents ?? 0))) return null;
    payments.push({
      id: text(p.id) ? p.id : "",
      amountCents: p.amountCents,
      taxCents: Number(p.taxCents ?? 0),
      currency: p.currency,
      paidAt: p.paidAt as string,
      invoiceNumber: text(p.invoiceNumber) ? p.invoiceNumber : null,
      invoiceUrl: externalUrl(p.invoiceUrl, true),
      invoicePdfUrl: externalUrl(p.invoicePdfUrl, true),
      // The deep links on the account page, the same rule as the other links
      // from `links`; both or neither.
      invoiceLinks:
        record(p.invoiceLinks) &&
        externalUrl(p.invoiceLinks.hosted) &&
        externalUrl(p.invoiceLinks.pdf)
          ? {
              hosted: p.invoiceLinks.hosted as string,
              pdf: p.invoiceLinks.pdf as string,
            }
          : null,
    });
  }
  let subscription: BillingSummary["subscription"] = null;
  const sub = value.subscription;
  if (sub != null) {
    if (!record(sub) || !text(sub.status)) return null;
    subscription = {
      status: sub.status,
      currentPeriodStart: date(sub.currentPeriodStart),
      currentPeriodEnd: date(sub.currentPeriodEnd),
      startedAt: date(sub.startedAt),
      cancelAt: date(sub.cancelAt),
      graceUntil: date(sub.graceUntil),
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd === true,
    };
  }
  let paymentMethods: BillingSummary["paymentMethods"] = null;
  if (Array.isArray(value.paymentMethods)) {
    paymentMethods = [];
    for (const m of value.paymentMethods) {
      if (!record(m) || !text(m.brand)) {
        paymentMethods = null;
        break;
      }
      paymentMethods.push({
        brand: m.brand,
        last4: text(m.last4) ? m.last4 : "",
        expMonth:
          finite(m.expMonth) &&
          Number.isInteger(m.expMonth) &&
          m.expMonth >= 1 &&
          m.expMonth <= 12
            ? m.expMonth
            : null,
        expYear:
          finite(m.expYear) && Number.isInteger(m.expYear) && m.expYear > 0
            ? m.expYear
            : null,
        isDefault: m.isDefault === true,
      });
    }
  }
  // Additive fields (2026-12-15); absent from an older daemon or control plane.
  // A malformed lifetime reads as none, the same as the daemon's parser.
  const life = value.lifetime;
  const lifetime: BillingSummary["lifetime"] =
    record(life) && typeof life.active === "boolean"
      ? life.active
        ? {
            active: true,
            tier:
              finite(life.tier) && Number.isInteger(life.tier)
                ? life.tier
                : null,
            changePlanUrl: externalUrl(life.changePlanUrl, true),
          }
        : { active: false, tier: null, changePlanUrl: null }
      : null;
  const next = value.upcomingInvoice;
  const upcomingInvoice =
    record(next) && finite(next.amountDueCents) && currency(next.currency)
      ? {
          amountDueCents: next.amountDueCents,
          currency: next.currency,
          date: date(next.date),
        }
      : null;
  return {
    account: {
      email:
        record(value.account) && text(value.account.email)
          ? value.account.email
          : "",
    },
    plans,
    payments,
    subscription,
    lifetime,
    stripeManageable: value.stripeManageable === true,
    // Additive (2026-12-16). Not a boolean = a control plane that predates it,
    // which keeps the rule stripeManageable alone decided.
    stripeBase:
      typeof value.stripeBase === "boolean" ? value.stripeBase : null,
    coexistence: readableCoexistence(value.coexistence),
    // Additive (2026-12-21): an organization seat in use. A present seat with
    // an unreadable name is still a seat, never a plan billed to this account.
    orgSeat: record(value.orgSeat)
      ? { orgName: orgName(value.orgSeat.orgName) }
      : null,
    paymentMethods,
    upcomingInvoice,
  };
}

/** A blank or unreadable organization name reads as the control plane's own fallback. */
const orgName = (v: unknown): string =>
  text(v) && v.trim() ? v.trim() : UNNAMED_ORG;

/**
 * `coexistence` (2026-12-16), part by part like the daemon's parser: a
 * malformed part reads as absent and never costs the rest of the summary.
 */
function readableCoexistence(value: unknown): BillingCoexistence | null {
  if (!record(value)) return null;
  const life = value.lifetime;
  const r = value.stripeBaseRenewal;
  let stripeBaseRenewal: BillingCoexistence["stripeBaseRenewal"] = null;
  if (record(r) && typeof r.renews === "boolean") {
    const addOns = Array.isArray(r.addOns)
      ? r.addOns.flatMap((a) =>
          record(a) && text(a.name) && a.name.trim()
            ? [{ key: text(a.key) ? a.key : "", name: a.name }]
            : [],
        )
      : [];
    const b = r.base;
    const prices =
      record(b) && Array.isArray(b.prices)
        ? b.prices.flatMap((p) =>
            record(p) &&
            finite(p.unitAmount) &&
            currency(p.currency) &&
            text(p.interval) &&
            p.interval
              ? [
                  {
                    unitAmount: p.unitAmount,
                    currency: p.currency.toUpperCase(),
                    interval: p.interval,
                  },
                ]
              : [],
          )
        : [];
    stripeBaseRenewal = {
      onHold: r.onHold === true,
      status: text(r.status) ? r.status : "",
      renews: r.renews,
      cancelAtPeriodEnd: r.cancelAtPeriodEnd === true,
      cancelAt: date(r.cancelAt),
      currentPeriodEnd: date(r.currentPeriodEnd),
      endsAt: r.renews ? null : date(r.endsAt),
      base:
        record(b) && text(b.name) && b.name.trim()
          ? {
              key: text(b.key) ? b.key : "",
              name: b.name,
              quantity:
                finite(b.quantity) && b.quantity >= 1 ? b.quantity : 1,
              prices,
            }
          : null,
      addOns,
      addOnsAlsoEnd: r.addOnsAlsoEnd === true && addOns.length > 0,
    };
  }
  return {
    base:
      value.base === "org" ||
      value.base === "stripe" ||
      value.base === "lifetime" ||
      value.base === "none"
        ? value.base
        : null,
    lifetime:
      record(life) && (life.state === "in_use" || life.state === "on_hold")
        ? {
            tier:
              finite(life.tier) && Number.isInteger(life.tier)
                ? life.tier
                : null,
            state: life.state,
          }
        : null,
    orgSeat: record(value.orgSeat)
      ? {
          orgName: orgName(value.orgSeat.orgName),
          planName:
            text(value.orgSeat.planName) && value.orgSeat.planName.trim()
              ? value.orgSeat.planName.trim()
              : null,
        }
      : null,
    stripeBaseRenewal,
    stripeAddOns: value.stripeAddOns === true,
    stranded: value.stranded === true,
  };
}

export function externalUrl(value: unknown, receipt = false): string | null {
  if (!text(value)) return null;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" ||
      (!receipt && url.protocol === "http:")) &&
      !url.username &&
      !url.password
      ? value
      : null;
  } catch {
    return null;
  }
}

export function readableMeter(value: unknown): HostedMeter | null {
  if (
    !record(value) ||
    typeof value.entitled !== "boolean" ||
    typeof value.blocked !== "boolean" ||
    !(
      value.sessionPct === null ||
      (finite(value.sessionPct) && value.sessionPct >= 0)
    ) ||
    !finite(value.weekPct) ||
    value.weekPct < 0
  )
    return null;
  const restriction = value.restricted;
  if (
    restriction != null &&
    (!record(restriction) ||
      !["content_policy", "account_suspended", "account_banned"].includes(
        String(restriction.reason),
      ))
  )
    return null;
  return {
    entitled: value.entitled,
    blocked: value.blocked,
    sessionPct: value.sessionPct as number | null,
    weekPct: value.weekPct,
    sessionResetsAt: date(value.sessionResetsAt) ?? "",
    weekResetsAt: date(value.weekResetsAt) ?? "",
    restricted: record(restriction)
      ? {
          reason: restriction.reason as NonNullable<
            HostedMeter["restricted"]
          >["reason"],
          contact: text(restriction.contact) ? restriction.contact : null,
        }
      : null,
    // Optional: a control plane that predates it sends none, and the label
    // then reads "Current window" (hosted-budget.ts sessionLabel).
    sessionHours:
      finite(value.sessionHours) &&
      Number.isInteger(value.sessionHours) &&
      value.sessionHours >= 1 &&
      value.sessionHours <= 24
        ? value.sessionHours
        : null,
  };
}
