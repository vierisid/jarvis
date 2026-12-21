/**
 * Deferred Executor — Runs approved tool calls that were waiting for approval.
 */

import { collectActionVerification, verificationSummary, type ActionVerification } from '../actions/action-verification';
import { isToolResult, type ToolRegistry } from '../actions/tools/registry.ts';
import { guardedApprovalWrite, executionState, approvalDecidableBy, approvalIntentFromContext, approvalIsPayment, approvalNeedsClick, approvalPrincipal, DASHBOARD_DECIDER, type ApprovalManager, type ApprovalRequest } from './approval.ts';
import { ABOVE_LEVEL_SUBSTITUTION, resolveToolGate, severityRank, substituteAboveLevel } from './tool-action-map.ts';
import { combineDecisions, type AuthorityEngine } from './engine.ts';
import type { ToolDefinition } from '../actions/tools/registry.ts';
import { ActionOutcomeError } from '../actions/action-outcome.ts';
import type { ContentBlock } from '../llm/provider.ts';
import { rawUiGate } from './ui-intent';
import type { AuditOutcome, AuditTrail } from './audit.ts';
import type { AuthorityLearner } from './learning.ts';
import type { EmergencyController } from './emergency.ts';
import type { ActionCategory } from '../roles/authority.ts';
import { TAINT_PROFILE_LABEL } from './taint-gating.ts';
import { boundedReceiptText, splitToolReturn } from '../roles/untrusted.ts';
import { withoutTemplateDelivery } from '../actions/tools/template-delivery-scope.ts';
import { runAsReviewed } from '../actions/tools/reviewed-call-scope.ts';
import { runAsApproved } from './approved-action-scope.ts';
import { approvalHeldByAwareness, AWARENESS_HELD_APPROVAL_MESSAGE } from './approval-provenance.ts';
import { ownerWordDeferredCheck } from './owner-word.ts';

// Defined next to substituteAboveLevel, which writes it; re-exported here,
// where the approval learner reads it.
export { ABOVE_LEVEL_SUBSTITUTION };

export type ExecutionResultCallback = (requestId: string, request: ApprovalRequest, result: string) => void;

/** What `executeApprovedWithReceipt` reports; see its docblock for each field. */
export type ApprovedReceipt = {
  verification?: ActionVerification;
  claimed: boolean;
  result: string;
  failed?: boolean;
  content?: ContentBlock[];
  /** The untrusted half of a trailed return (#708); `result` minus `trailer`. */
  outside?: string;
  /** Repo-authored text a tool handed over to sit AFTER the frame (#708). */
  trailer?: string;
  /**
   * Set when nothing ran because the request is held (#1314 follow-up): a
   * screen-derived request while screen awareness is off. Not claimed; the
   * row is put back to pending (as deferred), so it can be approved again.
   */
  held?: 'awareness_off';
};

/**
 * Budget for what `approval_requests.execution_result` stores. 2000 characters,
 * unchanged from the slice it replaces on the success path; the other six
 * writers in this file had no bound at all before (#609).
 *
 * EVERY `markExecuted` below goes through it, including every `blocked`
 * refusal (all through `refuse()`), whose strings are repo-authored. For those it is byte-identity, and
 * that is the point: a bound that only some branches apply is a bound the next
 * branch forgets. Two of them do interpolate outside-derived text -- a
 * per-call gate's `intent`, which for `ui_act` is built from an accessibility
 * element's name (`actions/tools/ui.ts`) -- so this is not only hygiene.
 *
 * That `intent` IS reduced at its source since #631: `ui_act` was the one gate
 * whose values skipped `forCard`, and it no longer is. This bound is therefore
 * no longer the only thing standing between a page's text and this column --
 * but it stays load-bearing all the same, because it is the bound that holds
 * for a gate written next year by someone who has not read #631, and because
 * `forCard` is a cap on a VALUE while this is a cap on the whole row.
 *
 * It belongs on `ApprovalManager.markExecuted`, which owns the column, rather
 * than on each caller. That is a coordination cost and not a design preference:
 * `authority/approval.ts` is being changed by another worktree this cycle. Noted
 * so the move is an obvious follow-up instead of a rediscovery.
 *
 * Exported so `workflows/runtime/effect-boundary.ts`, the one writer outside
 * this file that stores a tool's output in this column, uses the same number
 * rather than a second constant that can drift from it.
 */
