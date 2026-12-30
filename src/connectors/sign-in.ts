/**
 * Signing in to a connector in the browser (OAuth), for services that hand out
 * no key: Pillow introduces itself to the service, the owner says yes on the
 * service's own page, and the service answers with a key only Pillow holds.
 *
 * WHAT IS KEPT. The registration and the keys live in the encrypted keychain,
 * apart from the connector's own row: the keys change by themselves every hour
 * or so, and a row that changed would end every approval given for it.
 *
 * WHAT IS TRUSTED. An attempt is one state value, used once, for ten minutes,
 * held in memory. The address the owner is sent to comes from the service, so
 * it is only passed on when it is a web address. Every request goes through
 * connectorFetch and its rules about where Pillow may connect.
 */
import { randomBytes } from 'node:crypto';
import { auth, type OAuthClientProvider, type OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { FetchLike } from '@modelcontextprotocol/sdk/shared/transport.js';
import { getSecret, setSecret } from '../vault/keychain.ts';

const SECRET = 'connector_sign_ins';
const TTL_MS = 10 * 60_000;
const MAX_PENDING = 50;

type Held = { client?: OAuthClientInformationMixed; tokens?: OAuthTokens; discovery?: OAuthDiscoveryState };

function readAll(): Record<string, Held> {
  try {
    const value = JSON.parse(getSecret(SECRET) ?? '{}') as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, Held> : {};
  } catch { return {}; }
}
function write(id: string, held: Held | null): void {
  const all = readAll();
  if (held) all[id] = held; else delete all[id];
  setSecret(SECRET, JSON.stringify(all));
}

export const forgetSignIn = (id: string): void => { if (readAll()[id]) write(id, null); };
export const signedIn = (id: string): boolean => !!readAll()[id]?.tokens;

export class SignInNeeded extends Error { constructor() { super('Sign in again'); } }

/** One account at one service. `redirectUrl` is where the service sends the owner back to. */
export class Account implements OAuthClientProvider {
  private verifier = '';
  /** The page of the service where the owner signs in, once it was asked for. */
  asked: URL | null = null;
  readonly attempt = randomBytes(32).toString('base64url');
  constructor(readonly redirectUrl: string, protected held: Held = {}) {}
  get clientMetadata() {
    // Pillow runs on the owner's computer and keeps no app secret, unless the service only takes apps that have one.
    const takes = this.held.discovery?.authorizationServerMetadata?.token_endpoint_auth_methods_supported ?? ['none'];
    const method = ['none', 'client_secret_post', 'client_secret_basic'].find((name) => takes.includes(name)) ?? 'none';
    return { client_name: 'Pillow', redirect_uris: [this.redirectUrl], grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'], token_endpoint_auth_method: method };
  }
  protected changed(): void {}
  state() { return this.attempt; }
  clientInformation() { return this.held.client; }
  saveClientInformation(client: OAuthClientInformationMixed) { this.held.client = client; this.changed(); }
  tokens() { return this.held.tokens; }
  saveTokens(tokens: OAuthTokens) { this.held.tokens = tokens; this.changed(); }
  codeVerifier() { return this.verifier; }
  saveCodeVerifier(verifier: string) { this.verifier = verifier; }
  discoveryState() { return this.held.discovery; }
  saveDiscoveryState(discovery: OAuthDiscoveryState) { this.held.discovery = discovery; this.changed(); }
  redirectToAuthorization(url: URL): void { this.asked = url; }
  invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery') {
    if (scope === 'all' || scope === 'tokens') delete this.held.tokens;
    if (scope === 'all' || scope === 'client') delete this.held.client;
    if (scope === 'all' || scope === 'discovery') delete this.held.discovery;
    this.changed();
  }
  keep(id: string): void { write(id, this.held); }
}

/** The saved account of a connector. It renews its own key, and never opens a sign-in by itself. */
class SavedAccount extends Account {
  private renewed = 0;
  constructor(private readonly id: string) { super('http://localhost/', readAll()[id] ?? {}); }
  // A connector removed meanwhile does not come back with a renewed key.
  protected override changed() { if (readAll()[this.id]) write(this.id, this.held); }
  override saveTokens(tokens: OAuthTokens) { this.renewed = Date.now(); super.saveTokens(tokens); }
  override invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery') {
    // Two calls at once can both renew. The later one is refused because its key was just replaced: the new key is still good.
    if (scope === 'tokens' && Date.now() - this.renewed < 30_000) return;
    // A registration cannot be renewed without the owner, so only the keys go: the page then offers to sign in again.
    if (scope === 'all' || scope === 'tokens') super.invalidateCredentials('tokens');
  }
  override redirectToAuthorization(): void { throw new SignInNeeded(); }
}
export const savedAccount = (id: string): Account => new SavedAccount(id);

type Attempt<T> = { subject: T; account: Account; expiresAt: number };

/** Sign-ins the owner has started and not finished. */
export class SignInAttempts<T> {
  private readonly pending = new Map<string, Attempt<T>>();

  hold(account: Account, subject: T, now = Date.now()): void {
    for (const [state, attempt] of this.pending) if (attempt.expiresAt <= now) this.pending.delete(state);
    while (this.pending.size >= MAX_PENDING) this.pending.delete(this.pending.keys().next().value!);
    this.pending.set(account.attempt, { subject, account, expiresAt: now + TTL_MS });
  }

  /** Each state answers once, also when what follows fails. */
  take(state: string | null, now = Date.now()): Attempt<T> | null {
    const attempt = state ? this.pending.get(state) : undefined;
    if (state) this.pending.delete(state);
    return attempt && attempt.expiresAt > now ? attempt : null;
  }
}

/** Trades the service's answer for a key. `issuer` is the service's own name in that answer (RFC 9207): another service's answer is refused. */
export async function finishSignIn(account: Account, serverUrl: string, code: string, issuer: string | null, fetchFn: FetchLike): Promise<void> {
  const known = account.discoveryState()?.authorizationServerMetadata?.issuer;
  if (issuer !== null && known && issuer !== known) throw new Error('This answer came from another service');
  await auth(account, { serverUrl, authorizationCode: code, fetchFn });
}
