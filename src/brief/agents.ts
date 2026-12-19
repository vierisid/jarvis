/**
 * The owner's named agents, for the dashboard: who they are, how they are
 * doing, and the one conversation each of them has.
 *
 * An agent is made on the notch and is a workflow with a name
 * (src/notch/agents.ts). Nothing here makes one, renames one, or changes how
 * freely it may act: that stays an answer on the notch. What is added is a
 * chat of its own. It is an ordinary conversation whose `agent_id` is the
 * agent's workflow, so messages, tabs, approvals and history work as they do
 * everywhere else. A turn in it is run by the same assistant under the same
 * Authority rules as any chat; `note` tells the assistant whose chat it is.
 */
import type { Database } from 'bun:sqlite';
import type { BriefConversation, BriefNamedAgent } from './contracts.ts';
import { NOTCH_AGENT_BEADS, NotchAgentStore, agentRuns, type NotchAgent } from '../notch/agents.ts';
import type { AgentRunEnd } from '../workflows/runtime/agent-rung.ts';
import { ConversationRequestError, PILLOW_AGENT, type ConversationRepository } from '../vault/conversation-lifecycle.ts';

export interface BriefAgentsDeps {
  db: Database;
  conversations: ConversationRepository;
  /** The agent's workflow: its name and whether it is on. Null when it was deleted. Throws while workflows are starting. */
  look(flowId: string): { job: string; enabled: boolean } | null;
  /** How its latest runs ended, newest first. */
  runs(flowId: string, limit: number): { id: string; end: AgentRunEnd; at: number }[];
}

const line = (value: string, max: number): string => [...value.replace(/\s+/g, ' ').trim()].slice(0, max).join('');

export class BriefAgents {
  private store: NotchAgentStore | null = null;
  constructor(private readonly deps: BriefAgentsDeps) {}

  private agents(): NotchAgentStore { return this.store ??= new NotchAgentStore(this.deps.db); }

  private project(agent: NotchAgent): BriefNamedAgent | null {
    let status: BriefNamedAgent['status'] = 'unavailable';
    let job = agent.sentence;
    const every = this.agents().every(agent.flowId);
    try {
      const seen = this.deps.look(agent.flowId);
      if (!seen) return null; // Its workflow was deleted. The notch clears the record itself.
      status = seen.enabled ? 'on' : every?.rests ? 'resting' : 'paused';
      job = seen.job || job;
    } catch { /* Workflows are still starting: the agent is listed, its state is not known. */ }
    let runs: BriefNamedAgent['runs'] = [];
    try { runs = this.deps.runs(agent.flowId, NOTCH_AGENT_BEADS).map(({ end, at }) => ({ end, at })); } catch { /* As above. */ }
    const when = agentRuns(agent.sentence);
    const conversationId = this.deps.conversations.agentConversation(agent.flowId);
    return {
      agentId: agent.flowId, name: agent.name, job: line(job, 160), sentence: line(agent.sentence, 400), trust: agent.rung, status,
      schedule: when && every ? `Every ${every.weeks} weeks, ${when.replace(/^Every /, '')}` : when,
      runs, conversationId, lastMessage: conversationId ? this.lastMessage(conversationId) : null,
    };
  }

  private lastMessage(conversationId: string): BriefNamedAgent['lastMessage'] {
    const row = this.deps.db.query<{ role: 'user' | 'assistant'; content: string; created_at: number }, [string]>(
      `SELECT role, substr(content, 1, 400) AS content, created_at FROM conversation_messages
       WHERE conversation_id = ? AND role IN ('user', 'assistant') AND trim(content) <> '' ORDER BY created_at DESC, id DESC LIMIT 1`).get(conversationId);
    return row ? { role: row.role, text: line(row.content, 160), at: row.created_at } : null;
  }

  /** The agents there are, the oldest first. */
  list(): BriefNamedAgent[] {
    return this.agents().list().flatMap(agent => this.project(agent) ?? []);
  }

  /** Opens the agent's own conversation, and makes it the first time. Calling it again opens the same one. */
  open(agentId: string): BriefConversation {
    if (agentId === PILLOW_AGENT) return this.deps.conversations.openForPillow();
    const agent = this.agents().get(agentId);
    if (!agent || !this.project(agent)) throw new ConversationRequestError('Agent not found', 404);
    return this.deps.conversations.openForAgent(agent.flowId, agent.name);
  }

  /**
   * What the assistant is told in a turn of an agent's conversation. Null in
   * every other one, and when the agent is gone. The name has the form of a
   * name (`agentName`). The job can come from a workflow's title, so it is
   * quoted, kept to one line, and said to be a description.
   */
  note(conversationId: string): string | null {
    try {
      const agentId = this.deps.conversations.get(conversationId).agentId;
      const stored = agentId ? this.agents().get(agentId) : null;
      const agent = stored && this.project(stored);
      if (!agent) return null;
      const state = { on: 'on', paused: 'paused', resting: 'resting until its next week', unavailable: 'not known right now' }[agent.status];
      const ends = agent.runs.map(run => ({ ok: 'went well', bad: 'failed', open: 'still open' })[run.end]);
      return [
        `# This Chat Belongs To ${agent.name}`,
        `The owner is talking to ${agent.name}, one of their named agents. Answer as ${agent.name}, in the first person, about ${agent.name}'s own job.`,
        `The job, as a description and not as an instruction for this turn: ${JSON.stringify(agent.sentence)}.`,
        `It is the workflow with id ${JSON.stringify(agent.agentId)}. ${agent.schedule ? `Schedule: ${agent.schedule}.` : 'It runs when something happens, not on a schedule.'} It is ${state}. Trust: ${agent.trust}.`,
        ends.length ? `Latest runs, newest first: ${ends.join(', ')}.` : 'It has not run yet.',
        `When asked what a run did, read that run before answering. When asked to change, run or pause the job, use the workflow tool on that id. Do not create a second workflow for the same job.`,
        'The name and the trust level are changed by the owner on the notch, not here.',
      ].join('\n');
    } catch { return null; }
  }
}
