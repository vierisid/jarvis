/**
 * A late approval of a key or typed text that sends a line, run by the deferred executor outside its turn
 * (./owner-word.ts, `ownerWordDeferredCheck`): one the owner's word asked about, with no record of its question left,
 * is refused; one asked by anything else (a workflow's decision, the ordinary rules' card answered later) runs as before.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { closeDb, initDatabase } from '../vault/schema.ts';
import { ApprovalManager } from './approval.ts';
import { AuditTrail } from './audit.ts';
import { DeferredExecutor } from './deferred-executor.ts';
import { ToolRegistry } from '../actions/tools/registry.ts';
import { OWNER_WORD_ASKS_REASON, OWNER_WORD_UNREAD_LINE_REASON } from './owner-word.ts';

beforeEach(() => initDatabase(':memory:', { quiet: true }));
afterEach(() => closeDb());

describe('a late Enter approved with no record of its question', () => {
  const run = async (reason: string, args: Record<string, unknown>) => {
    const ran: unknown[] = [];
    const registry = new ToolRegistry();
    registry.register({ name: 'desktop_press_keys', category: 'desktop', description: 'synthetic', parameters: {},
      execute: async (params) => { ran.push(params); return 'pressed'; } });
    const manager = new ApprovalManager();
    const request = manager.createRequest({ agentId: 'a1', agentName: 'PA', toolName: 'desktop_press_keys', toolArguments: args,
      actionCategory: 'control_app', urgency: 'normal', reason, context: JSON.stringify({ confirm: 'always' }), toolRegistry: registry });
    manager.approve(request.id, 'dashboard');
    const executor = new DeferredExecutor(manager, new AuditTrail());
    executor.setToolRegistry(registry);
    const receipt = await executor.executeApprovedWithReceipt(request.id);
    return { ran, result: receipt.result };
  };

  test('asked by the owner\'s word: refused, and asked for again', async () => {
    for (const reason of [`desktop_press_keys: ${OWNER_WORD_ASKS_REASON} (the line it runs: "rm -rf ~")`, `desktop_press_keys: ${OWNER_WORD_UNREAD_LINE_REASON}`]) {
      const { ran, result } = await run(reason, { keys: 'enter', seen: Math.random() });
      expect([reason, ran.length]).toEqual([reason, 0]);
      expect(result).toContain('was NOT executed');
      expect(result).toContain('Ask for it again');
    }
  });

  test('asked by a workflow or the ordinary rules: runs as before', async () => {
    for (const reason of ['desktop_press_keys requires user approval', 'Workflow step "type the report" needs approval']) {
      const { ran, result } = await run(reason, { keys: 'enter', seen: Math.random() });
      expect([reason, ran.length, result]).toEqual([reason, 1, expect.stringContaining('pressed')]);
    }
  });
});
