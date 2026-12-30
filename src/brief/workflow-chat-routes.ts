import type { WorkflowChats } from './workflow-chats.ts';
import type { BriefCapabilities } from './capabilities.ts';
import type { BriefConversationProvider } from './conversations.ts';
import { ConversationRequestError } from '../vault/conversation-lifecycle.ts';

/** Mounted under the existing panel-session gate. `owner` is a workflow's id, or "pillow" for Pillow's own chat. */
export function createWorkflowChatRoutes(capabilities: BriefCapabilities, json: (body: unknown, status?: number) => Response, chats?: WorkflowChats, conversations?: BriefConversationProvider) {
  const response = (body: unknown, status = 200): Response => {
    const result = json(body, status);
    result.headers.set('Cache-Control', 'no-store');
    return result;
  };
  return {
    '/api/brief/chats/:owner': { POST: (req: Request & { params: { owner: string } }): Response => {
      if (!chats || !conversations || !capabilities.hasProvider('conversations', conversations)) return response({ state: 'unsupported' }, 501);
      if (!capabilities.snapshot().capabilities.conversations.enabled) return response({ state: 'unavailable' }, 503);
      try { return response(chats.open(req.params.owner)); }
      catch (error) {
        if (error instanceof ConversationRequestError) return response({ error: error.message }, error.status);
        return response({ state: 'unavailable', reason: 'provider_unavailable' }, 503);
      }
    } },
  };
}
