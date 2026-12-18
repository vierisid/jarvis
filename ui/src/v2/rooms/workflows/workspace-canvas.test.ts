import { describe, expect, test } from "bun:test";
import type { FlowStepNode, PieceCatalogEntry } from "./useWorkflowEditor";
import { describeStepCard, estimateCardHeight, stepTitle } from "./workspace-card";
import { CARD_WIDTH, COLUMN_GAP, followingSteps, layoutWorkspace } from "./workspace-layout";
import { openingView } from "./WorkspaceCanvasBars";
import { choiceMatches, describeChoice, inGroups } from "./WorkspaceLibrary";
import type { LibraryEntry } from "./WorkflowEditor";

const ASK = "@jarvispieces/piece-jarvis-ask", AGENT = "@jarvispieces/piece-jarvis-agent";
const field = (name: string, label: string, type: string) => ({ name, label, type, required: false });
const action = (name: string, displayName: string, fields: unknown[] = []) => ({ name, displayName, description: "", inputSchema: { fields } });
const catalog = [
  { name: ASK, displayName: "Jarvis: Ask", description: "", triggers: [], actions: [action("ask", "Ask", [field("prompt", "Prompt", "long_text")])] },
  { name: "mail", displayName: "Mail", description: "", triggers: [], actions: [action("send", "Send email", [field("to", "To", "text"), field("api_key", "API key", "text"), field("urgent", "Urgent", "checkbox")])] },
] as unknown as PieceCatalogEntry[];
const step = (name: string, rest: Partial<FlowStepNode> = {}) => ({ name, type: "PIECE", displayName: name, settings: {}, ...rest }) as FlowStepNode;

describe("where the cards go", () => {
  const heightOf = (s: FlowStepNode) => (s.name === "tall" ? 300 : 100);

  test("a plain chain is one straight row from left to right", () => {
    const root = step("a", { nextAction: step("b", { nextAction: step("tall") }) });
    expect(layoutWorkspace(root, heightOf)).toEqual({
      a: { x: 0, y: 0 }, b: { x: CARD_WIDTH + COLUMN_GAP, y: 0 }, tall: { x: 2 * (CARD_WIDTH + COLUMN_GAP), y: 0 },
    });
  });

  test("the paths of a branch share a column, keep their order and never overlap", () => {
    const root = step("router", { type: "ROUTER", children: [step("one", { nextAction: step("tall") }), null, step("two")], nextAction: step("after") });
    expect(followingSteps(root).map((s) => s.name)).toEqual(["one", "two", "after"]);
    const at = layoutWorkspace(root, heightOf);
    expect(new Set([at.one!.x, at.two!.x, at.after!.x]).size).toBe(1);
    // "one" is followed by a tall card on the same line, so the next path starts below that card.
    expect(at.two!.y).toBeGreaterThanOrEqual(at.tall!.y + 300);
    expect(at.after!.y).toBeGreaterThanOrEqual(at.two!.y + 100);
  });

  test("an empty workflow places nothing", () => expect(layoutWorkspace(null, heightOf)).toEqual({}));
});

describe("what a card says", () => {
  test("a reference names the step it comes from", () => {
    const card = describeStepCard(step("s2", { settings: { pieceName: ASK, actionName: "ask", input: { prompt: "Shorten {{s1.output}} and {{s1.urgent}}" } } }), catalog, { s1: "Collect last week" });
    expect(card).toMatchObject({ kind: "Ask Pillow", icon: "ai", text: "Shorten [Collect last week] and [Collect last week: urgent]" });
  });

  test("a credential never reaches the card, and a yes or no reads as one", () => {
    const card = describeStepCard(step("send", { displayName: "Tell the team", settings: { pieceName: "mail", actionName: "send", input: { to: "team@example.com", api_key: "sk-secret", urgent: true } } }), catalog);
    expect(JSON.stringify(card)).not.toContain("sk-secret");
    expect(card.rows).toEqual([{ label: "To", value: "team@example.com" }, { label: "Urgent", value: "Yes" }]);
    expect(card.text).toBe("Send email");
  });

  test("a step nobody chose yet says so, and a removed app is named as removed", () => {
    expect(describeStepCard(step("step_2"), catalog)).toMatchObject({ kind: "New step", icon: "empty", text: "Choose what this step does" });
    expect(describeStepCard(step("x", { settings: { pieceName: "gone", actionName: "go" } }), catalog).kind).toContain("(removed)");
    // Pillow's own judgment step is not in the catalog and is never "removed".
    expect(describeStepCard(step("x", { settings: { pieceName: AGENT, actionName: "run" } }), catalog).kind).toBe("AI judgment");
  });

  test("an unnamed trigger is called Start", () => expect(stepTitle(step("trigger", { type: "EMPTY" }))).toBe("Start"));

  test("every path of an If is a row, and more to show makes a taller card", () => {
    const branch = describeStepCard(step("if", { type: "ROUTER", settings: { routerKind: "if", branches: [{ branchName: "True" }, { branchName: "False", branchType: "FALLBACK" }] } } as Partial<FlowStepNode>), catalog);
    expect(branch.paths.map((p) => p.label)).toEqual(["True", "False", "Afterwards"]);
    const empty = describeStepCard(step("step_2"), catalog);
    expect(estimateCardHeight(branch, [])).toBeGreaterThan(estimateCardHeight(empty, []));
    expect(estimateCardHeight(empty, ["Account"])).toBeGreaterThan(estimateCardHeight(empty, []));
  });
});

describe("how the canvas opens", () => {
  const canvas = { width: 1200, height: 700 };
  test("a short workflow is shown whole, centred and never enlarged", () => {
    expect(openingView({ x: 0, y: 0, width: 600, height: 100 }, { y: 0, height: 100 }, canvas)).toEqual({ zoom: 1, x: 300, y: 300 });
  });
  test("a long one opens at its first step at a readable size", () => {
    const view = openingView({ x: 0, y: -400, width: 6000, height: 900 }, { y: 0, height: 100 }, canvas);
    expect(view.zoom).toBe(0.85);
    expect(view.x).toBeGreaterThan(0);
    expect(view.y + 50 * view.zoom).toBe(350);
  });
});

describe("the Add a step list", () => {
  const app = { kind: "piece-uninstalled", catalogEntry: { displayName: "Claude", description: "Chat" } } as unknown as LibraryEntry;
  const loop: LibraryEntry = { kind: "control-flow", controlType: "LOOP_ON_ITEMS", displayName: "Loop on Items", description: "" };
  const mail = { kind: "piece-action", piece: catalog[1], action: catalog[1]!.actions[0] } as LibraryEntry;
  const ask = { kind: "piece-action", piece: catalog[0], action: catalog[0]!.actions[0] } as LibraryEntry;

  test("groups come in the order on screen and nothing is dropped", () => {
    expect(inGroups([app, mail, loop, ask])).toEqual([ask, loop, mail, app]);
    expect([ask, loop, mail, app].map((e) => describeChoice(e).title)).toEqual(["Ask Pillow", "Loop", "Send email", "Claude"]);
  });
  test("search finds the words on the row", () => {
    expect(choiceMatches(loop, "every item")).toBe(true);
    expect(choiceMatches(mail, "every item")).toBe(false);
  });
});
