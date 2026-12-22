/**
 * The Settings -> Billing page and the shell banner, as pure decisions.
 *
 * Pure on purpose: every rule here holds at a boundary (a grace window that
 * just passed, a card expiring this month, a refund, a cancel scheduled for a
 * date) that JSX tests cannot reach. Anything that depends on the time takes
 * `now` rather than reading the clock. Mirrors the daemon's summary types
 * (src/daemon/hosted-billing.ts), which in turn mirror the control plane's
 * wire contract (docs/BILLING.md "Billing inside the brain").
 */

import { UNNAMED_ORG } from "../../../../src/daemon/org-seat-name.ts";

export interface BillingPrice {
  interval: string;
  unitAmount: number;
  currency: string;
}

export interface BillingPlan {
  key: string;
  name: string;
  quantity: number;
  prices: BillingPrice[];
}

export interface BillingSubscription {
  status: string;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  cancelAt: string | null;
  graceUntil: string | null;
  startedAt: string | null;
}

export interface BillingPaymentMethod {
  brand: string;
  last4: string;
  expMonth: number | null;
  expYear: number | null;
  isDefault: boolean;
}

export interface BillingPayment {
  id: string;
  amountCents: number;
  taxCents: number;
  currency: string;
  paidAt: string;
  invoiceNumber: string | null;
  /** Stripe's stored links. They expire about 30 days after the charge, so
   *  nothing here opens them; `invoiceLinks` is what Invoice and PDF open. */
  invoiceUrl: string | null;
  invoicePdfUrl: string | null;
  /** The account page's deep links (`?invoice=<id>&kind=hosted|pdf`), which
   *  fetch a fresh link per click. Set by the daemon for an invoice; null or
   *  absent for anything else, and from a daemon that predates them. */
  invoiceLinks?: { hosted: string; pdf: string } | null;
}

/** An AppSumo lifetime plan: tier and changePlanUrl are null once it has ended. */
export interface BillingLifetime {
  active: boolean;
  tier: number | null;
  changePlanUrl: string | null;
}

/** A Stripe subscription holding a base, as `coexistence.stripeBaseRenewal` says. */
export interface BillingStripeBaseRenewal {
  /** An organization seat is the base: this personal plan grants nothing but
   *  still renews. Absent from a control plane that predates seats. */
  onHold?: boolean;
  status: string;
  renews: boolean;
  cancelAtPeriodEnd: boolean;
  cancelAt: string | null;
  currentPeriodEnd: string | null;
  /** When it stops being the base: the date a lifetime plan on hold takes over. */
  endsAt: string | null;
  base: BillingPlan | null;
  addOns: Array<{ key: string; name: string }>;
  /** Stopping its renewal ends those add-ons too. */
  addOnsAlsoEnd: boolean;
}

/** Which base is in use beside a lifetime plan (control plane: docs/BILLING.md "Wire contract"). */
export interface BillingCoexistence {
  base: "org" | "stripe" | "lifetime" | "none" | null;
  lifetime: { tier: number | null; state: "in_use" | "on_hold" } | null;
  /** The live organization seat (docs/ORG-SEATS.md); null or absent when none. */
  orgSeat?: { orgName: string; planName: string | null } | null;
  stripeBaseRenewal: BillingStripeBaseRenewal | null;
  stripeAddOns: boolean;
  stranded: boolean;
}

export interface BillingSummary {
  account: { email: string };
  subscription: BillingSubscription | null;
  /** Set for an AppSumo lifetime plan; null or absent otherwise (and from an
   *  older daemon or control plane, which reads as a Stripe plan). */
  lifetime?: BillingLifetime | null;
  /** A Stripe subscription the portal can act on exists. Absent reads false. */
  stripeManageable?: boolean;
  /** A live Stripe subscription holds a BASE. Not a boolean (absent or null):
   *  a control plane that predates it, whose rule `stripeManageable` decides. */
  stripeBase?: boolean | null;
  /** Which base is in use; null or absent from an older control plane. */
  coexistence?: BillingCoexistence | null;
  /** Set while an organization seat is the plan in use: the organization pays
   *  for it. Null or absent otherwise, and from an older daemon or control plane. */
  orgSeat?: { orgName: string } | null;
  plans: BillingPlan[];
  upcomingInvoice: { amountDueCents: number; currency: string; date: string | null } | null;
  paymentMethods: BillingPaymentMethod[] | null;
  payments: BillingPayment[];
}

export interface BillingLinks {
  page: string;
  manage: string;
  paymentMethod: string;
  changePlan: string;
  cancel: string;
}

export type BillingTone = "info" | "ok" | "warn" | "neutral" | "danger";

// ── The route's answer ─────────────────────────────────────────────────────

