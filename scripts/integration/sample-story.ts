/**
 * Made-up content for looking at the dashboard by hand (LOCAL_INTEGRATION_STORY=1): a few workflows, goals, memories and a
 * connected app, so every page can be judged with something on it. No test reads this, and nothing in it is real.
 */
import { saveConnector } from '../../src/connectors/store';
import { createWorkItem } from '../../src/goals/work-items';
import { createEntity } from '../../src/vault/entities';
import { createFact } from '../../src/vault/facts';
import { createGoal } from '../../src/vault/goals';
import { createFlow } from '../../src/workflows/db/repos/flow';
import { createDraftVersion } from '../../src/workflows/db/repos/flow-version';

const ZONE = 'Europe/Amsterdam';
const ask = (name: string, displayName: string, prompt: string, nextAction?: unknown) => ({ name, type: 'PIECE', displayName, valid: true,
  settings: { pieceName: '@jarvispieces/piece-jarvis-ask', actionName: 'ask', input: { prompt } }, ...(nextAction ? { nextAction } : {}) });
const tell = (name: string, displayName: string, message: string) => ({ name, type: 'PIECE', displayName, valid: true,
  settings: { pieceName: '@jarvispieces/piece-jarvis-notify', actionName: 'notify', input: { message, channels: ['auto'], priority: 'normal' } } });
const every = (cron: string, nextAction: unknown) => ({ name: 'trigger', type: 'PIECE_TRIGGER', displayName: 'On a schedule', valid: true,
  settings: { pieceName: 'schedule', triggerName: 'cron_expression', input: { cron_expression: cron, timezone: ZONE }, chosenTimezone: ZONE }, nextAction });

/** What the synthetic model builds when a workflow is asked for. */
export const STORY_WORKFLOW = { displayName: 'Weekly report', trigger: every('0 16 * * 5', ask('collect', 'Collect the week', 'List what was finished this week and what is still open.',
  ask('write', 'Write the report', 'Turn {{collect.text}} into a report of ten lines.', tell('show', 'Show it to me', 'Your weekly report is ready: {{write.text}}')))) };
const WORKFLOWS: readonly { name: string; description: string; trigger: unknown }[] = [
  { name: 'Unpaid invoice reminders', description: 'Drafts a friendly reminder for every invoice a week late.', trigger: every('0 10 * * 2',
    ask('find', 'Find late invoices', 'List the invoices that are more than seven days late.', ask('draft', 'Draft the reminders', 'Write a short, friendly reminder for each invoice in {{find.text}}.', tell('send', 'Show me the drafts', '{{draft.text}}')))) },
  { name: 'Monday brief', description: 'What was decided last week and who is waiting for an answer.', trigger: every('0 9 * * 1',
    ask('collect', 'Collect last week', 'Read my calendar and notes from last week. List what was decided, what is still open and who is waiting for an answer.', {
      name: 'urgent', type: 'ROUTER', displayName: 'Is anything urgent?', valid: true,
      settings: { routerKind: 'if', executionType: 'EXECUTE_FIRST_MATCH', branches: [
        { branchName: 'True', branchType: 'CONDITION', conditions: [[{ firstValue: '{{collect.text}}', operator: 'TEXT_CONTAINS', secondValue: 'yes' }]] }, { branchName: 'False', branchType: 'FALLBACK' }] },
      children: [tell('now', 'Tell me now', '{{collect.text}} needs an answer today.'), ask('short', 'Write a short summary', 'Turn {{collect.text}} into five lines I can read in one minute.')],
      nextAction: tell('brief', 'Send the brief', 'Your weekly brief is ready: {{short.text}}') })) },
  { name: 'Meeting follow-ups', description: 'Turns your notes into a follow-up email, ready to send.', trigger: every('0 17 * * 1-5',
    ask('notes', 'Read today\'s meetings', 'Read the notes of today\'s meetings and list what I promised to whom.', tell('ready', 'Tell me they are ready', 'Your follow-ups are ready: {{notes.text}}'))) },
  { name: 'Reply to new leads', description: '', trigger: { name: 'trigger', type: 'EMPTY' } },
];
const READS: readonly [string, string][] = [['notion-search', 'Search pages, databases and connected sources'], ['notion-fetch', 'Read a page or a database by its address'], ['notion-get-comments', 'Read the comments on a page'], ['notion-get-users', 'List the people in the workspace']];
const CHANGES: readonly [string, string][] = [['notion-create-pages', 'Create one or more pages'], ['notion-update-page', 'Change the text or properties of a page'], ['notion-create-comment', 'Add a comment to a page']];

