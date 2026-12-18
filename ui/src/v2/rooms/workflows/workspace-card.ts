/**
 * What a step's card says on the workspace canvas, from the step's own settings.
 *
 * The card answers "what does this step do" without opening it: the schedule in
 * words, the instructions given to the AI, the app action with the values it is
 * given, the test behind each path. Credentials are never shown.
 */
import { forCard } from "../../../../../src/util/card-text";
import { plainActionName, plainPieceName } from "../../../../../src/workflows/pieces-library/plain-piece-name";
import { splitAdvancedFields } from "./advanced-fields";
import { CREDENTIAL_KEY } from "./edit-copy";
import { detectTriggerKind } from "./trigger-kinds";
import { conditionWords, humanizePieceName, plainValue, summarizeWorkflow } from "./workflow-summary";
import type { FlowStepNode, PieceCatalogEntry, PieceInputField } from "./useWorkflowEditor";

export type StepCardIcon = "manual" | "schedule" | "webhook" | "event" | "ai" | "notify" | "app" | "code" | "loop" | "branch" | "empty";

/** A way out of a loop or a branch, drawn as a row with its connection point beside it. */
export interface StepCardPath { id: string; label: string; test: string }

export interface StepCard {
  /** The small label above the card. */
  kind: string;
  icon: StepCardIcon;
  title: string;
  /** One plain line or a short text: the schedule, the instructions, the action. */
  text: string;
  code: string;
  rows: Array<{ label: string; value: string }>;
  paths: StepCardPath[];
}

/** Pillow's own pieces, named by what they do for the person rather than by package. */
export const PILLOW_PIECES: Record<string, { kind: string; icon: StepCardIcon }> = {
  "@jarvispieces/piece-jarvis-agent": { kind: "AI judgment", icon: "ai" },
  "@jarvispieces/piece-jarvis-ask": { kind: "Ask Pillow", icon: "ai" },
  "@jarvispieces/piece-jarvis-notify": { kind: "Notify you", icon: "notify" },
};
const TEXT_MAX = 220;
const VALUE_MAX = 80;
const ROWS_MAX = 3;

const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const filled = (v: unknown): boolean => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0) && !(object(v) && Object.keys(v).length === 0);

/** What each step is called on its card, by its internal name. */
export type StepTitles = Readonly<Record<string, string>>;

/** A step with the name nobody gave it carries its internal one, such as "trigger" or "step_2". */
export function stepTitle(step: FlowStepNode): string {
  const named = forCard(step.displayName);
  if ((step.type === "EMPTY" || step.type === "PIECE_TRIGGER") && (!named || named === "trigger")) return "Start";
  return named && named !== step.name ? named : plainActionName(step.name);
}

