import { DEFAULT_IDS } from '../workflows/db';
import { createMemoryDecisionRoutes } from './memory-decision-routes';
import { createProfileSettingsRoutes } from './profile-settings-routes';
import type { ProfileSettings } from './profile-settings';
import { createConnectedWorkspaceRoutes } from './connected-workspace-routes';
import type { ConnectedWorkspace } from './connected-workspace';
import { createWorkflowContextRoutes } from './workflow-context-routes';
import type { WorkflowContext } from './workflow-context';
import { createWorkflowRemovalRoutes } from './workflow-removal-routes';
import type { WorkflowRemoval } from './workflow-removal';
import { createMemoryForgetRoutes } from './memory-forget-routes';
import type { MemoryForget } from './memory-forget';
import { createMemoryUsageRoutes } from './memory-usage-routes';
import type { MemoryUsageLedger } from '../vault/memory-usage';
import { createMemoryStreamRoutes } from './memory-stream-routes';
import type { MemoryStream } from './memory-stream';
import { createOutcomeRoutes } from './outcome-routes';
import type { Outcomes } from './outcomes';
import { createGoalMeasurementRoutes } from './goal-measurement-routes';
import type { GoalMeasurements } from './goal-measurements';
import { createDecisionDocumentRoutes } from './decision-document-routes';
import type { DecisionDocuments } from './decision-documents';
import { createRecommendationRoutes } from './recommendation-routes';
import type { Recommendations } from './recommendations';
import { createDecisionRoutes } from './decision-routes';
import type { DecisionQueue } from './decisions';
import { createOpportunityActivationRoutes } from './opportunity-activation-routes';
import type { OpportunityActivation } from './opportunity-activation';
import { createPreparedOpportunityRoutes } from './prepared-opportunity-routes';
import type { PreparedOpportunities } from '../awareness/prepared-opportunities';
import { createAttachmentRoutes } from './attachment-routes';
import type { BriefAttachmentProvider } from './attachments';
import type { BriefCapabilities } from './capabilities.ts';
import type { BriefConversationProvider } from './conversations.ts';
import { createConversationRoutes } from './conversation-routes.ts';
import { createWorkflowChatRoutes } from './workflow-chat-routes.ts';
import type { WorkflowChats } from './workflow-chats.ts';
import type { TurnMemories } from './turn-memories.ts';
import { createCompositionRoutes } from './composition-routes';
import type { BriefCompositionProvider } from './composition';

/** Mounted only inside the daemon's existing authenticated API route table. */
export function createBriefRoutes(capabilities: BriefCapabilities, json: (body: unknown, status?: number) => Response, conversations?: BriefConversationProvider, attachments?: BriefAttachmentProvider, composition?: BriefCompositionProvider, prepared?: PreparedOpportunities, activation?: OpportunityActivation, decisions?: DecisionQueue, recommendations?: Recommendations, documents?: DecisionDocuments, goals?: GoalMeasurements, outcomes?: Outcomes, memory?: MemoryStream, memoryUsage?: MemoryUsageLedger, memoryForget?: MemoryForget, workflowRemoval?: WorkflowRemoval, workflowContext?: WorkflowContext, connections?: ConnectedWorkspace, profileSettings?: ProfileSettings, host?: { generation: string; workspaceId: string; installMode(): 'self' | 'hosted'; dashboard?(): 'brief' | 'legacy' }, chats?: WorkflowChats, turnMemories?: TurnMemories) {
  return {
    '/api/brief/host': { GET: () => {
      const response = host ? json({ schemaVersion: 1, scopeId: DEFAULT_IDS.project, workspaceId: host.workspaceId, generation: host.generation,
        installMode: host.installMode(), dashboard: host.dashboard?.() ?? 'legacy', capabilities: capabilities.snapshot() }) : json({ state: 'unsupported' }, 501);
      response.headers.set('Cache-Control', 'no-store'); return response;
    } },
    ...createProfileSettingsRoutes(capabilities, json, profileSettings),
    ...createMemoryStreamRoutes(capabilities, json, memory),
    ...createMemoryDecisionRoutes(capabilities, json, memory),
    ...createMemoryUsageRoutes(capabilities, json, memoryUsage),
    ...createMemoryForgetRoutes(capabilities, json, memoryForget),
    ...createWorkflowRemovalRoutes(capabilities, json, workflowRemoval),
    ...createWorkflowContextRoutes(capabilities, json, workflowContext),
    ...createConnectedWorkspaceRoutes(capabilities, json, connections),
    ...createOutcomeRoutes(capabilities, json, outcomes),
    ...createGoalMeasurementRoutes(capabilities, json, goals),
    ...createDecisionDocumentRoutes(capabilities, json, documents),
    ...createRecommendationRoutes(capabilities, json, recommendations),
    ...createDecisionRoutes(capabilities, json, decisions),
    ...createOpportunityActivationRoutes(capabilities, json, activation),
    ...createPreparedOpportunityRoutes(capabilities, json, prepared),
    ...createCompositionRoutes(capabilities, json, composition),
    ...createAttachmentRoutes(capabilities, json, attachments),
    ...createConversationRoutes(capabilities, json, conversations, turnMemories),
    ...createWorkflowChatRoutes(capabilities, json, chats, conversations),
    '/api/brief/capabilities': {
      GET: () => {
        const response = json(capabilities.snapshot());
        response.headers.set('Cache-Control', 'no-store');
        return response;
      },
    },
  };
}