export function seedStory(publish: (flowId: string, versionId: string) => void) {
  for (const { name, description, trigger } of WORKFLOWS) {
    const flow = createFlow(), version = createDraftVersion({ flowId: flow.id, displayName: name, trigger: trigger as never, ...(description ? { notes: [] } : {}) });
    if (name === 'Monday brief' || name === 'Meeting follow-ups') try { publish(flow.id, version.id); } catch (error) { console.log('[sample] could not turn on', name, String(error).slice(0, 200)); }
  }
  const goal = createGoal('Sign three new clients this quarter', 'objective', { status: 'active' });
  createGoal('Send ten proposals', 'key_result', { parent_id: goal.id, status: 'active' });
  createGoal('Finish the new price list', 'objective', { status: 'completed' });
  createWorkItem({ title: 'Send Sam the pricing before Friday', goalId: goal.id });
  for (const [who, predicate, object] of [['Sam', 'prefers', 'short emails'], ['Mara', 'prefers', 'calls before noon'], ['The team', 'plans', 'the week on Mondays']] as const)
    createFact(createEntity('person', who).id, predicate, object, { source: 'manual' });
  const tools = [...READS.map(([name, description]) => ({ name, description, readOnly: true, inputSchema: {} })), ...CHANGES.map(([name, description]) => ({ name, description, readOnly: false, inputSchema: {} }))];
  // Points at this computer, where nothing answers: it shows a connected app, it does not reach one.
  saveConnector(null, { name: 'Notion', service: 'notion', transport: 'http', url: 'http://127.0.0.1:9/mcp', headers: [] }, tools);
}

/** What the synthetic model says. It never pretends to have done something outside this sample. */
export function storyReply(text: string, about?: string): string {
  if (about) return /\badd\b/i.test(text) ? 'Added a step called **Check it first**, right after the start. You can see it in the list on the left.'
    : `This workflow is **${about}**. It starts at its set time, goes through the steps on the left from top to bottom, and tells you when it is done.`;
  if (/\bafford\b/i.test(text)) return 'Yes, but not comfortably. The offer is **12,400 euro** and December left you 13,400 after costs.\n\n| Month | Revenue | Costs | Left |\n| --- | --- | --- | --- |\n| October | 18,200 | 9,400 | 8,800 |\n| November | 21,750 | 10,100 | 11,650 |\n| December | 24,300 | 10,900 | 13,400 |\n\nI would ask them to split it: half now, half when the site is live. The offer is valid until 15 January.';
  if (/\binvoice\b/i.test(text)) return 'The total is wrong. The four lines add up to **1,840 euro**, but the total says 2,140. The difference is exactly the setup fee you already paid in November.';
  if (/home pages/i.test(text)) return 'The first one. Its button is the only strong colour on the page, so you see at once what to do. The third looks warmest, but the headline is harder to read on that ground.';
  if (/^run\b/i.test(text)) return 'I started it. You can see here how it goes.';
  if (/\bsend\b.*\bsam\b/i.test(text)) return 'I followed your answer. This is a sample, so no email left this computer.';
  if (/\bworkflow\b|weekly report/i.test(text)) return 'I built it. It collects what happened, writes a short summary and shows it to you before anything is sent. Open it to check the steps, then turn it on.';
  if (/\bremember\b/i.test(text)) return 'Got it. I will keep that in mind from now on.';
  if (/\b(miss|missed|today|summar)/i.test(text)) return 'Here is what matters from today:\n\n- **Sam** asked for the pricing and needs it before Friday.\n- **Mara** moved the design call to 11:00 tomorrow.\n- Two invoices are more than a week late.\n\nI can draft the email to Sam now. Do you want last month\'s prices or the new list?';
  return 'This sample runs without an AI model, so I cannot do that here. In the app I would start on it now and show you the result in this chat.';
}