export const RECEIPT_MAX_CHARS = 2000;

/**
 * The text form of a multi-modal result (#709): its text blocks as written,
 * and each image as a marker naming its type and size -- never its base64.
 *
 * Every consumer of the executor's one string except the inline gate has no
 * model to show a picture to: the receipt column, the dashboard notification,
 * the chat-channel relay, the execute route's HTTP body. `toolReturnText`
 * flattened a ToolResult to JSON, so each of them got a prefix of a base64 blob
 * (2000 characters in the row, 200 in the notification) and the inline gate got
 * the whole of it as text, which the model receives as a truncated string
 * rather than an image. The blocks themselves go back to the inline gate
 * separately, as `content`.
 */
function multiModalReceiptText(content: ContentBlock[]): string {
  // Read defensively: `isToolResult` checks only that `content` is an array,
  // and this runs after the tool did, where a throw would record a committed
  // effect as a failed one.
  return content.map((block) => (block.type === 'text'
    ? String(block.text)
    : block.type === 'image'
      ? `[image: ${block.source?.media_type ?? 'unknown type'}, ${block.source?.data?.length ?? 0} base64 characters, not stored]`
      : `[${String((block as { type?: unknown }).type)}]`)).join('\n');
}

/**
 * An approved `manage_agents terminate` and nothing else: the exact call the
 * stop sink raises a card for (`stopCall` in actions/tools/agents.ts), with no
 * other key, so the emergency exemption cannot carry anything but a stop.
 */
export function isAgentStopCard(request: Pick<ApprovalRequest, 'tool_name' | 'action_category' | 'tool_arguments'>): boolean {
  if (request.tool_name !== 'manage_agents' || request.action_category !== 'terminate_agent') return false;
  try {
    const args = JSON.parse(request.tool_arguments) as Record<string, unknown>;
    const keys = Object.keys(args).sort().join(',');
    return args.action === 'terminate' && typeof args.agent_id === 'string'
      && (keys === 'action,agent_id' || (keys === 'action,agent_id,task_id' && typeof args.task_id === 'string'));
  } catch {
    return false;
  }
}

export class DeferredExecutor {
  private toolRegistry: ToolRegistry | null = null;
  private approvalManager: ApprovalManager;
  private auditTrail: AuditTrail;
  private learner: AuthorityLearner | null = null;
  private emergencyController: EmergencyController | null = null;
  private authorityEngine: AuthorityEngine | null = null;
  private onResult: ExecutionResultCallback | null = null;

  constructor(approvalManager: ApprovalManager, auditTrail: AuditTrail) {
    this.approvalManager = approvalManager;
    this.auditTrail = auditTrail;
  }

  setToolRegistry(registry: ToolRegistry): void {
    this.toolRegistry = registry;
  }

  setLearner(learner: AuthorityLearner): void {
    this.learner = learner;
  }

  setEmergencyController(controller: EmergencyController): void {
    this.emergencyController = controller;
  }

  /** Approved calls are judged again against the permissions in force when they run (Q-08). */
  setAuthorityEngine(engine: AuthorityEngine): void {
    this.authorityEngine = engine;
  }

