/**
 * Skill tools: run_skill (execute a stored procedure), manage_skills (list,
 * delete) and record_skill (learn by watching).
 *
 * run_skill takes the model out of the per-click loop: it names a skill and
 * its params, and the runtime executes and verifies each step over the
 * structural path. The compact skill index is injected into the prompt (see
 * agent-service) so the model knows what is available.
 *
 * AUTHORITY. The static TOOL_ACTION_MAP entry (control_app, the same as
 * desktop_click) is the floor. Each tool also carries an `authorityGate`,
 * which the orchestrator consults per call:
 *   - run_skill classifies the stored steps and gates the run on the worst
 *     case (src/skills/effects.ts), with an approval card that names what
 *     will actually happen ("click Send (sends email)") and the resolved
 *     parameter values. A category above the agent's level becomes an
 *     approval, not a silent denial: the same substitution request_approval
 *     makes for a declared intent.
 *   - record_skill start always needs the user's confirmation on a card.
 *     Installing system-wide input hooks is never something a model call
 *     does on its own; the model asks, the person clicks.
 *   - manage_skills delete is delete_data.
 *
 * INTEGRITY. A skill runs only when its stored MAC verifies. record_skill
 * never overwrites an existing name: a reviewed skill can only be replaced
 * by deleting it (gated) and recording again.
 */

import type { ToolDefinition, ToolGate } from './registry.ts';
import { getSidecarManager, autoTargetForCapability, DESKTOP_NEVER_WATCHED, NEVER_WATCHED_DIRECTIVE } from './sidecar-route.ts';
import { DESKTOP_DISABLED_CODE, desktopDisabledError, isDesktopDisabledError, isDesktopEnabled } from './desktop-guard.ts';
import { captureSurface } from '../../structural/surface.ts';
import { checkNavigationUrl } from '../browser/url-policy.ts';
import { runSkill, type SkillRuntimeDeps } from '../../skills/runtime.ts';
import {
  deleteSkill, getSkillByName, listRunnableSkills, listSkills, matchSkills, recordSkillRun, upsertSkill,
} from '../../vault/skills.ts';
import { skillIndexLine, stepSurface, type Skill, type SurfaceKind } from '../../skills/types.ts';
import { resolveSkillEffect } from '../../skills/effects.ts';
import { getRecorder, type RecordingEndReason } from '../../skills/recorder.ts';
import { compileSkill, onlyLeftOut } from '../../skills/compiler.ts';
import { ActionOutcomeError, type ActionFailure } from '../action-outcome.ts';
import { forCard } from '../../util/card-text.ts';

const RPC_TIMEOUT = { initial: 30_000, max: 60_000 };
/**
 * Cap for a stored value in the MIDDLE of a card sentence: the sibling
 * convention (src/sites/builder-tools.ts, ui.ts's UI_CARD_VALUE), short
 * because text follows it and a long value could forge the sentence's ending.
 */
const CARD_NAME_MAX = 80;
/** Hard cap on a recording session; the sidecar enforces the same cap on its hooks. */
export const RECORDING_MAX_MS = 10 * 60_000;
/** Actions the browser provider can carry out; anything else must fail loudly. */
const BROWSER_ACTIONS = new Set(['click', 'set_value']);

function sidecarIdFor(target: string): string {
  const manager = getSidecarManager();
  const sidecar = manager?.listSidecars().find((s) => s.id === target || s.name === target);
  return sidecar?.id ?? target;
}

/**
 * Live deps over the sidecar. The target is resolved per surface kind, so a
 * skill with browser and desktop steps reaches each through the sidecar that
 * advertises that capability; an explicit target pins both.
 */
export function skillLiveDeps(explicitTarget?: string): SkillRuntimeDeps {
  return liveDeps(explicitTarget);
}

