import { describe, expect, test } from 'bun:test';
import {
  bannerFor,
  billingRecheckDue,
  coexistBanner,
  formatDate,
  heldLifetime,
  knowsStripeBase,
  billingState,
  billingTabVisible,
  SELF_HOSTED_RECHECK_MS,
  boldSegments,
  brandLabel,
  cardExpiresBefore,
  chargedCard,
  classifyBillingResponse,
  endsAt,
  formatExpiry,
  formatMoney,
  invoiceLinksOf,
  lifetimeView,
  stripeActionsShown,
  needsAttention,
  nextChargeDate,
  paymentRow,
  planMeta,
  planTitle,
  recurringTotal,
  type BillingCoexistence,
  type BillingPaymentMethod,
  type BillingStripeBaseRenewal,
  type BillingSubscription,
  type BillingSummary,
} from './billing-view.ts';

const LINKS = {
  page: 'https://app.example/billing',
  manage: 'https://app.example/billing?action=manage',
  paymentMethod: 'https://app.example/billing?action=payment-method',
  changePlan: 'https://app.example/billing?action=change-plan',
  cancel: 'https://app.example/billing?action=cancel',
};

/** Mid-period: after the start, before the end and before every grace/cancel date below. */
const NOW = Date.parse('2026-09-10T12:00:00.000Z');

const sub = (over: Partial<BillingSubscription> = {}): BillingSubscription => ({
  status: 'active',
  currentPeriodStart: '2026-09-01T00:00:00.000Z',
  currentPeriodEnd: '2026-10-01T00:00:00.000Z',
  cancelAtPeriodEnd: false,
  cancelAt: null,
  graceUntil: null,
  startedAt: '2026-06-01T00:00:00.000Z',
  ...over,
});

const card = (over: Partial<BillingPaymentMethod> = {}): BillingPaymentMethod => ({
  brand: 'visa',
  last4: '4242',
  expMonth: 8,
  expYear: 2027,
  isDefault: true,
  ...over,
});

const summary = (over: Partial<BillingSummary> = {}): BillingSummary => ({
  account: { email: 'o@example.com' },
  subscription: sub(),
  plans: [{ key: 'base', name: 'Base', quantity: 1, prices: [{ interval: 'month', unitAmount: 999, currency: 'usd' }] }],
  upcomingInvoice: null,
  paymentMethods: [card()],
  payments: [],
  ...over,
});

describe('classifying GET /api/billing', () => {
  test("only the DAEMON's 503 means self-hosted; a failed fetch is unknown, never \"no bill\"", () => {
    expect(classifyBillingResponse(503, { error: 'Billing is only available on hosted installs.' })).toEqual({ kind: 'self' });
    // A bare 503 from a proxy in between must not end polling for a hosted user.
    expect(classifyBillingResponse(503, null)).toEqual({ kind: 'failed' });
    expect(classifyBillingResponse(503, { message: 'upstream' })).toEqual({ kind: 'failed' });
    expect(classifyBillingResponse(500, null)).toEqual({ kind: 'failed' });
    expect(classifyBillingResponse(404, null)).toEqual({ kind: 'failed' });
    expect(classifyBillingResponse(200, null)).toEqual({ kind: 'failed' });
    expect(classifyBillingResponse(200, { hello: 1 })).toEqual({ kind: 'failed' });
  });

  test('ready needs both a summary and well-formed links', () => {
    expect(classifyBillingResponse(200, { ok: true, summary: summary(), links: LINKS }).kind).toBe('ready');
    expect(classifyBillingResponse(200, { ok: true, summary: summary(), links: null }).kind).toBe('failed');
  });

  test('a link that is not http(s) is never treated as a link', () => {
    const evil = { ...LINKS, cancel: 'javascript:alert(1)' };
    expect(classifyBillingResponse(200, { ok: true, summary: summary(), links: evil }).kind).toBe('failed');
    expect(classifyBillingResponse(200, { ok: false, links: evil })).toEqual({ kind: 'unavailable', links: null });
  });

  test('unavailable keeps the links so the user still has a way to their account', () => {
    expect(classifyBillingResponse(200, { ok: false, error: 'x', links: LINKS })).toEqual({ kind: 'unavailable', links: LINKS });
    expect(classifyBillingResponse(200, { ok: false, error: 'x', links: null })).toEqual({ kind: 'unavailable', links: null });
  });
});

