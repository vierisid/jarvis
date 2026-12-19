/**
 * Maps tool names and categories to ActionCategory for authority checks.
 */

import type { ActionCategory } from '../roles/authority.ts';
import { AUTHORITY_REQUIREMENTS } from '../roles/authority.ts';
import type { ToolDefinition, ToolGate } from '../actions/tools/registry.ts';
import { rawUiGate } from './ui-intent';
import type { AuthorityDecision } from './engine';

/**
 * Explicit mapping from tool name -> ActionCategory.
 *
 * Frozen: this is the gate's own lookup table, and an accidental write to it
 * fails open (see the note on `resolveToolGate`'s floor validation).
 */
export const TOOL_ACTION_MAP: Readonly<Record<string, ActionCategory>> = Object.freeze({
  // Terminal
  run_command: 'execute_command',

  // File ops
  read_file: 'read_data',
  write_file: 'write_data',
  list_directory: 'read_data',

  // Browser
  browser_navigate: 'access_browser',
  browser_snapshot: 'access_browser',
  browser_click: 'access_browser',
  browser_type: 'access_browser',
  browser_scroll: 'access_browser',
  // Arbitrary JavaScript in the page is code execution, not browsing.
  browser_evaluate: 'execute_command',
  browser_hover: 'access_browser',
  browser_press_key: 'access_browser',
  browser_screenshot: 'access_browser',
  // Sends a local file out: a write to the outside world.
  browser_upload_file: 'write_data',

  // Desktop. Reads are reads; only tools that act on the desktop are
  // control_app, so a read cannot make its own follow-up steps gated.
  desktop_list_windows: 'read_data',
  desktop_focus_window: 'control_app',
  desktop_snapshot: 'read_data',
  desktop_find_element: 'read_data',
  desktop_click: 'control_app',
  desktop_type: 'control_app',
  desktop_press_keys: 'control_app',
  desktop_pointer: 'control_app',
  desktop_launch_app: 'control_app',
  desktop_screenshot: 'read_data',

  // Structural runtime. ui_snapshot only reads the accessibility tree, so it
  // is a read. ui_act dispatches to click_element / browser_ax_click /
  // browser_ax_set_value -- it clicks, types and toggles real controls on the
  // user's machine -- so it carries the same category as desktop_click. These
  // are spelled out per tool on purpose: a CATEGORY_ACTION_MAP entry for 'ui'
  // would have to pick one category for both and would hand the read-only
  // snapshot write authority.
  //
  // This is only a floor. resolveToolGate adds control_app and mandatory
  // review to raw browser mutations; ui_act also adds business-effect hints
  // from the addressed surface. access_browser alone never grants mutation.
  ui_snapshot: 'read_data',
  ui_act: 'control_app',

  // Skills. These entries are the FLOOR, not the whole story: run_skill
  // replays whatever steps the named skill holds, so each tool also carries
  // an `authorityGate` (src/actions/tools/skills.ts) that the gate sites
  // consult per call through resolveToolGate below. run_skill is gated on
  // the worst case across the skill's steps (a click on Send in a mail app
  // is send_email); record_skill installs system-wide input hooks and always
  // needs the person's confirmation on a card; manage_skills is a read
  // except delete, which the gate raises to delete_data.
  run_skill: 'control_app',
  record_skill: 'control_app',
  manage_skills: 'read_data',

  // Lists connected sidecars. Reached read_data only via the default at the
  // bottom of getActionForTool; spelled out so builtin-tool-coverage.test.ts
  // stays at zero unmapped tools.
  list_sidecars: 'read_data',

  // Reads whose tool category is 'general', so they reached read_data only via
  // the default at the bottom of getActionForTool. Spelled out because the
  // workflow effect boundary refuses any tool without an explicit action.
  get_clipboard: 'read_data',
  get_system_info: 'read_data',
  capture_screen: 'read_data',

  // Small writes that used to fall through to read_data.
  set_clipboard: 'write_data',
  create_document: 'write_data',
  manage_goals: 'write_data',

  // Delegation
  delegate_task: 'spawn_agent',
  manage_agents: 'spawn_agent',

  // Content / tasks
  content_pipeline: 'write_data',
  commitments: 'write_data',
  research_queue: 'read_data',

  // Authority
  // request_approval is the intent-gate tool; the orchestrator bypasses its
  // authority check (it IS the authority mechanism). Mapped here anyway for
  // audit trail completeness — it's effectively a read of the user's will.
  request_approval: 'read_data',

  // Custom connectors. FLOOR only, for `list`, which reads what is stored. A
  // `call` is raised by the tool's own authorityGate (src/connectors/tool.ts):
  // control_app with a card every time, or access_browser for a read-only tool.
  custom_connector: 'read_data',

  // Workflow automation. FLOOR only: `manage_workflow` multiplexes eleven
  // actions, from `list` to `delete`, and one category cannot be honest for
  // all of them. A flat `execute_command` would hard-deny `list` below level
  // 5 and, because every `destructive` impact is in the realtime
  // DEFAULT_BLOCKED_CATEGORIES, would block "what workflows do I have?" by
  // voice on a default install. So the floor is the common mutating case and
  // the tool's own `authorityGate` (src/actions/tools/manage-workflow.ts)
  // raises `run` to execute_command and `delete` to delete_data per call.
  // Both carry confirm: 'above_level', which turns a level shortfall into an
  // approval card instead of a refusal.
  manage_workflow: 'write_data',

  // Site builder. Registered only when `sites.enabled` (default true), from
  // createSiteBuilderTools (src/sites/builder-tools.ts). All eight were
  // unmapped and resolved to read_data (#503).
  site_read_file: 'read_data',
  site_list_files: 'read_data',
  // FLOOR only. Model-chosen content at a model-chosen in-project path: the
  // same capability as the builtin write_file, so the same category -- and,
  // since #558, the same per-call raise. The daemon runs part of every project
  // tree unattended (`make dev` for the life of the preview, `make install`
  // at create time), so a write to the makefile, a manifest, a build config
  // or the dev-server entry is execution and its authorityGate rates it
  // `execute_command` with confirm: 'above_level'. App source stays here at
  // write_data, which is the point: a rating that escalated every write would
  // be an always-fires gate, not a control. See sites/project-exec-paths.ts.
  site_write_file: 'write_data',
  // Fixed argv (`git add` / `git commit`); the message is an argv element,
  // never shell-interpolated.
  site_git_commit: 'write_data',
  // Publishes the project to the user's configured GitHub remote. Sending
  // local bytes out is a write to the outside world here: the same reading,
  // and the same category, as browser_upload_file above. Note the taxonomy
  // has no level-3 "external write", so IMPACT_MAP calls this 'write'.
  site_github_push: 'write_data',
  // FLOOR only. `rmSync(path, { force: true })` on a single in-project file.
  // delete_data is the honest category but it is level 9, which is a refusal
  // and not a prompt for every shipped role, so it is raised per call by the
  // tool's authorityGate with confirm: 'above_level' instead.
  site_delete_file: 'write_data',
  // FLOOR only. Spawns the template CLI (`bunx create-vite` and friends) and
  // then `make install`: third-party package code runs on the user's machine.
  // The template is a fixed allowlist and the project id is charset-sanitised,
  // so this is not ARBITRARY execution, but it is execution. Its authorityGate
  // raises the honest install_software (level 7) per call.
  site_create_project: 'execute_command',
  // A real shell: Bun.spawn(['sh', '-c', cmd]) with a model-chosen command.
  // The reason #503 exists. `cwd` is the project, but nothing confines the
  // shell to it.
  site_run_command: 'execute_command',
});

