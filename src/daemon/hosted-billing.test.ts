import { describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import type { JarvisConfig } from '../config/types.ts';
import {
  BILLING_CACHE_MS,
  BILLING_FRESH_MIN_MS,
  billingLinks,
  invoiceLink,
  makeHostedBillingReader,
  parseHostedBillingSummary,
  readHostedBillingConfig,
  withInvoiceLinks,
} from './hosted-billing.ts';

const SECRET = 'a'.repeat(64);
const configWith = (over: Record<string, unknown> = {}): JarvisConfig =>
  ({
    usejarvis_billing: {
      url: 'https://cp.example/api/billing/instance',
      instance_id: 'inst-1',
      secret: SECRET,
      page_url: 'https://app.example/billing',
      ...over,
    },
  }) as unknown as JarvisConfig;

/** What the control plane answers today (no later-added fields). */
const SUMMARY = {
  account: { email: 'owner@example.com' },
  subscription: { status: 'active', currentPeriodEnd: '2026-10-01T00:00:00.000Z', graceUntil: null },
  plans: [
    {
      key: 'base',
      name: 'Base',
      quantity: 1,
      prices: [{ interval: 'month', unitAmount: 999, currency: 'usd' }],
    },
  ],
  paymentMethods: [{ brand: 'visa', last4: '4242', expMonth: 8, expYear: 2027 }],
  payments: [
    { id: 'p1', amountCents: 833, taxCents: 166, currency: 'usd', paidAt: '2026-09-01T00:00:00.000Z' },
  ],
};

function stubFetch(reply: () => Response) {
  const calls: Array<{ url: string; body: string; signature: string | null }> = [];
  const fn = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    calls.push({
      url: String(input),
      body: String(init?.body ?? ''),
      signature: new Headers(init?.headers).get('x-jarvis-signature'),
    });
    return reply();
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const ok = () => new Response(JSON.stringify(SUMMARY), { status: 200 });

describe('hosted billing config', () => {
  test('all four fields or billing is OFF', () => {
    expect(readHostedBillingConfig(configWith())).toEqual({
      url: 'https://cp.example/api/billing/instance',
      instanceId: 'inst-1',
      secret: SECRET,
      pageUrl: 'https://app.example/billing',
    });
    for (const key of ['url', 'instance_id', 'secret', 'page_url']) {
      expect(readHostedBillingConfig(configWith({ [key]: '  ' }))).toBeNull();
      expect(readHostedBillingConfig(configWith({ [key]: undefined }))).toBeNull();
    }
    expect(readHostedBillingConfig({} as JarvisConfig)).toBeNull();
    // An unquoted scalar that YAML parsed as a number is not a string.
    expect(readHostedBillingConfig(configWith({ secret: 1234 }))).toBeNull();
  });

  test('the page becomes a clickable link, so only http(s) may pass; the endpoint is https only', () => {
    expect(readHostedBillingConfig(configWith({ page_url: 'javascript:alert(1)' }))).toBeNull();
    expect(readHostedBillingConfig(configWith({ page_url: 'http://localhost:3000/billing' }))).not.toBeNull();
    expect(readHostedBillingConfig(configWith({ url: 'http://cp.example/api/billing/instance' }))).toBeNull();
  });

  test('links carry the action on the account page, keeping its own query', () => {
    const links = billingLinks('https://app.example/billing?ref=brain');
    expect(links.page).toBe('https://app.example/billing?ref=brain');
    expect(new URL(links.cancel).searchParams.get('action')).toBe('cancel');
    expect(new URL(links.cancel).searchParams.get('ref')).toBe('brain');
    expect(new URL(links.paymentMethod).searchParams.get('action')).toBe('payment-method');
    expect(new URL(links.changePlan).searchParams.get('action')).toBe('change-plan');
    expect(new URL(links.manage).searchParams.get('action')).toBe('manage');
  });
});

describe('invoice deep links', () => {
  test('carry the payment id and kind on the account page, encoded, keeping its own query', () => {
    const hosted = new URL(invoiceLink('https://app.example/billing?ref=brain', 'a&b c#d', 'hosted'));
    expect(hosted.origin + hosted.pathname).toBe('https://app.example/billing');
    expect(hosted.searchParams.get('ref')).toBe('brain');
    expect(hosted.searchParams.get('invoice')).toBe('a&b c#d');
    expect(hosted.searchParams.get('kind')).toBe('hosted');
    expect(hosted.hash).toBe('');
    expect(invoiceLink('https://app.example/billing', 'p1', 'pdf')).toBe(
      'https://app.example/billing?invoice=p1&kind=pdf',
    );
    // One value each, even if the page URL already named one.
    const again = new URL(invoiceLink('https://app.example/billing?invoice=old&kind=x', 'p2', 'hosted'));
    expect(again.searchParams.getAll('invoice')).toEqual(['p2']);
    expect(again.searchParams.getAll('kind')).toEqual(['hosted']);
  });

  test('every invoice payment gets both links, whether or not Stripe links were stored; refunds and plain payments none', () => {
    const base = { amountCents: 833, taxCents: 166, currency: 'usd', paidAt: '2026-09-01T00:00:00.000Z' };
    const id = (n: number) => `0000000${n}-aaaa-4bbb-8ccc-${String(n).padStart(12, 'd')}`;
    const s = parseHostedBillingSummary({
      ...SUMMARY,
      payments: [
        { ...base, id: id(1), invoiceNumber: 'AB-1' },
        { ...base, id: id(2), invoicePdfUrl: 'https://pay.stripe.com/x/pdf' },
        { ...base, id: id(3), invoiceUrl: 'https://invoice.stripe.com/i/x' },
        { ...base, id: id(4), amountCents: 0, taxCents: 0, invoiceNumber: 'AB-0' },
        { ...base, id: id(5) },
        { ...base, id: id(6), amountCents: -833, taxCents: -166, invoiceNumber: 'AB-1' },
        // No id from the control plane: nothing the page could look up.
        { ...base, invoiceNumber: 'AB-2' },
      ],
    })!;
    const links = withInvoiceLinks(s, 'https://app.example/billing').payments.map((p) => p.invoiceLinks);
    const link = (id: string) => ({
      hosted: `https://app.example/billing?invoice=${id}&kind=hosted`,
      pdf: `https://app.example/billing?invoice=${id}&kind=pdf`,
    });
    expect(links).toEqual([link(id(1)), link(id(2)), link(id(3)), link(id(4)), null, null, null]);
    // The stored links are kept as sent, and the parsed summary is not changed.
    expect(s.payments[1]?.invoicePdfUrl).toBe('https://pay.stripe.com/x/pdf');
    expect(s.payments[0]?.invoiceLinks).toBeUndefined();
  });

  test('only a uuid-shaped payment id gets links, the only id the account page looks up', () => {
    const base = { amountCents: 833, taxCents: 166, currency: 'usd', paidAt: '2026-09-01T00:00:00.000Z', invoiceNumber: 'AB-1' };
    const ids = [
      '3f2b8c1e-9a4d-4e7f-b6a5-0c1d2e3f4a5b',
      '3F2B8C1E-9A4D-4E7F-B6A5-0C1D2E3F4A5B',
      'pay-1',
      '3f2b8c1e9a4d4e7fb6a50c1d2e3f4a5b',
      '{3f2b8c1e-9a4d-4e7f-b6a5-0c1d2e3f4a5b}',
      '3f2b8c1e-9a4d-4e7f-b6a5-0c1d2e3f4a5b&kind=pdf',
      '------------------------------------',
      '',
    ];
    const s = parseHostedBillingSummary({ ...SUMMARY, payments: ids.map((id) => ({ ...base, id })) })!;
    expect(withInvoiceLinks(s, 'https://app.example/billing').payments.map((p) => p.invoiceLinks !== null)).toEqual([
      true, true, false, false, false, false, false, false,
    ]);
  });

  test('invoiceLinks sent by the control plane are ignored: only the brain builds them, from page_url', () => {
    const forged = { hosted: 'https://evil.example/x', pdf: 'https://evil.example/y' };
    const base = { amountCents: 833, taxCents: 166, currency: 'usd', paidAt: '2026-09-01T00:00:00.000Z', invoiceLinks: forged };
    const s = parseHostedBillingSummary({
      ...SUMMARY,
      payments: [
        { ...base, id: '3f2b8c1e-9a4d-4e7f-b6a5-0c1d2e3f4a5b', invoiceNumber: 'AB-1' },
        { ...base, id: '4f2b8c1e-9a4d-4e7f-b6a5-0c1d2e3f4a5b' },
      ],
    })!;
    expect(s.payments.map((p) => p.invoiceLinks)).toEqual([undefined, undefined]);
    expect(withInvoiceLinks(s, 'https://app.example/billing').payments.map((p) => p.invoiceLinks)).toEqual([
      {
        hosted: 'https://app.example/billing?invoice=3f2b8c1e-9a4d-4e7f-b6a5-0c1d2e3f4a5b&kind=hosted',
        pdf: 'https://app.example/billing?invoice=3f2b8c1e-9a4d-4e7f-b6a5-0c1d2e3f4a5b&kind=pdf',
      },
      null,
    ]);
  });
});

describe('billing summary parsing', () => {
  test("today's control-plane shape parses, with later fields defaulted rather than undefined", () => {
    const s = parseHostedBillingSummary(SUMMARY)!;
    expect(s.account.email).toBe('owner@example.com');
    expect(s.subscription).toEqual({
      status: 'active',
      currentPeriodStart: null,
      currentPeriodEnd: '2026-10-01T00:00:00.000Z',
      cancelAtPeriodEnd: false,
      cancelAt: null,
      graceUntil: null,
      startedAt: null,
    });
    expect(s.upcomingInvoice).toBeNull();
    expect(s.paymentMethods).toEqual([{ brand: 'visa', last4: '4242', expMonth: 8, expYear: 2027, isDefault: false }]);
    expect(s.payments[0]).toMatchObject({ invoiceNumber: null, invoiceUrl: null, invoicePdfUrl: null });
  });

  test('the later-added details parse when present', () => {
    const s = parseHostedBillingSummary({
      ...SUMMARY,
      subscription: { ...SUMMARY.subscription, cancelAtPeriodEnd: true, cancelAt: '2026-10-01T00:00:00.000Z' },
      upcomingInvoice: { amountDueCents: 999, currency: 'usd', date: '2026-10-01T00:00:00.000Z' },
      paymentMethods: [{ ...SUMMARY.paymentMethods[0], isDefault: true }],
      payments: [
        {
          ...SUMMARY.payments[0],
          invoiceNumber: 'ABC-0001',
          invoiceUrl: 'https://invoice.stripe.com/i/x',
          invoicePdfUrl: 'https://pay.stripe.com/invoice/x/pdf',
        },
      ],
    })!;
    expect(s.subscription?.cancelAtPeriodEnd).toBe(true);
    expect(s.upcomingInvoice).toEqual({ amountDueCents: 999, currency: 'usd', date: '2026-10-01T00:00:00.000Z' });
    expect(s.paymentMethods?.[0]?.isDefault).toBe(true);
    expect(s.payments[0]?.invoiceUrl).toBe('https://invoice.stripe.com/i/x');
  });

  test('an invoice link that is not https is dropped, never rendered as a link', () => {
    const s = parseHostedBillingSummary({
      ...SUMMARY,
      payments: [{ ...SUMMARY.payments[0], invoiceUrl: 'javascript:alert(1)', invoicePdfUrl: 'http://x/pdf' }],
    })!;
    expect(s.payments[0]?.invoiceUrl).toBeNull();
    expect(s.payments[0]?.invoicePdfUrl).toBeNull();
  });

  test('an older control plane sends no lifetime: it reads as a Stripe plan, not manageable, subscription unchanged', () => {
    const s = parseHostedBillingSummary(SUMMARY)!;
    expect(s.lifetime).toBeNull();
    expect(s.stripeManageable).toBe(false);
  });

  test('a lifetime plan parses beside the pinned subscription, whose shape stays as it was', () => {
    const lifetime = { active: true, tier: 2, changePlanUrl: 'https://appsumo.com/account/products/' };
    const s = parseHostedBillingSummary({ ...SUMMARY, lifetime, stripeManageable: true })!;
    expect(s.lifetime).toEqual(lifetime);
    expect(s.stripeManageable).toBe(true);
    expect(Object.keys(s.subscription!).sort()).toEqual([
      'cancelAt',
      'cancelAtPeriodEnd',
      'currentPeriodEnd',
      'currentPeriodStart',
      'graceUntil',
      'startedAt',
      'status',
    ]);
  });

  test('a lifetime plan keeps only what it may show: https change-plan pages, integer tiers, nothing once ended', () => {
    const read = (lifetime: unknown, stripeManageable?: unknown) =>
      parseHostedBillingSummary({ ...SUMMARY, lifetime, stripeManageable });
    const live = { active: true, tier: 2, changePlanUrl: 'https://appsumo.com/x' };
    expect(read({ ...live, changePlanUrl: 'http://appsumo.com/x' })?.lifetime).toEqual({ ...live, changePlanUrl: null });
    expect(read({ ...live, changePlanUrl: 'javascript:alert(1)' })?.lifetime?.changePlanUrl).toBeNull();
    expect(read({ ...live, changePlanUrl: null })?.lifetime?.changePlanUrl).toBeNull();
    expect(read({ ...live, tier: 1.5 })?.lifetime?.tier).toBeNull();
    expect(read({ ...live, tier: '2' })?.lifetime?.tier).toBeNull();
    // Ended: the contract sends nulls; anything else is not offered either.
    expect(read({ active: false, tier: 2, changePlanUrl: 'https://appsumo.com/x' })?.lifetime).toEqual({
      active: false,
      tier: null,
      changePlanUrl: null,
    });
    // Malformed reads as none rather than as an invented plan.
    for (const bad of ['lifetime', 7, [], {}, { active: 'yes' }]) expect(read(bad)?.lifetime).toBeNull();
    for (const notTrue of [undefined, null, 'true', 1, false]) expect(read(null, notTrue)?.stripeManageable).toBe(false);
  });

  /** The coexistence fields as the control plane sends them (docs/BILLING.md "Wire contract"). */
  const COEXIST = {
    base: 'stripe',
    lifetime: { tier: 2, state: 'on_hold' },
    stripeBaseRenewal: {
      status: 'active',
      renews: true,
      cancelAtPeriodEnd: false,
      cancelAt: null,
      currentPeriodEnd: '2026-11-01T00:00:00.000Z',
      endsAt: null,
      base: { key: 'base', name: 'Base', quantity: 1, prices: [{ interval: 'month', unitAmount: 999, currency: 'usd' }] },
      addOns: [{ key: 'tokens', name: 'Tokens' }],
      addOnsAlsoEnd: true,
    },
    stripeAddOns: true,
    stranded: false,
  };

  test('an older control plane sends no stripeBase or coexistence: both read as unknown (null), not as false', () => {
    const s = parseHostedBillingSummary(SUMMARY)!;
    expect(s.stripeBase).toBeNull();
    expect(s.coexistence).toBeNull();
  });

  test('stripeBase and coexistence parse beside lifetime, the subscription shape unchanged', () => {
    const s = parseHostedBillingSummary({ ...SUMMARY, lifetime: null, stripeManageable: true, stripeBase: true, coexistence: COEXIST })!;
    expect(s.stripeBase).toBe(true);
    expect(s.coexistence).toEqual({
      base: 'stripe',
      lifetime: { tier: 2, state: 'on_hold' },
      // Absent from a control plane that predates seats: no seat, nothing on hold.
      orgSeat: null,
      stripeBaseRenewal: { ...COEXIST.stripeBaseRenewal, onHold: false },
      stripeAddOns: true,
      stranded: false,
    });
    expect(parseHostedBillingSummary({ ...SUMMARY, stripeBase: false })!.stripeBase).toBe(false);
    expect(Object.keys(s.subscription!)).not.toContain('coexistence');
  });

  test('a malformed coexistence part reads as absent and the rest of it, and the summary, stays', () => {
    const read = (coexistence: unknown, stripeBase: unknown = true) =>
      parseHostedBillingSummary({ ...SUMMARY, stripeBase, coexistence });
    for (const bad of ['x', 7, [], null]) expect(read(bad)!.coexistence).toBeNull();
    for (const notBool of ['true', 1, null, undefined]) {
      expect(parseHostedBillingSummary({ ...SUMMARY, stripeBase: notBool, coexistence: COEXIST })!.stripeBase).toBeNull();
    }
    // Unknown base, unknown lifetime state, a lifetime that is not an object.
    expect(read({ ...COEXIST, base: 'appsumo' })!.coexistence!.base).toBeNull();
    expect(read({ ...COEXIST, lifetime: { tier: 2, state: 'paused' } })!.coexistence!.lifetime).toBeNull();
    expect(read({ ...COEXIST, lifetime: 'on_hold' })!.coexistence!.lifetime).toBeNull();
    // A tier that is not an integer reads as none; the state stays.
    for (const tier of [1.5, '2', null]) {
      expect(read({ ...COEXIST, lifetime: { tier, state: 'on_hold' } })!.coexistence!.lifetime).toEqual({ tier: null, state: 'on_hold' });
    }
    // A renewal without `renews` is dropped whole; the other parts stay.
    const noRenews = read({ ...COEXIST, stripeBaseRenewal: { ...COEXIST.stripeBaseRenewal, renews: 'yes' } })!.coexistence!;
    expect(noRenews.stripeBaseRenewal).toBeNull();
    expect(noRenews.lifetime).toEqual({ tier: 2, state: 'on_hold' });
    // Inside the renewal: bad dates, a nameless base, nameless add-ons drop alone.
    const r = read({
      ...COEXIST,
      stripeBaseRenewal: {
        ...COEXIST.stripeBaseRenewal,
        renews: false,
        cancelAtPeriodEnd: 'true',
        currentPeriodEnd: 'soon',
        endsAt: 'not a date',
        base: { key: 'base' },
        addOns: [{ key: 'disk' }, 'tokens', { key: 'tokens', name: 'Tokens' }],
      },
    })!.coexistence!.stripeBaseRenewal!;
    expect(r).toMatchObject({ renews: false, cancelAtPeriodEnd: false, currentPeriodEnd: null, endsAt: null, base: null });
    expect(r.addOns).toEqual([{ key: 'tokens', name: 'Tokens' }]);
    expect(r.addOnsAlsoEnd).toBe(true);
    // A blank base name reads as no base; a quantity below 1 reads as 1 (the Brief reader's rules).
    const base = (b: unknown) =>
      read({ ...COEXIST, stripeBaseRenewal: { ...COEXIST.stripeBaseRenewal, base: b } })!.coexistence!.stripeBaseRenewal!.base;
    expect(base({ key: 'base', name: '  ', quantity: 1, prices: [] })).toBeNull();
    expect(base({ key: 'base', name: 'Base', quantity: 0, prices: [] })?.quantity).toBe(1);
    // addOnsAlsoEnd needs add-ons it can name; a renewing base has no end date.
    const noAddOns = read({ ...COEXIST, stripeBaseRenewal: { ...COEXIST.stripeBaseRenewal, addOns: 'Tokens' } })!;
    expect(noAddOns.coexistence!.stripeBaseRenewal!.addOnsAlsoEnd).toBe(false);
    const renewingEnd = read({ ...COEXIST, stripeBaseRenewal: { ...COEXIST.stripeBaseRenewal, endsAt: '2026-11-01T00:00:00.000Z' } })!;
    expect(renewingEnd.coexistence!.stripeBaseRenewal!.endsAt).toBeNull();
    // Flags are true only when the wire says true.
    const flags = read({ ...COEXIST, stripeAddOns: 'true', stranded: 1 })!.coexistence!;
    expect([flags.stripeAddOns, flags.stranded]).toEqual([false, false]);
  });

  /** An organization seat in use, as the control plane sends it (docs/ORG-SEATS.md). */
  const SEAT = {
    ...SUMMARY,
    plans: [{ key: 'team', name: 'Team', quantity: 1, prices: [] }],
    paymentMethods: [],
    payments: [],
    lifetime: null,
    orgSeat: { orgName: 'Acme' },
    stripeManageable: false,
    stripeBase: false,
    coexistence: {
      base: 'org',
      lifetime: null,
      orgSeat: { orgName: 'Acme', planName: 'Team' },
      stripeBaseRenewal: null,
      stripeAddOnRenewal: null,
      stripeSubscriptions: 0,
      stripeAddOns: false,
      stranded: false,
    },
  };

  test('an older control plane sends no orgSeat: it reads as none, the rest unchanged', () => {
    const s = parseHostedBillingSummary(SUMMARY)!;
    expect(s.orgSeat).toBeNull();
    expect(s.plans[0]!.prices).toHaveLength(1);
  });

  test('a seat in use parses: orgSeat, base org, the seat in coexistence, plans with no prices', () => {
    const s = parseHostedBillingSummary(SEAT)!;
    expect(s.orgSeat).toEqual({ orgName: 'Acme' });
    expect(s.coexistence).toEqual({
      base: 'org',
      lifetime: null,
      orgSeat: { orgName: 'Acme', planName: 'Team' },
      stripeBaseRenewal: null,
      stripeAddOns: false,
      stranded: false,
    });
    expect(s.plans).toEqual([{ key: 'team', name: 'Team', quantity: 1, prices: [] }]);
    expect(s.stripeManageable).toBe(false);
    // The pinned subscription shape stays as it was.
    expect(Object.keys(s.subscription!)).not.toContain('orgSeat');
  });

  test('a seat with a personal Stripe plan on hold parses onHold, and with add-ons stays manageable', () => {
    const held = parseHostedBillingSummary({
      ...SEAT,
      stripeManageable: true,
      stripeBase: true,
      coexistence: {
        ...SEAT.coexistence,
        stripeBaseRenewal: { ...COEXIST.stripeBaseRenewal, onHold: true, graceUntil: null, interval: 'month' },
      },
    })!;
    expect(held.coexistence!.stripeBaseRenewal).toEqual({ ...COEXIST.stripeBaseRenewal, onHold: true });
    expect(held.stripeManageable).toBe(true);
    const addOns = parseHostedBillingSummary({
      ...SEAT,
      stripeManageable: true,
      coexistence: { ...SEAT.coexistence, stripeAddOns: true },
    })!;
    expect(addOns.coexistence!.stripeAddOns).toBe(true);
    expect(addOns.stripeManageable).toBe(true);
  });

  test('a malformed seat: a present one with no readable name stays a seat; anything else reads as none', () => {
    const read = (orgSeat: unknown, seat: unknown = SEAT.coexistence.orgSeat) =>
      parseHostedBillingSummary({ ...SEAT, orgSeat, coexistence: { ...SEAT.coexistence, orgSeat: seat } })!;
    for (const bad of ['Acme', 7, [], null, undefined]) expect(read(bad).orgSeat).toBeNull();
    for (const name of [undefined, '', '  ', 7]) {
      expect(read({ orgName: name }).orgSeat).toEqual({ orgName: 'your organization' });
    }
    expect(read({ orgName: '  Acme ' }).orgSeat).toEqual({ orgName: 'Acme' });
    expect(read(SEAT.orgSeat, { orgName: 'Acme', planName: 7 }).coexistence!.orgSeat).toEqual({ orgName: 'Acme', planName: null });
    expect(read(SEAT.orgSeat, 'Acme').coexistence!.orgSeat).toBeNull();
    for (const notTrue of ['true', 1, null, undefined]) {
      const renewal = { ...COEXIST.stripeBaseRenewal, onHold: notTrue };
      const s = parseHostedBillingSummary({ ...SEAT, coexistence: { ...SEAT.coexistence, stripeBaseRenewal: renewal } })!;
      expect(s.coexistence!.stripeBaseRenewal!.onHold).toBe(false);
    }
  });

  test('null payment methods stay NULL (unavailable), not an empty list (none saved)', () => {
    expect(parseHostedBillingSummary({ ...SUMMARY, paymentMethods: null })?.paymentMethods).toBeNull();
    // Absent reads like null rather than blanking the whole page.
    const { paymentMethods: _pm, subscription: _sub, ...bare } = SUMMARY;
    const parsed = parseHostedBillingSummary(bare);
    expect(parsed?.paymentMethods).toBeNull();
    expect(parsed?.subscription).toBeNull();
    expect(parseHostedBillingSummary({ ...SUMMARY, paymentMethods: [] })?.paymentMethods).toEqual([]);
  });

  test('a shape missing what every section needs is unavailable as a whole', () => {
    expect(parseHostedBillingSummary(null)).toBeNull();
    expect(parseHostedBillingSummary({ hello: 'world' })).toBeNull();
    expect(parseHostedBillingSummary({ ...SUMMARY, plans: 'x' })).toBeNull();
    expect(parseHostedBillingSummary({ ...SUMMARY, subscription: 'active' })).toBeNull();
    expect(parseHostedBillingSummary({ ...SUMMARY, paymentMethods: {} })).toBeNull();
  });

  test('malformed items are dropped instead of rendering undefineds', () => {
    const s = parseHostedBillingSummary({
      ...SUMMARY,
      plans: [...SUMMARY.plans, { key: 'x' }, 7],
      payments: [...SUMMARY.payments, { amountCents: 'lots', currency: 'usd', paidAt: 'x' }],
    })!;
    expect(s.plans).toHaveLength(1);
    expect(s.payments).toHaveLength(1);
  });
});

describe('hosted billing reader', () => {
  test('signs the EXACT bytes it sends, with the billing secret', async () => {
    const { fn, calls } = stubFetch(ok);
    const read = makeHostedBillingReader({ fetchImpl: fn, now: () => 1_000 });
    expect((await read(configWith()))?.plans[0]?.name).toBe('Base');
    const call = calls[0]!;
    expect(call.url).toBe('https://cp.example/api/billing/instance');
    expect(call.signature).toBe(createHmac('sha256', SECRET).update(call.body).digest('hex'));
    expect(JSON.parse(call.body)).toEqual({ instanceId: 'inst-1', at: new Date(1_000).toISOString() });
  });

  test('one request per cache window; fresh re-reads, but not faster than the floor', async () => {
    let clock = 0;
    const { fn, calls } = stubFetch(ok);
    const read = makeHostedBillingReader({ fetchImpl: fn, now: () => clock });
    await read(configWith());
    await read(configWith());
    expect(calls).toHaveLength(1);
    // A focus storm right after a read still shares it.
    clock = BILLING_FRESH_MIN_MS - 1;
    await read(configWith(), { fresh: true });
    expect(calls).toHaveLength(1);
    clock = BILLING_FRESH_MIN_MS + 1;
    await read(configWith(), { fresh: true });
    expect(calls).toHaveLength(2);
    clock += BILLING_CACHE_MS - 1;
    await read(configWith());
    expect(calls).toHaveLength(2);
    clock += 2;
    await read(configWith());
    expect(calls).toHaveLength(3);
  });

  test('concurrent callers share ONE in-flight request', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let count = 0;
    const fn = (async () => {
      count++;
      await gate;
      return ok();
    }) as unknown as typeof fetch;
    const read = makeHostedBillingReader({ fetchImpl: fn, now: () => 0 });
    const a = read(configWith());
    const b = read(configWith());
    release();
    const [ra, rb] = await Promise.all([a, b]);
    expect(count).toBe(1);
    expect(ra).toEqual(rb);
  });

  test('a request signed before a rotation cannot overwrite the reading taken after it', async () => {
    let clock = 0;
    let releaseOld!: () => void;
    const oldGate = new Promise<void>((r) => (releaseOld = r));
    const calls: string[] = [];
    const fn = (async (_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const sig = new Headers(init?.headers).get('x-jarvis-signature') ?? '';
      const isOld = sig === createHmac('sha256', SECRET).update(String(init?.body)).digest('hex');
      calls.push(isOld ? 'old' : 'new');
      if (isOld) await oldGate;
      return ok();
    }) as unknown as typeof fetch;
    const read = makeHostedBillingReader({ fetchImpl: fn, now: () => clock });
    const rotated = configWith({ secret: 'b'.repeat(64) });

    const oldRead = read(configWith());
    clock = 10;
    await read(rotated); // finishes first, caches under the new key
    releaseOld();
    await oldRead;
    clock = 20;
    await read(rotated);
    // The third read reused the new-key reading instead of refetching.
    expect(calls).toEqual(['old', 'new']);
  });

  test('a ROTATED secret invalidates the cache instead of serving a reading from the old key', async () => {
    const { fn, calls } = stubFetch(ok);
    const read = makeHostedBillingReader({ fetchImpl: fn, now: () => 0 });
    await read(configWith());
    await read(configWith({ secret: 'b'.repeat(64) }));
    expect(calls).toHaveLength(2);
  });

  test('failures read as null, are cached, and never throw at the caller', async () => {
    let clock = 0;
    const { fn, calls } = stubFetch(() => new Response('nope', { status: 502 }));
    const read = makeHostedBillingReader({ fetchImpl: fn, now: () => clock });
    expect(await read(configWith())).toBeNull();
    clock = BILLING_CACHE_MS - 1;
    expect(await read(configWith())).toBeNull();
    expect(calls).toHaveLength(1);

    const boom = (async () => {
      throw new Error('connect ECONNREFUSED https://cp.example');
    }) as unknown as typeof fetch;
    expect(await makeHostedBillingReader({ fetchImpl: boom, now: () => 0 })(configWith())).toBeNull();

    const garbage = stubFetch(() => new Response('<html>', { status: 200 }));
    expect(await makeHostedBillingReader({ fetchImpl: garbage.fn, now: () => 0 })(configWith())).toBeNull();
  });

  test('no billing block means no request at all', async () => {
    const { fn, calls } = stubFetch(ok);
    expect(await makeHostedBillingReader({ fetchImpl: fn })({} as JarvisConfig)).toBeNull();
    expect(calls).toHaveLength(0);
  });
});
