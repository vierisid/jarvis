/**
 * What the Permissions screen shows, derived from what the machine actually
 * reports.
 *
 * The screen this replaces was static: four hardcoded macOS rows whose buttons
 * called window.open("x-apple.systempreferences:...") and whose state was never
 * read. Neither half worked. The sidecar's panel host allowlists http(s) for
 * window.open (isExternallyOpenable in sidecar/panels_extnav.go), so the scheme
 * was dropped and no pane ever opened; and with no status to read, granted and
 * denied looked identical. The rows now come from GET /api/system/permissions,
 * which asks the desktop app on the machine the page is being looked at on.
 *
 * Kept separate from the component because the interesting decisions - which
 * rows exist at all, which of them the user can act on, which are load-bearing
 * enough to warn about - are rules, and this repo has no DOM test
 * infrastructure. Pure functions, tested directly.
 */

/**
 * The wire contract, imported rather than restated. The daemon owns these
 * shapes (src/daemon/system-permissions.ts) and the dashboard already reaches
 * into src/ for shared logic (TasksRoom's parseRelativeDate). Two hand-kept
 * copies of a response type drift the moment either side gains a field, and
 * the drift shows up as a row that silently stops rendering.
 */
export type {
  PermissionGrantMode as PermGrant,
  PermissionRow as PermRow,
  PermissionStatus as PermStatus,
  PermissionsHostInfo as PermHost,
  PermissionsResult as PermReport,
  PermissionsUnavailable as PermUnavailable,
  PermissionRequestResult as PermRequestResult,
} from "../../../../src/daemon/system-permissions";

import type {
  PermissionGrantMode as PermGrant,
  PermissionRow as PermRow,
  PermissionStatus as PermStatus,
  PermissionsResult as PermReport,
  PermissionsUnavailable as PermUnavailable,
  PermissionRequestResult as PermRequestResult,
} from "../../../../src/daemon/system-permissions";

export interface PermCopy {
  label: string;
  body: string;
  /** Key into the wizard's inline SVG map. */
  glyph: string;
  /** The list's name in System Settings, when it is not the label. */
  paneName?: string;
  /**
   * A permission whose absence breaks a feature SILENTLY, with no prompt to
   * rescue the user later. That is the whole reason this screen exists, and
   * it is a much smaller set than the old screen implied.
   */
  required: boolean;
}

/**
 * Row copy, by the name the sidecar reports.
 *
 * Automation is here as an ordinary row with an Allow button: the desktop app
 * asks macOS with its own dialog, once for each supported browser that is
 * open, so it can be granted from this screen. It is never required: without
 * it the notch shows the browser's name instead of the site.
 *
 * WHAT IS NOT HERE, deliberately: "Files & Folders", which the old screen
 * listed. It cannot be pre-granted at all - its TCC pane is EMPTY until the
 * app has already tried the thing it gates, so the link showed the user a
 * list Pillow was not in and could not be added to. macOS prompts for it in
 * the moment, which is the only time it can be answered. (The old "Files & Folders" row also pointed at Privacy_AllFiles,
 * which is Full Disk Access: a far broader grant than the row described.)
 *
 * REQUIRED means silent failure, not importance. Accessibility and Screen
 * Recording have no dialog on macOS: the app registers itself in a list and
 * the user must go and switch it on, and until they do, global hotkeys and
 * screen awareness simply never work, with nothing anywhere saying why. The
 * microphone and notifications both raise a real dialog at the point of use,
 * so a user who skips them here still gets asked later.
 */
export const PERM_COPY: Record<string, PermCopy> = {
  accessibility: {
    label: "Accessibility",
    glyph: "access",
    required: true,
    body: "Keyboard shortcuts and desktop control, so Pillow can operate your apps as part of a workflow. Enable this in macOS Settings; action approval rules are separate in Authority.",
  },
  screen: {
    label: "Screen Recording",
    glyph: "screen",
    required: true,
    body: "Screen context for Awareness, so Pillow can notice repeated work and suggest routines worth turning into workflows.",
  },
  microphone: {
    label: "Microphone",
    glyph: "mic",
    required: false,
    body: "Optional voice commands and the wake word. The onboarding interview uses written answers. Pillow will ask again when you use voice.",
  },
  automation: {
    label: "Browsers",
    paneName: "Automation",
    glyph: "auto",
    required: false,
    body: "Lets the notch show which site you are on in your browser. macOS asks once for each browser that is open.",
  },
  notifications: {
    label: "Notifications",
    glyph: "bell",
    required: false,
    body: "Letting Pillow reach you when something needs a decision.",
  },
};