/**
 * Fallback mapping from tool category -> ActionCategory
 */
export const CATEGORY_ACTION_MAP: Readonly<Record<string, ActionCategory>> = Object.freeze({
  terminal: 'execute_command',
  'file-ops': 'write_data',
  browser: 'access_browser',
  desktop: 'control_app',
  delegation: 'spawn_agent',
  content: 'write_data',
  tasks: 'write_data',
  productivity: 'read_data',
});

/**
 * Resolve the ActionCategory for a given tool: explicit tool name, then the
 * category map, then the fail-closed default.
 *
 * Two things here are deliberate and load-bearing.
 *
 * `Object.hasOwn`, not `if (MAP[name])`. Both maps are object literals, so
 * the truthiness test is satisfied by an INHERITED key: a tool named
 * `constructor` or `toString` read as mapped and returned a Function. That
 * value reached `checkAuthority`, where `AUTHORITY_REQUIREMENTS[<function>]`
 * is undefined and `effectiveLevel < undefined` is false -- so the level
 * check PASSED and the call ran ungated at any level. The equivalent
 * predicate in tool-relevance/authority-classes.ts already used
 * `Object.hasOwn` for exactly this reason; this is the other half of it.
 *
 * The default is `execute_command`, not `read_data`. A tool nobody classified
 * is not evidence that it is harmless -- #503 is precisely that mistake, and
 * it shipped a `sh -c` shell at level 1. The workflow effect boundary already
 * takes this position for the same lookup ("a tool with no declared action at
 * all audits as the most severe one, never as read_data",
 * workflows/runtime/effect-capabilities.ts). Throwing was considered and
 * rejected: this runs on the dispatch path, and an exception would fail the
 * whole turn rather than deny one call.
 *
 * Reaching the default now means a registered tool that nobody mapped, which
 * `builtin-tool-coverage.test.ts` fails on. Unknown NAMES do not reach it:
 * the gate sites short-circuit a name the registry does not hold, so a
 * hallucinated tool still gets "no tool named ..." and not an approval card.
 */