  /**
   * Why the approved call may no longer run under the permissions in force
   * now, or null. Judged as the agent the request was asked for, the way its
   * gate judged it, with the approval standing in for the approval it asked
   * for: what stops it is a denial -- a deny override, a context rule, a
   * revoked permission, a lowered level a gate cannot substitute -- added
   * since the card was raised (Q-08). Unwired (tests), nothing is rechecked.
   */
  private permissionsRefusal(request: ApprovalRequest, tool: ToolDefinition | undefined, args: Record<string, unknown>): string | null {
    if (!this.authorityEngine) return null;
    const principal = approvalPrincipal(request);
    if (!principal) return 'it was approved before each request recorded whom it was asked for, so its permissions cannot be checked again. Ask for it again.';
    const gate = resolveToolGate(tool, request.tool_name, args);
    const check = (actionCategory: ActionCategory) => this.authorityEngine!.checkAuthority({
      agentId: request.agent_id, agentAuthorityLevel: principal.agentAuthorityLevel, agentRoleId: principal.agentRoleId,
      toolName: request.tool_name, toolCategory: tool?.category ?? 'unknown', actionCategory,
      temporaryGrants: new Map(), profile: principal.profile ?? null,
    });
    const decision = substituteAboveLevel(combineDecisions(gate.categories.map(check)), gate, check);
    return decision.allowed ? null : `its permissions changed after it was approved: ${decision.reason}.`;
  }

  /** The audit row for what became of an approved call: run, refused, failed or uncertain. */
  private logReceipt(request: ApprovalRequest, executed: boolean, executionTimeMs: number | null = null, outcome: AuditOutcome = executed ? 'succeeded' : 'not_started'): void {
    try {
      this.auditTrail.log({
        agent_id: request.agent_id, agent_name: request.agent_name, tool_name: request.tool_name,
        action_category: request.action_category as ActionCategory, authority_decision: 'approval_required',
        approval_id: request.id, executed, execution_time_ms: executionTimeMs, outcome,
      });
    } catch (err) {
      console.warn('[DeferredExecutor] could not audit a receipt:', err instanceof Error ? err.message : err);
    }
  }

  /** Record a refusal after the claim: nothing ran. */
  private refuse(request: ApprovalRequest, text: string): { claimed: true; result: string } {
    this.approvalManager.markExecuted(request.id, boundedReceiptText(text, RECEIPT_MAX_CHARS), 'blocked');
    this.logReceipt(request, false);
    this.onResult?.(request.id, request, text);
    return { claimed: true, result: text };
  }

  setResultCallback(cb: ExecutionResultCallback): void {
    this.onResult = cb;
  }

  /**
   * Execute a previously approved request. `claimedBy` names the surface
   * that runs it (dashboard, voice, inline gate) and lands in the claim.
   * The string is what the conversation or the channel shows the user.
   */
  async executeApproved(requestId: string, claimedBy = 'deferred-executor'): Promise<string> {
    return (await this.executeApprovedWithReceipt(requestId, claimedBy)).result;
  }

