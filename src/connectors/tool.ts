/**
 * The one tool through which Pillow uses custom connectors. It is registered
 * when the first connector is added.
 *
 * WHAT A CALL NEEDS. A connector's tool can do anything, and only the server
 * says what. So every call waits for the owner's yes on a card that names the
 * connector and the tool. The one exception is a tool its server marks as
 * read-only: that is rated like opening a web page (`access_browser`), the
 * same power to send something out that Pillow's browser already has.
 */
import type { ToolDefinition, ToolGate, ToolRegistry } from '../actions/tools/registry.ts';
import { callConnector, type ConnectorHost } from './client.ts';
import { connectorFingerprint, connectorNamed, listConnectors, type Connector } from './store.ts';

export const CONNECTOR_TOOL = 'custom_connector';
const SCHEMA_BUDGET = 24_000;

const toolOf = (row: Connector | null, name: unknown) => row?.tools.find((tool) => tool.name === name) ?? null;
const argumentsOf = (params: Record<string, unknown>) => (params.arguments ?? {}) as Record<string, unknown>;

function gate(params: Record<string, unknown>): ToolGate | null {
  if (params.action === 'list') return null;
  const row = connectorNamed(params.connector), tool = toolOf(row, params.tool);
  if (!row || !tool) return null; // refused by execute before anything is sent
  const sent = JSON.stringify(argumentsOf(params));
  const intent = `Use ${tool.name} in ${row.name}${sent === '{}' ? '' : ` with ${sent.length > 400 ? `${sent.slice(0, 400)}...` : sent}`}`;
  const subject = { connector: row.id, connectorTool: tool.name, config: connectorFingerprint(row) };
  return tool.readOnly ? { actionCategory: 'access_browser', subject, intent } : { actionCategory: 'control_app', subject, intent, confirm: 'always' };
}

function list(params: Record<string, unknown>): string {
  const rows = listConnectors();
  if (params.connector === undefined) return JSON.stringify(rows.map((row) => ({ connector: row.name, tools: row.tools.map((tool) => tool.name) })));
  const row = connectorNamed(params.connector);
  if (!row) throw new Error(`No custom connector has that name. There are: ${rows.map((entry) => entry.name).join(', ') || 'none'}`);
  const shown = params.tool === undefined ? row.tools : row.tools.filter((tool) => tool.name === params.tool);
  const full = JSON.stringify(shown.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })));
  if (full.length <= SCHEMA_BUDGET) return full;
  return JSON.stringify({ note: 'Ask again with a tool name to see its arguments.',
    tools: shown.map(({ name, description }) => ({ name, description: description.slice(0, 120) })) });
}

export function createConnectorTool(host: () => ConnectorHost): ToolDefinition {
  return {
    name: CONNECTOR_TOOL,
    get description() {
      return 'Use the custom connectors the user added. Call list with a connector to see its tools and their arguments, then call.'
        + ` Added: ${listConnectors().map((row) => row.name).join(', ') || 'none'}.`;
    },
    category: 'connectors',
    parameters: {
      action: { type: 'string', description: 'list shows tools, call runs one', required: true, enum: ['list', 'call'] },
      connector: { type: 'string', description: 'The connector name', required: false },
      tool: { type: 'string', description: 'The tool name', required: false },
      arguments: { type: 'object', description: 'What the tool takes, as its inputSchema says', required: false },
    },
    authorityGate: gate,
    // An approval answers for the connector as it was reviewed, not for one edited since.
    captureApprovalGuard: (params) => {
      const row = connectorNamed(params.connector), reviewed = row && connectorFingerprint(row);
      return () => { const now = connectorNamed(params.connector); return !!now && !!reviewed && connectorFingerprint(now) === reviewed; };
    },
    execute: async (params) => {
      if (String(params.action).toLowerCase() === 'list') return list(params);
      const row = connectorNamed(params.connector);
      if (!row) throw new Error('No custom connector has that name. Use list to see them.');
      const tool = toolOf(row, params.tool);
      if (!tool) throw new Error(`${row.name} has no tool with that name. Use list to see its tools.`);
      return callConnector(row, tool.name, argumentsOf(params), host());
    },
  };
}

/**
 * Offer the tool once there is something to use it with. It then stays until
 * the next start, because nothing may take a tool out of a running registry
 * (untrusted-reach.test.ts, #573). Without connectors it lists and calls nothing.
 */
export function syncConnectorTool(registry: ToolRegistry | null | undefined, host: () => ConnectorHost): void {
  if (!registry || registry.has(CONNECTOR_TOOL) || listConnectors().length === 0) return;
  registry.register(createConnectorTool(host));
}