function liveDeps(explicitTarget?: string): SkillRuntimeDeps {
  const manager = getSidecarManager();
  if (!manager) throw new Error('Sidecar system not initialized');
  const targetFor = (kind: SurfaceKind): string => {
    const t = explicitTarget || autoTargetForCapability(kind);
    if (!t) throw new Error(`no connected sidecar with the "${kind}" capability`);
    return t;
  };

  // Checked at every desktop step, not only when the run starts: a switch
  // turned off mid-run stops the steps that have not been sent yet (#905).
  const desktopStep = (): void => {
    if (!isDesktopEnabled()) throw desktopDisabledError('may_have_occurred');
  };

  return {
    snapshot: async (kind) => {
      if (kind !== 'browser') desktopStep();
      const { surface } = await captureSurface({ kind, target: targetFor(kind), full: false });
      return { nodes: surface.nodes, title: surface.root.title };
    },
    act: async (kind, sessionId, action, value) => {
      const id = sidecarIdFor(targetFor(kind));
      if (kind === 'browser') {
        if (!BROWSER_ACTIONS.has(action)) {
          throw new Error(`action "${action}" is not available on the browser surface (supported: click, set_value)`);
        }
        if (action === 'set_value') {
          await manager.dispatchRPC(id, 'browser_ax_set_value', { backend_node_id: sessionId, value }, RPC_TIMEOUT);
        } else {
          await manager.dispatchRPC(id, 'browser_ax_click', { backend_node_id: sessionId }, RPC_TIMEOUT);
        }
        return;
      }
      desktopStep();
      await manager.dispatchRPC(id, 'click_element', { element_id: sessionId, action, value }, RPC_TIMEOUT);
    },
    raw: async (kind, action, value) => {
      // navigate is inherently a browser action and launch_app inherently a
      // desktop one, whatever the step says. press_keys exists on both, so it
      // follows the step's surface: sending it to the desktop provider for a
      // browser step would inject an OS-level keystroke into whatever window
      // happens to be in the foreground, which for a step like the Slack
      // seed's Enter is the send.
      if (action === 'navigate') {
        // Same scheme allowlist as browser_navigate (#521): a stored skill
        // step must not open file: or chrome: pages on the sidecar either.
        const url = checkNavigationUrl(value ?? '');
        await manager.dispatchRPC(sidecarIdFor(targetFor('browser')), 'browser_navigate', { url }, RPC_TIMEOUT);
        return;
      }
      if (action === 'press_keys') {
        if (kind === 'browser') {
          await manager.dispatchRPC(sidecarIdFor(targetFor('browser')), 'browser_press_key', { key: value }, RPC_TIMEOUT);
        } else {
          desktopStep();
          await manager.dispatchRPC(sidecarIdFor(targetFor('desktop')), 'press_keys', { keys: value }, RPC_TIMEOUT);
        }
        return;
      }
      if (action === 'launch_app') {
        desktopStep();
        await manager.dispatchRPC(sidecarIdFor(targetFor('desktop')), 'launch_app', { executable: value }, RPC_TIMEOUT);
        return;
      }
      throw new Error(`unsupported raw action "${action}"`);
    },
  };
}

/** Model-supplied params become string args; anything structured is refused. */
function argsFrom(raw: unknown): Record<string, string> | string {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) return 'params must be an object of parameter values';
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v;
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
    else return `parameter "${k}" must be a string`;
  }
  return out;
}

/**
 * The surface a skill runs on, for the workflow effect target: browser-only,
 * desktop-only, or mixed. wait steps have no surface.
 */
function skillSurface(skill: Skill): 'browser' | 'desktop' | 'mixed' {
  const kinds = new Set(skill.steps.filter((st) => st.action !== 'wait').map((st) => stepSurface(st)));
  if (kinds.size === 0) return 'desktop';
  if (kinds.size === 1) return [...kinds][0]!;
  return 'mixed';
}

/**
 * Whether replaying this skill would send anything to the desktop, decided the
 * way liveDeps routes it rather than by the steps' labels: launch_app always
 * goes to the desktop and navigate always to the browser (though a navigate's
 * postcondition is read on the surface it names); every other acting step
 * follows its surface (#905).
 */
function skillReachesDesktop(skill: Skill): boolean {
  return skill.steps.some((st) => {
    if (st.action === 'wait') return false;
    // The action is the browser's, but its postcondition reads are taken on
    // the step's surface, which a navigate can name as the desktop.
    if (st.action === 'navigate') return !!st.postcondition && stepSurface(st) !== 'browser';
    if (st.action === 'launch_app') return true;
    return stepSurface(st) !== 'browser';
  });
}

/**
 * A failure is thrown as a typed outcome (#478), never returned as an error
 * string: a workflow step must fail when a skill cannot run or stops part
 * way, and the chat path renders the same message as a tool result.
 */
function fail(outcome: ActionFailure, trustedTrailer = ''): never {
  throw new ActionOutcomeError(outcome, trustedTrailer);
}

function integrityNote(s: Skill): string {
  if (s.integrity === 'ok') return '';
  return s.integrity === 'unsigned'
    ? ' [not runnable: stored before signing; delete and record again]'
    : ' [not runnable: content changed outside Jarvis; delete and record again]';
}

