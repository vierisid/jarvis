/**
 * The workspace canvas's "Add a step" list: one search field over plain groups.
 * What each entry is called here never changes what is added.
 */
import React from "react";
import { Download, GitBranch, Repeat2, Split, Workflow } from "lucide-react";
import type { PieceCatalogEntry } from "./useWorkflowEditor";
import type { InstallableLibraryEntry, LibraryEntry } from "./WorkflowEditor";
import { STEP_ICONS } from "./WorkspaceStep";
import { PILLOW_PIECES } from "./workspace-card";

export type StepGroup = "Pillow" | "Paths" | "Your apps" | "Add an app";
const GROUPS: readonly StepGroup[] = ["Pillow", "Paths", "Your apps", "Add an app"];

export interface StepChoice { group: StepGroup; icon: React.ComponentType<{ size?: number; strokeWidth?: number }>; title: string; text: string }

const PATHS = {
  IF: { icon: Split, title: "If", text: "Goes one way when something is true, another way when it is not" },
  ROUTER: { icon: GitBranch, title: "Branch", text: "Picks between several paths" },
  LOOP_ON_ITEMS: { icon: Repeat2, title: "Loop", text: "Repeats steps for every item in a list" },
} as const;
const OWN_TEXT: Record<string, string> = {
  "@jarvispieces/piece-jarvis-ask": "Gives Pillow instructions and passes on the answer",
  "@jarvispieces/piece-jarvis-notify": "Sends you a message",
};

const actionChoice = (piece: PieceCatalogEntry, action: PieceCatalogEntry["actions"][number]): StepChoice => {
  const own = PILLOW_PIECES[piece.name], pillow = piece.name.startsWith("@jarvispieces/");
  return {
    group: pillow ? "Pillow" : "Your apps",
    icon: own ? STEP_ICONS[own.icon] : pillow ? Workflow : STEP_ICONS.app,
    // A piece of ours with one action is that action; with several, each says its own name.
    title: own && piece.actions.length === 1 ? own.kind : action.displayName,
    text: pillow ? OWN_TEXT[piece.name] ?? action.description ?? "" : piece.displayName,
  };
};
const appChoice = (app: InstallableLibraryEntry): StepChoice =>
  ({ group: "Add an app", icon: Download, title: app.displayName, text: app.description || "" });

export function describeChoice(entry: LibraryEntry): StepChoice {
  if (entry.kind === "control-flow") return { group: "Paths", ...PATHS[entry.controlType] };
  return entry.kind === "piece-uninstalled" ? appChoice(entry.catalogEntry) : actionChoice(entry.piece, entry.action);
}

/** Entries in group order, so moving with the arrow keys follows what is on screen. */
export function inGroups(entries: readonly LibraryEntry[]): LibraryEntry[] {
  return GROUPS.flatMap((group) => entries.filter((entry) => describeChoice(entry).group === group));
}

/** The words on the row count in a search, beside the piece's own. */
export function choiceMatches(entry: LibraryEntry, query: string): boolean {
  const { title, text } = describeChoice(entry);
  return `${title} ${text}`.toLowerCase().includes(query);
}

export function StepChoiceRow({ entry, installing }: { entry: LibraryEntry; installing: boolean }): React.ReactElement {
  const { icon: Glyph, title, text } = describeChoice(entry);
  return (
    <>
      <span className="wf-choice__icon" aria-hidden="true">{installing ? <span className="wf-library__spinner" /> : <Glyph size={16} strokeWidth={1.65} />}</span>
      <span className="wf-choice__copy">
        <span className="wf-library__action">{title}</span>
        {installing ? <span className="wf-library__row-desc">Installing...</span> : text ? <span className="wf-library__row-desc">{text}</span> : null}
      </span>
    </>
  );
}