export function getActionForTool(toolName: string, toolCategory: string): ActionCategory {
  if (Object.hasOwn(TOOL_ACTION_MAP, toolName)) {
    return TOOL_ACTION_MAP[toolName]!;
  }
  if (Object.hasOwn(CATEGORY_ACTION_MAP, toolCategory)) {
    return CATEGORY_ACTION_MAP[toolCategory]!;
  }
  return 'execute_command';
}

/**
 * Severity order for categories that share a required level, so "stricter"
 * is a total order and a worst case is deterministic. Higher index is
 * stricter.
 */
const SEVERITY_TIE_ORDER: readonly ActionCategory[] = [
  'read_data', 'spawn_agent', 'write_data', 'send_message', 'access_browser',
  'control_app', 'execute_command', 'install_software', 'send_email',
  'terminate_agent', 'modify_settings', 'delete_data', 'make_payment',
];

export function severityRank(category: ActionCategory): number {
  const level = AUTHORITY_REQUIREMENTS[category] ?? 0;
  const tie = SEVERITY_TIE_ORDER.indexOf(category);
  return level * 100 + (tie < 0 ? 0 : tie);
}

/** The stricter of two categories: higher required level, then SEVERITY_TIE_ORDER. */
export function stricterCategory(a: ActionCategory, b: ActionCategory): ActionCategory {
  return severityRank(b) > severityRank(a) ? b : a;
}

export type ResolvedToolGate = {
  /** The most severe category the call reaches; the audit row and the card carry it. */
  actionCategory: ActionCategory;
  /** Every category the call must clear, floor included, most severe first. */
  categories: ActionCategory[];
  /** The static entry for the tool; what an above_level substitution still requires. */
  floorCategory: ActionCategory;
  intent?: string;
  confirm?: ToolGate['confirm'];
  /** The tool's own classifier threw: nothing is known about what this call does. */
  unclassified?: true;
};

/**
 * Resolve what a call must clear: the static entry for the tool, raised by
 * the tool's own per-call gate when it declares one. Raw UI actions always
 * need review. A broken classifier also needs review, never automatic
 * execution under the floor alone. All agent gate sites use this resolver.
 */
export function resolveToolGate(
  tool: Pick<ToolDefinition, 'category' | 'authorityGate'> | undefined,
  toolName: string,
  params: Record<string, unknown>,
): ResolvedToolGate {
  // Validate the floor the same way a declared gate category is validated
  // below. It cannot be bogus today -- Object.hasOwn guards both lookups and
  // both maps are typed -- but the failure mode if that ever regresses is
  // fail-OPEN, not closed: AUTHORITY_REQUIREMENTS[bogus] is undefined and
  // `effectiveLevel < undefined` is false, so the level check passes.
  const rawFloor = getActionForTool(toolName, tool?.category ?? 'unknown');
  const floorCategory: ActionCategory = Object.hasOwn(AUTHORITY_REQUIREMENTS, rawFloor) ? rawFloor : 'execute_command';
  const uiGate = rawUiGate(toolName, params);
  let gate: ToolGate | null = null;
  let unclassified = false;
  try {
    gate = tool?.authorityGate?.(params) ?? null;
  } catch (err) {
    unclassified = true;
    console.warn(`[Authority] ${toolName} authorityGate threw; requiring explicit review:`, err instanceof Error ? err.message : err);
    gate = { actionCategory: floorCategory, confirm: 'always',
      intent: `Review ${toolName}. Business effect unknown: its effect classifier failed; no automatic execution is permitted.` };
  }
  if (!gate && !uiGate) return { actionCategory: floorCategory, categories: [floorCategory], floorCategory };
  const known = (c: ActionCategory) => Object.hasOwn(AUTHORITY_REQUIREMENTS, c);
  const declared = [gate, uiGate].flatMap(g => g ? [g.actionCategory, ...(g.actionCategories ?? [])] : []).filter(known);
  const categories = [...new Set([floorCategory, ...declared])].sort((a, b) => severityRank(b) - severityRank(a));
  return {
    actionCategory: categories[0]!,
    categories,
    floorCategory,
    intent: gate?.intent ?? uiGate?.intent,
    confirm: uiGate?.confirm === 'always' ? 'always' : gate?.confirm,
    ...(unclassified ? { unclassified: true as const } : {}),
  };
}