export const runSkillTool: ToolDefinition = {
  name: 'run_skill',
  description:
    'Execute a stored skill (a verified, parameterized procedure) by name. The runtime performs and verifies each step for you; you do not click through it yourself. Each run is checked against your authority for the most consequential step it contains (for example a click on Send is treated as sending email), so it can require the user\'s approval or be denied. Use manage_skills action="list" to see available skills and their parameters. Prefer a skill over manual ui_act steps when one matches the task.',
  category: 'ui',
  // A skill with any desktop step drives the desktop (#905). An unknown name
  // is not: execute refuses it as SKILL_NOT_FOUND.
  usesDesktop: (params) => {
    const skill = typeof params.name === 'string' ? getSkillByName(params.name) : null;
    return !!skill && skillReachesDesktop(skill);
  },
  parameters: {
    name: { type: 'string', description: 'The skill name (from the skill index / manage_skills list).', required: true },
    params: { type: 'object', description: 'Parameter values for the skill, e.g. { "to": "a@b.com", "body": "hi" }.', required: false },
    target: { type: 'string', description: 'Sidecar name/ID (omit to auto-select).', required: false },
  },
  authorityGate: (params): ToolGate | null => {
    const skill = typeof params.name === 'string' ? getSkillByName(params.name) : null;
    if (!skill) return null;
    const args = argsFrom(params.params);
    const effect = resolveSkillEffect(skill, typeof args === 'string' ? {} : args);
    return {
      actionCategory: effect.category,
      actionCategories: effect.categories,
      intent: effect.intent,
      // An acting step with no business-effect hint or declaration is a click
      // nothing can describe, so the person reviews the procedure on a card.
      confirm: effect.requiresReview ? 'always' : 'above_level',
      subject: { skill: skill.name, version: skill.version, integrity: skill.integrity, surface: skillSurface(skill) },
    };
  },
  execute: async (params) => {
    const name = params.name as string;
    const skill = getSkillByName(name);
    if (!skill) {
      const avail = listRunnableSkills().map((s) => s.name).join(', ') || 'none';
      fail({ status: 'blocked', code: 'SKILL_NOT_FOUND', effect: 'not_started', message: `Error: no skill named "${name}". Available: ${avail}` });
    }
    if (!skill.enabled) fail({ status: 'blocked', code: 'SKILL_DISABLED', effect: 'not_started', message: `Error: skill "${skill.name}" is disabled.` });
    if (skill.integrity !== 'ok') {
      fail({ status: 'blocked', code: 'SKILL_NOT_RUNNABLE', effect: 'not_started', message: `Error: skill "${skill.name}" cannot run${integrityNote(skill)}.` });
    }
    const args = argsFrom(params.params);
    if (typeof args === 'string') fail({ status: 'blocked', code: 'SKILL_BAD_PARAMS', effect: 'not_started', message: `Error: ${args}` });
    const effect = resolveSkillEffect(skill, args);
    if (effect.invalid) fail({ status: 'blocked', code: 'SKILL_INVALID', effect: 'not_started', message: `Error: skill "${skill.name}" cannot run: ${effect.invalid}.` });

    let deps: SkillRuntimeDeps;
    try {
      deps = liveDeps((params.target as string | undefined)?.trim() || undefined);
    } catch (err) {
      fail({ status: 'blocked', code: 'SKILL_NO_SIDECAR', effect: 'not_started', message: `Error: ${err instanceof Error ? err.message : String(err)}` });
    }

    let result;
    try {
      result = await runSkill(skill, args, deps);
    } catch (err) {
      recordSkillRun(skill.id, false);
      // Turned off part way (#905): the switch's own code, so the caller sees
      // why, with a message that does not claim nothing ran.
      if (isDesktopDisabledError(err)) {
        fail({ status: 'error', code: DESKTOP_DISABLED_CODE, effect: 'may_have_occurred',
          message: `Error: skill "${name}" stopped part way because desktop control was turned off (desktop.enabled: false). `
            + 'Steps before that may already have happened; read what changed before acting again, and do NOT retry.' });
      }
      // The runtime only throws from inside a step, so something may have run.
      fail({ status: 'error', code: 'SKILL_RUN_ERROR', effect: 'may_have_occurred', message: `Error running skill "${name}": ${err instanceof Error ? err.message : String(err)}` });
    }
    recordSkillRun(skill.id, result.ok);
    const lines = [`Skill "${skill.name}" ${result.ok ? 'completed' : `FAILED at step ${(result.failedAt ?? 0) + 1}`}:`];
    for (const s of result.steps) {
      const mark = s.ok ? '[ok]' : '[failed]';
      const healed = s.healed ? ' (verified after re-observing)' : '';
      lines.push(`  ${mark} step ${s.index + 1} ${s.action}${healed}: ${s.detail}`);
    }
    if (result.ok) return lines.join('\n');
    lines.push('Do NOT assume the overall task succeeded: the skill stopped at the failed step above. Nothing was retried. Read what changed before deciding whether to act again, and never repeat a step that sends, buys or deletes without checking first.');
    // failedAt -1 is argument or step validation: nothing was dispatched.
    // Anything later ran the earlier steps, and the failed step itself was
    // dispatched once unless its target could not be found.
    const nothingRan = result.failedAt === -1;
    // A step the desktop app refused as never-watched: the directive too
    // (review4b F5). Judged by the code the refusal carried, never by the
    // detail, which can quote a window title or a field value (review3 B3).
    const never = result.steps.some((s) => !s.ok && s.code === DESKTOP_NEVER_WATCHED);
    fail({
      status: nothingRan ? 'blocked' : 'error',
      code: nothingRan ? 'SKILL_BAD_PARAMS' : 'SKILL_STEP_FAILED',
      effect: nothingRan ? 'not_started' : 'may_have_occurred',
      message: lines.join('\n'),
    }, never ? NEVER_WATCHED_DIRECTIVE : '');
  },
};

