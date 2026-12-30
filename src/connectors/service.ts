/** What the dashboard can do with custom connectors. `/api/connectors` in daemon/api-routes.ts calls it. */
import type { JarvisConfig } from '../config/types.ts';
import { isNoLocalTools } from '../actions/tools/local-tools-guard.ts';
import type { ToolRegistry } from '../actions/tools/registry.ts';
import { isHostedInstall } from '../daemon/usejarvis-ai.ts';
import { catalogEntry } from './catalog.ts';
import { ConnectorError, connectorFetch, namesThisComputer, probeConnector, type ConnectorHost } from './client.ts';
import { Account, finishSignIn, savedAccount, SignInAttempts } from './sign-in.ts';
import { ConnectorInputError, findConnector, listConnectors, parseConnectorConfig, publicConnector, removeConnector, saveConnector, type ConnectorConfig, type PublicConnector } from './store.ts';
import { syncConnectorTool } from './tool.ts';

export function connectorHost(config: JarvisConfig): ConnectorHost {
  const hosted = isHostedInstall(config);
  return { policy: hosted ? 'public-only' : 'private-allowed', localPrograms: !hosted && !isNoLocalTools(), ownPort: config.daemon?.port ?? null };
}

export type ConnectorAnswer = { status: number; body: { connector: PublicConnector } | { error: string; kind?: string } };
export type SignInAnswer = { status: number; body: { connector: PublicConnector } | { authorize: string } | { error: string; kind?: string } };
type Waiting = { config: ConnectorConfig & { transport: 'http' }; id: string | null };

function refused(error: unknown): { status: number; body: { error: string; kind: string } } {
  if (error instanceof ConnectorInputError) return { status: 400, body: { error: error.message, kind: 'input' } };
  if (error instanceof ConnectorError) return { status: 422, body: { error: error.message, kind: error.kind } };
  throw error;
}

export class ConnectorService {
  private readonly attempts = new SignInAttempts<Waiting>();
  constructor(private readonly host: () => ConnectorHost, private readonly registry: () => ToolRegistry | null | undefined) {}

  read() { return { localPrograms: this.host().localPrograms, connectors: listConnectors().map(publicConnector) }; }

  /** Says whether these settings work. Saves nothing. */
  async test(input: unknown): Promise<{ status: number; body: { tools: number } | { error: string; kind?: string } }> {
    try {
      const id = (input as { id?: unknown } | null)?.id;
      const tools = await probeConnector(parseConnectorConfig(input, typeof id === 'string' ? findConnector(id) : null), this.host());
      return { status: 200, body: { tools: tools.length } };
    } catch (error) { return refused(error); }
  }

  /** Connects first and saves only what answered, so a saved connector has worked at least once. */
  async save(id: string | null, input: unknown): Promise<ConnectorAnswer> {
    try {
      const existing = id === null ? null : findConnector(id);
      if (id !== null && !existing) return { status: 404, body: { error: 'This connector was removed.' } };
      const config = parseConnectorConfig(input, existing);
      const account = id !== null && config.transport === 'http' && config.signIn ? savedAccount(id) : undefined;
      return this.keep(id, config, await probeConnector(config, this.host(), account));
    } catch (error) { return refused(error); }
  }

  private keep(id: string | null, config: ConnectorConfig, tools: Awaited<ReturnType<typeof probeConnector>>, account?: Account): ConnectorAnswer {
    if (tools.length === 0) return { status: 422, body: { error: 'This server answered, but it offers no tools.', kind: 'empty' } };
    const saved = saveConnector(id, config, tools);
    account?.keep(saved.id);
    syncConnectorTool(this.registry(), this.host);
    return { status: id === null ? 201 : 200, body: { connector: publicConnector(saved) } };
  }

  /**
   * Connect a service of the directory, or any address, by signing in. A server that asks for no sign-in is saved at once;
   * otherwise the answer is the service's own page, and `returned` finishes when the owner comes back from it.
   */
  async signIn(input: unknown, redirectUrl: string): Promise<SignInAnswer> {
    const given = (input ?? {}) as { id?: unknown; service?: unknown; name?: unknown; url?: unknown };
    try {
      const existing = typeof given.id === 'string' ? findConnector(given.id) : null;
      if (typeof given.id === 'string' && !existing) return { status: 404, body: { error: 'This connector was removed.' } };
      const entry = typeof given.service === 'string' ? catalogEntry(given.service) : null;
      if (typeof given.service === 'string' && !entry) throw new ConnectorInputError('Pillow does not know this service.');
      const typed = existing?.transport === 'http' ? { name: existing.name, url: existing.url } : entry ? { name: entry.name, url: entry.url } : given;
      const parsed = parseConnectorConfig({ name: typed.name, url: typed.url, transport: 'http' }, existing);
      if (parsed.transport !== 'http') throw new ConnectorInputError('Enter a full server URL, starting with https://.');
      const config = { ...parsed, ...(entry ? { service: entry.id } : {}) };
      if (!existing && listConnectors().some((row) => row.name.toLowerCase() === config.name.toLowerCase())) throw new ConnectorInputError('You already have a connector with this name.');
      const host = this.host(), account = new Account(redirectUrl);
      try {
        const { signIn: _none, ...open } = config;
        return this.keep(existing?.id ?? null, open, await probeConnector(config, host, account));
      } catch (error) {
        if (account.asked && webPage(account.asked, host)) {
          this.attempts.hold(account, { config: { ...config, signIn: true }, id: existing?.id ?? null });
          return { status: 200, body: { authorize: account.asked.href } };
        }
        // Asked for a sign-in, then offered no way to do it: only a key helps.
        const asks = !!account.discoveryState() || error instanceof ConnectorError && error.kind === 'refused';
        if (!asks) throw error;
        throw new ConnectorError('refused', `${config.name} does not let Pillow sign in. Add it with a key instead.`);
      }
    } catch (error) { return refused(error); }
  }

  /** The owner is back from the service's page. */
  async returned(params: URLSearchParams): Promise<{ ok: boolean; message: string }> {
    const attempt = this.attempts.take(params.get('state'));
    if (!attempt) return { ok: false, message: 'This sign-in was already used or has expired. Start again from Connections.' };
    const { account, subject: { config, id } } = attempt, code = params.get('code');
    if (!code) return { ok: false, message: `You did not allow ${config.name}, so nothing was connected.` };
    try {
      const host = this.host();
      await finishSignIn(account, config.url, code, params.get('iss'), connectorFetch(host) as never);
      const answer = this.keep(id, config, await probeConnector(config, host, account), account);
      return 'error' in answer.body ? { ok: false, message: answer.body.error } : { ok: true, message: `${config.name} is connected.` };
    } catch (error) {
      const known = error instanceof ConnectorError || error instanceof ConnectorInputError;
      return { ok: false, message: known ? error.message : `${config.name} did not finish the sign-in. Start again from Connections.` };
    }
  }

  remove(id: string): boolean { return removeConnector(id); }
}

/** The address of the sign-in page comes from the service, so only a web page is passed on: https, or this computer for a local server. */
function webPage(page: URL, host: ConnectorHost): boolean {
  return page.protocol === 'https:' || (page.protocol === 'http:' && host.policy === 'private-allowed' && namesThisComputer(page.hostname));
}