/** Windows has no per-app permission model, so its one row carries a link and
 *  no state. Worth carrying anyway: with that global switch off, capture just
 *  fails and no prompt arrives to explain it. */
const WINDOWS_MIC_BODY =
  "Windows keeps one switch for every desktop app, and it can't be read from here. If the mic stays silent, check it is on.";

export interface DisplayRow extends PermCopy {
  name: string;
  status: PermStatus;
  /**
   * How this row is obtained, which the button has to say out loud. "Allow"
   * on a row that actually sends you to System Settings is a small lie that
   * costs the user the trip: they click expecting a dialog, a window they did
   * not ask for appears, and nothing explains what to do in it.
   */
  grant: PermGrant;
  /** Can the user do anything about this row from the screen? */
  actionable: boolean;
  /**
   * Does this row have a state worth drawing a dot for? False on Windows,
   * where the mic row is a link to a switch whose position we cannot see -
   * and a dot that never changes colour is worse than no dot.
   */
  hasState: boolean;
  /**
   * Nothing can be done until the person does something elsewhere: the
   * Automation row with no supported browser open (macOS can ask only an app
   * that is running). Says what, in place of a button that would ask nobody,
   * and does not hold up "that's everything".
   */
  waitingFor?: string;
}

/**
 * The rows to render, in the order they should appear.
 *
 * Ordered by what the user should deal with first: the two that fail silently,
 * then the two that will ask again on their own. That is deliberately NOT the
 * order the sidecar reports them in - the report's order is a wire contract,
 * this one is an editorial judgement about attention.
 */
const DISPLAY_ORDER = ["accessibility", "screen", "microphone", "automation", "notifications"];

export function displayRows(report: PermReport): DisplayRow[] {
  if (!report.available) return [];
  const byName = new Map(report.permissions.map((p) => [p.name, p]));
  const windows = report.platform === "windows";

  const rows: DisplayRow[] = [];
  for (const name of DISPLAY_ORDER) {
    const row = byName.get(name);
    const copy = PERM_COPY[name];
    // An unknown name from a newer sidecar has no copy to render it with;
    // skipping beats inventing a label for a permission this build has never
    // heard of.
    if (!row || !copy) continue;

    // Automation: with no supported browser open there is nobody to ask; a
    // browser that was refused is never asked again by macOS, so the row
    // offers its switch in System Settings instead (the desktop app opens
    // that list when asked for a refused row).
    const noBrowser = name === "automation" && row.status !== "granted" && row.status !== "denied"
      && (row.apps ?? []).length > 0 && (row.apps ?? []).every((a) => a.status === "not_running");
    // A browser refused, and none open still waiting to be asked: only the
    // switch in System Settings is left. With one waiting, Allow asks it.
    const waitingToAsk = (row.apps ?? []).some((a) => a.status === "undetermined");
    const grant: PermGrant = name === "automation" && row.status === "denied" && row.grant === "prompt" && !waitingToAsk ? "pane" : row.grant;
    const actionable = grant !== "none" && !noBrowser;
    const hasState = row.status !== "na";
    // Nothing to show and nothing to do. This is every row on Linux, and three
    // of the four on Windows.
    if (!actionable && !hasState && !noBrowser) continue;

    rows.push({
      ...copy,
      name,
      status: row.status,
      grant,
      actionable,
      hasState,
      ...(noBrowser ? { waitingFor: "Open a browser first" } : {}),
      // A row with no readable state cannot be "required": the screen would be
      // asserting something is missing when it cannot tell.
      required: copy.required && hasState,
      body: windows && name === "microphone" ? WINDOWS_MIC_BODY : copy.body,
    });
  }
  return rows;
}

/**
 * What a request attempt should say, if anything.
 *
 * Extracted as a pure function because this is where the screen's whole point
 * lives: the route answers HTTP 200 for every `available: false` outcome, so
 * a wedged sidecar, a machine that just disconnected, and a refusal all arrive
 * as a successful fetch. Reading only `r.ok` leaves the button resetting to
 * its label with nothing said - which is precisely the silent click this
 * change exists to delete. Pure, so a test can fail on it; the hook itself has
 * no DOM harness to be tested in.
 */