export const manageSkillsTool: ToolDefinition = {
  name: 'manage_skills',
  description: 'List the stored skills (verified, parameterized procedures you can run with run_skill), or delete one by name. Deleting is a destructive action and asks the user.',
  category: 'ui',
  parameters: {
    action: { type: 'string', description: '"list" (default) or "delete".', required: false, enum: ['list', 'delete'] },
    name: { type: 'string', description: 'delete: the skill name to remove.', required: false },
  },
  /**
   * Pins the delete to ONE skill before the gate runs (#659 review). The gate
   * and execute used to look the name up separately -- the gate as typed,
   * execute trimmed -- so ' b' got a card saying nothing would be deleted and
   * then deleted "b"; and a skill re-recorded while the card waited was
   * deleted under a card that described its predecessor. Now the name is
   * trimmed once and the skill it names (or the absence of one) is pinned, so
   * the card, the approval and the run all describe the same row.
   *
   * `pinned_skill` is always overwritten here, so a model cannot pre-pin a
   * different skill; on a path that does not freeze, a pin only adds a check
   * execute must pass, so it can narrow a delete and never widen one.
   */
  freezeArguments: (params) => {
    if (params.action !== 'delete') return params;
    const name = typeof params.name === 'string' ? params.name.trim() : params.name;
    const skill = typeof name === 'string' && name ? getSkillByName(name) : null;
    return { ...params, name, pinned_skill: skill ? { id: skill.id, version: skill.version } : null };
  },
  authorityGate: (params): ToolGate | null => {
    if (params.action !== 'delete') return null;
    // The name is text nobody vetted (#659, the defect #631 closed for ui_act):
    // the model's argument when no skill matches, and the stored name -- which
    // the model chose at record_skill stop -- when one does. So it goes LAST,
    // reduced, at the trailing budget: with nothing after it there is nothing
    // to impersonate, which quoting mid-sentence could not promise (a
    // look-alike quote is not escaped). Everything before it is a number or
    // the card's own words.
    const shown = (value: unknown) => forCard(value) || '(a name made only of invisible or formatting characters)';
    const name = typeof params.name === 'string' ? params.name.trim() : '';
    const skill = name ? getSkillByName(name) : null;
    const intent = skill
      ? `Delete stored skill (v${skill.version}, ${forCard(skill.provenance, CARD_NAME_MAX)}, ${skill.steps.length} steps) named: ${shown(skill.name)}`
      : `Delete nothing: no stored skill is named ${shown(params.name)}`;
    return { actionCategory: 'delete_data', intent };
  },
  execute: async (params) => {
    if (params.action === 'delete') {
      const name = typeof params.name === 'string' ? params.name.trim() : '';
      if (!name) return 'Error: delete needs the skill name.';
      const skill = getSkillByName(name);
      if (Object.prototype.hasOwnProperty.call(params, 'pinned_skill')) {
        const pin = params.pinned_skill as { id?: unknown; version?: unknown } | null;
        const same = pin === null
          ? skill === null
          : skill !== null && skill.id === pin?.id && skill.version === pin?.version;
        if (!same) {
          return 'Error: the skill with this name changed after the deletion was reviewed, so nothing was deleted. List the skills and ask again if it should still go.';
        }
      }
      if (!skill) return `Error: no skill named "${name}".`;
      deleteSkill(skill.id);
      return `Deleted skill "${skill.name}" (v${skill.version}, ${skill.provenance}).`;
    }
    const skills = listSkills(false);
    if (skills.length === 0) return 'No skills stored yet. Skills are recorded by demonstration (record_skill) or authored.';
    return [
      'Stored skills:',
      ...skills.map((s) => `${skillIndexLine(s)}${s.enabled ? '' : ' [disabled]'}${integrityNote(s)}`),
    ].join('\n');
  },
};

