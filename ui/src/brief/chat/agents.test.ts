import { expect, test } from 'bun:test';
import type { BriefNamedAgent } from '../../../../src/brief/contracts';
import { NamedAgentList } from './agents';
import { conversationApi } from './api';

const tony: BriefNamedAgent = { agentId: 'flow-tony', name: 'Tony', job: 'Weekly numbers', sentence: 'Every Monday at 9:00, send Sam the numbers.', trust: 'asks first',
  status: 'on', schedule: 'Every Monday at 9:00', runs: [{ end: 'ok', at: 1 }], conversationId: null, lastMessage: null };
const signal = new AbortController().signal;

test('the agents API refuses a malformed list and another agent\'s conversation', async () => {
  const answer = (body: unknown) => conversationApi(async () => Response.json(body));
  expect(await answer({ agents: [tony] }).agents!(signal)).toEqual([tony]);
  await expect(answer({ agents: [{ ...tony, trust: 'anything' }] }).agents!(signal)).rejects.toThrow('Invalid agents response.');
  const chat = { conversationId: 'c', workspaceId: 'w', title: 'Tony', revision: '1', tab: { open: true, order: 0 }, lastMessageAt: null, agentId: 'flow-tony' };
  expect(await answer(chat).openAgent!('flow-tony', signal)).toEqual(chat);
  await expect(answer({ ...chat, agentId: 'flow-mara' }).openAgent!('flow-tony', signal)).rejects.toThrow('Invalid agent conversation response.');
});

test('a failed or late read never removes the agents on screen', async () => {
  const answers: Array<() => Promise<BriefNamedAgent[]>> = [];
  const list = new NamedAgentList({ listAgents: () => answers.shift()!() });
  answers.push(async () => [tony]); await list.refresh();
  answers.push(async () => { throw new Error('offline'); }); await list.refresh();
  expect(list.getSnapshot()).toEqual([tony]);
  let late!: (value: BriefNamedAgent[]) => void;
  answers.push(() => new Promise(resolve => { late = resolve; }), async () => [{ ...tony, name: 'Enzo' }]);
  const first = list.refresh(); await list.refresh(); late([]); await first;
  expect(list.getSnapshot().map(agent => agent.name)).toEqual(['Enzo']);
});