/**
 * The phrase in the reason of an approval that was SUBSTITUTED for a level
 * denial (`confirm: 'above_level'`), rather than requested on its own merits.
 *
 * Written in one place, substituteAboveLevel below, which every agent gate
 * calls, and matched as a substring by the approval learner
 * (deferred-executor.ts), so the producer and the consumer cannot drift.
 * Matched the same way TAINT_PROFILE_LABEL is.
 */
export const ABOVE_LEVEL_SUBSTITUTION = "is above this agent's authority level";

/**
 * The above-level substitution, for every agent gate: the orchestrator's
 * task path, sub-agents and the workflow effect boundary. A gated call
 * (`confirm` set) whose worst case is above the agent's level turns into an
 * approval instead of a denial, provided the agent clears the tool's floor on
 * its own -- the substitution request_approval makes for a declared intent.
 * Only a pure level shortfall qualifies; an override, a context rule or a
 * profile cap that denies still denies.
 *
 * The floor's profile label is carried through. deferred-executor keeps
 * taint-gated approvals out of the approval learner by looking for
 * TAINT_PROFILE_LABEL in `reason`; rewriting `reason` from scratch silently
 * exempted every substituted approval from that exclusion, so routine
 * approvals could train a suggestion to auto-allow the whole category --
 * globally, for every tool, and evaluated before the level check.
 *
 * The label goes INSIDE the sentence, not appended after it. That placement
 * once decided the dashboard headline too, when formatApprovalIntent let any
 * reason not ending in `requires user approval` replace the card's sentence;
 * since #721 the sentence naming the effect always leads and every engine
 * reason follows it, so the placement no longer matters there. It is kept so
 * the reason still reads as one sentence.
 */
export function substituteAboveLevel(
  decision: AuthorityDecision,
  gate: Pick<ResolvedToolGate, 'confirm' | 'floorCategory'>,
  check: (category: ActionCategory) => AuthorityDecision,
): AuthorityDecision {
  if (!gate.confirm || decision.allowed || !decision.deniedByLevel || decision.actionCategory === gate.floorCategory) {
    return decision;
  }
  const floor = check(gate.floorCategory);
  if (!floor.allowed) return decision;
  return {
    ...floor,
    allowed: true,
    requiresApproval: true,
    actionCategory: decision.actionCategory,
    // The level fell short; the card is what lets it ask instead.
    source: 'level',
    reason: `${decision.actionCategory} ${ABOVE_LEVEL_SUBSTITUTION}`
      + `${floor.profileLabel ? ` (${floor.profileLabel})` : ''}`
      + ' and requires user approval',
  };
}

/** What is governed for a principal: the shared list plus its profile's additions (`applyProfile`). */
export function governedCategoriesFor(
  shared: readonly ActionCategory[],
  profile: { governed_categories?: readonly ActionCategory[] } | null | undefined,
): ReadonlySet<ActionCategory> {
  return new Set<ActionCategory>([...shared, ...(profile?.governed_categories ?? [])]);
}

/**
 * Whether a level shortfall may be substituted when the substitution is
 * limited to governed categories (#953, the verified piece route): every
 * category the call is denied by level must be in `only` AND governed for the
 * principal. No limit (`only` absent) leaves the decision to the floor alone,
 * as for a gated tool. The effect boundary and the prepared-proposal
 * prediction both call this with `governedCategoriesFor` the principal they
 * judge as, so they cannot disagree.
 */
export function aboveLevelMayAsk(
  decisions: readonly AuthorityDecision[],
  only: readonly ActionCategory[] | undefined,
  governed: ReadonlySet<ActionCategory>,
): boolean {
  if (!only) return true;
  return decisions.every((d) => !d.deniedByLevel || (only.includes(d.actionCategory) && governed.has(d.actionCategory)));
}

/**
 * A call's arguments with anything the tool would resolve later from ambient
 * state pinned now (ToolDefinition.freezeArguments), so the gate, the card and
 * the run agree. A hook that throws leaves the arguments as they were: the
 * gate still judges them, as before the hook existed.
 */
export function freezeToolArguments(
  tool: Pick<ToolDefinition, 'freezeArguments'> | undefined,
  params: Record<string, unknown>,
): Record<string, unknown> {
  if (!tool?.freezeArguments) return params;
  try {
    return tool.freezeArguments(params);
  } catch {
    return params;
  }
}

/**
 * The approval-request `context` for a gated call. JSON so the dashboard's
 * intent formatter can read the sentence and the voice path can see that a
 * click is required; the plain "Agent attempted" string stays for tools
 * without a gate.
 */
export function gateContext(gate: ResolvedToolGate, toolName: string, params: Record<string, unknown>): string {
  if (!gate.intent) return `Agent attempted: ${toolName}(${JSON.stringify(params).slice(0, 200)})`;
  return JSON.stringify({ intent: gate.intent, ...(gate.confirm === 'always' ? { confirm: 'always' } : {}) });
}
