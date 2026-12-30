import { createHash } from 'node:crypto';
import { getWorkflowDb } from '../../workflows/db';
import { getFlowInProject } from '../../workflows/db/repos/flow';
import { createDraftVersion, getFlowVersion, getLatestDraft, updateDraftVersion, type FlowVersion, type FlowTriggerNode } from '../../workflows/db/repos/flow-version';
import { cloneFlowVersionUiMeta } from '../../workflows/db/repos/flow-version-ui-meta';
import { workflowRemovalState } from '../../workflows/db/repos/workflow-removal-state';
import { compileWorkflow, type ReadinessContext } from '../../workflows/runtime/workflow-readiness';
import { CODE_STEP_TYPE, walkFlowNodes } from '../../workflows/db/flow-graph';
import { credentialEditRefusal, restoreRedactedCredentials, versionAsModelSees } from '../../workflows/runtime/step-credentials';
import { findNewSecretLiterals, secretLiteralFeedback } from './secret-literals';
import { assistantWebhookSecretRefusal } from '../../workflows/runner/triggers/webhook-secret';
import { FLOW_DISPLAY_NAME_MAX_CHARS, nameTooLongMessage, workflowNameProblem } from '../../workflows/display-name';

/** Covers the persisted authoring snapshot, not a recomputed readiness report. */
export function draftRevision(version: FlowVersion): string {
  // Over the version as the model reads it (#1153): a hash over the stored
  // credentials would let the model test a guess at one. A change to a
  // credential alone keeps the revision; the edit is applied to the saved
  // draft, so it keeps the new credential.
  return createHash('sha256').update(JSON.stringify(versionAsModelSees(version))).digest('hex');
}

const object = (value: unknown): value is Record<string, any> => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value: unknown, key: string) => (object(value) || Array.isArray(value)) && Object.hasOwn(value, key);
function fail(message: string): never { throw new Error('update: ' + message); }

/** Bounded JSON Patch subset. Paths address only the trigger graph; untouched
 * inputs and node identities survive verbatim. No prototype traversal or eval. */
export function patchDraftGraph(saved: FlowTriggerNode, patches: unknown): FlowTriggerNode {
  if (!Array.isArray(patches) || patches.length > 64) fail('patches must be an array of at most 64 operations');
  if (JSON.stringify(patches).length > 256_000) fail('patches exceed 256 KB');
  let graph: any = structuredClone(saved);
  for (const patch of patches) {
    if (!object(patch) || !['add', 'replace', 'remove'].includes(patch.op) || typeof patch.path !== 'string'
      || Object.keys(patch).some(key => !['op', 'path', 'value'].includes(key))) fail('expected {op:add|replace|remove,path,value?}');
    if (patch.op !== 'remove' && !Object.hasOwn(patch, 'value')) fail('add/replace requires value (null is allowed)');
    if (patch.op === 'remove' && Object.hasOwn(patch, 'value')) fail('remove must not include value');
    const path = patch.path;
    if (path === '') {
      if (patch.op !== 'replace' || !object(patch.value)) fail('the graph root supports only replace with an object');
      graph = structuredClone(patch.value);
      continue;
    }
    if (!path.startsWith('/') || path.length > 4096 || /~(?![01])/.test(path)) fail('path must be a JSON Pointer into the trigger graph');
    const keys = path.slice(1).split('/').map((key: string) => key.replace(/~1/g, '/').replace(/~0/g, '~'));
    if (keys.length > 64 || keys.some((key: string) => ['__proto__', 'prototype', 'constructor'].includes(key))) fail('unsafe or excessively deep path');
    let parent = graph;
    for (const key of keys.slice(0, -1)) {
      if (!own(parent, key)) fail('path parent does not exist');
      parent = parent[key];
    }
    const key = keys.at(-1)!;
    if (Array.isArray(parent)) {
      const index = key === '-' && patch.op === 'add' ? parent.length : /^(0|[1-9][0-9]*)$/.test(key) ? Number(key) : -1;
      if (!Number.isSafeInteger(index) || index < 0 || index > parent.length || (patch.op !== 'add' && index === parent.length)) fail('array index is out of range');
      if (patch.op === 'remove') parent.splice(index, 1);
      else if (patch.op === 'add') parent.splice(index, 0, structuredClone(patch.value));
      else parent[index] = structuredClone(patch.value);
    } else if (object(parent)) {
      if (patch.op !== 'add' && !own(parent, key)) fail('replace/remove path does not exist');
      if (patch.op === 'remove') delete parent[key];
      else parent[key] = structuredClone(patch.value);
    } else fail('path parent must be an object or array');
  }
  if (JSON.stringify(graph).length > 4_000_000) fail('edited graph exceeds 4 MB');
  return graph;
}

/** A CODE step's own content (type, name, settings), without its subgraph links. */
function codeSteps(graph: FlowTriggerNode): string[] {
  return walkFlowNodes(graph).filter(node => node.type === CODE_STEP_TYPE)
    .map(({ nextAction: _n, children: _c, firstLoopAction: _l, ...node }) => JSON.stringify(node));
}

/** The assistant never authors code: compose cannot emit CODE, and a person's
 * per-flow code permission covers the code a person wrote. Removing or moving
 * an existing CODE step is allowed; adding, renaming or changing one is not. */