describe('the Settings tab', () => {
  test('is hidden only when the daemon has said the install is self-hosted', () => {
    expect(billingTabVisible('self')).toBe(false);
    expect(billingTabVisible('ready')).toBe(true);
    // Hosted but not connected still has somewhere to point the user.
    expect(billingTabVisible('unavailable')).toBe(true);
    // Not known yet (or the read is failing): never hide a hosted user's page.
    expect(billingTabVisible('unknown')).toBe(true);
  });

  test('a self-hosted answer is re-asked rarely, so a brain that becomes hosted gets its tab back without a reload', () => {
    const t0 = 1_000_000;
    expect(billingRecheckDue('self', t0, t0 + 60_000)).toBe(false);
    expect(billingRecheckDue('self', t0, t0 + SELF_HOSTED_RECHECK_MS - 1)).toBe(false);
    expect(billingRecheckDue('self', t0, t0 + SELF_HOSTED_RECHECK_MS)).toBe(true);
    // Everything else polls as usual.
    for (const state of ['unknown', 'ready', 'unavailable'] as const) {
      expect(billingRecheckDue(state, t0, t0 + 1)).toBe(true);
    }
  });
});

describe('state', () => {
  test('maps processor statuses onto the design lifecycle', () => {
    expect(billingState(null)).toBe('none');
    expect(billingState(sub())).toBe('active');
    expect(billingState(sub({ status: 'trialing' }))).toBe('active');
    expect(billingState(sub({ cancelAtPeriodEnd: true }))).toBe('canceling');
    expect(billingState(sub({ cancelAt: '2026-10-01T00:00:00.000Z' }))).toBe('canceling');
    expect(billingState(sub({ status: 'past_due' }))).toBe('past_due');
    expect(billingState(sub({ status: 'unpaid' }))).toBe('past_due');
    expect(billingState(sub({ status: 'incomplete' }))).toBe('incomplete');
    expect(billingState(sub({ status: 'canceled' }))).toBe('none');
  });

  test('a scheduled cancel ends at cancelAt when Stripe states one, else the period end', () => {
    expect(endsAt(sub({ cancelAt: '2026-09-20T00:00:00.000Z' }))).toBe('2026-09-20T00:00:00.000Z');
    expect(endsAt(sub())).toBe('2026-10-01T00:00:00.000Z');
  });

  test('active is quiet: no banner', () => {
    expect(bannerFor(summary(), NOW)).toBeNull();
    expect(bannerFor(summary({ subscription: null }), NOW)).toBeNull();
  });

  test('past due asks for a card and names the grace date while it is ahead', () => {
    const b = bannerFor(summary({ subscription: sub({ status: 'past_due', graceUntil: '2026-09-17T00:00:00.000Z' }) }), NOW)!;
    expect(b.tone).toBe('warn');
    expect(b.action.link).toBe('paymentMethod');
    expect(b.message).toContain('stays online until');
  });

  test('a grace window or cancel date already behind now is never promised', () => {
    const lapsed = summary({ subscription: sub({ status: 'past_due', graceUntil: '2026-09-05T00:00:00.000Z' }) });
    expect(bannerFor(lapsed, NOW)!.message).not.toContain('until');
    expect(planMeta(lapsed, NOW)).not.toContain('until');
    const ended = summary({ subscription: sub({ cancelAtPeriodEnd: true, cancelAt: '2026-09-09T00:00:00.000Z' }) });
    expect(bannerFor(ended, NOW)!.message).not.toContain('until');
    expect(planMeta(ended, NOW)).not.toContain('Ends **');
  });

  test('a scheduled cancel is neutral (a choice, not a fault) and offers resume', () => {
    const b = bannerFor(summary({ subscription: sub({ cancelAtPeriodEnd: true }) }), NOW)!;
    expect(b.tone).toBe('neutral');
    expect(b.action.link).toBe('manage');
    expect(b.message).toContain('access until');
  });

  test('an incomplete first payment speaks up', () => {
    const b = bannerFor(summary({ subscription: sub({ status: 'incomplete' }) }), NOW)!;
    expect(b.tone).toBe('warn');
    expect(b.action.link).toBe('manage');
  });

  test('the plan line says what happens next', () => {
    expect(planMeta(summary(), NOW)).toContain('Renews');
    expect(planMeta(summary(), NOW)).toContain('Visa •••• 4242');
    expect(
      planMeta(summary({ upcomingInvoice: { amountDueCents: 1299, currency: 'usd', date: '2026-10-01T00:00:00.000Z' } }), NOW),
    ).toContain('Next charge');
    // A preview without a date falls back to the renewal date, never "on null".
    const undated = planMeta(summary({ upcomingInvoice: { amountDueCents: 1299, currency: 'usd', date: null } }), NOW);
    expect(undated).toContain('Renews');
    expect(undated).not.toContain('null');
    expect(planMeta(summary({ subscription: sub({ cancelAtPeriodEnd: true }) }), NOW)).toContain('Ends');
    expect(planMeta(summary({ subscription: sub({ status: 'past_due', graceUntil: null }) }), NOW)).toContain('Payment failed');
    expect(planMeta(summary({ subscription: null }), NOW)).toContain("don't have a subscription");
  });
});