const RECORDING_INTENT =
  'Start recording a skill: Jarvis watches your clicks and typing in every app until you stop it or 10 minutes pass';

let capTimer: ReturnType<typeof setTimeout> | null = null;
/** The sidecar whose input hooks the live recording installed. */
let recordingSidecarId: string | null = null;

/**
 * desktop.enabled was turned off (#905): a recording that is running stops
 * now, its input hooks come off the sidecar, and what it captured is thrown
 * away rather than left for record_skill stop to compile. Returns whether a
 * recording was running. Safe to call at any time.
 */
export function endRecordingForDesktopOff(): boolean {
  const recorder = getRecorder();
  const wasRecording = recorder.isRecording();
  if (wasRecording) recorder.end('stop');
  recorder.takePending();
  clearCap();
  const sidecarId = recordingSidecarId;
  recordingSidecarId = null;
  if (wasRecording && sidecarId) void stopSidecarRecording(sidecarId);
  return wasRecording;
}

function clearCap(): void {
  if (capTimer) clearTimeout(capTimer);
  capTimer = null;
}

async function stopSidecarRecording(sidecarId: string): Promise<void> {
  const manager = getSidecarManager();
  if (!manager) return;
  try { await manager.dispatchRPC(sidecarId, 'recorder_stop', {}, RPC_TIMEOUT); } catch { /* hooks die with the sidecar anyway */ }
}

/** Sidecar-side end of a recording (cap hit, sidecar stop): close the brain-side session too. */
export function onRecordingStopped(reason: string): void {
  const mapped: RecordingEndReason = reason === 'cap' ? 'cap' : reason === 'rpc' ? 'stop' : 'sidecar';
  getRecorder().end(mapped);
  clearCap();
  recordingSidecarId = null;
}