function assertNoAssistantCode(saved: FlowTriggerNode, graph: FlowTriggerNode): void {
  const existing = new Set(codeSteps(saved));
  if (codeSteps(graph).some(step => !existing.has(step))) fail('CODE steps cannot be added or changed by the assistant; the user edits code in the workflow editor');
}

/** A step name or display name `graph` writes over the cap, or null.
 *
 * With a `saved` draft, an over-long value is let through only where the same
 * step (by name) already had it in the same field: one the editor wrote, or
 * one from before the cap, does not block an unrelated repair, and cannot be
 * copied onto other steps or fields either. With no saved draft (a composed
 * flow) every name is held to the cap. */
export function stepNameRefusal(saved: FlowTriggerNode | null, graph: FlowTriggerNode): string | null {
  const savedSteps = new Map(walkFlowNodes(saved).map(node => [node.name, node] as const));
  for (const node of walkFlowNodes(graph)) {
    const before = savedSteps.get(node.name);
    for (const field of ['name', 'displayName'] as const) {
      const value = node[field];
      if (typeof value !== 'string' || (before && before[field] === value)) continue;
      if (value.length > FLOW_DISPLAY_NAME_MAX_CHARS) return nameTooLongMessage(`step ${field}`, value.length);
    }
  }
  return null;
}

/** Synchronous check + validation + write in one SQLite transaction. No LLM,
 * network, installation, activation, run, or workflow/version creation. */
export function updateSavedDraft(input: {
  projectId: string; flowId: string; versionId: string; expectedRevision: string;
  patches: unknown; name?: unknown; context: ReadinessContext;
  validateContract?: (graph: FlowTriggerNode) => void;
}): { version: FlowVersion; changed: boolean } {
  return getWorkflowDb().transaction(() => {
    const flow = getFlowInProject(input.projectId, input.flowId);
    if (!flow || workflowRemovalState(flow.id).receipt_id) fail('workflow not found');
    const version = getFlowVersion(input.versionId);
    if (!version || version.flowId !== flow.id) fail('version not found in this workflow');
    // The version a workflow runs is never edited. With no draft yet, a change to it is made on a
    // new draft copied from it: the workflow keeps running as it was until a person publishes that.
    const draft = getLatestDraft(flow.id), fromLive = !draft && version.state === 'LOCKED' && flow.published_version_id === version.id;
    if (version.state !== 'DRAFT' && !fromLive) fail('published/LOCKED versions cannot be edited; select an editable draft');
    if (!fromLive && draft?.id !== version.id) fail('draft selection changed; read the selected draft again');
    if (flow.status === 'ENABLED' && !flow.published_version_id) fail('this unpublished draft is live; disable the workflow before editing');
    if (!/^[a-f0-9]{64}$/.test(input.expectedRevision) || draftRevision(version) !== input.expectedRevision) fail('draft changed since readback; get the definition again before editing');
    if (!input.context.pieces) fail('installed action schemas are unavailable');
    // The shared name rule (trimmed, a visible character, the 512 cap the routes use).
    const named = input.name === undefined ? null : workflowNameProblem(input.name);
    if (named && !named.ok) {
      fail(named.problem === 'too_long'
        ? nameTooLongMessage('name', named.length)
        : `name must be a nonempty string of at most ${FLOW_DISPLAY_NAME_MAX_CHARS} characters`);
    }
    const name = named?.ok ? named.name : undefined;
    // The model reads credential-taking steps redacted (`versionForModel`):
    // a value it wrote back unchanged keeps the stored credential, and an edit
    // that would store the marker in its place is refused (#1153).
    // Applied to the draft as the model reads it, so only what it wrote and
    // the markers it read are in it; the stored credentials are then put back
    // where it left their markers, and what that put back is judged (#1153).
    const written = patchDraftGraph(versionAsModelSees(version).trigger, input.patches);
    const graph = restoreRedactedCredentials(version.trigger, written);
    // First: the refusals below and readiness's issues quote step names back.
    const stepRefusal = stepNameRefusal(version.trigger, graph);
    if (stepRefusal) fail(stepRefusal);
    const refusal = credentialEditRefusal(version.trigger, written, graph) ?? assistantWebhookSecretRefusal(version.trigger, graph);
    if (refusal) fail(refusal);
    // The assistant never types a secret into a step, as the composer may not
    // (secret-literals.ts). Only what this edit adds is judged: a value the
    // person already put in the draft is theirs, and is warned about at publish.
    const secrets = secretLiteralFeedback(findNewSecretLiterals(version.trigger, graph));
    if (secrets.length) fail(secrets.join(' '));
    assertNoAssistantCode(version.trigger, graph);
    const validation = compileWorkflow(graph, { ...input.context, phase: 'composition' });
    if (!validation.ready) fail('edited graph is invalid: ' + validation.issues.slice(0, 5).map(i => `${i.node} (${i.path}): ${i.message}`).join('; '));
    input.validateContract?.(graph);
    const changed = JSON.stringify(graph) !== JSON.stringify(version.trigger) || name !== undefined && name !== version.displayName;
    if (!changed) return { version, changed: false };
    if (fromLive) {
      const started = createDraftVersion({ flowId: flow.id, displayName: name ?? version.displayName, trigger: graph });
      cloneFlowVersionUiMeta(version.id, started.id);
      return { version: started, changed: true };
    }
    return { version: updateDraftVersion(version.id, { trigger: graph, ...(name !== undefined ? { displayName: name } : {}) }), changed: true };
  }).immediate();
}