describe('the charged card and attention', () => {
  test('the charged card is the default, or the only card; otherwise nobody claims to know', () => {
    const backup = card({ brand: 'mastercard', last4: '5454', isDefault: false });
    expect(chargedCard(summary({ paymentMethods: [backup, card()] }))?.last4).toBe('4242');
    expect(chargedCard(summary({ paymentMethods: [card({ isDefault: false })] }))?.last4).toBe('4242');
    expect(chargedCard(summary({ paymentMethods: [card({ isDefault: false }), backup] }))).toBeNull();
    expect(chargedCard(summary({ paymentMethods: null }))).toBeNull();
    // With no known card the plan line names none.
    expect(planMeta(summary({ paymentMethods: [card({ isDefault: false }), backup] }), NOW)).not.toContain('••••');
  });

  test('"All good" is withheld when the next charge has nowhere good to go', () => {
    expect(needsAttention(summary())).toBe(false);
    expect(needsAttention(summary({ paymentMethods: [] }))).toBe(true);
    expect(needsAttention(summary({ paymentMethods: null }))).toBe(true);
    // The charged card expires before the renewal on Oct 1.
    expect(needsAttention(summary({ paymentMethods: [card({ expMonth: 9, expYear: 2026 })] }))).toBe(true);
    // A BACKUP card expiring is not the charge's problem.
    expect(
      needsAttention(summary({ paymentMethods: [card(), card({ last4: '1111', expMonth: 9, expYear: 2026, isDefault: false })] })),
    ).toBe(false);
    // Only an active, renewing plan has a next charge to worry about.
    expect(needsAttention(summary({ subscription: sub({ cancelAtPeriodEnd: true }), paymentMethods: [] }))).toBe(false);
  });

  test('the next charge is the preview date, else the renewal of an active plan', () => {
    expect(nextChargeDate(summary())).toBe('2026-10-01T00:00:00.000Z');
    expect(
      nextChargeDate(summary({ upcomingInvoice: { amountDueCents: 1, currency: 'usd', date: '2026-09-30T00:00:00.000Z' } })),
    ).toBe('2026-09-30T00:00:00.000Z');
    expect(nextChargeDate(summary({ subscription: sub({ cancelAtPeriodEnd: true }) }))).toBeNull();
  });
});

