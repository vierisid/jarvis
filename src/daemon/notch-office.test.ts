/**
 * The notch's back office against the product's real memory: what the
 * Memory sheet lists is what is remembered, and forgetting from the notch is
 * the product's own Forget.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEntity } from '../vault/entities';
import { createFact, getFact } from '../vault/facts';
import { FactSuppressedError } from '../vault/memory-suppression';
import { closeDb, getDb, initDatabase } from '../vault/schema';
import { notchForgetFact, notchKeyPairs, notchKeysRefusal, notchMemoryFacts, notchOfficeDeps } from './notch-office.ts';

let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'notch-office-')); initDatabase(join(dir, 'jarvis.db')); });
afterEach(() => { closeDb(); rmSync(dir, { recursive: true, force: true }); });

describe('memory, as the notch lists it', () => {
  test('each fact comes with who it is about and where it came from, newest first', () => {
    const sam = createEntity('person', 'Sam Reed');
    const anna = createEntity('person', 'Anna');
    createFact(sam.id, 'prefers', 'calls', { source: 'you told me', sourceRef: 'notch:a1', quote: 'Remember that Sam prefers calls', confirmed: true });
    createFact(anna.id, 'works at', 'Northwind', { source: 'conversation', sourceRef: 'chat:1', quote: 'Anna is at Northwind now' });
    const listed = notchMemoryFacts();
    expect(listed.map(({ about, text, source }) => ({ about, text, source })).sort((a, b) => a.about.localeCompare(b.about))).toEqual([
      { about: 'Anna', text: 'works at Northwind', source: 'conversation' },
      { about: 'Sam Reed', text: 'prefers calls', source: 'you told me' },
    ]);
  });

  // The hardening audit, 17 November 2026: only some 400 facts were ever looked
  // at, so the sheet could say it knew nothing about someone it knew.
  test('asked about someone, the whole memory is asked, and the newest come first', () => {
    const sam = createEntity('person', 'Sam Reed');
    createFact(sam.id, 'prefers', 'calls', { source: 'you told me', sourceRef: 'notch:old', quote: 'Remember that Sam prefers calls', confirmed: true });
    const other = createEntity('person', 'Leo');
    for (let i = 0; i < 420; i++) createFact(other.id, `noted ${i}`, `thing ${i}`, { source: 'conversation', sourceRef: `chat:${i}`, quote: `Leo noted thing ${i}` });
    // The list is the newest part, and has its limit.
    expect(notchMemoryFacts()).toHaveLength(400);
    // Sam's one old fact is found all the same, by the whole name and by the first.
    expect(notchMemoryFacts('Sam Reed').map((fact) => fact.text)).toEqual(['prefers calls']);
    expect(notchMemoryFacts('sam').map((fact) => fact.about)).toEqual(['Sam Reed']);
    expect(notchMemoryFacts('Nobody')).toEqual([]);
  });

  test('forgetting from the notch is the product\'s own Forget: the fact and its evidence are gone, and it is not learned again from the same place', () => {
    const sam = createEntity('person', 'Sam Reed');
    // Learned by itself from a conversation, as the product's own extraction learns.
    const learned = { source: 'llm_extraction', sourceRef: 'conversation:7', quote: 'Sam would rather have a call', basis: 'reported' as const };
    const fact = createFact(sam.id, 'prefers', 'calls', learned);
    expect(notchForgetFact(getDb(), fact.id)).toBe(true);
    expect(getFact(fact.id)).toBeNull();
    expect(notchMemoryFacts()).toEqual([]);
    expect((getDb().query('SELECT COUNT(*) AS n FROM fact_evidence WHERE fact_id = ?').get(fact.id) as { n: number }).n).toBe(0);
    // A receipt is kept, as for a Forget from the dashboard.
    expect((getDb().query('SELECT COUNT(*) AS n FROM memory_forget_receipts WHERE fact_id = ?').get(fact.id) as { n: number }).n).toBe(1);
    // The same thing from the same place is refused from now on.
    expect(() => createFact(sam.id, 'prefers', 'calls', learned)).toThrow(FactSuppressedError);
    // Forgetting it again is not an error: it is gone.
    expect(notchForgetFact(getDb(), fact.id)).toBe(true);
  });

  test('a fact that was never there cannot be forgotten, and says so by failing', () => {
    expect(() => notchForgetFact(getDb(), 'no-such-fact')).toThrow();
  });
});

describe('the keys, as a desktop app answers them', () => {
  test('two pairs of its own keys are taken; anything else is not an answer', () => {
    expect(notchKeyPairs({ talk: ['ctrl', 'meta'], yes: ['meta', 'alt'], mac: false })).toEqual({ talk: ['ctrl', 'meta'], yes: ['meta', 'alt'], mac: false });
    expect(notchKeyPairs({ talk: ['ctrl', 'alt'], yes: ['alt', 'meta'], mac: true })?.mac).toBe(true);
    for (const bad of [null, 'ctrl+meta', {}, { talk: ['ctrl', 'meta'] }, { talk: ['ctrl', 'ctrl'], yes: ['meta', 'alt'] }, { talk: ['ctrl', 'space'], yes: ['meta', 'alt'] }, { talk: ['ctrl'], yes: ['meta', 'alt'] }]) {
      expect(notchKeyPairs(bad)).toBeNull();
    }
  });

  test('why a pair was refused is said in a sentence, never as the machine put it', () => {
    expect(notchKeysRefusal(new Error('notch.keys: talk and yes cannot be the same two keys'))).toBe('Talk and yes cannot be the same two keys.');
    expect(notchKeysRefusal(new Error('notch.keys: the keys could not be saved: open C:\\\\Users\\\\x: access denied'))).toBe('This computer could not save them.');
    expect(notchKeysRefusal(new Error('RPC_TIMEOUT'))).toBe('This computer did not take them.');
  });
});

// The owner, 3 December 2026: "I tried to connect Gmail [...] you open the browser, I sign in, but it still says
// that Gmail is not connected in his own browser, which is not true. It is connected."
describe('what the connections say of Gmail', () => {
  const office = (more: { read: boolean | null; check?: () => Promise<boolean | null> }) => {
    let opened = 0;
    const deps = notchOfficeDeps({
      db: {} as never, config: () => ({}) as never,
      sidecars: { dispatchRPC: async () => ({}), getConnectedSidecars: () => [] } as never,
      google: () => null, mailRead: () => more.read, ...(more.check ? { mailCheck: more.check } : {}),
      openMail: async () => { opened++; }, openPage: () => {},
    });
    return { deps, opened: () => opened };
  };
  const gmail = async (deps: ReturnType<typeof office>['deps']) => (await deps.connections!()).find((one) => one.id === 'gmail')!;

  test('when the mail is not known to be read, it is looked at as the connections are shown: signed in a moment ago, it says connected', async () => {
    let checked = 0;
    const justSignedIn = office({ read: false, check: async () => { checked++; return true; } });
    expect(await gmail(justSignedIn.deps)).toEqual({ id: 'gmail', name: 'Gmail', state: 'on', how: 'I read it in my own browser, signed in as you.' });
    expect(checked).toBe(1);
    // Still not signed in, after the look: it says so.
    const still = office({ read: false, check: async () => false });
    expect(await gmail(still.deps)).toMatchObject({ state: 'again', how: 'My own browser is not signed in to Gmail.' });
    // Known to be read: nothing more is looked at.
    let again = 0;
    const read = office({ read: true, check: async () => { again++; return false; } });
    expect(await gmail(read.deps)).toMatchObject({ state: 'on' });
    expect(again).toBe(0);
  });

  test('a look that fails, and a brain with no way to look, say what was last known', async () => {
    const broken = office({ read: false, check: async () => { throw new Error('the browser did not answer'); } });
    expect(await gmail(broken.deps)).toMatchObject({ state: 'again' });
    expect(await gmail(office({ read: null }).deps)).toMatchObject({ state: 'off', how: 'I have not looked at your mail yet.' });
    expect(await gmail(office({ read: true }).deps)).toMatchObject({ state: 'on' });
  });

  test('"Connect" on Gmail opens it for the owner to sign in', async () => {
    const one = office({ read: false });
    await one.deps.connect!('gmail', null);
    expect(one.opened()).toBe(1);
  });
});
