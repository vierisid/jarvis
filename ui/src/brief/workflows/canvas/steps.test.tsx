import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { Root } from "react-dom/client";
import type { FlowStepNode } from "../../../v2/rooms/workflows/useWorkflowEditor";

GlobalRegistrator.register();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const React = await import("react"), { createRoot } = await import("react-dom/client");
const { WorkflowSteps } = await import("./WorkflowSteps"), { localTime } = await import("../manage-list/WorkflowManagementRoom");
afterAll(() => GlobalRegistrator.unregister());
let host: HTMLElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await React.act(async () => root.unmount()); host.remove(); });

const ask = (name: string, prompt: string, nextAction?: FlowStepNode): FlowStepNode => ({ name, type: "PIECE", displayName: name,
  settings: { pieceName: "@jarvispieces/piece-jarvis-ask", actionName: "ask", input: { prompt } }, ...(nextAction ? { nextAction } : {}) });
const notify: FlowStepNode = { name: "send", type: "PIECE", displayName: "Send it",
  settings: { pieceName: "@jarvispieces/piece-jarvis-notify", actionName: "notify", input: { message: "Ready", channels: "Auto" } } };
const weekly: FlowStepNode = { name: "trigger", type: "PIECE_TRIGGER", displayName: "Monday",
  settings: { pieceName: "schedule", triggerName: "cron", input: { cron_expression: "0 9 * * 1" } },
  nextAction: { name: "check", type: "ROUTER", displayName: "Anything urgent?", settings: { routerKind: "if", branches: [
    { branchName: "True", branchType: "CONDITION", conditions: [[{ firstValue: "Status", operator: "TEXT_CONTAINS", secondValue: "late" }]] },
    { branchName: "False", branchType: "FALLBACK" }] } as FlowStepNode["settings"],
    children: [ask("Tell me", "Say what is late"), null] as FlowStepNode["children"], nextAction: notify } };

test("a workflow reads from top to bottom, with both ways of an If", async () => {
  await React.act(async () => root.render(<WorkflowSteps trigger={weekly} catalog={[]} gaps={[]} />));
  expect([...host.querySelectorAll(".brief-step-body > strong")].map(e => e.textContent)).toEqual(["Every Monday at 9:00", "Anything urgent?", "Tell me", "Send it"]);
  const [yes, no] = [...host.querySelectorAll(".brief-step-path")];
  expect(yes!.querySelector("h3")!.textContent).toStartWith("If "); expect(yes!.textContent).toContain("Tell me");
  expect(no!.textContent).toBe("OtherwiseDoes nothing.");
  // Read only: nothing here looks like a control.
  expect(host.querySelectorAll("button").length).toBe(0);
});
test("a step that misses something says what, and opens where it is filled in", async () => {
  const opened: string[] = []; let byHand = 0;
  await React.act(async () => root.render(<WorkflowSteps trigger={{ name: "trigger", type: "EMPTY", nextAction: ask("Write it", "") }} catalog={[]}
    gaps={[{ stepName: "Write it", fieldLabel: "Prompt" }]} setUp={step => opened.push(step)} editByHand={() => { byHand++; }} />));
  expect(host.querySelector(".brief-step-missing")!.textContent).toBe("Still needs Prompt. Fill in");
  const buttons = [...host.querySelectorAll("button")];
  await React.act(async () => { for (const button of buttons) button.click(); });
  expect(opened).toEqual(["Write it"]); expect(byHand).toBe(1);
});
test("a workflow without steps asks for them", async () => {
  await React.act(async () => root.render(<WorkflowSteps trigger={{ name: "trigger", type: "EMPTY" }} catalog={[]} gaps={[]} />));
  expect(host.textContent).toContain("Say what it should do.");
});
test("the list leaves out the person's own time zone", () => {
  expect(localTime("Mondays at 09:00 Europe/Amsterdam", "Europe/Amsterdam")).toBe("Mondays at 09:00");
  expect(localTime("Mondays at 09:00 Asia/Tokyo", "Europe/Amsterdam")).toBe("Mondays at 09:00 Asia/Tokyo");
  expect(localTime("Manual", "Europe/Amsterdam")).toBe("Manual");
});