/**
 * What one read of GET /api/billing means.
 *
 * TRI-state for the reason the usage meter is (useHostedBudget.ts): a failed
 * fetch or an unparseable body is "failed", which the page renders as unknown
 * and retries, never as "you have no bill".
 */
export type BillingProbe =
  | { kind: "self" }
  | { kind: "ready"; summary: BillingSummary; links: BillingLinks }
  | { kind: "unavailable"; links: BillingLinks | null }
  | { kind: "failed" };

export function classifyBillingResponse(status: number, body: unknown): BillingProbe {
  // Self-hosted only when the DAEMON says so: its 503 carries a JSON error. A
  // bare 503 from something in between (a proxy, a restarting host) is a failed
  // read — otherwise a hosted user would be told "no bill here" until a reload,
  // since "self" stops the polling.
  if (status === 503) {
    const err = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
    return typeof err === "string" ? { kind: "self" } : { kind: "failed" };
  }
  if (status !== 200 || !body || typeof body !== "object") return { kind: "failed" };
  const b = body as { ok?: unknown; summary?: unknown; links?: unknown };
  const links = isLinks(b.links) ? b.links : null;
  if (b.ok === true && b.summary && typeof b.summary === "object" && links) {
    return { kind: "ready", summary: b.summary as BillingSummary, links };
  }
  if (b.ok === false) return { kind: "unavailable", links };
  return { kind: "failed" };
}

function isLinks(v: unknown): v is BillingLinks {
  if (!v || typeof v !== "object") return false;
  const l = v as Record<string, unknown>;
  return (["page", "manage", "paymentMethod", "changePlan", "cancel"] as const).every(
    (k) => typeof l[k] === "string" && /^https?:\/\//.test(l[k] as string),
  );
}

/**
 * What a payment's Invoice and PDF buttons open, or null for no buttons: the
 * account page's deep links, which fetch a fresh link per click (Stripe's
 * stored ones expire about a month after the charge). Never for a refund, and
 * only http(s), the same rule as `links`, checked again where the click happens.
 */
export function invoiceLinksOf(p: BillingPayment): { hosted: string; pdf: string } | null {
  if (p.amountCents + p.taxCents < 0) return null;
  const l = p.invoiceLinks;
  if (!l || typeof l !== "object") return null;
  const ok = (v: unknown) => typeof v === "string" && /^https?:\/\//.test(v);
  return ok(l.hosted) && ok(l.pdf) ? { hosted: l.hosted, pdf: l.pdf } : null;
}

/**
 * Whether Settings shows a Billing tab at all.
 *
 * Hidden only once the daemon has SAID this install is self-hosted (its 503):
 * there is no bill here, so there is nothing to show. While the first read is
 * still out, or failing, the tab stays — a hosted user must never lose their
 * Billing page to a slow or broken request. The shell banner starts that read
 * at app load, so a self-hosted user rarely sees the tab at all.
 */
export function billingTabVisible(loadState: "unknown" | "self" | "ready" | "unavailable"): boolean {
  return loadState !== "self";
}

/** How often a self-hosted answer is asked again. The daemon answers it locally, so it is free. */
export const SELF_HOSTED_RECHECK_MS = 10 * 60_000;

/**
 * Whether a poll or a return to the app should read billing again.
 *
 * Always, except for an install already known to be self-hosted: that one is
 * asked again only every SELF_HOSTED_RECHECK_MS, so a brain that becomes hosted
 * (its config converged) grows its Billing tab without a reload, while a
 * self-hosted one is not polled every minute for a bill it will never have.
 */
export function billingRecheckDue(
  loadState: "unknown" | "self" | "ready" | "unavailable",
  readAt: number,
  now: number,
): boolean {
  return loadState !== "self" || now - readAt >= SELF_HOSTED_RECHECK_MS;
}

// ── Formatting ─────────────────────────────────────────────────────────────

/**
 * Minor units -> "$9.99". Currency from the processor, never assumed, and so is
 * its exponent: a zero-decimal currency (JPY) is not divided by 100.
 */
export function formatMoney(minor: number, currency: string): string {
  const code = currency.toUpperCase();
  try {
    const fmt = new Intl.NumberFormat(undefined, { style: "currency", currency: code });
    const digits = fmt.resolvedOptions().maximumFractionDigits ?? 2;
    return fmt.format(minor / 10 ** digits);
  } catch {
    // An unknown code must not blank the page.
    return `${(minor / 100).toFixed(2)} ${code}`;
  }
}

/** "Oct 1, 2026". Null for a missing or unparseable date, so callers can omit it. */
export function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric" }).format(t);
}

/** A date that is known and still ahead. Past or missing dates are not promised to anyone. */
function futureDate(iso: string | null, now: number): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) && t > now ? formatDate(iso) : null;
}

const INTERVAL_SUFFIX: Record<string, string> = { month: "/ mo", year: "/ yr" };

