/**
 * The rest of the made-up content (see sample-story.ts): a conversation with files, pictures, a built workflow and a run,
 * runs of the last weeks, AI models with usage, and a bill. Nothing here is real, and no test reads it.
 */
import { deflateSync } from 'node:zlib';
import type { Database } from 'bun:sqlite';
import type { JarvisConfig } from '../../src/config/types';
import type { BriefAttachmentProvider } from '../../src/brief/attachments';
import type { BriefChatTransport } from '../../src/brief/chat-transport';
import { createFlowRun, updateRun } from '../../src/workflows/db/repos/flow-run';
import type { BillingLinks, BillingSummary } from '../../ui/src/v2/billing/billing-view';

const DAY = 86_400_000;

/* ---------------------------------------------------------------- Files */
type Rgb = readonly [number, number, number];
type Box = readonly [x: number, y: number, width: number, height: number, colour: Rgb];
/** A picture made of boxes on a ground, as PNG bytes. */
function picture(width: number, height: number, ground: Rgb, boxes: readonly Box[]): Uint8Array {
  const rows = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let colour = ground;
    for (const [left, top, wide, high, own] of boxes) if (x >= left && x < left + wide && y >= top && y < top + high) colour = own;
    rows.set(colour, y * (1 + width * 3) + 1 + x * 3);
  }
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(Bun.hash.crc32(body), body.length + 4); return out;
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', new Uint8Array())]);
}
const INK: Rgb = [42, 42, 48], LINE: Rgb = [214, 214, 220], WHITE: Rgb = [255, 255, 255], RED: Rgb = [214, 69, 65], BLUE: Rgb = [58, 104, 214], GREEN: Rgb = [66, 146, 98], SAND: Rgb = [236, 228, 214];
/** An invoice whose total does not match its lines. */
const invoice = () => picture(960, 640, WHITE, [[64, 56, 180, 26, INK], [64, 98, 260, 10, LINE], [64, 118, 220, 10, LINE], [716, 56, 180, 14, LINE],
  ...[0, 1, 2, 3].flatMap((row): Box[] => [[64, 220 + row * 56, 300 + (row % 2) * 90, 12, INK], [640, 220 + row * 56, 60, 12, LINE], [816, 220 + row * 56, 80, 12, INK], [64, 250 + row * 56, 832, 1, LINE]]),
  [690, 476, 90, 16, INK], [796, 470, 100, 28, RED]]);
/** Three versions of one home page. */
const page = (accent: Rgb, ground: Rgb) => picture(960, 720, ground, [[48, 36, 90, 16, INK], [700, 38, 60, 10, LINE], [780, 38, 60, 10, LINE], [860, 32, 60, 24, accent],
  [48, 150, 470, 40, INK], [48, 204, 380, 40, INK], [48, 276, 340, 12, [150, 150, 158]], [48, 300, 300, 12, [150, 150, 158]], [48, 344, 150, 44, accent], [560, 130, 352, 280, accent],
  [48, 500, 270, 160, WHITE], [345, 500, 270, 160, WHITE], [642, 500, 270, 160, WHITE], [72, 524, 40, 40, accent], [369, 524, 40, 40, accent], [666, 524, 40, 40, accent]]);
