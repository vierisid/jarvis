/**
 * Custom connectors: tool servers (MCP) the owner adds by hand in Connections.
 *
 * The whole record, keys included, lives in the encrypted keychain. Only
 * `publicConnector` leaves the daemon, and it names a key without its value.
 */
import { createHash, randomUUID } from 'node:crypto';
import { getSecret, setSecret } from '../vault/keychain.ts';
import { forgetSignIn, signedIn } from './sign-in.ts';

const SECRET = 'custom_connectors';
export const MAX_CONNECTORS = 50;
const MAX_TOOLS = 300;

export type Pair = { key: string; value: string };
export type ConnectorTool = { name: string; description: string; readOnly: boolean; inputSchema: Record<string, unknown> };
export type ConnectorTarget =
  /** `signIn`: the key comes from a sign-in in the browser (sign-in.ts) instead of a header. */
  | { transport: 'http'; url: string; headers: Pair[]; signIn?: true }
  | { transport: 'stdio'; command: string; args: string[]; env: Pair[] };
/** `service` is the entry of the directory (catalog.ts) it was added from. */
export type ConnectorConfig = { name: string; service?: string } & ConnectorTarget;
export type Connector = ConnectorConfig & { id: string; tools: ConnectorTool[] };

export class ConnectorInputError extends Error {}
const bad = (message: string): never => { throw new ConnectorInputError(message); };

export function listConnectors(): Connector[] {
  const raw = getSecret(SECRET);
  if (!raw) return [];
  try {
    const rows = JSON.parse(raw) as unknown;
    return Array.isArray(rows) ? rows as Connector[] : [];
  } catch { return []; }
}

export const findConnector = (id: string): Connector | null => listConnectors().find((row) => row.id === id) ?? null;

/** By the name the model was given, or the id. */
export function connectorNamed(name: unknown): Connector | null {
  if (typeof name !== 'string') return null;
  const wanted = name.trim().toLowerCase();
  return listConnectors().find((row) => row.name.toLowerCase() === wanted || row.id === name) ?? null;
}

export function saveConnector(id: string | null, config: ConnectorConfig, tools: ConnectorTool[]): Connector {
  const rows = listConnectors();
  if (rows.some((row) => row.id !== id && row.name.toLowerCase() === config.name.toLowerCase())) bad('You already have a connector with this name.');
  if (id === null && rows.length >= MAX_CONNECTORS) bad(`You can add up to ${MAX_CONNECTORS} custom connectors.`);
  const saved = { ...config, id: id ?? randomUUID(), tools: tools.slice(0, MAX_TOOLS) } as Connector;
  if (id !== null && !(saved.transport === 'http' && saved.signIn)) forgetSignIn(id);
  const at = rows.findIndex((row) => row.id === saved.id);
  if (id !== null && at < 0) bad('This connector was removed.');
  if (at < 0) rows.push(saved); else rows[at] = saved;
  setSecret(SECRET, JSON.stringify(rows));
  return saved;
}

export function removeConnector(id: string): boolean {
  const rows = listConnectors(), left = rows.filter((row) => row.id !== id);
  if (left.length === rows.length) return false;
  setSecret(SECRET, JSON.stringify(left));
  forgetSignIn(id);
  return true;
}

/** Changes when anything that decides where a call goes changes, so an approval cannot outlive an edit. */
export function connectorFingerprint(row: Connector): string {
  const { tools: _tools, ...config } = row;
  return createHash('sha256').update(JSON.stringify(config)).digest('hex');
}

export function publicConnector(row: Connector) {
  const shared = { id: row.id, name: row.name, ...(row.service ? { service: row.service } : {}), tools: row.tools.map(({ name, description, readOnly }) => ({ name, description, readOnly })) };
  return row.transport === 'http'
    ? { ...shared, transport: row.transport, url: row.url, headers: row.headers.map(({ key }) => key),
      // False once the service stopped accepting the sign-in, so the page can offer it again.
      ...(row.signIn ? { signedIn: signedIn(row.id) } : {}) }
    : { ...shared, transport: row.transport, command: row.command, args: row.args, env: row.env.map(({ key }) => key) };
}
export type PublicConnector = ReturnType<typeof publicConnector>;

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const CONTROL = /[\u0000-\u001f\u007f]/;