export const recordSkillTool: ToolDefinition = {
  name: 'record_skill',
  description:
    'Learn a new skill by watching the user do a task once. action="start" asks the user to confirm on a card; recording begins only when they approve it, and it stops on its own after 10 minutes. The user then performs the task while you wait. action="stop" with a name compiles what was demonstrated into a reusable, parameterized skill. Typed text becomes a parameter whose default is what the user typed, so the skill runs as demonstrated with no values; passwords and other secrets are redacted and must be supplied at run time. A name that already exists is never overwritten: pick a new name, or delete the old skill first with manage_skills.',
  category: 'ui',
  // Starting installs input hooks on the user's desktop (#905). Stopping only
  // ends and compiles a recording, so it stays available.
  usesDesktop: (params) => params.action === 'start',
  parameters: {
    action: { type: 'string', description: 'start or stop.', required: true, enum: ['start', 'stop'] },
    name: { type: 'string', description: 'On stop: the name to save the skill under (kebab-case, e.g. "gmail-compose").', required: false },
    description: { type: 'string', description: 'On stop: a one-line description of what the skill does.', required: false },
    target: { type: 'string', description: 'Sidecar name/ID (omit to auto-select).', required: false },
  },
  authorityGate: (params): ToolGate | null =>
    params.action === 'start' ? { actionCategory: 'control_app', intent: RECORDING_INTENT, confirm: 'always' } : null,
  execute: async (params) => {
    const action = params.action as string;
    const recorder = getRecorder();
    const manager = getSidecarManager();
    const target = (params.target as string | undefined)?.trim() || autoTargetForCapability('desktop') || '';

    if (action === 'start') {
      if (recorder.isRecording()) return 'Already recording. Call record_skill action="stop" first.';
      if (!manager || !target) return 'Error: no connected sidecar with the "desktop" capability; nothing is being recorded.';
      const sidecarId = sidecarIdFor(target);
      // Discard anything left pending from an earlier session.
      recorder.takePending();
      try {
        await manager.dispatchRPC(sidecarId, 'recorder_start', { max_ms: RECORDING_MAX_MS }, RPC_TIMEOUT);
      } catch (err) {
        return `Error: could not start recording on the sidecar (${err instanceof Error ? err.message : String(err)}); nothing is being recorded.`;
      }
      const id = `rec-${Math.random().toString(36).slice(2, 10)}`;
      recorder.start(id, Date.now(), RECORDING_MAX_MS);
      recordingSidecarId = sidecarId;
      clearCap();
      capTimer = setTimeout(() => {
        recorder.end('cap');
        recordingSidecarId = null;
        void stopSidecarRecording(sidecarId);
      }, RECORDING_MAX_MS);
      capTimer.unref?.();
      return `Recording started; it stops on its own after ${Math.round(RECORDING_MAX_MS / 60_000)} minutes. Tell the user to perform the task now and to say when they are done, then call record_skill action="stop" with a name.`;
    }

    if (action === 'stop') {
      const session = recorder.end('stop');
      clearCap();
      recordingSidecarId = null;
      if (manager && target) await stopSidecarRecording(sidecarIdFor(target));
      if (!session) return 'Nothing is recording and nothing is pending.';
      const ended = session.endReason === 'cap' ? ' (the recording had already stopped at the time limit)' : '';
      if (session.interactions.length === 0) {
        recorder.takePending();
        return `Nothing was recorded (no interactions captured)${ended}. The recorder input hook may not be available on this platform yet.`;
      }
      const name = (params.name as string | undefined)?.trim();
      if (!name) {
        return `Recorded ${session.interactions.length} interactions${ended} but no name was given. Call record_skill action="stop" again with a name to save.`;
      }
      const existing = getSkillByName(name);
      if (existing) {
        return `A skill named "${existing.name}" already exists (v${existing.version}, ${existing.provenance}); the recording was NOT saved over it and is still pending. Call stop again with a different name, or delete the existing skill first with manage_skills action="delete".`;
      }
      const compiled = compileSkill(session.interactions, {
        name,
        description: params.description as string | undefined,
      });
      if (onlyLeftOut(compiled.steps)) {
        recorder.takePending();
        return 'Everything that was recorded was in apps on the never-watch list, so nothing was saved.';
      }
      if (compiled.steps.length === 0) {
        recorder.takePending();
        return `Recorded ${session.interactions.length} interactions${ended} but none could be compiled into a step (no element refs). Nothing was saved.`;
      }
      const saved = upsertSkill({ ...compiled, provenance: 'recorded' });
      recorder.takePending();
      const steps = saved.steps.map((s, i) => `  ${i + 1}. ${s.note ?? s.action}${s.postcondition ? ` [verify: ${s.postcondition.kind}]` : ''}`);
      const paramList = saved.params.map((p) => (p.required ? `${p.name} (required, secret)` : `${p.name} (default: what was typed)`)).join(', ') || 'none';
      return [
        `Saved skill "${saved.name}" (v${saved.version}) with ${saved.steps.length} steps and ${saved.params.length} parameters: ${paramList}${ended}.`,
        ...steps,
        'Show these steps to the user so they can check them. Run it with run_skill; parameters with a default can be omitted.',
      ].join('\n');
    }

    return 'Error: action must be "start" or "stop".';
  },
};

/**
 * Compact skill index for prompt injection (empty string when none). Skills
 * matching the message come first; the rest follow so the model can still
 * discover them.
 */
export function buildSkillIndex(message = '', ctx: { url?: string; processName?: string } = {}): string {
  const runnable = listRunnableSkills();
  if (runnable.length === 0) return '';
  const matched = message ? matchSkills(message, ctx) : [];
  const matchedIds = new Set(matched.map((s) => s.id));
  const rest = runnable.filter((s) => !matchedIds.has(s.id));
  const lines = ['# Available Skills (run with run_skill; a run is checked against your authority and may need approval)'];
  if (matched.length > 0) {
    lines.push('Matching this request:', ...matched.map(skillIndexLine));
    if (rest.length > 0) lines.push('Other skills:');
  }
  lines.push(...rest.map(skillIndexLine));
  return lines.join('\n');
}

export const SKILL_TOOLS: ToolDefinition[] = [runSkillTool, manageSkillsTool, recordSkillTool];