function pdf(lines: readonly string[]): Uint8Array {
  const text = `BT /F1 12 Tf 60 760 Td 18 TL ${lines.map(line => `(${line}) Tj T*`).join(' ')} ET`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const at: number[] = [];
  objects.forEach((object, index) => { at.push(out.length); out += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const start = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

/* --------------------------------------------------------- Conversation */
type File = readonly [name: string, mediaType: string, bytes: () => Uint8Array];
const CSV = () => new TextEncoder().encode('month,revenue,costs\nOctober,18200,9400\nNovember,21750,10100\nDecember,24300,10900\n');
const TURNS: readonly { text: string; files?: readonly File[] }[] = [
  { text: 'What did I miss today?' },
  { text: 'Here is the offer from the design studio, and our numbers. Can we afford it?', files: [['Design studio offer, website and brand 2027.pdf', 'application/pdf', () => pdf(['Offer', 'Website and brand, 6 weeks', 'Total: 12,400 euro', 'Valid until 15 January'])], ['numbers-q4.csv', 'text/csv', CSV]] },
  { text: 'Something is off with this invoice, what is it?', files: [['circled-on-screen.png', 'image/png', invoice]] },
  { text: 'Which of these three home pages is the strongest?', files: [['home-blue.png', 'image/png', () => page(BLUE, WHITE)], ['home-green.png', 'image/png', () => page(GREEN, [246, 247, 245])], ['home-sand.png', 'image/png', () => page(RED, SAND)]] },
  { text: 'Remember that Sam prefers short emails' },
  { text: 'Make me a workflow for the weekly report' },
  { text: 'Run the Monday brief now' },
];
/** Says each turn the way the notch does, one after the other, so each reply is made by the same code as a real one. */
export async function seedConversation(chat: BriefChatTransport, attachments: BriefAttachmentProvider): Promise<void> {
  const conversationId = chat.repository.conversations.pillowConversation();
  for (const [index, { text, files = [] }] of TURNS.entries()) {
    const attachmentIds: string[] = [];
    for (const [name, mediaType, bytes] of files) {
      const id = crypto.randomUUID();
      await attachments.upload(conversationId, id, mediaType.startsWith('image/') ? 'image' : 'document', name, mediaType, bytes());
      attachmentIds.push(id);
    }
    chat.submit({ conversationId, turnId: `sample-${index}`, requestId: `sample-request-${index}`, text, attachmentIds });
    await chat.idle();
  }
}

/* ----------------------------------------------------------------- Runs */
const step = (output: string, failed = false) => ({ type: 'PIECE', status: failed ? 'FAILED' : 'SUCCEEDED', input: {}, output, duration: 1200 });
/** Three weeks of runs for a workflow that is on. */
export function seedRuns(db: Database, flowId: string, flowVersionId: string, steps: readonly string[], hour: number, every: number): void {
  for (let back = 5; back >= 1; back--) {
    const at = new Date(Date.now() - back * every * DAY); at.setHours(hour, 0, 4, 0);
    // A weekly run falls on a Monday, and a daily one never on a weekend.
    if (every === 7) at.setDate(at.getDate() - (at.getDay() + 6) % 7); else if (at.getDay() % 6 === 0) at.setDate(at.getDate() - 2);
    const failed = back === 3, done = failed ? steps.slice(0, 2) : steps, took = (24 + back * 7) * 1000;
    const run = createFlowRun({ flowId, flowVersionId, triggeredBy: 'schedule', status: 'RUNNING', startTime: at.getTime() });
    updateRun(run.id, { status: failed ? 'FAILED' : 'SUCCEEDED', finishTime: at.getTime() + took, stepsCount: done.length,
      steps: Object.fromEntries(done.map((name, index) => [name, step('Sample output', failed && index === done.length - 1)])),
      ...(failed ? { failedStep: { name: done.at(-1)!, displayName: done.at(-1)!, message: 'The calendar did not answer in time.' } as never } : {}) });
    db.run('UPDATE flow_run SET created = ?, updated = ? WHERE id = ?', [at.getTime(), at.getTime() + took, run.id]);
  }
}

/* ------------------------------------------------------- AI and the bill */
/** Providers with keys that open nothing, so every field of the AI model page can be seen filled in. */
export function sampleModels(config: JarvisConfig): void {
  config.llm = { ...config.llm, mode: 'multi-tier', default: 'anthropic:claude-sonnet-5-6',
    providers: { anthropic: { kind: 'anthropic', api_key: 'sample' }, openai: { kind: 'openai', api_key: 'sample' }, ollama: { kind: 'ollama', base_url: 'http://127.0.0.1:9' } },
    tiers: { conversation: 'anthropic:claude-haiku-5-5', high: 'anthropic:claude-opus-5-6' } } as JarvisConfig['llm'];
}
export function seedUsage(db: Database): void {
  const models = [['conversation', 'anthropic', 'claude-haiku-5-5', 9, 5200], ['high', 'anthropic', 'claude-opus-5-6', 3, 24_000], ['medium', 'anthropic', 'claude-sonnet-5-6', 6, 11_000]] as const;
  for (let back = 27; back >= 0; back--) for (const [tier, provider, model, calls, tokens] of models) for (let call = 0; call < calls; call++) {
    const swing = 0.6 + ((back * 7 + call * 3) % 10) / 12;
    db.run(`INSERT INTO llm_usage (ts, tier, resolved_tier, subsystem, provider, model, input_tokens, output_tokens, latency_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [Date.now() - back * DAY - call * 1_700_000, tier, tier, tier === 'conversation' ? 'chat' : 'workflows', provider, model, Math.round(tokens * swing), Math.round(tokens * swing / 9), 900 + call * 130]);
  }
}
const SITE = 'https://billing.example.test/';
export function sampleBill(): { ok: true; summary: BillingSummary; links: BillingLinks } {
  const now = Date.now(), at = (days: number) => new Date(now + days * DAY).toISOString();
  return { ok: true, links: { page: SITE, manage: `${SITE}?action=manage`, paymentMethod: `${SITE}?action=payment-method`, changePlan: `${SITE}?action=change-plan`, cancel: `${SITE}?action=cancel` },
    summary: { account: { email: 'alex.morgan@northwind.example' },
      subscription: { status: 'active', currentPeriodStart: at(-12), currentPeriodEnd: at(18), startedAt: at(-72), cancelAtPeriodEnd: false, cancelAt: null, graceUntil: null },
      stripeManageable: true, plans: [{ key: 'sample', name: 'Sample plan', quantity: 1, prices: [{ unitAmount: 4900, currency: 'EUR', interval: 'month' }] }],
      upcomingInvoice: { amountDueCents: 4900, currency: 'EUR', date: at(18) },
      paymentMethods: [{ brand: 'visa', last4: '4242', expMonth: 8, expYear: 2029, isDefault: true }],
      payments: [0, 1, 2].map(index => ({ id: `sample-${index}`, amountCents: 4900, taxCents: 850, currency: 'EUR', paidAt: at(-12 - index * 30), invoiceNumber: `SAMPLE-${3 - index}`, invoiceUrl: null, invoicePdfUrl: null,
        invoiceLinks: { hosted: `${SITE}?invoice=sample-${index}&kind=hosted`, pdf: `${SITE}?invoice=sample-${index}&kind=pdf` } })) } as BillingSummary };
}
export const sampleMeter = () => ({ ok: true, meter: { entitled: true, blocked: false, sessionPct: 35, weekPct: 62, sessionResetsAt: new Date(Date.now() + 9_000_000).toISOString(),
  weekResetsAt: new Date(Date.now() + 4 * DAY).toISOString(), restricted: null, sessionHours: 5 } });