/** "{{step_1.urgent}}" reads "[Collect last week: urgent]", so a card says which step its words come from. */
function nameReferences(value: unknown, titles: StepTitles): unknown {
  if (typeof value !== "string") return value;
  return value.replace(/\{\{\s*([A-Za-z_][\w-]*)([^}]*)\}\}/g, (all, step: string, path: string) => {
    const title = Object.hasOwn(titles, step) ? titles[step] : undefined;
    if (!title) return all;
    const part = plainValue(`{{${step}${path}}}`);
    return /^\s*$|[.[]['"]?output['"]?\]?\s*$/.test(path) ? `[${title}]` : `[${title}: ${part}]`;
  });
}

function valueWords(value: unknown, field: PieceInputField | undefined): string {
  const option = (v: unknown): string => field?.options?.find((o) => o.value === v)?.label ?? plainValue(v);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.every((v) => !object(v) && !Array.isArray(v)) ? value.map(option).join(", ") : `${value.length} ${value.length === 1 ? "item" : "items"}`;
  // Nested values can hold a credential under any name, so only their size is said.
  if (object(value)) { const n = Object.keys(value).length; return `${n} ${n === 1 ? "field" : "fields"}`; }
  return option(value);
}

function inputRows(step: FlowStepNode, piece: PieceCatalogEntry | undefined, titles: StepTitles): { text: string; rows: StepCard["rows"] } {
  const input = step.settings?.input ?? {};
  const schema = piece?.actions.find((a) => a.name === step.settings?.actionName)?.inputSchema?.fields ?? [];
  const { primary } = splitAdvancedFields(step.settings?.pieceName, step.settings?.actionName, schema);
  const shown = primary.filter((f) => f.name !== "auth" && !CREDENTIAL_KEY.test(f.name) && !CREDENTIAL_KEY.test(f.label) && filled(input[f.name]));
  const main = shown.find((f) => f.type === "long_text" && typeof input[f.name] === "string");
  return {
    text: main ? forCard(plainValue(nameReferences(input[main.name], titles)), TEXT_MAX) : "",
    rows: shown.filter((f) => f !== main).slice(0, ROWS_MAX)
      .map((f) => ({ label: forCard(f.label, 40), value: forCard(valueWords(nameReferences(input[f.name], titles), f), VALUE_MAX) })),
  };
}

export function describeStepCard(step: FlowStepNode, catalog: PieceCatalogEntry[], titles: StepTitles = {}): StepCard {
  const isTrigger = step.type === "EMPTY" || step.type === "PIECE_TRIGGER";
  const title = stepTitle(step);
  const card: StepCard = { kind: "Step", icon: "app", title, text: "", code: "", rows: [], paths: [] };
  if (isTrigger) {
    const kind = detectTriggerKind(step);
    const pieceName = step.settings?.pieceName;
    const removed = kind === "other" && !!pieceName && catalog.length > 0 && !catalog.some((p) => p.name === pieceName);
    return { ...card, kind: "Trigger", icon: kind === "other" ? "event" : kind,
      text: removed ? `${plainPieceName(pieceName)} (removed)` : summarizeWorkflow({ ...step, nextAction: undefined }, catalog).trigger };
  }
  if (step.type === "LOOP_ON_ITEMS") {
    return { ...card, kind: "Loop", icon: "loop", text: filled(step.settings?.items) ? `Goes through ${forCard(plainValue(nameReferences(step.settings?.items, titles)), VALUE_MAX)}` : "",
      paths: [{ id: "loop-body", label: "For each item", test: "" }, { id: "out", label: "When done", test: "" }] };
  }
  if (step.type === "ROUTER") {
    const isIf = step.settings?.routerKind === "if";
    const branches = step.settings?.branches ?? [];
    return { ...card, kind: isIf ? "If" : "Branch", icon: "branch",
      text: !isIf && step.settings?.executionType === "EXECUTE_ALL_MATCH" ? "Takes every path that matches" : "",
      paths: [
        ...branches.map((b, i) => {
          const name = b?.branchName ?? `branch_${i}`;
          return { id: `branch:${name}`, label: b?.branchName ? forCard(b.branchName, 40) : `Path ${i + 1}`, test: b && b.branchType !== "FALLBACK" ? forCard(conditionWords({ conditions: b.conditions?.map((all) => all.map((c) => ({ ...c, firstValue: nameReferences(c.firstValue, titles) as string, secondValue: nameReferences(c.secondValue, titles) as string | undefined }))) }), VALUE_MAX) : "" };
        }),
        { id: "out", label: "Afterwards", test: "" },
      ] };
  }
  if (step.type === "CODE") {
    const source = (step.settings as { sourceCode?: { code?: unknown } } | undefined)?.sourceCode?.code;
    return { ...card, kind: "Code", icon: "code", code: typeof source === "string" ? source.split("\n").slice(0, 4).map((line) => forCard(line.replace(/\t/g, "  "), 60)).join("\n").trim() : "" };
  }
  const pieceName = step.settings?.pieceName, actionName = step.settings?.actionName;
  if (!pieceName || !actionName) return { ...card, kind: "New step", icon: "empty", text: "Choose what this step does" };
  const piece = catalog.find((p) => p.name === pieceName);
  if (!piece && catalog.length > 0 && pieceName !== "@jarvispieces/piece-jarvis-agent")
    return { ...card, kind: `${plainPieceName(pieceName)} (removed)`, text: plainActionName(actionName) };
  const { text, rows } = inputRows(step, piece, titles);
  const own = PILLOW_PIECES[pieceName];
  if (own) return { ...card, ...own, text, rows };
  const action = forCard(piece?.actions.find((a) => a.name === actionName)?.displayName ?? plainActionName(actionName), VALUE_MAX);
  // The action is worth a line only when the title does not already say it.
  const repeats = action.toLowerCase() === title.toLowerCase();
  return { ...card, kind: piece?.displayName.replace(/^Jarvis: /, "") ?? humanizePieceName(pieceName), text: text || (repeats ? "" : action), rows };
}

/** Roughly how tall the card draws, for spacing the paths of a branch. The stylesheet caps text at four lines. */
export function estimateCardHeight(card: StepCard, needs: readonly string[]): number {
  const lines = (text: string, perLine: number, max: number): number => Math.min(max, Math.max(1, Math.ceil(text.length / perLine)));
  const blocks = [
    lines(card.title, 34, 2) * 20 + 8,
    card.text ? lines(card.text, 40, 4) * 18 + 20 : 0,
    card.code ? Math.min(4, card.code.split("\n").length) * 18 + 20 : 0,
    card.rows.length ? card.rows.length * 22 + 14 : 0,
    card.paths.length ? card.paths.reduce((sum, p) => sum + (p.test ? 52 : 34), 0) + (card.paths.length - 1) * 4 : 0,
    needs.length ? 32 : 0,
  ].filter((h) => h > 0);
  return 22 + 16 + blocks.reduce((a, b) => a + b, 0) + (blocks.length - 1) * 8;
}