describe('a lifetime plan (AppSumo)', () => {
  const life = (active = true, changePlanUrl: string | null = 'https://appsumo.com/account/products/') =>
    active ? { active, tier: 2, changePlanUrl } : { active, tier: null, changePlanUrl: null };

  test('Stripe actions show for a Stripe plan, or a lifetime plan with a live Stripe subscription, never otherwise', () => {
    expect(stripeActionsShown(summary())).toBe(true);
    // An older daemon sends neither field.
    expect(stripeActionsShown(summary({ lifetime: undefined, stripeManageable: undefined }))).toBe(true);
    expect(stripeActionsShown(summary({ lifetime: null, stripeManageable: false }))).toBe(true);
    expect(stripeActionsShown(summary({ lifetime: life(), stripeManageable: false }))).toBe(false);
    expect(stripeActionsShown(summary({ lifetime: life() }))).toBe(false);
    expect(stripeActionsShown(summary({ lifetime: life(false), stripeManageable: false }))).toBe(false);
    expect(stripeActionsShown(summary({ lifetime: life(), stripeManageable: true }))).toBe(true);
  });

  test('active: a Lifetime state that never renews, with the AppSumo change-plan page when there is one', () => {
    const s = summary({ lifetime: life(), stripeManageable: false });
    expect(lifetimeView(s)).toEqual({
      active: true,
      chip: { tone: 'ok', label: 'Lifetime' },
      changePlanUrl: 'https://appsumo.com/account/products/',
      note: null,
      alsoStripe: null,
      addOns: null,
      manageStripe: false,
    });
    expect(planMeta(s, NOW)).toBe('Lifetime plan from AppSumo · never renews');
    expect(lifetimeView(summary({ lifetime: life(true, null) }))).toMatchObject({
      changePlanUrl: null,
      note: 'Plan changes happen in your AppSumo account.',
    });
    // https only, checked here too.
    expect(lifetimeView(summary({ lifetime: life(true, 'http://appsumo.com/x') }))).toMatchObject({
      changePlanUrl: null,
      note: 'Plan changes happen in your AppSumo account.',
    });
    expect(lifetimeView(summary({ lifetime: life(true, 'javascript:alert(1)') }))?.changePlanUrl).toBeNull();
    expect(lifetimeView(summary())).toBeNull();
  });

  test('ended: says so, and offers nothing to change', () => {
    const s = summary({ subscription: sub({ status: 'canceled', currentPeriodEnd: null }), lifetime: life(false) });
    expect(lifetimeView(s)).toEqual({
      active: false,
      chip: { tone: 'neutral', label: 'Ended' },
      changePlanUrl: null,
      note: null,
      alsoStripe: null,
      addOns: null,
      manageStripe: false,
    });
    expect(planMeta(s, NOW)).toBe('Lifetime plan ended');
  });

  test('with a live Stripe subscription too, from a control plane that predates stripeBase: the lifetime card stays, plus the line about the Stripe one', () => {
    const v = lifetimeView(summary({ lifetime: life(), stripeManageable: true }))!;
    expect(v.chip.label).toBe('Lifetime');
    expect(v.alsoStripe).toBe(
      "You also have a Stripe subscription. Cancel it there if you don't need it, so you aren't billed for both.",
    );
    expect(v.manageStripe).toBe(true);
    expect(v.addOns).toBeNull();
    // stripeBase null reads the same as absent.
    expect(lifetimeView(summary({ lifetime: life(), stripeManageable: true, stripeBase: null }))!.alsoStripe).toBe(v.alsoStripe);
  });

  test('no renewal, no next charge, no card worry, no Stripe banner', () => {
    const s = summary({
      lifetime: life(),
      paymentMethods: [],
      upcomingInvoice: { amountDueCents: 999, currency: 'usd', date: '2026-10-01T00:00:00.000Z' },
    });
    expect(nextChargeDate(s)).toBeNull();
    expect(needsAttention(s)).toBe(false);
    expect(planMeta(s, NOW)).not.toContain('Renews');
    expect(bannerFor({ ...s, subscription: sub({ status: 'past_due' }) }, NOW)).toBeNull();
    // A live Stripe subscription next to it keeps its banner.
    expect(bannerFor({ ...s, stripeManageable: true, subscription: sub({ status: 'past_due' }) }, NOW)?.action.link).toBe(
      'paymentMethod',
    );
  });
});