export function requestFeedback(result: PermRequestResult | null, label: string): string | null {
  if (!result) return "Pillow sent an answer this page couldn't read.";

  if (!result.available) {
    const copy = unavailableCopy(result.reason);
    return result.detail ? `${copy.title} ${result.detail}` : copy.title;
  }

  // A pane that did not open is the original bug wearing a new hat: the user
  // is told to flip a switch in a window that never appeared. Name the pane so
  // the trip is still makeable by hand.
  if (result.grant === "pane" && !result.paneOpened) {
    const where = `System Settings \u203A Privacy & Security \u203A ${label}`;
    return result.paneError
      ? `Pillow couldn't open ${where} (${result.paneError}). Open it yourself.`
      : `Pillow couldn't open ${where}. Open it yourself.`;
  }
  return null;
}

/**
 * The rows the screen asks for by itself as soon as it can, with no click:
 * Automation, which the owner wants working by default. macOS still shows its
 * own window and the person still answers it; this only spares the click
 * that would open it. Only while a browser is open and has not been asked
 * (an app that is not running cannot be asked), and only on a machine that
 * can hold a grant (bundled). Never a browser already answered: macOS does
 * not ask again after a refusal, and the asking skips those.
 */
export function autoRequestable(report: PermReport | null): string[] {
  if (!report || !report.available || report.platform !== "darwin" || report.bundled === false) return [];
  const row = report.permissions.find((p) => p.name === "automation");
  // By browser, not by the row: with one refused and another open and not
  // yet asked, the row reads "denied" and the other is still asked.
  if (!row || row.grant !== "prompt" || row.status === "granted" || row.status === "na") return [];
  return row.apps?.some((a) => a.status === "undetermined") ? ["automation"] : [];
}

/** The required rows still not granted. Drives the summary line, not a block:
 *  a machine under MDM may never be able to grant these, and onboarding that
 *  cannot be finished is worse than a feature that is off. */
export function outstandingRequired(rows: DisplayRow[]): DisplayRow[] {
  return rows.filter((r) => r.required && r.status !== "granted");
}

/** True once nothing on screen is left to do. */
export function allSettled(rows: DisplayRow[]): boolean {
  return rows.every((r) => !r.hasState || r.status === "granted" || r.waitingFor !== undefined);
}

/**
 * Screen Recording is the one grant that does not take effect where it is
 * made: macOS hands a running process its old answer until the app restarts,
 * so the row stays amber after the user has switched it on and looks broken.
 * Say so, but only once they have actually been sent to that pane.
 */
export function needsRestartNote(rows: DisplayRow[], visitedScreenPane: boolean): boolean {
  return visitedScreenPane && rows.some((r) => r.name === "screen" && r.status !== "granted");
}

/** What to say when there is no machine to ask. Each reason sends the user
 *  somewhere different, which is the only reason they are distinguished. */
export function unavailableCopy(reason: PermUnavailable): { title: string; body: string } {
  switch (reason) {
    case "offline":
      return {
        title: "The desktop app isn't connected right now.",
        body: "It is optional for now. Pillow works from this page without it, and you can connect it later. Open it any time and this page will catch up on its own.",
      };
    case "refused":
      return {
        title: "That can't be granted from here.",
        body: "The desktop app declined the request. Its message is below; System Settings can still do it by hand.",
      };
    case "unsupported":
      return {
        title: "Your desktop app is older than this screen.",
        body: "Update Pillow on this machine to grant permissions from here. Until then, the desktop app asks for what it needs as it goes.",
      };
    case "ambiguous":
      return {
        title: "More than one machine is connected.",
        body: "Permissions belong to one computer, and this page can't tell which one you're at. Open Pillow on that machine and run through setup there.",
      };
    case "errored":
      return {
        title: "The desktop app hit an error.",
        body: "It answered, but could not finish checking. Its message is below. You can carry on, since Pillow asks for what it needs as it goes, or reopen it and try again.",
      };
    case "unreachable":
      return {
        title: "The desktop app didn't answer.",
        body: "It may have just quit or gone to sleep. You can carry on — Pillow asks for what it needs as it goes — or reopen it and come back.",
      };
    case "no_sidecar":
    default:
      return {
        title: "The desktop app is optional for now.",
        body: "This page isn't connected to a Pillow desktop app, so there's nothing on this computer to grant yet. You can connect it later, on the machine you want Pillow to act on.",
      };
  }
}
