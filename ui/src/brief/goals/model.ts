import type {
  BriefGoal,
  BriefMeasurement,
} from "../../../../src/brief/contracts";
import type { BriefReadState, BriefRoute } from "../contracts";
import { formatNumber, qualified } from "../today/outcomes/model";

/** BriefGoal plus owner-written titles. `progress` is F-15's canonical projection, required here. */
export interface GoalDatum extends BriefGoal {
  title: string;
  parentId?: string | null;
  pathLabel?: string;
  compactTitle?: string;
  caption?: string;
  progress: NonNullable<BriefGoal["progress"]>;
}
export interface GoalPath {
  goal: GoalDatum;
  pathTitle: string;
  completion?: { at: number | null; summary: string; supportedBy?: string };
  /** An explicitly ordered path from the owner, never a sum of child measurements. */
  stages: readonly GoalDatum[];
  change?: { label: string; measurement: BriefMeasurement };
  next?: {
    goalRevision: string;
    decisionId: string;
    workItemId: string;
    approvalId?: string;
    title: string;
    context: string;
    label: string;
  };
}
export type GoalCollection = readonly GoalPath[];
export type GoalTab = "active" | "completed";
export const GOAL_STATUSES = [
  "active",
  "draft",
  "paused",
  "failed",
  "killed",
  "completed",
] as const;
export type GoalFilter = Exclude<GoalDatum["status"], "completed"> | "all";
/** One write from the Goals room: saved, or a plain-words reason it was not. */
export type GoalWrite = { ok: true } | { ok: false; message: string };
/** Every write carries a request id the host reuses on a retry, so a repeated save never counts twice. */
export interface GoalWritesPort {
  logValue(goal: GoalDatum, input: { requestId: string; value: number; measuredAt: number }): Promise<GoalWrite>;
  addEntry(goal: GoalDatum, input: { requestId: string; note: string; link: string }): Promise<GoalWrite>;
  defineMeasure(goal: GoalDatum, input: { requestId: string; kind: "number" | "count"; unit: string; baseline: number; target: number }): Promise<GoalWrite>;
  activate(goal: GoalDatum): Promise<GoalWrite>;
  /** Add a goal. It starts as a draft. Absent where goals cannot be added from this page. */
  create?(input: { title: string; level: GoalLevelName; deadline: number | null }): Promise<GoalWrite>;
  /** Change a goal's name. */
  rename?(goal: GoalDatum, input: { title: string }): Promise<GoalWrite>;
}
/** What kind of goal it is, from the widest aim to one day's action. The stored names are the server's. */
export const GOAL_LEVELS = [
  ["objective", "Objective"], ["key_result", "Key result"], ["milestone", "Milestone"], ["task", "Task"], ["daily_action", "Daily action"],
] as const;
export type GoalLevelName = typeof GOAL_LEVELS[number][0];
export interface GoalsPort {
  source: "live" | "fixture";
  scopeId: string;
  /** Absent where the room only shows goals (previews). */
  write?: GoalWritesPort;
  /** Complete authorized roots and their explicit paths. Not the first page of a list. */
  read: () => Promise<BriefReadState<GoalCollection>>;
}
export function visibleGoals(
  rows: GoalCollection,
  tab: GoalTab,
  filter: GoalFilter,
) {
  return rows.filter(({ goal }) =>
    tab === "completed"
      ? goal.status === "completed"
      : goal.status !== "completed" &&
        (filter === "all" || goal.status === filter),
  );
}
export function validCollection(rows: GoalCollection): boolean {
  const ids = new Set<string>();
  return (
    Array.isArray(rows) &&
    rows.every((row) => {
      if (!row?.goal || ids.has(row.goal.goalId) || !Array.isArray(row.stages))
        return false;
      ids.add(row.goal.goalId);
      const stages = new Set<string>();
      return (
        [row.goal, ...row.stages].every(
          (g) =>
            !!g?.goalId &&
            !!g.revision &&
            !!g.title?.trim() &&
            GOAL_STATUSES.includes(g.status) &&
            !!g.progress &&
            g.progress.rollup === "independent",
        ) &&
        row.stages.every(
          (g: GoalDatum) => !stages.has(g.goalId) && !!stages.add(g.goalId),
        )
      );
    })
  );
}
/** Percent comes from the canonical projection, not raw value/target or a title. */
export function goalValue(goal: GoalDatum) {
  const p = goal.progress;
  const fraction =
    Number.isFinite(p.value) && p.value !== null && p.value >= 0 && p.value <= 1
      ? p.value
      : null;
  const measurement =
    p.basis === "measurement" && qualified(goal.measurement)
      ? goal.measurement
      : null;
  if (
    measurement &&
    measurement.target !== null &&
    Number.isFinite(measurement.target) &&
    measurement.baseline !== null &&
    Number.isFinite(measurement.baseline) &&
    measurement.target !== measurement.baseline &&
    fraction !== null
  ) {
    return {
      kind: "measurement" as const,
      measurement,
      fraction,
      ordinaryCount:
        measurement.baseline === 0 &&
        measurement.target > 0 &&
        measurement.value >= 0,
      label:
        measurement.baseline === 0 &&
        measurement.target > 0 &&
        measurement.value >= 0
          ? `${formatNumber(measurement.value)} / ${formatNumber(measurement.target)} ${measurement.unit}`
          : `${formatNumber(measurement.value)} ${measurement.unit}; target ${formatNumber(measurement.target)}`,
    };
  }
  if (p.basis === "legacy_score" && fraction !== null)
    return {
      kind: "score" as const,
      fraction,
      label: `Score ${formatNumber(Math.round(fraction * 1000) / 10)}%`,
    };
  return {
    kind: "unknown" as const,
    fraction: null,
    label: "Not measured yet",
  };
}
/** The caller supplies the same canonical decision/work identity used by Today. */
export function nextGoalRoute(
  path: GoalPath,
  fresh: boolean,
): BriefRoute | null {
  const next = path.next;
  if (
    !fresh ||
    path.goal.status !== "active" ||
    !next ||
    next.goalRevision !== path.goal.revision ||
    !next.decisionId ||
    !next.workItemId ||
    !next.title.trim() ||
    !next.label.trim()
  )
    return null;
  return {
    room: "needs-you",
    selection: {
      workItemId: next.workItemId,
      ...(next.approvalId ? { approvalId: next.approvalId } : {}),
    },
  };
}

export const GOAL_CONFLICT_TEXT = "This goal changed since you opened it. Refresh and try again.";
export const GOAL_SAVE_FAILED_TEXT = "That did not save. Try again.";
export const GOAL_COUNTED_TEXT = "This goal is counted from its entries. Add an entry instead.";
export const GOAL_MEASURE_LOCKED_TEXT = "This goal already has logged values, so how it is measured cannot change here.";
/** How a goal is measured, in the words the room uses. */
export function measureKind(goal: GoalDatum): "none" | "number" | "count" {
  const definition = goal.measurementDefinition;
  return !definition ? "none" : definition.basis === "observations" ? "count" : "number";
}