describe('a lifetime plan beside Stripe (coexistence)', () => {
  const life = { active: true, tier: 2, changePlanUrl: 'https://appsumo.com/account/products/' };
  const basePlan = { key: 'base', name: 'Base', quantity: 1, prices: [{ interval: 'month', unitAmount: 999, currency: 'usd' }] };
  const renewal = (over: Partial<BillingStripeBaseRenewal> = {}): BillingStripeBaseRenewal => ({
    status: 'active',
    renews: true,
    cancelAtPeriodEnd: false,
    cancelAt: null,
    currentPeriodEnd: '2026-10-01T00:00:00.000Z',
    endsAt: null,
    base: basePlan,
    addOns: [],
    addOnsAlsoEnd: false,
    ...over,
  });
  const coexist = (over: Partial<BillingCoexistence> = {}): BillingCoexistence => ({
    base: 'stripe',
    lifetime: { tier: 2, state: 'on_hold' },
    stripeBaseRenewal: renewal(),
    stripeAddOns: false,
    stranded: false,
    ...over,
  });
  /** A Stripe base in use, the lifetime plan on hold: `lifetime` is null (it describes the plan in use). */
  const doubleBase = (over: Partial<BillingCoexistence> = {}, sOver: Partial<BillingSummary> = {}) =>
    summary({ lifetime: null, stripeManageable: true, stripeBase: true, coexistence: coexist(over), ...sOver });
  /** The lifetime plan in use, Stripe add-ons stacked on it. */
  const lifetimeAddOns = () =>
    summary({
      subscription: sub({ currentPeriodStart: null, currentPeriodEnd: null }),
      lifetime: life,
      stripeManageable: true,
      stripeBase: false,
      coexistence: coexist({ base: 'lifetime', lifetime: { tier: 2, state: 'in_use' }, stripeBaseRenewal: null, stripeAddOns: true }),
    });

  test('lifetime only, from a current control plane: no line, no Stripe action, no banner', () => {
    const s = summary({
      lifetime: life,
      stripeManageable: false,
      stripeBase: false,
      coexistence: coexist({ base: 'lifetime', lifetime: { tier: 2, state: 'in_use' }, stripeBaseRenewal: null }),
    });
    expect(lifetimeView(s)).toMatchObject({ alsoStripe: null, addOns: null, manageStripe: false });
    expect(coexistBanner(s, NOW)).toBeNull();
    expect(heldLifetime(s)).toBeNull();
    expect(stripeActionsShown(s)).toBe(false);
  });

  test('lifetime + Stripe add-ons only: the lifetime card, "add-ons, billed monthly" and Manage Stripe subscription, NO warning', () => {
    const s = lifetimeAddOns();
    const v = lifetimeView(s)!;
    expect(v.chip.label).toBe('Lifetime');
    expect(v.alsoStripe).toBeNull();
    expect(v.addOns).toBe('Plus add-ons, billed monthly through Stripe.');
    expect(v.manageStripe).toBe(true);
    expect(coexistBanner(s, NOW)).toBeNull();
    expect(heldLifetime(s)).toBeNull();
    // Update card and the portal stay: Stripe bills those add-ons.
    expect(stripeActionsShown(s)).toBe(true);
    expect(planMeta(s, NOW)).toBe('Lifetime plan from AppSumo · never renews');
  });

  test('a live Stripe subscription that is neither base nor add-on (stripeBase false, no add-ons) still gets its portal, with no line', () => {
    const s = { ...lifetimeAddOns(), coexistence: coexist({ base: 'lifetime', lifetime: { tier: 2, state: 'in_use' }, stripeBaseRenewal: null }) };
    expect(lifetimeView(s)).toMatchObject({ alsoStripe: null, addOns: null, manageStripe: true });
  });

  test('the "also a Stripe subscription" line needs a Stripe BASE beside a lifetime plan', () => {
    // The rare race where the summary still describes the lifetime plan: the line and its portal.
    const both = summary({ lifetime: life, stripeManageable: true, stripeBase: true, coexistence: coexist() });
    expect(lifetimeView(both)).toMatchObject({
      alsoStripe: "You also have a Stripe subscription. Cancel it there if you don't need it, so you aren't billed for both.",
      addOns: null,
      manageStripe: true,
    });
    // stripeBase without coexistence.lifetime is not a double base.
    expect(lifetimeView({ ...both, coexistence: coexist({ lifetime: null }) })!.alsoStripe).toBeNull();
    expect(lifetimeView({ ...both, coexistence: null })!.alsoStripe).toBeNull();
    expect(lifetimeView({ ...both, stripeBase: false })!.alsoStripe).toBeNull();
  });

  test('Stripe base renewing, lifetime on hold: amber, names the plan and the tier, opens the billing page', () => {
    const s = doubleBase();
    expect(coexistBanner(s, NOW)).toEqual({
      tone: 'warn',
      message: "You're paying for **Base**; your lifetime Tier 2 plan is on hold and takes over when it ends.",
      action: { label: 'Manage renewal', link: 'page' },
    });
    // The Stripe plan's own card and actions stay as they are.
    expect(lifetimeView(s)).toBeNull();
    expect(stripeActionsShown(s)).toBe(true);
    expect(planMeta(s, NOW)).toContain('Renews');
  });

  test('amber mentions add-ons that end with the base when addOnsAlsoEnd', () => {
    const one = coexistBanner(doubleBase({ stripeBaseRenewal: renewal({ addOns: [{ key: 't', name: 'Tokens' }], addOnsAlsoEnd: true }) }), NOW)!;
    expect(one.message).toBe(
      "You're paying for **Base**; your lifetime Tier 2 plan is on hold and takes over when it ends. Stopping its renewal also ends Tokens, on the same subscription.",
    );
    const three = coexistBanner(
      doubleBase({
        stripeBaseRenewal: renewal({
          addOns: [{ key: 'd', name: 'Disk' }, { key: 's', name: 'Seats' }, { key: 't', name: 'Tokens' }],
          addOnsAlsoEnd: true,
        }),
      }),
      NOW,
    )!;
    expect(three.message).toContain('also ends Disk, Seats and Tokens,');
    // Add-ons on the base subscription that do not end with it are not mentioned.
    const keep = coexistBanner(doubleBase({ stripeBaseRenewal: renewal({ addOns: [{ key: 't', name: 'Tokens' }], addOnsAlsoEnd: false }) }), NOW)!;
    expect(keep.message).not.toContain('Tokens');
  });

  test('amber without a tier, a base name or the renewal part still warns, in plain words', () => {
    expect(coexistBanner(doubleBase({ lifetime: { tier: null, state: 'on_hold' }, stripeBaseRenewal: renewal({ base: null }) }), NOW)!.message).toBe(
      "You're paying for **a Stripe plan**; your lifetime plan is on hold and takes over when it ends.",
    );
    expect(coexistBanner(doubleBase({ stripeBaseRenewal: null }), NOW)!.tone).toBe('warn');
  });

  test('Stripe base set to end: neutral, the lifetime plan takes over on its date, no action', () => {
    const s = doubleBase(
      { stripeBaseRenewal: renewal({ renews: false, cancelAtPeriodEnd: true, endsAt: '2026-10-01T00:00:00.000Z' }) },
      { subscription: sub({ cancelAtPeriodEnd: true }) },
    );
    expect(coexistBanner(s, NOW)).toEqual({
      tone: 'neutral',
      message: `Your lifetime Tier 2 plan takes over on **${formatDate('2026-10-01T00:00:00.000Z')}**.`,
      action: null,
    });
    // The shell banner does not announce a loss of access that will not happen.
    expect(bannerFor(s, NOW)).toBeNull();
    // A plain Stripe cancel still gets it.
    expect(bannerFor({ ...s, coexistence: null, stripeBase: false }, NOW)?.message).toContain('canceled');
  });

  test('neutral names add-ons ending with it, and falls back when the date is missing or past', () => {
    const ending = (over: Partial<BillingStripeBaseRenewal>) =>
      coexistBanner(doubleBase({ stripeBaseRenewal: renewal({ renews: false, endsAt: '2026-10-01T00:00:00.000Z', ...over }) }), NOW)!.message;
    expect(ending({ addOns: [{ key: 't', name: 'Tokens' }], addOnsAlsoEnd: true })).toBe(
      `Your lifetime Tier 2 plan takes over on **${formatDate('2026-10-01T00:00:00.000Z')}**. Tokens ends with Base.`,
    );
    expect(ending({ addOns: [{ key: 'd', name: 'Disk' }, { key: 't', name: 'Tokens' }], addOnsAlsoEnd: true })).toContain('Disk and Tokens end with Base.');
    expect(ending({ endsAt: null })).toBe('Your lifetime Tier 2 plan takes over when **Base** ends.');
    expect(ending({ endsAt: '2026-09-01T00:00:00.000Z' })).toBe('Your lifetime Tier 2 plan takes over when **Base** ends.');
  });

  test('stranded add-ons: red, a hosting plan is needed, opens the billing page', () => {
    const s = summary({
      lifetime: null,
      stripeManageable: true,
      stripeBase: false,
      coexistence: coexist({ base: 'none', lifetime: null, stripeBaseRenewal: null, stripeAddOns: true, stranded: true }),
    });
    expect(coexistBanner(s, NOW)).toEqual({
      tone: 'danger',
      message: "**Your add-ons need a hosting plan.** Add one on your account's billing page to bring Pillow back.",
      action: { label: 'Add a hosting plan', link: 'page' },
    });
  });

  test('a lifetime plan on hold stays visible even though `lifetime` is null', () => {
    expect(heldLifetime(doubleBase())).toBe('Your lifetime Tier 2 plan from AppSumo is on hold while your Stripe plan is in use.');
    expect(heldLifetime(doubleBase({ lifetime: { tier: null, state: 'on_hold' } }))).toBe(
      'Your lifetime plan from AppSumo is on hold while your Stripe plan is in use.',
    );
    expect(heldLifetime(doubleBase({ lifetime: { tier: 2, state: 'in_use' } }))).toBeNull();
    expect(heldLifetime(lifetimeAddOns())).toBeNull();
  });

  test('Stripe only, from a current control plane: nothing new', () => {
    const s = summary({ lifetime: null, stripeManageable: true, stripeBase: true, coexistence: coexist({ lifetime: null }) });
    expect(coexistBanner(s, NOW)).toBeNull();
    expect(heldLifetime(s)).toBeNull();
    expect(lifetimeView(s)).toBeNull();
    expect(stripeActionsShown(s)).toBe(true);
  });

  test('an older control plane (no stripeBase, no coexistence): today\'s behaviour exactly', () => {
    const old = summary({ lifetime: life, stripeManageable: true });
    expect(knowsStripeBase(old)).toBe(false);
    expect(lifetimeView(old)).toMatchObject({
      alsoStripe: "You also have a Stripe subscription. Cancel it there if you don't need it, so you aren't billed for both.",
      addOns: null,
      manageStripe: true,
    });
    expect(lifetimeView(summary({ lifetime: life, stripeManageable: false }))).toMatchObject({ alsoStripe: null, manageStripe: false });
    expect(coexistBanner(old, NOW)).toBeNull();
    expect(heldLifetime(old)).toBeNull();
    expect(coexistBanner(summary(), NOW)).toBeNull();
    // Coexistence without stripeBase (a half-read summary) never invents a double base.
    expect(coexistBanner(summary({ coexistence: coexist() }), NOW)).toBeNull();
  });
});