function text(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim()) return bad(`Enter ${label}.`);
  const trimmed = value.trim();
  if (trimmed.length > max || CONTROL.test(trimmed)) bad(`${label[0]!.toUpperCase()}${label.slice(1)} is not valid.`);
  return trimmed;
}

/**
 * Rows of name and value. A value left out means "the saved one", which is
 * only honoured when the caller passes saved rows: it does so only while the
 * destination is unchanged, so a saved key cannot be sent somewhere new.
 */
function pairs(value: unknown, pattern: RegExp, label: string, saved: readonly Pair[]): Pair[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 30) return bad(`Too many ${label}s.`);
  const seen = new Set<string>();
  return value.map((row): Pair => {
    if (!record(row) || typeof row.key !== 'string' || !pattern.test(row.key.trim())) return bad(`Check the ${label} names.`);
    const key = row.key.trim();
    if (seen.has(key.toLowerCase())) bad(`The ${label} ${key} is there twice.`);
    seen.add(key.toLowerCase());
    if (typeof row.value === 'string' && row.value !== '') {
      if (row.value.length > 8192 || CONTROL.test(row.value)) bad(`The value of ${key} is not valid.`);
      return { key, value: row.value.trim() };
    }
    const kept = saved.find((entry) => entry.key === key);
    return kept ?? bad(`Enter the value of ${key}.`);
  });
}

export function parseConnectorConfig(input: unknown, existing: Connector | null): ConnectorConfig {
  if (!record(input)) return bad('Enter the connector details.');
  const name = text(input.name, 'a name', 40);
  // The name is shown to the model as the owner's own words, so it stays a plain label.
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u.test(name)) bad('Use letters, numbers, spaces, dots and dashes in the name.');
  if (input.transport === 'http') {
    let url: URL;
    try { url = new URL(text(input.url, 'the server URL', 2048)); } catch (error) {
      if (error instanceof ConnectorInputError) throw error;
      return bad('Enter a full server URL, starting with https://.');
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') bad('Enter a full server URL, starting with https://.');
    if (url.username || url.password) bad('Put the key in a header, not in the URL.');
    url.hash = '';
    const saved = existing?.transport === 'http' && new URL(existing.url).origin === url.origin ? existing.headers : [];
    const headers = pairs(input.headers, /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/, 'header', saved);
    // A sign-in and a directory entry belong to one address. Another address starts without them.
    const same = existing?.transport === 'http' && existing.url === url.href ? existing : null;
    return { name, transport: 'http', url: url.href, headers, ...(same?.service ? { service: same.service } : {}),
      ...(same?.signIn && headers.length === 0 ? { signIn: true as const } : {}) };
  }
  if (input.transport === 'stdio') {
    const command = text(input.command, 'the command', 1024);
    if (!Array.isArray(input.args ?? []) || (input.args as unknown[] ?? []).length > 50) bad('Too many arguments.');
    const args = ((input.args ?? []) as unknown[]).map((arg) => typeof arg === 'string' && arg.length <= 4096 && !CONTROL.test(arg) ? arg : bad('Check the arguments.'))
      .filter((arg) => arg !== '');
    const same = existing?.transport === 'stdio' && existing.command === command && JSON.stringify(existing.args) === JSON.stringify(args);
    return { name, transport: 'stdio', command, args, env: pairs(input.env, /^[A-Za-z_][A-Za-z0-9_]{0,99}$/, 'variable', same ? existing.env : []) };
  }
  return bad('Choose how Pillow reaches this connector.');
}
