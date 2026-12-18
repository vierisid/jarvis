import type { BriefAgents } from './agents.ts';
import type { BriefCapabilities } from './capabilities.ts';
import type { BriefConversationProvider } from './conversations.ts';
import { ConversationRequestError } from '../vault/conversation-lifecycle.ts';

/** Mounted under the existing panel-session gate. An agent's chat is a conversation, so it needs that capability. */
export function createAgentRoutes(capabilities: BriefCapabilities, json: (body: unknown, status?: number) => Response, agents?: BriefAgents, conversations?: BriefConversationProvider) {
  const response = (body: unknown, status = 200): Response => {
    const result = json(body, status);
    result.headers.set('Cache-Control', 'no-store');
    return result;
  };
  const gated = <R extends Request>(operation: (req: R, agents: BriefAgents) => unknown) => (req: R): Response => {
    if (!agents || !conversations || !capabilities.hasProvider('conversations', conversations)) return response({ state: 'unsupported' }, 501);
    if (!capabilities.snapshot().capabilities.conversations.enabled) return response({ state: 'unavailable' }, 503);
    try { return response(operation(req, agents)); }
    catch (error) {
      if (error instanceof ConversationRequestError) return response({ error: error.message }, error.status);
      return response({ state: 'unavailable', reason: 'provider_unavailable' }, 503);
    }
  };
  return {
    '/api/brief/agents': { GET: gated((_req, owner) => ({ agents: owner.list() })) },
    '/api/brief/agents/:id/conversation': { POST: gated<Request & { params: { id: string } }>((req, owner) => owner.open(req.params.id)) },
  };
}
