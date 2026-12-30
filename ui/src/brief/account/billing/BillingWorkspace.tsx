import { PageActions } from "../../shell/navigation/header-slot";
import React, { useState } from "react";
import { ArrowUpRight, CreditCard } from "lucide-react";
import type { BriefShellPort } from "../../contracts";
import { PageState } from "../../components/PageState";
import {
  useBilling,
  type BillingSnapshot,
} from "../../../v2/billing/useBilling";
import {
  useHostedBudget,
  type HostedBudget,
} from "../../../v2/rooms/usage/useHostedBudget";
import {
  billingState,
  STATE_CHIP,
  planTitle,
  recurringTotal,
  formatPrice,
  formatMoney,
  planMeta,
  boldSegments,
  brandLabel,
  formatExpiry,
  cardExpiresBefore,
  nextChargeDate,
  formatDate,
  paymentRow,
  invoiceLinksOf,
  lifetimeView,
  stripeActionsShown,
  coexistBanner,
  heldLifetime,
  seatView,
  type BillingLinks,
} from "../../../v2/billing/billing-view";
import {
  bannerFor,
  barWidthPct,
  formatPct,
  meterTone,
  sessionLabel,
} from "../../../v2/rooms/usage/hosted-budget";
import {
  openExternal,
  openedOrHandedOff,
} from "../../../v2/onboarding/external-open";
import { externalUrl, readableMeter, readableSummary } from "./model";
import "../account.css";
import "./billing.css";

export interface BillingFixture {
  source: "fixture";
  billing: BillingSnapshot;
  budget: Omit<HostedBudget, "refresh">;
  refresh: () => void;
  open: (url: string) => boolean;
  now: number;
}

/** Preview must receive an explicit fixture. A live room never consumes it or falls back to samples. */
/** The hour is enough for today. Later it needs the day too. */
function resetTime(at: number, now: number): string {
  const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(at);
  return new Date(at).toDateString() === new Date(now).toDateString() ? `today at ${time}`
    : `${new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "short" }).format(at)} at ${time}`;
}
export function BillingWorkspace({
  shell,
  fixture,
}: {
  shell: BriefShellPort;
  fixture?: BillingFixture;
}) {
  if (shell.mode === "preview" && fixture?.source === "fixture")
    return <BillingContent {...fixture} />;
  if (shell.mode === "live" && !fixture) return <LiveBilling />;
  return (
    <section className="brief-page brief-account brief-billing">
      <header className="brief-page-head">
        <h1>Billing</h1>
      </header>
      <PageState title="Billing is unavailable in this view." />
    </section>
  );
}

function LiveBilling() {
  const billing = useBilling();
  const budget = useHostedBudget();
  return (
    <BillingContent
      billing={billing}
      budget={budget}
      now={Date.now()}
      refresh={() => {
        billing.refresh();
        budget.refresh();
      }}
      open={(url) => openedOrHandedOff(openExternal(url))}
    />
  );
}

function StrongCopy({ text }: { text: string }) {
  return (
    <>
      {boldSegments(text).map((part, i) =>
        part.bold ? <strong key={i}>{part.text}</strong> : part.text,
      )}
    </>
  );
}