describe('money and cards', () => {
  test('money is formatted in the processor currency and its own exponent; an unknown code does not throw', () => {
    expect(formatMoney(999, 'usd')).toContain('9.99');
    expect(formatMoney(999, 'eur')).toContain('9.99');
    // Zero-decimal: 500 JPY is ¥500, not ¥5.
    expect(formatMoney(500, 'jpy')).toContain('500');
    expect(formatMoney(999, 'not-a-currency')).toBe('9.99 NOT-A-CURRENCY');
  });

  test('a single recurring total only when every plan shares currency and interval', () => {
    const base = { key: 'b', name: 'Base', quantity: 1, prices: [{ interval: 'month', unitAmount: 999, currency: 'usd' }] };
    const disk = { key: 'd', name: 'Disk', quantity: 2, prices: [{ interval: 'month', unitAmount: 300, currency: 'usd' }] };
    expect(recurringTotal([base, disk])).toEqual({ interval: 'month', unitAmount: 1599, currency: 'usd' });
    expect(recurringTotal([base, { ...disk, prices: [{ interval: 'month', unitAmount: 300, currency: 'eur' }] }])).toBeNull();
    expect(recurringTotal([base, { ...disk, prices: [] }])).toBeNull();
    expect(recurringTotal([])).toBeNull();
    expect(planTitle([base, disk])).toBe('Base + Disk × 2');
    expect(planTitle([])).toBe('No active plan');
  });

  test('expiry is the END of the stated month', () => {
    expect(formatExpiry(card())).toBe('08 / 27');
    expect(formatExpiry(card({ expMonth: null }))).toBeNull();
    // Expires Aug 2027: still valid on Aug 31, gone on Sep 1.
    expect(cardExpiresBefore(card(), '2027-08-31T23:00:00.000Z')).toBe(false);
    expect(cardExpiresBefore(card(), '2027-09-01T00:00:00.000Z')).toBe(true);
    expect(cardExpiresBefore(card({ expMonth: 12, expYear: 2027 }), '2028-01-01T00:00:00.000Z')).toBe(true);
    expect(cardExpiresBefore(card(), null)).toBe(false);
  });

  test('brands read like words', () => {
    expect(brandLabel('visa')).toBe('Visa');
    expect(brandLabel('amex')).toBe('American Express');
    expect(brandLabel('sepa_debit')).toBe('Sepa debit');
    expect(brandLabel('')).toBe('Card');
  });

  test('a payment shows gross with its tax; a refund reads as a refund', () => {
    const p = { id: '1', amountCents: 833, taxCents: 166, currency: 'usd', paidAt: '2026-09-01T00:00:00.000Z', invoiceNumber: null, invoiceUrl: null, invoicePdfUrl: null };
    const row = paymentRow(p);
    expect(row.amount).toContain('9.99');
    expect(row.tax).toContain('1.66');
    expect(row.label).toBe('Payment');
    expect(paymentRow({ ...p, invoiceNumber: 'AB-1' }).label).toBe('Invoice AB-1');
    const refund = paymentRow({ ...p, amountCents: -833, taxCents: -166 });
    expect(refund.refund).toBe(true);
    expect(refund.label).toBe('Refund');
    expect(refund.tax).toBeNull();
  });

  test('Invoice and PDF open the deep links, for every payment that has them, and never for a refund', () => {
    const links = { hosted: 'https://app.example/billing?invoice=1&kind=hosted', pdf: 'https://app.example/billing?invoice=1&kind=pdf' };
    const p = { id: '1', amountCents: 833, taxCents: 166, currency: 'usd', paidAt: '2026-09-01T00:00:00.000Z', invoiceNumber: 'AB-1', invoiceUrl: null, invoicePdfUrl: null, invoiceLinks: links };
    expect(invoiceLinksOf(p)).toEqual(links);
    // The stored Stripe links are never what opens, even when they are there.
    expect(invoiceLinksOf({ ...p, invoiceUrl: 'https://invoice.stripe.com/i/x', invoicePdfUrl: 'https://pay.stripe.com/x' })).toEqual(links);
    expect(invoiceLinksOf({ ...p, invoiceUrl: 'https://invoice.stripe.com/i/x', invoiceLinks: null })).toBeNull();
    // An older daemon sends no deep links.
    const { invoiceLinks: _l, ...older } = p;
    expect(invoiceLinksOf(older)).toBeNull();
    expect(invoiceLinksOf({ ...p, amountCents: -833, taxCents: -166 })).toBeNull();
    expect(invoiceLinksOf({ ...p, invoiceLinks: { ...links, pdf: 'javascript:alert(1)' } })).toBeNull();
    expect(invoiceLinksOf({ ...p, invoiceLinks: { ...links, hosted: 7 as unknown as string } })).toBeNull();
  });

  test('bold markers split into segments', () => {
    expect(boldSegments('a **b** c')).toEqual([
      { text: 'a ', bold: false },
      { text: 'b', bold: true },
      { text: ' c', bold: false },
    ]);
  });
});