/** "$9.99 / mo", or "" when the plan has no price. Month is listed first upstream. */
export function formatPrice(price: BillingPrice | undefined): string {
  if (!price) return "";
  const suffix = INTERVAL_SUFFIX[price.interval] ?? `/ ${price.interval}`;
  return `${formatMoney(price.unitAmount, price.currency)} ${suffix}`;
}

/** "Visa", "Sepa debit": the processor's lowercase brand, readable. */
export function brandLabel(brand: string): string {
  const clean = brand.replace(/_/g, " ").trim();
  if (!clean) return "Card";
  if (clean.toLowerCase() === "amex") return "American Express";
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/** "08 / 27", or null for a method without an expiry. */
export function formatExpiry(m: BillingPaymentMethod): string | null {
  if (m.expMonth === null || m.expYear === null) return null;
  return `${String(m.expMonth).padStart(2, "0")} / ${String(m.expYear % 100).padStart(2, "0")}`;
}

/**
 * True when the card stops working on or before `iso`. Expiry is the END of
 * the stated month.
 */
export function cardExpiresBefore(m: BillingPaymentMethod, iso: string | null): boolean {
  if (m.expMonth === null || m.expYear === null || !iso) return false;
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return false;
  const endOfExpiryMonth = Date.UTC(m.expYear, m.expMonth, 1); // first instant of the NEXT month
  return endOfExpiryMonth <= at;
}

/**
 * The card the next charge goes to: the default, or the only card. With several
 * cards and no known default this is null, and nothing claims to know.
 */
export function chargedCard(summary: BillingSummary): BillingPaymentMethod | null {
  const methods = summary.paymentMethods ?? [];
  return methods.find((m) => m.isDefault) ?? (methods.length === 1 ? methods[0]! : null);
}

// ── Lifetime plans (AppSumo) ───────────────────────────────────────────────

/**
 * Whether the Stripe actions (Manage billing, Update card, Change plan, Cancel)
 * can do anything: not for a lifetime plan or an organization seat, unless a
 * Stripe subscription of the person's own is live next to it (add-ons, or a
 * personal plan on hold). The control plane's rule (docs/APPSUMO.md "Brain");
 * a portal link for a lifetime-only owner lands on a note, not on Stripe.
 */
export function stripeActionsShown(summary: BillingSummary): boolean {
  return (summary.lifetime == null && !seatInUse(summary)) || summary.stripeManageable === true;
}

// ── Organization seats ─────────────────────────────────────────────────────

/**
 * An organization seat is the plan in use (control plane: docs/ORG-SEATS.md):
 * the organization pays, so nothing about the plan itself is billed here.
 */
export function seatInUse(summary: BillingSummary): boolean {
  return !!summary.orgSeat && typeof summary.orgSeat === "object";
}

function seatOrgName(summary: BillingSummary): string {
  const name = summary.orgSeat?.orgName ?? summary.coexistence?.orgSeat?.orgName;
  return typeof name === "string" && name.trim() ? name.trim() : UNNAMED_ORG;
}

/** The organization is not named (the control plane's fallback, or nothing readable). */
function seatOrgUnnamed(summary: BillingSummary): boolean {
  return seatOrgName(summary) === UNNAMED_ORG;
}

const capitalized = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The seat's personal Stripe base on hold beside it, or null. */
function heldStripeBase(summary: BillingSummary): BillingStripeBaseRenewal | null {
  const r = summary.coexistence?.stripeBaseRenewal;
  return seatInUse(summary) && r && r.onHold === true ? r : null;
}

/** Will this Stripe base charge again unless the person stops it (a past-due one is retried)? */
function keepsCharging(r: BillingStripeBaseRenewal): boolean {
  return r.renews || (PAST_DUE.has(r.status) && !r.cancelAtPeriodEnd && !r.cancelAt);
}

export interface SeatView {
  orgName: string;
  chip: { tone: BillingTone; label: string };
  /** Who changes the plan: not this account. */
  note: string;
  /** What this account's own Stripe subscription is for, beside the seat, or null when there is none. */
  stripeNote: string | null;
  /** Offer "Manage Stripe subscription" (the portal home) for that subscription. */
  manageStripe: boolean;
}

/**
 * The plan card for an organization seat, or null (the hosting dashboard's
 * PlanCard wording). No price, renewal or card prompt for the seat: Stripe is
 * offered only for a subscription the person pays for themselves.
 */
export function seatView(summary: BillingSummary): SeatView | null {
  if (!seatInUse(summary)) return null;
  const manageable = summary.stripeManageable === true;
  const c = summary.coexistence;
  const addOns = c?.stripeAddOns === true;
  const held = !!heldStripeBase(summary);
  const stripeNote = !manageable
    ? null
    : addOns && held
      ? "Your own Pillow plan at Stripe is on hold while the seat covers you, and your add-ons are billed to you through Stripe."
      : addOns
        ? "Your add-ons are billed to you through Stripe."
        : held
          ? "Your own Pillow plan at Stripe is on hold while the seat covers you."
          : "You also have a Stripe subscription.";
  return {
    orgName: seatOrgName(summary),
    chip: { tone: "ok", label: "Team seat" },
    note: "Plan changes are made by your team's admin.",
    stripeNote,
    manageStripe: manageable,
  };
}

/**
 * The billing page's banner beside an organization seat, or null (the hosting
 * dashboard's orgSeatBanner): a personal Stripe base on hold that still renews
 * (amber: it is paid for and gives nothing), one set to end (neutral), or a
 * lifetime plan waiting behind the seat (neutral).
 */
function seatBanner(summary: BillingSummary, now: number): CoexistBanner | null {
  const org = seatOrgName(summary);
  const r = heldStripeBase(summary);
  const life = summary.coexistence?.lifetime;
  const lifeName = life?.state === "on_hold" ? lifetimeName(life.tier) : null;
  const lifeLine = lifeName
    ? `Your ${lifeName} is on hold. Your team seat from ${org} is in use. If the seat ends, your ${lifeName} takes over on its own.`
    : null;
  if (r) {
    const plan = r.base?.name?.trim() || "your Stripe plan";
    const addOns = r.addOnsAlsoEnd ? listNames(r.addOns.map((a) => a.name)) : "";
    if (keepsCharging(r)) {
      const next = r.renews ? futureDate(r.currentPeriodEnd, now) : null;
      return {
        tone: "warn",
        message:
          `**${capitalized(org)} covers your Pillow now; you're still paying for ${plan}.** ` +
          `Your team seat is your hosting plan, so ${plan} is on hold and gives you nothing while it renews${next ? ` (next on ${next})` : ""}. ` +
          "Stop its renewal and nothing more is charged. If the seat ever ends, you can subscribe again yourself." +
          (addOns ? ` Stopping it also ends the add-ons on the same Stripe subscription (${addOns}).` : ""),
        // A failed payment is Stripe's to settle or cancel: its portal, as the
        // dashboard does. Otherwise the billing page, whose Stop renewal targets this plan.
        actions: PAST_DUE.has(r.status)
          ? [{ label: "Manage Stripe subscription", link: "manage" }]
          : [{ label: "Stop renewal", link: "page" }],
      };
    }
    if (r.cancelAtPeriodEnd || r.cancelAt || r.endsAt) {
      const on = futureDate(r.endsAt ?? r.cancelAt ?? r.currentPeriodEnd, now);
      return {
        tone: "neutral",
        message:
          (on ? `**${plan}** ends on **${on}**.` : `**${plan}** is set to end.`) +
          ` Your team seat from ${org} is your hosting plan, so nothing changes for your Pillow. Nothing more is charged for ${plan}.` +
          (lifeLine ? ` ${lifeLine}` : ""),
        actions: [],
      };
    }
    // Neither charging nor set to end (incomplete, paused): nothing to say about
    // it, but a lifetime plan waiting behind the seat still is.
  }
  return lifeLine ? { tone: "neutral", message: lifeLine, actions: [] } : null;
}

export interface LifetimeView {
  active: boolean;
  chip: { tone: BillingTone; label: string };
  /** AppSumo's change-plan page, https only, for a live plan that has one. */
  changePlanUrl: string | null;
  /** The line in place of that link, or null. */
  note: string | null;
  /**
   * A warning about a Stripe subscription next to the lifetime plan: a Stripe
   * BASE (paying twice), or one Stripe still retries a charge for. Null for
   * add-ons stacked on the plan, which are normal.
   */
  alsoStripe: string | null;
  /** Stripe add-ons stack on the lifetime plan: say so (with their next charge when known), no warning. `**bold**` markers. */
  addOns: string | null;
  /** Offer "Manage Stripe subscription" (the portal home). */
  manageStripe: boolean;
}

/** Whether the control plane sent the coexistence fields (2026-12-16 on). */
export function knowsStripeBase(summary: BillingSummary): boolean {
  return typeof summary.stripeBase === "boolean";
}

/**
 * A Stripe base is in use and the lifetime plan waits for it (Stripe wins the
 * base). The one predicate behind the coexistence banner, the held line, and
 * the plan card and top-of-app banner copy that must not contradict them.
 */
export function lifetimeOnHold(summary: BillingSummary): boolean {
  // Beside a seat it waits for the SEAT, which a Stripe base on hold cannot change.
  if (seatInUse(summary) || summary.coexistence?.base === "org") return false;
  return summary.stripeBase === true && summary.coexistence?.lifetime?.state === "on_hold";
}

/**
 * Stripe add-ons stacked on the lifetime plan in use (a current control plane
 * says so). The summary's `upcomingInvoice` is then the add-ons' renewal.
 */
function lifetimeWithAddOns(summary: BillingSummary): boolean {
  return (
    !!summary.lifetime &&
    knowsStripeBase(summary) &&
    summary.stripeBase === false &&
    summary.stripeManageable === true &&
    summary.coexistence?.stripeAddOns === true
  );
}

/**
 * The Stripe base in use beside a lifetime plan on hold has its end scheduled
 * (Stop renewal, or a cancel set for a date): the lifetime plan takes over then.
 * Read from `stripeBaseRenewal`, or from the subscription when that part was
 * unreadable. `at` is when, if known. Null when nothing is scheduled.
 */
export function heldTakeover(summary: BillingSummary): { at: string | null } | null {
  if (!lifetimeOnHold(summary)) return null;
  const renewal = summary.coexistence?.stripeBaseRenewal;
  const sub = summary.subscription;
  if (renewal) {
    return renewal.cancelAtPeriodEnd || renewal.cancelAt || renewal.endsAt
      ? { at: renewal.endsAt ?? renewal.cancelAt ?? (sub ? endsAt(sub) : null) }
      : null;
  }
  return sub && (sub.cancelAtPeriodEnd || sub.cancelAt) ? { at: endsAt(sub) } : null;
}

/**
 * The next charge to the person's own Stripe subscription beside a plan that
 * renews nothing itself, or null: the add-ons stacked on a lifetime plan, or
 * whatever they still pay Stripe for beside an organization seat (add-ons, a
 * plan on hold). The organization pays for the seat itself.
 */
function ownStripeCharge(summary: BillingSummary): { amountDueCents: number; currency: string; date: string | null } | null {
  const own = seatInUse(summary) ? summary.stripeManageable === true : lifetimeWithAddOns(summary);
  return own ? summary.upcomingInvoice ?? null : null;
}

const ALSO_STRIPE =
  "You also have a Stripe subscription. Cancel it there if you don't need it, so you aren't billed for both.";
const STRIPE_RETRYING =
  "Stripe is still trying to charge you for a subscription. Cancel it if you don't need it.";

/** The plan card's lifetime state, or null for a Stripe plan (the hosting dashboard's PlanCard wording). */
export function lifetimeView(summary: BillingSummary): LifetimeView | null {
  const l = summary.lifetime;
  if (!l) return null;
  const url = l.active && typeof l.changePlanUrl === "string" && /^https:\/\//.test(l.changePlanUrl) ? l.changePlanUrl : null;
  const manageable = summary.stripeManageable === true;
  const knows = knowsStripeBase(summary);
  // Paying twice needs a Stripe BASE beside the lifetime plan. A control plane
  // that says which Stripe plans are live decides that (docs/BILLING.md: only
  // when stripeBase AND coexistence.lifetime); an older one only knows that
  // some Stripe subscription is live, and keeps the warning it always had.
  const doubleBase = knows ? summary.stripeBase === true && !!summary.coexistence?.lifetime : manageable;
  const withAddOns = lifetimeWithAddOns(summary);
  // A Stripe subscription the portal can act on that is neither a live base
  // nor add-ons: a base past its grace that Stripe still retries. If a retry
  // succeeds it wins the base again and is charged, so say so.
  // Only when coexistence was read: an unreadable part says nothing about add-ons.
  const retrying = knows && manageable && !doubleBase && !withAddOns && summary.coexistence != null;
  let addOns: string | null = null;
  if (withAddOns) {
    const next = summary.upcomingInvoice;
    const on = next ? formatDate(next.date) : null;
    addOns =
      next && on
        ? `Plus add-ons billed through Stripe · next charge **${formatMoney(next.amountDueCents, next.currency)}** on **${on}**`
        : "Plus add-ons, billed through Stripe.";
  }
  return {
    active: l.active,
    chip: l.active ? { tone: "ok", label: "Lifetime" } : { tone: "neutral", label: "Ended" },
    changePlanUrl: url,
    note: l.active && !url ? "Plan changes happen in your AppSumo account." : null,
    alsoStripe: doubleBase ? ALSO_STRIPE : retrying ? STRIPE_RETRYING : null,
    addOns,
    manageStripe: doubleBase || (knows && manageable),
  };
}

/** "lifetime Tier 2 plan", or "lifetime plan" when the tier is not known. */
function lifetimeName(tier: number | null | undefined): string {
  return typeof tier === "number" && Number.isInteger(tier) ? `lifetime Tier ${tier} plan` : "lifetime plan";
}

/** "Tokens", "Disk and Tokens", "Disk, Seats and Tokens". */
function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export interface CoexistBanner {
  tone: "warn" | "neutral" | "danger";
  message: string;
  /** Each opens the account's billing page (Stop renewal, adding a plan) or a portal deep link. */
  actions: Array<{ label: string; link: keyof BillingLinks }>;
}

const PAST_DUE = new Set(["past_due", "unpaid"]);

/**
 * The billing page's banner for a lifetime plan beside Stripe, or null
 * (control plane: docs/APPSUMO.md "Lifetime plan beside Stripe"). Stripe wins
 * the base, so a Stripe base renewing beside a lifetime plan is paid for while
 * the lifetime plan waits (amber); one whose payment failed is retried, and the
 * lifetime plan takes over only if it lapses (amber, with both ways out); one
 * whose end is scheduled hands over to the lifetime plan then (neutral); add-ons
 * with no base at all need a hosting plan (red). Add-ons stacked on a lifetime
 * plan are normal and get nothing here. Nothing changes from the brain: every
 * action opens the account page. An older control plane sends no
 * `coexistence`, and nothing shows.
 */
export function coexistBanner(summary: BillingSummary, now: number): CoexistBanner | null {
  const c = summary.coexistence;
  if (!c) return null;
  if (c.stranded === true) {
    return {
      tone: "danger",
      message: "**Your add-ons need a hosting plan.** Add one on your account's billing page to bring Pillow back.",
      actions: [{ label: "Add a hosting plan", link: "page" }],
    };
  }
  if (seatInUse(summary)) return seatBanner(summary, now);
  if (!lifetimeOnHold(summary)) return null;
  const renewal = c.stripeBaseRenewal;
  const life = lifetimeName(c.lifetime?.tier);
  const plan = renewal?.base?.name?.trim() || "your Stripe plan";
  const addOns = renewal?.addOnsAlsoEnd ? listNames(renewal.addOns.map((a) => a.name)) : "";
  const sameSub = addOns ? `the add-ons on the same Stripe subscription (${addOns})` : "";
  // Neutral only when an end is actually scheduled: a base that merely does
  // not renew right now (a failed payment) is still retried and may win again.
  const takeover = heldTakeover(summary);
  if (takeover) {
    const on = futureDate(takeover.at, now);
    return {
      tone: "neutral",
      message:
        (on ? `Your ${life} takes over on **${on}**.` : `Your ${life} takes over when **${plan}** ends.`) +
        (sameSub ? ` ${sameSub.charAt(0).toUpperCase()}${sameSub.slice(1)} end then too.` : ""),
      actions: [],
    };
  }
  const status = renewal?.status ?? summary.subscription?.status ?? "";
  if (PAST_DUE.has(status)) {
    const grace = futureDate(summary.subscription?.graceUntil ?? null, now);
    return {
      tone: "warn",
      message:
        `**A payment for ${plan} failed.** Your ${life} is on hold; if the payment stays unpaid, ` +
        `it takes over when the grace period ends${grace ? ` on ${grace}` : ""}. ` +
        `Update your card to keep ${plan}, or stop its renewal if you don't need it.` +
        (sameSub ? ` Stopping it also ends ${sameSub}.` : ""),
      actions: [
        { label: "Update card", link: "paymentMethod" },
        { label: "Manage renewal", link: "page" },
      ],
    };
  }
  // Renewing (or the renewal part was unreadable: the warning is the safe side).
  return {
    tone: "warn",
    message:
      `You're paying for **${plan}**, so your ${life} is on hold. ` +
      `To use the lifetime plan instead, stop the renewal of ${plan}; the lifetime plan takes over when the current period ends.` +
      (sameSub ? ` Stopping it also ends ${sameSub}.` : ""),
    actions: [{ label: "Manage renewal", link: "page" }],
  };
}

/**
 * A lifetime plan on hold while a Stripe base is in use: the summary's
 * `lifetime` describes the plan IN USE, so it is null then, and the lifetime
 * plan would vanish from the plan card. This short line keeps it in sight; the
 * coexistence banner says why. Null otherwise.
 */
export function heldLifetime(summary: BillingSummary): string | null {
  if (summary.lifetime) return null;
  const behindSeat = seatInUse(summary) && summary.coexistence?.lifetime?.state === "on_hold";
  if (!behindSeat && !lifetimeOnHold(summary)) return null;
  const name = lifetimeName(summary.coexistence?.lifetime?.tier);
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} from AppSumo: on hold.`;
}

// ── State ──────────────────────────────────────────────────────────────────

/**
 * The lifecycle state the design names (usejarvis-billing-states), derived
 * from what the processor actually says.
 *
 * `expired` exists in the design but cannot reach this page: when a
 * subscription ends the control plane stops this brain. It maps to "none" so a
 * summary read in the last seconds before suspension renders honestly.
 */
export type BillingState = "active" | "past_due" | "canceling" | "incomplete" | "none";

export function billingState(sub: BillingSubscription | null): BillingState {
  if (!sub) return "none";
  switch (sub.status) {
    case "active":
    case "trialing":
      return sub.cancelAtPeriodEnd || sub.cancelAt ? "canceling" : "active";
    case "past_due":
    case "unpaid":
      return "past_due";
    case "incomplete":
      return "incomplete";
    default:
      return "none";
  }
}

export const STATE_CHIP: Record<BillingState, { tone: BillingTone; label: string }> = {
  active: { tone: "ok", label: "Active" },
  past_due: { tone: "warn", label: "Past due" },
  canceling: { tone: "neutral", label: "Canceling" },
  incomplete: { tone: "warn", label: "Incomplete" },
  none: { tone: "neutral", label: "No plan" },
};

/** When a canceling subscription actually ends. */
export function endsAt(sub: BillingSubscription): string | null {
  return sub.cancelAt ?? sub.currentPeriodEnd;
}

/** When the next charge is due: Stripe's preview, else the renewal date of an active plan. */
export function nextChargeDate(summary: BillingSummary): string | null {
  // The organization pays for a seat; only the person's own Stripe subscription is charged.
  if (seatInUse(summary)) return ownStripeCharge(summary)?.date ?? null;
  // A lifetime plan never renews; Stripe add-ons stacked on it do.
  if (summary.lifetime) return ownStripeCharge(summary)?.date ?? null;
  if (billingState(summary.subscription) !== "active") return null;
  return summary.upcomingInvoice?.date ?? summary.subscription?.currentPeriodEnd ?? null;
}

/**
 * Something on the page will need the user before the next charge: no card to
 * charge, cards that cannot be read, or the charged card expiring first. The
 * quiet "All good" line must never sit above any of these.
 */
export function needsAttention(summary: BillingSummary): boolean {
  if (summary.lifetime || seatInUse(summary)) {
    // Only the person's own Stripe subscription is charged: a card expiring before its renewal.
    const next = nextChargeDate(summary);
    const card = chargedCard(summary);
    return !!next && !!card && cardExpiresBefore(card, next);
  }
  if (billingState(summary.subscription) !== "active") return false;
  if (summary.paymentMethods === null || summary.paymentMethods.length === 0) return true;
  const card = chargedCard(summary);
  return !!card && cardExpiresBefore(card, nextChargeDate(summary));
}

/** "Base + Disk × 2". */
export function planTitle(plans: BillingPlan[]): string {
  if (plans.length === 0) return "No active plan";
  return plans.map((p) => (p.quantity > 1 ? `${p.name} × ${p.quantity}` : p.name)).join(" + ");
}

/**
 * The recurring total across every plan, when they share one currency and one
 * interval (the only case a single figure is honest for). Null otherwise; the
 * per-plan rows still show each price.
 */
export function recurringTotal(plans: BillingPlan[]): BillingPrice | null {
  const firsts = plans.map((p) => p.prices[0]);
  if (firsts.length === 0 || firsts.some((p) => !p)) return null;
  const [head] = firsts as BillingPrice[];
  if (!(firsts as BillingPrice[]).every((p) => p.currency === head!.currency && p.interval === head!.interval)) {
    return null;
  }
  const total = plans.reduce((sum, p) => sum + p.prices[0]!.unitAmount * Math.max(1, p.quantity), 0);
  return { interval: head!.interval, unitAmount: total, currency: head!.currency };
}

/**
 * The one line under the plan name: what happens next, and when. `**bold**`
 * markers like the design's copy. A date already behind `now` is dropped rather
 * than promised.
 */
export function planMeta(summary: BillingSummary, now: number): string {
  // The organization pays: nothing renews, ends or is charged here.
  if (seatInUse(summary)) {
    return seatOrgUnnamed(summary)
      ? "Team seat · paid by your organization"
      : `Seat from ${seatOrgName(summary)} · paid by your organization`;
  }
  // Nothing renews or ends on a date: AppSumo ends a lifetime plan only by a refund.
  if (summary.lifetime) {
    return summary.lifetime.active ? "Lifetime plan from AppSumo · never renews" : "Lifetime plan ended";
  }
  const sub = summary.subscription;
  if (!sub) return "You don't have a subscription on this account.";
  const card = chargedCard(summary);
  const cardText = card ? ` · ${brandLabel(card.brand)} •••• ${card.last4 || "????"}` : "";
  switch (billingState(sub)) {
    case "active": {
      const next = summary.upcomingInvoice;
      const nextOn = next ? formatDate(next.date) : null;
      if (next && nextOn) {
        return `Next charge **${formatMoney(next.amountDueCents, next.currency)}** on **${nextOn}**${cardText}`;
      }
      const renew = formatDate(sub.currentPeriodEnd);
      return renew ? `Renews **${renew}**${cardText}` : `Renews automatically${cardText}`;
    }
    case "canceling": {
      const end = futureDate(endsAt(sub), now);
      // Nothing is lost when it ends: the lifetime plan on hold takes over.
      if (lifetimeOnHold(summary)) {
        return end
          ? `Ends **${end}** · your lifetime plan takes over then`
          : "Set to end at the close of this period · your lifetime plan takes over then";
      }
      return end
        ? `Ends **${end}** · you keep everything until then, and can resume any time before`
        : "Set to end at the close of this period · you can resume any time before it does";
    }
    case "past_due": {
      const grace = futureDate(sub.graceUntil, now);
      // Pillow keeps running either way: the lifetime plan takes over if it lapses.
      const takeover = heldTakeover(summary);
      if (takeover) {
        // Stopped already: paying the failed charge is not the way out, so say what the notice says.
        const end = futureDate(takeover.at, now);
        return end
          ? `Payment failed · ends **${end}** · your lifetime plan takes over then`
          : "Payment failed · set to end · your lifetime plan takes over then";
      }
      if (lifetimeOnHold(summary)) {
        return grace
          ? `Payment failed · your lifetime plan takes over if it stays unpaid after **${grace}**`
          : "Payment failed · your lifetime plan takes over if it stays unpaid";
      }
      return grace
        ? `Payment failed · your brain stays online until **${grace}**`
        : "Payment failed · update your card to keep Pillow running";
    }
    case "incomplete":
      return "The first payment hasn't completed yet.";
    default:
      return "This subscription is no longer active.";
  }
}

export interface BannerView {
  tone: BillingTone;
  icon: "clock" | "alert" | "info";
  message: string;
  action: { label: string; link: keyof BillingLinks };
}

/**
 * The top-of-app banner, or null. Active is quiet: nothing needs you. The
 * others speak exactly as much as the situation warrants.
 */
export function bannerFor(summary: BillingSummary, now: number): BannerView | null {
  // Every banner's action is a Stripe one, which a lifetime-only plan has none of.
  if (!stripeActionsShown(summary)) return null;
  // `subscription` is the seat, paid by the organization: nothing here needs the
  // person. A personal plan on hold beside it gets the Billing page's notice.
  if (seatInUse(summary)) return null;
  const sub = summary.subscription;
  switch (billingState(sub)) {
    case "past_due": {
      const grace = futureDate(sub?.graceUntil ?? null, now);
      // Beside a lifetime plan on hold Pillow keeps running: never say otherwise.
      // Its end already scheduled, nothing needs the user (the page says when).
      if (heldTakeover(summary)) return null;
      if (lifetimeOnHold(summary)) {
        return {
          tone: "warn",
          icon: "alert",
          message: grace
            ? `**We couldn't charge your card for your Stripe plan.** Update it to keep that plan; if it stays unpaid after ${grace}, your lifetime plan takes over.`
            : "**We couldn't charge your card for your Stripe plan.** Update it to keep that plan; if it stays unpaid, your lifetime plan takes over.",
          action: { label: "Update card", link: "paymentMethod" },
        };
      }
      return {
        tone: "warn",
        icon: "alert",
        message: grace
          ? `**We couldn't charge your card.** Update it to keep Pillow running; your brain stays online until ${grace}.`
          : "**We couldn't charge your card.** Update it to keep Pillow running.",
        action: { label: "Update card", link: "paymentMethod" },
      };
    }
    case "canceling": {
      // A Stripe base ending beside a lifetime plan on hold loses nothing:
      // the lifetime plan takes over, and the Billing page says when.
      if (lifetimeOnHold(summary)) return null;
      const end = futureDate(sub ? endsAt(sub) : null, now);
      return {
        tone: "neutral",
        icon: "info",
        message: end
          ? `Your subscription is **canceled**. You have access until ${end}.`
          : "Your subscription is **canceled** and ends with this period.",
        action: { label: "Resume", link: "manage" },
      };
    }
    case "incomplete":
      return {
        tone: "warn",
        icon: "alert",
        message: "**Your first payment hasn't completed.** Finish it to keep Pillow running.",
        action: { label: "Open billing", link: "manage" },
      };
    default:
      return null;
  }
}

/** A refund row reads as a refund, with its sign. Gross = net + tax. */
export function paymentRow(p: BillingPayment): { label: string; amount: string; tax: string | null; refund: boolean } {
  const gross = p.amountCents + p.taxCents;
  const refund = gross < 0;
  return {
    label: refund ? "Refund" : p.invoiceNumber ? `Invoice ${p.invoiceNumber}` : "Payment",
    amount: formatMoney(gross, p.currency),
    tax: !refund && p.taxCents !== 0 ? formatMoney(p.taxCents, p.currency) : null,
    refund,
  };
}

/** Split `**bold**` copy into segments; odd segments are bold. */
export function boldSegments(text: string): Array<{ text: string; bold: boolean }> {
  return text.split("**").map((part, i) => ({ text: part, bold: i % 2 === 1 }));
}