function BillingContent({
  billing,
  budget,
  refresh,
  open,
  now,
  source,
}: Omit<BillingFixture, "source"> & { source?: "fixture" }) {
  const [expanded, setExpanded] = useState(false);
  const [openError, setOpenError] = useState(false);
  const summary =
    billing.state === "ready" ? readableSummary(billing.summary) : null;
  const meter = budget.state === "hosted" ? readableMeter(budget.meter) : null;
  const go = (url: string) => {
    try {
      setOpenError(!open(url));
    } catch {
      setOpenError(true);
    }
  };
  const action = (label: string, key: keyof BillingLinks, quiet = false) =>
    linkButton(label, billing.links?.[key], quiet);
  const linkButton = (label: string, target: unknown, quiet = false) => {
    const url = externalUrl(target);
    return url ? (
      <button type="button" className="brief-act" data-kind={quiet ? "plain" : undefined}
        onClick={() => go(url)}
      >
        <ArrowUpRight aria-hidden="true" />
        {label}
      </button>
    ) : null;
  };
  const state = billingState(summary?.subscription ?? null);
  // An AppSumo lifetime plan: its own state, no price, no renewal, and Stripe
  // actions only when a Stripe subscription is live next to it.
  const lifetime = summary ? lifetimeView(summary) : null;
  // An organization seat: the organization pays, so no price, renewal or card
  // prompt for it; Stripe only for a subscription the person pays for themselves.
  const seat = summary ? seatView(summary) : null;
  const stripe = summary ? stripeActionsShown(summary) : true;
  // A lifetime plan beside Stripe (which base is in use), and a lifetime plan
  // on hold, which the plan card would otherwise not mention at all.
  const coexist = summary ? coexistBanner(summary, now) : null;
  const held = summary ? heldLifetime(summary) : null;
  const total = summary && !lifetime && !seat ? recurringTotal(summary.plans) : null;
  const totalText =
    total && Number.isFinite(total.unitAmount) ? formatPrice(total) : null;
  const trial =
    !lifetime &&
    !seat &&
    summary?.subscription?.status === "trialing" &&
    state === "active";
  const status = seat
    ? seat.chip.label
    : lifetime
    ? lifetime.chip.label
    : trial
    ? "Trial"
    : state === "none" && summary?.subscription
      ? summary.subscription.status.replaceAll("_", " ")
      : STATE_CHIP[state].label;
  const usageBanner = bannerFor(meter);
  return (
    <section className="brief-page brief-account brief-billing" aria-label="Billing">
      <header className="brief-page-head">
        <h1>Billing</h1>
        <PageActions>
          {source && <small className="brief-row-meta">Illustrative data</small>}
          <button type="button" className="brief-act" data-kind="plain" onClick={refresh}>
            Refresh
          </button>
        </PageActions>
      </header>
      {openError && (
        <div className="brief-banner" data-tone="bad" role="alert">
          <p>Your browser did not open. Allow pop-ups and try the action again.</p>
        </div>
      )}
      {billing.state === "self" ? (
        <PageState title="No subscription" icon={<CreditCard aria-hidden="true" />}>
          This is a self-hosted workspace. There is no hosted subscription to
          manage here.
        </PageState>
      ) : !summary ? (
        <PageState
          kind={billing.state === "unknown" ? "loading" : "empty"}
          icon={<CreditCard aria-hidden="true" />}
          title={
            billing.state === "unknown"
              ? "Loading billing…"
              : "Billing is unavailable"
          }
          action={action("Open billing", "page")}
        >
          {billing.state === "unknown"
            ? "Waiting for your billing information. You can retry with Refresh."
            : "We couldn’t read your billing information. Refresh to try again."}
        </PageState>
      ) : (
        <>
          {billing.stale && (
            <p className="brief-page-note" role="status">
              Billing could not be refreshed. Showing the last available details
              {billing.readAt
                ? ` from ${new Date(billing.readAt).toLocaleString()}`
                : ""}
              .
            </p>
          )}
          {coexist && (
            <div
              className="brief-banner"
              data-tone={coexist.tone === "danger" ? "bad" : coexist.tone === "warn" ? "wait" : undefined}
              role="status"
            >
              <p>
                <StrongCopy text={coexist.message} />
              </p>
              {coexist.actions.length > 0 && (
                <div className="brief-page-actions">
                  {coexist.actions.map((a) => (
                    <React.Fragment key={a.label}>
                      {action(a.label, a.link)}
                    </React.Fragment>
                  ))}
                </div>
              )}
            </div>
          )}
          <section
            className="brief-group brief-billing-plan"
            aria-labelledby="billing-plan-title"
          >
            <h2 className="brief-group-label" id="billing-plan-title">Your plan</h2>
            <div className="brief-list">
            <div className="brief-row">
            <div className="brief-row-copy">
              <div className="brief-billing-plan-name">
                <h3>{planTitle(summary.plans)}</h3>
                <span
                  className="brief-state brief-billing-chip"
                  data-tone={
                    seat
                      ? seat.chip.tone
                      : lifetime
                        ? lifetime.chip.tone
                        : STATE_CHIP[state].tone
                  }
                >
                  {status}
                </span>
              </div>
              {!lifetime && !seat && (
                <p className="brief-billing-price">
                  {totalText ??
                    (summary.plans.length
                      ? "See plan pricing below"
                      : "No recurring price reported")}
                </p>
              )}
              {trial && (
                <p className="brief-row-sub">
                  {formatDate(summary.subscription?.currentPeriodEnd ?? null)
                    ? `Trial ends ${formatDate(summary.subscription!.currentPeriodEnd)}`
                    : "Trial end date unavailable"}
                </p>
              )}
              <p className="brief-row-sub">
                <StrongCopy text={planMeta(summary, now)} />
              </p>
              {held && <p className="brief-row-sub brief-billing-held">{held}</p>}
              {state === "active" &&
                !lifetime &&
                !seat &&
                summary.upcomingInvoice &&
                !summary.upcomingInvoice.date && (
                  <p className="brief-row-sub">
                    Next charge{" "}
                    <strong>
                      {formatMoney(
                        summary.upcomingInvoice.amountDueCents,
                        summary.upcomingInvoice.currency,
                      )}
                    </strong>{" "}
                    · Charge date unavailable
                  </p>
                )}
            </div>
            <div className="brief-billing-actions">
              {seat ? (
                <>
                  <p>{seat.note}</p>
                  {seat.stripeNote && <p>{seat.stripeNote}</p>}
                  {seat.manageStripe &&
                    action("Manage Stripe subscription", "manage")}
                </>
              ) : lifetime ? (
                <>
                  {/* Ended: nothing to change here, but the account page is where
                      the dashboard offers reactivation (owner, 15 Dec 2026). */}
                  {!lifetime.active && action("Open billing", "page")}
                  {lifetime.changePlanUrl &&
                    linkButton("Change plan on AppSumo", lifetime.changePlanUrl)}
                  {lifetime.note && <p>{lifetime.note}</p>}
                  {lifetime.addOns && (
                    <p>
                      <StrongCopy text={lifetime.addOns} />
                    </p>
                  )}
                  {lifetime.alsoStripe && <p>{lifetime.alsoStripe}</p>}
                  {lifetime.manageStripe &&
                    action("Manage Stripe subscription", "manage")}
                </>
              ) : state === "active"
                ? action("Change plan", "changePlan")
                : state === "canceling"
                  ? action("Resume subscription", "manage")
                  : action(
                      state === "incomplete"
                        ? "Complete payment"
                        : "Open billing",
                      state === "none" ? "page" : "manage",
                    )}
            </div>
            </div>
            {(lifetime || seat
              ? summary.plans.length > 1
              : summary.plans.length > 1 ||
                summary.plans.some((plan) => plan.prices.length > 1) ||
                (!totalText && summary.plans.length > 0)) && (
              <ul className="brief-billing-plan-lines">
                {summary.plans.map((plan, i) => (
                  <li key={`${plan.key}:${i}`}>
                    <span>
                      {plan.name}
                      {plan.quantity > 1 ? ` × ${plan.quantity}` : ""}
                    </span>
                    <span>
                      {lifetime || seat
                        ? ""
                        : plan.prices.length
                          ? plan.prices.map((p) => formatPrice(p)).join(" · ") +
                            (plan.quantity > 1 ? " each" : "")
                          : "Price unavailable"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            </div>
          </section>
          <section
            className="brief-group"
            aria-labelledby="billing-usage-title"
          >
            <div className="brief-group-label">
              <h2 className="brief-billing-heading" id="billing-usage-title">AI usage</h2>
            </div>
            <div className="brief-list">
            {usageBanner && (
              <p className="brief-page-note" role="status">
                {usageBanner.text}
              </p>
            )}
            {!meter ? (
              <p className="brief-row brief-row-sub">
                {budget.state === "self"
                  ? "Hosted AI usage is not enabled for this workspace."
                  : "Usage is unavailable. Refresh to try again."}
              </p>
            ) : !meter.entitled ? (
              <p className="brief-row brief-row-sub">No included AI usage is reported for this account.</p>
            ) : (
              !meter.restricted && (
                <>
                  {(
                    [
                      [
                        sessionLabel(meter),
                        meter.sessionPct,
                        meter.sessionResetsAt,
                      ],
                      ["This week", meter.weekPct, meter.weekResetsAt],
                    ] as const
                  ).map(([label, pct, reset]) => (
                    <div key={label} className="brief-billing-meter">
                      <div>
                        <span>{label}</span>
                        <strong>{formatPct(pct)}</strong>
                      </div>
                      <div
                        className="brief-billing-track"
                        role={pct === null ? undefined : "meter"}
                        aria-label={label}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={
                          pct === null ? undefined : barWidthPct(pct)
                        }
                        aria-valuetext={formatPct(pct)}
                        data-tone={meterTone(pct)}
                      >
                        <span style={{ width: `${barWidthPct(pct)}%` }} />
                      </div>
                      <small>
                        {!reset
                          ? "Reset date unavailable"
                          : Date.parse(reset) <= now
                            ? "Awaiting updated usage"
                            : `Resets ${resetTime(Date.parse(reset), now)}`}
                      </small>
                    </div>
                  ))}
                </>
              )
            )}
            </div>
          </section>
          <section
            className="brief-group"
            aria-labelledby="billing-payment-title"
          >
            <div className="brief-group-label">
              <h2 className="brief-billing-heading" id="billing-payment-title">Payment method</h2>
              {stripe && action("Update card", "paymentMethod")}
            </div>
            <div className="brief-list">
            {summary.paymentMethods === null ? (
              <p className="brief-row brief-row-sub">Payment methods are unavailable.</p>
            ) : summary.paymentMethods.length === 0 ? (
              <p className="brief-row brief-row-sub">No saved payment method.</p>
            ) : (
              summary.paymentMethods.map((method, i) => (
                <div
                  className="brief-row"
                  key={`${method.brand}:${method.last4}:${i}`}
                >
                  <CreditCard aria-hidden="true" />
                  <div className="brief-row-copy">
                    <strong className="brief-row-title">
                      {brandLabel(method.brand)}
                      {method.last4 ? ` •••• ${method.last4}` : ""}
                    </strong>
                    <p className="brief-row-sub">
                      {formatExpiry(method)
                        ? `Expires ${formatExpiry(method)}`
                        : "Expiry unavailable"}
                      {cardExpiresBefore(method, nextChargeDate(summary)) &&
                        " · Expires before the next charge"}
                    </p>
                  </div>
                  {method.isDefault && (
                    <small className="brief-row-meta">Default</small>
                  )}
                </div>
              ))
            )}
            </div>
          </section>
          <section
            className="brief-group"
            aria-labelledby="billing-history-title"
          >
            <h2 className="brief-group-label" id="billing-history-title">Billing history</h2>
            <div className="brief-list">
            {summary.payments.length === 0 ? (
              <p className="brief-row brief-row-sub">No payments reported.</p>
            ) : (
              <>
                <table className="brief-billing-history">
                  <caption className="brief-sr-only">
                    Billing payments and refunds
                  </caption>
                  <thead>
                    <tr>
                      {["Date", "Amount", "Status", "Document"].map((label) => (
                        <th scope="col" key={label}>
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {summary.payments
                      .slice(0, expanded ? undefined : 12)
                      .map((payment, i) => {
                        const row = paymentRow(payment);
                        const invoice = invoiceLinksOf(payment);
                        return (
                          <tr key={payment.id || `${payment.paidAt}:${i}`}>
                            <td data-label="Date">
                              <time dateTime={payment.paidAt}>
                                {formatDate(payment.paidAt)}
                              </time>
                            </td>
                            <td data-label="Amount">
                              <strong>{row.amount}</strong>
                              {row.tax && <small>Includes {row.tax} tax</small>}
                            </td>
                            <td data-label="Status">
                              {row.refund ? "Refund" : "Paid"}
                            </td>
                            <td data-label="Document">
                              <span>{row.label}</span>
                              <div>
                                {invoice ? (
                                  <>
                                    <button type="button" className="brief-act" data-kind="plain"
                                      aria-label={`View ${row.label}, ${formatDate(payment.paidAt)}`}
                                      onClick={() => go(invoice.hosted)}
                                    >
                                      View
                                    </button>
                                    <button type="button" className="brief-act" data-kind="plain"
                                      aria-label={`PDF for ${row.label}, ${formatDate(payment.paidAt)}`}
                                      onClick={() => go(invoice.pdf)}
                                    >
                                      PDF
                                    </button>
                                  </>
                                ) : (
                                  <small>Unavailable</small>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
                {summary.payments.length > 12 && (
                  <button type="button" className="brief-act brief-billing-more"
                    aria-expanded={expanded}
                    onClick={() => setExpanded((v) => !v)}
                  >
                    {expanded
                      ? "Show recent payments"
                      : `Show all ${summary.payments.length} payments`}
                  </button>
                )}
              </>
            )}
            </div>
          </section>
          {(() => {
            const manage = stripe ? action("Manage billing", "manage") : null;
            const cancel = state === "active" && !lifetime && !seat ? action("Cancel subscription", "cancel", true) : null;
            if (!manage && !cancel && !summary.account.email) return null;
            return (
              <section className="brief-group" aria-labelledby="billing-account-title">
                <h2 className="brief-group-label" id="billing-account-title">Subscription</h2>
                <div className="brief-list">
                  {summary.account.email && (
                    <div className="brief-row">
                      <div className="brief-row-copy">
                        <h3 className="brief-row-title">Billing account</h3>
                        <p className="brief-row-sub">{summary.account.email}</p>
                      </div>
                    </div>
                  )}
                  {manage && (
                    <div className="brief-row">
                      <div className="brief-row-copy">
                        <h3 className="brief-row-title">Cards, invoices and tax details</h3>
                        <p className="brief-row-sub">Opens in your browser.</p>
                      </div>
                      {manage}
                    </div>
                  )}
                  {cancel && (
                    <div className="brief-row">
                      <div className="brief-row-copy">
                        <h3 className="brief-row-title">Cancel subscription</h3>
                        <p className="brief-row-sub">Opens in your browser. Nothing is cancelled until you confirm there.</p>
                      </div>
                      {cancel}
                    </div>
                  )}
                </div>
              </section>
            );
          })()}
        </>
      )}
    </section>
  );
}