  /**
   * The same execution, reporting whether this call held the claim. A caller
   * that must not report a lost claim as a run (the execute route) reads
   * `claimed`; `result` is the receipt text, or why nothing ran.
   *
   * `failed` is set only when the TOOL threw, and exists so a caller with a
   * model in front of it can frame that text as data without re-reading the row
   * (#608). It is deliberately not set for the `blocked` branches: those strings
   * are repo-authored, so there is nothing to disclaim.
   *
   * `content` is set only when the tool returned a multi-modal result (#709):
   * the blocks as the tool returned them, for the one caller with a model in
   * front of it (the orchestrator's inline gate). `result` is then the text
   * form every other consumer stores or shows.
   *
   * `outside` and `trailer` are set only when the tool returned a trusted
   * trailer (#708), for that same caller: it frames `outside` and appends
   * `trailer` after the block. `result` is still their concatenation.
   */
  async executeApprovedWithReceipt(requestId: string, claimedBy = 'deferred-executor', assertCurrent?: () => void): Promise<ApprovedReceipt> {
    const request = this.approvalManager.getRequest(requestId);
    if (!request || request.status !== 'approved') {
      return { claimed: false, result: `Error: Request ${requestId} not found or not in approved state` };
    }

    if (request.execution_mode === 'workflow') {
      return { claimed: false, result: 'Workflow-owned approval: execution must resume through its recorded effect boundary' };
    }

    if (!this.toolRegistry) {
      return { claimed: false, result: 'Error: No tool registry configured' };
    }

    // Raised from what was on the screen, and screen awareness is off now
    // (#1314 follow-up): refused before the claim, so nothing ran and nothing
    // is recorded as a run. A deferred row goes back to pending, not denied.
    if (approvalHeldByAwareness(request)) {
      // Recorded: the approval the decision logged did not stand.
      if (this.approvalManager.reopenUnclaimed(requestId)) this.logReceipt(request, false);
      return { claimed: false, held: 'awareness_off', result: `Approved action ${request.tool_name} was NOT executed: ${AWARENESS_HELD_APPROVAL_MESSAGE}` };
    }

    // One executor per approval. A second caller, or a daemon restarted after
    // the claim, cannot dispatch the same approved action again; the receipt
    // or the reconciled state says what became of the first attempt.
    if (!guardedApprovalWrite(assertCurrent, () => this.approvalManager.claimExecution(requestId, claimedBy))) {
      const current = this.approvalManager.getRequest(requestId);
      return { claimed: false, result: `Error: Request ${requestId} was already taken for execution (${current ? executionState(current) : 'missing'}); check its receipt before deciding on another run` };
    }

    // Emergency gate: an approval clicked while the system is paused/killed
    // must not execute. Close the request out (mirroring the error path)
    // so it doesn't linger as an approved-but-never-executed zombie.
    // One exemption (#963): a card that only STOPS a background agent. Under
    // Pause the agent's model loop still runs, and at the shipped levels a
    // card is the only way to stop it, so blocking that card would leave the
    // paused system spending tokens with no way to end it. Under Kill the
    // task is already cancelled (#987); a stop card then still removes the
    // agent itself, which Kill does not, and that is harmless.
    if (this.emergencyController && !this.emergencyController.canExecute() && !isAgentStopCard(request)) {
      const state = this.emergencyController.getState();
      return this.refuse(request, `[SYSTEM ${state.toUpperCase()}] Approved action ${request.tool_name} was NOT executed: all tool execution is suspended because the user has ${state} the system.`);
    }

    const startTime = Date.now();

    try {
      const args = JSON.parse(request.tool_arguments);
      const uiCall = rawUiGate(request.tool_name, args);
      // A UI call runs on the registry AND inside the scope its guard bound at
      // review (#676): a reviewed remote click carries the snapshot generation
      // the person approved, which only the guard captured.
      const uiExecution = uiCall ? this.approvalManager.getUiExecution(request) : null;
      const registry = uiCall ? uiExecution?.registry ?? null : this.toolRegistry;
      const gate = resolveToolGate(registry?.get(request.tool_name), request.tool_name, args);
      if (gate.confirm === 'always' && !approvalNeedsClick(request)) {
        return this.refuse(request, `Approved action ${request.tool_name} was NOT executed: this approval predates the required UI review. Request a fresh dashboard review.`);
      }
      if (!registry) {
        return this.refuse(request, `Approved action ${request.tool_name} was NOT executed: its original UI session or reviewed subject is no longer available. Take a fresh snapshot and request a fresh review.`);
      }
      // A card that must be reviewed on screen was approved somewhere that
      // could not show it: a chat reply, a toast, a voice "yes" (Q-08). Every
      // decision surface refuses such an approve; this holds below them all.
      // The one other surface that can show it is the notch, which is on the
      // screen the action happens on (approvalDecidableBy).
      if (approvalNeedsClick(request) && !approvalDecidableBy(request, request.decided_by)) {
        return this.refuse(request, `Approved action ${request.tool_name} was NOT executed: it must be reviewed and approved on the dashboard, and it was approved from ${request.decided_by ?? 'an unknown surface'}. Ask for it again and approve it on the dashboard.`);
      }
      // The same for a payment: it is approved on the dashboard and nowhere
      // else, and this holds below every surface that should have refused.
      if (approvalIsPayment(request) && request.decided_by !== DASHBOARD_DECIDER) {
        return this.refuse(request, `Approved action ${request.tool_name} was NOT executed: it is a payment, which is approved on the dashboard only, and it was approved from ${request.decided_by ?? 'an unknown surface'}. Ask for it again and approve it on the dashboard.`);
      }
      const permissions = this.permissionsRefusal(request, registry.get(request.tool_name), args);
      if (permissions) {
        return this.refuse(request, `Approved action ${request.tool_name} was NOT executed: ${permissions}`);
      }
      // An approval given to a call that had no per-call gate then, but has
      // one now that raises it, was not an approval of what would run: a
      // relative write_file path reviewed in a site chat resolves against
      // home once the turn has ended, and a path can have become a shell rc
      // or a hook in between (#522).
      if (gate.intent && !approvalIntentFromContext(request)
        && severityRank(gate.actionCategory) > severityRank(request.action_category)) {
        return this.refuse(request, `Approved action ${request.tool_name} was NOT executed: it was approved as ${request.action_category}, but it now reaches ${gate.actionCategory} (${gate.intent}). Request a fresh approval.`);
      }
      // A card that carried a sentence was an approval of THAT sentence. When
      // the same arguments now produce a different one -- write_file naming
      // the file it will land on, which moves when the site chat's cwd is
      // gone; a skill whose stored steps changed -- it is not the call that
      // was approved. UI calls are left to their own guard: their sentence
      // describes a live screen, and captureApprovalGuard binds that.
      const approvedIntent = approvalIntentFromContext(request);
      if (!uiCall && approvedIntent && gate.intent && gate.intent.trim() !== approvedIntent) {
        return this.refuse(request, `Approved action ${request.tool_name} was NOT executed: what it would do changed after approval (approved: "${approvedIntent}"; now: "${gate.intent}"). Request a fresh approval.`);
      }
      // Site-playbook delivery ON for an INLINE approval and OFF for every
      // other one (#830, reversing #586 for inline only, on the owner's call).
      //
      // #586 turned it off everywhere because this path could not place a
      // trusted trailer outside the untrusted block: every approved
      // `browser_navigate` recorded a playbook it then disclaimed, and the chat
      // model's own snapshot got nothing for the next 30 minutes. A delivery is
      // recorded when the tool OFFERS one, not when a consumer places it, so a
      // consumer that cannot place it must not be offered it.
      //
      // INLINE: since #708 the gate that runs it (`runApproved` in
      // orchestrator.ts) receives the trailer separately below and places it
      // AFTER the frame, so the reason no longer holds. It runs in the async
      // context of the loop that raised the card, so the delivery is recorded
      // against that loop's scope -- the model that will read it.
      //
      // EVERY OTHER MODE keeps the suppression, and the condition is the MODE,
      // never the tool or the caller. A deferred approval -- including an
      // inline one demoted after its wait timed out -- returns to a person or
      // a stored row, never a model, so #586's argument still holds there in
      // full. And before #829 the `executed` fallbacks re-read this row with
      // the trailer in band, which is why this could not land first.
      //
      // `inline` therefore has to mean "a live gate owns this", and a restart
      // is where it stopped meaning that: an approved inline row run from the
      // dashboard afterwards (the execute route) reaches no model. So
      // `reconcileAfterRestart` demotes approved inline rows to deferred along
      // with pending ones (authority/approval.ts). A reviewed UI call such as
      // navigate would be refused above anyway, its binding gone with the old
      // process; `browser_snapshot` is not one, and is why the demotion exists.
      // A key or typed text asked about on the owner's word is held to the window as it was when asked: typed into
      // since, the line it would send may not be the one the question showed (authority/owner-word.ts).
      const moved = ownerWordDeferredCheck(request.tool_name, args, request.reason ?? '');
      if (moved) return this.refuse(request, `Approved action ${request.tool_name} was NOT executed: ${moved}`);
      const dispatch = () => registry.execute(request.tool_name, args);
      // Inside the approval it bought (#932, #963): a lifecycle sink this
      // call reaches (spawn, terminate) reads the scope instead of raising a
      // second card for the act the person just approved.
      const grant = { categories: [request.action_category as ActionCategory], approvalId: requestId, source: 'approval' as const };
      const { result: raw, verification } = await collectActionVerification(request.tool_name, registry.get(request.tool_name)?.category ?? '',
        () => runAsApproved(grant, () => runAsReviewed(uiExecution?.reviewed,
          () => request.execution_mode === 'inline' ? dispatch() : withoutTemplateDelivery(dispatch))));
      // Collapsed to one string for the consumers that show it -- the
      // notification and the execute route -- with any trusted trailer back
      // in band, where it is framed as data along with the rest if anything
      // ever frames it. The ROW stores the payload without the trailer (#829,
      // below). What that cannot do is put attacker text
      // OUTSIDE a block, because only trusted code that received a trailer as
      // a trailer ever places one there (roles/untrusted.ts).
      //
      // The trailer ALSO travels separately, as `outside` and `trailer`, for
      // the one consumer that frames this for a model: the orchestrator's
      // inline gate, which every reviewed UI call goes through (#708). Without
      // this a repo-authored sentence a tool handed over as a trailer -- the
      // directive `desktop_launch_app` must not have disclaimed -- reached the
      // model inside the block that tells it to follow no instruction there.
      // Only an `instanceof` carrier yields one (`splitToolReturn`), so a
      // sidecar's JSON cannot.
      //
      // A multi-modal result (a screenshot) is the other exception: its text
      // form names the image instead of carrying it, and the blocks travel back
      // to the inline gate untouched (#709).
      const content = isToolResult(raw) ? raw.content : undefined;
      const split = content ? null : splitToolReturn(raw);
      const result = content ? multiModalReceiptText(content) : split!.outside + split!.trailer;

      const executionTimeMs = Date.now() - startTime;

      // The receipt: the tool returned.
      //
      // Bounded through `boundedReceiptText` rather than sliced (#609). A tool
      // that frames its own return (`actions/tools/manage-workflow.ts`) hands
      // this path a string whose first lines open a delimited block, and a bare
      // prefix kept the open line while dropping the close -- a block that never
      // terminates, which disclaims whatever the consumer appends after it
      // rather than only its own payload. The helper rewrites the delimiters to
      // their inert spelling instead, so the row keeps the preamble that says
      // the payload is data and carries no boundary at all.
      //
      // WITHOUT the trailer (#829). The row is re-read and framed whole by the
      // inline gate's `executed` fallbacks (orchestrator.ts), so a trailer kept
      // here reached the model inside the block whose preamble disclaims it --
      // a repo-authored directive the model is told to ignore. Dropped, it is
      // simply absent there, which is the better failure: a directive the
      // model never sees cannot be one it is taught to distrust. Nothing else
      // reading the row wants it either -- it is addressed to a model, and the
      // row is a receipt for people and for the commitment that awaited it.
      // The live receipt below still carries it, separately, for `runApproved`.
      // Only a TRAILED return changes; every other one stores `result` exactly
      // as before (a tool returning undefined still stores "undefined", where
      // `split.outside` would be undefined itself and throw in the bound).
      const stored = split?.trailer ? split.outside : result;
      this.approvalManager.markExecuted(requestId, boundedReceiptText(verification ? `${verificationSummary(verification)}\n${stored}` : stored, RECEIPT_MAX_CHARS), 'committed');

      // Log to audit trail
      this.logReceipt(request, true, executionTimeMs);

      // Record approval for learning. Two kinds are excluded.
      //
      // Taint-gated: an override the learner would suggest cannot lift a
      // profile gate, so the suggestion would be dead on arrival.
      //
      // Above-level substitutions: the opposite problem, and live rather
      // than dead. A `confirm: 'above_level'` card says "this one call
      // reached a category above this agent's level" -- it is not the
      // person endorsing the category. But `getSuggestions` emits a
      // per-CATEGORY override with no tool and no role, and an override is
      // evaluated BEFORE the level check, so accepting one would auto-allow
      // that category for every tool at every level. `site_delete_file`
      // (#503) makes this concrete: it is an approval on every single call,
      // so five routine project-file deletions would offer to auto-allow
      // `delete_data` everywhere.
      const reason = request.reason ?? '';
      const learnable = !reason.includes(TAINT_PROFILE_LABEL)
        && !reason.includes(ABOVE_LEVEL_SUBSTITUTION);
      if (learnable) {
        this.learner?.recordDecision(
          request.action_category as ActionCategory,
          request.tool_name,
          true
        );
      }

      // Notify
      this.onResult?.(requestId, request, result);

      const evidence = verification ? { verification } : {};
      if (content) return { claimed: true, result, content, ...evidence };
      return split?.trailer ? { claimed: true, result, outside: split.outside, trailer: split.trailer, ...evidence } : { claimed: true, result, ...evidence };
    } catch (err) {
      // RAW, and framed nowhere in this method (#608). This one string has six
      // consumers and only two of them are a model: the row below, the
      // `onResult` notification (which `daemon/index.ts` broadcasts over the
      // dashboard WS and relays to a chat channel), the HTTP body of
      // `/api/authority/approvals/:id/execute`, and the value returned to the
      // orchestrator's inline gate. Framing here put a live per-message nonce
      // and an unterminated block into the first three -- the HTTP route
      // reachably, since `applyExecutionResolution` resolves a restart-orphaned
      // INLINE approval without checking `execution_mode`.
      //
      // So the frame is drawn by the consumer that has a model, and this stays
      // the raw text every other consumer wants. `failed` below is what lets
      // that consumer tell a failure from a success without re-reading the row.
      const errorStr = `Error executing ${request.tool_name}: ${err instanceof Error ? err.message : String(err)}`;
      // The receipt: the tool threw. The call was dispatched, so a partial
      // effect is possible; the row is executed with a failed outcome.
      //
      // Bounded through the same helper as the success receipt above, which also
      // gives this branch a size bound it never had: a thrown message can carry
      // a step name, a remote error or a stderr tail of unbounded length.
      //
      // Unless the tool said what happened (Q-08). Nothing started: the row is
      // blocked, not failed. It may have taken effect: the row keeps the
      // `unknown` outcome a restart gives an interrupted run, so it is never
      // run again and a person checks before closing it.
      const outcome = err instanceof ActionOutcomeError ? err.outcome : null;
      const receipt = boundedReceiptText(errorStr, RECEIPT_MAX_CHARS);
      if (outcome?.effect === 'not_started') {
        this.approvalManager.markExecuted(requestId, receipt, 'blocked');
        this.logReceipt(request, false);
      } else if (outcome?.status === 'unknown') {
        this.approvalManager.markUncertain(requestId, receipt);
        this.logReceipt(request, true, null, 'unknown');
      } else {
        this.approvalManager.markExecuted(requestId, receipt, 'failed');
        this.logReceipt(request, true, null, 'failed');
      }
      // A refusal can carry the brain's own directive (review4 D5): handed over
      // separately, as a return's trailer is, and kept off the row (#829).
      const trailer = err instanceof ActionOutcomeError ? err.trustedTrailer : '';
      this.onResult?.(requestId, request, errorStr + trailer);
      return trailer
        ? { claimed: true, result: errorStr + trailer, outside: errorStr, trailer, failed: true }
        : { claimed: true, result: errorStr, failed: true };
    }
  }

  /**
   * Handle a denial — record for learning.
   */
  recordDenial(request: ApprovalRequest): void {
    this.learner?.recordDecision(
      request.action_category as ActionCategory,
      request.tool_name,
      false
    );
  }
}
