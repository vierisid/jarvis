/**
 * Left-to-right placement for the workspace canvas, in pixels.
 *
 * A step sits one column to the right of the step before it, on the same top
 * line, so the main path reads as a straight row. A step with several ways out
 * (a loop, an If, a branch) spreads them down the next column in the order they
 * happen, centred on the step. Each one gets the height its own steps need, so
 * cards of different heights never overlap.
 */
import type { FlowStepNode } from "./useWorkflowEditor";

export const CARD_WIDTH = 300;
export const COLUMN_GAP = 88;
export const ROW_GAP = 40;

interface Extent { up: number; down: number }

/** The steps that follow this one, in the order they run. */
export function followingSteps(step: FlowStepNode): FlowStepNode[] {
  const inner = step.type === "LOOP_ON_ITEMS" ? [step.firstLoopAction]
    : step.type === "ROUTER" ? step.children ?? []
    : [];
  return [...inner, step.nextAction].filter((next): next is FlowStepNode => !!next);
}

export function layoutWorkspace(
  root: FlowStepNode | null,
  heightOf: (step: FlowStepNode) => number,
): Record<string, { x: number; y: number }> {
  const placed: Record<string, { x: number; y: number }> = {};
  if (!root) return placed;
  const extents = new Map<string, Extent>();
  /** Where the block of following steps starts, measured from this step's top. */
  const blockTop = (step: FlowStepNode, next: FlowStepNode[]): number =>
    next.length === 1 ? -extent(next[0]!).up
      : heightOf(step) / 2 - (next.reduce((sum, n) => sum + extent(n).up + extent(n).down, 0) + ROW_GAP * (next.length - 1)) / 2;
  const extent = (step: FlowStepNode): Extent => {
    const known = extents.get(step.name);
    if (known) return known;
    const height = heightOf(step), next = followingSteps(step);
    let result: Extent = { up: 0, down: height };
    extents.set(step.name, result);
    if (next.length) {
      const top = blockTop(step, next);
      const size = next.reduce((sum, n) => sum + extent(n).up + extent(n).down, 0) + ROW_GAP * (next.length - 1);
      result = { up: Math.max(0, -top), down: Math.max(height, top + size) };
      extents.set(step.name, result);
    }
    return result;
  };
  const place = (step: FlowStepNode, column: number, y: number): void => {
    if (placed[step.name]) return;
    placed[step.name] = { x: column * (CARD_WIDTH + COLUMN_GAP), y: Math.round(y) };
    const next = followingSteps(step);
    let cursor = next.length ? y + blockTop(step, next) : y;
    for (const n of next) {
      const { up, down } = extent(n);
      place(n, column + 1, cursor + up);
      cursor += up + down + ROW_GAP;
    }
  };
  place(root, 0, 0);
  return placed;
}
