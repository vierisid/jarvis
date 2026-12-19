/** What the dashboard can do with custom connectors. `/api/connectors` in daemon/api-routes.ts calls it. */
import type { JarvisConfig } from '../config/types.ts';
import { isNoLocalTools } from '../actions/tools/local-tools-guard.ts';
import type { ToolRegistry } from '../actions/tools/registry.ts';
import { isHostedInstall } from '../daemon/usejarvis-ai.ts';
import { ConnectorError, probeConnector, type ConnectorHost } from './client.ts';
import { ConnectorInputError, findConnector, listConnectors, parseConnectorConfig, publicConnector, removeConnector, saveConnector, type PublicConnector } from './store.ts';
import { syncConnectorTool } from './tool.ts';

export function connectorHost(config: JarvisConfig): ConnectorHost {
  const hosted = isHostedInstall(config);
  return { policy: hosted ? 'public-only' : 'private-allowed', localPrograms: !hosted && !isNoLocalTools(), ownPort: config.daemon?.port ?? null };
}

export type ConnectorAnswer = { status: number; body: { connector: PublicConnector } | { error: string; kind?: string } };

function refused(error: unknown): { status: number; body: { error: string; kind: string } } {
  if (error instanceof ConnectorInputError) return { status: 400, body: { error: error.message, kind: 'input' } };
  if (error instanceof ConnectorError) return { status: 422, body: { error: error.message, kind: error.kind } };
  throw error;
}

export class ConnectorService {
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
      const tools = await probeConnector(config, this.host());
      if (tools.length === 0) return { status: 422, body: { error: 'This server answered, but it offers no tools.', kind: 'empty' } };
      const saved = saveConnector(id, config, tools);
      syncConnectorTool(this.registry(), this.host);
      return { status: id === null ? 201 : 200, body: { connector: publicConnector(saved) } };
    } catch (error) { return refused(error); }
  }

  remove(id: string): boolean { return removeConnector(id); }
}
