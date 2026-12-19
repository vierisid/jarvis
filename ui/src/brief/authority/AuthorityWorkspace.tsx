import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ChevronDown } from "lucide-react";
import { isBriefCapabilityEnabled } from "../../../../src/brief/capabilities";
import type { BriefRoomModule, BriefShellPort } from "../contracts";
import { BriefButton, BriefSwitch } from "../components/controls";
import { PageState } from "../components/PageState";
import { AuthorityController } from "./controller";
import { ACTION_CATEGORIES, CATEGORY_LABELS } from "./model";
import { AuthoritySlider } from "./AuthoritySlider";
import { AUTHORITY_REQUIREMENTS } from "../../../../src/roles/authority";
import "./authority.css";

export interface AuthorityBinding {
  controller: AuthorityController;
  scopeId: string;
  source: "live" | "fixture";
  capabilities?: unknown;
}
/**
 * Workflow steps in these categories ask first only while the category is On;
 * with it Off, a level below what the category needs blocks them outright.
 */
const BLOCKED_WHEN_OFF = {
  send_email: "send email",
  send_message: "send messages",
  make_payment: "make payments",
} as const;
/** Asking first instead needs the level to clear writing data (#953). */
const ASK_FLOOR = AUTHORITY_REQUIREMENTS.write_data;
export function blockedWhenOff(level: number, governed: readonly string[]) {
  return (Object.keys(BLOCKED_WHEN_OFF) as Array<keyof typeof BLOCKED_WHEN_OFF>)
    .filter(
      (category) =>
        !governed.includes(category) &&
        level < AUTHORITY_REQUIREMENTS[category],
    )
    .map((category) => ({
      category,
      what: BLOCKED_WHEN_OFF[category],
      needs: AUTHORITY_REQUIREMENTS[category],
    }));
}
/** What the chosen level covers, read from the same table the server checks. */
export function levelSummary(level: number) {
  const covered = ACTION_CATEGORIES.filter(
    (category) => AUTHORITY_REQUIREMENTS[category] <= level,
  ).map((category) => CATEGORY_LABELS[category].toLowerCase());
  if (!covered.length) return `Level ${level} does not cover any action.`;
  if (covered.length === ACTION_CATEGORIES.length)
    return `Level ${level} covers every action below.`;
  const last = covered.pop()!;
  return `Level ${level} covers: ${covered.length ? `${covered.join(", ")} and ${last}` : last}.`;
}
export function authorityAvailable(
  shell: BriefShellPort,
  binding?: AuthorityBinding,
) {
  return (
    !!binding &&
    binding.scopeId === binding.controller.scopeId &&
    binding.source === binding.controller.source &&
    (shell.mode === "preview"
      ? binding.source === "fixture"
      : binding.source === "live" &&
        isBriefCapabilityEnabled(
          binding.capabilities,
          "navigationCompatibility",
        ) &&
        binding.controller.destinations["advanced-authority"] &&
        binding.controller.destinations["emergency-controls"])
  );
}
export function AuthorityWorkspace({
  shell,
  binding,
  advanced,
  computer,
  pause,
}: {
  shell: BriefShellPort;
  binding?: AuthorityBinding;
  /** Desktop control for this computer, shown first. The host supplies the live row. */
  computer?: React.ReactNode;
  /** Pause or stop, at the top of the page. The host supplies the live group. */
  pause?: React.ReactNode;
  /** Overrides and history, behind the Advanced row. The host supplies the live ones. */
  advanced?: React.ReactNode;
}) {
  const allowed = authorityAvailable(shell, binding);
  const previous = useRef<AuthorityController | undefined>(undefined);
  useLayoutEffect(() => {
    if (previous.current !== binding?.controller)
      previous.current?.setAccess(false);
    previous.current = binding?.controller;
    binding?.controller.setAccess(allowed);
  }, [allowed, binding?.controller]);
  if (!binding || !allowed)
    return (
      <section className="brief-page brief-account brief-authority">
        <header className="brief-page-head">
          <h1>Authority</h1>
        </header>
        <PageState title="Authority settings are unavailable here." />
      </section>
    );
  return (
    <AuthorityBody
      key={`${binding.source}:${binding.scopeId}`}
      controller={binding.controller}
      advanced={advanced}
      computer={computer}
      pause={pause}
    />
  );
}
/** The actions most people want a say in. The rest sit behind "More actions". */
const MAIN_ACTIONS = ACTION_CATEGORIES.filter((category) =>
  ["send_email", "send_message", "make_payment", "delete_data", "execute_command"].includes(category));
const OTHER_ACTIONS = ACTION_CATEGORIES.filter((category) => !MAIN_ACTIONS.includes(category));

function AuthorityBody({ controller, advanced, computer, pause }: { controller: AuthorityController; advanced?: React.ReactNode; computer?: React.ReactNode; pause?: React.ReactNode }) {
  const room = useRef<HTMLElement>(null);
  const [more, setMore] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.snapshot,
    controller.snapshot,
  );
  useEffect(() => {
    const refresh = () => {
      // A background read disables writes while it runs. Do not blur a focused
      // control just because the polling timer or browser focus fired.
      if (
        document.visibilityState !== "hidden" &&
        !room.current?.contains(document.activeElement)
      )
        void controller.refresh();
    };
    const timer = setInterval(refresh, 5000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [controller]);
  const disabled = !controller.editable();
  const blocked = state.draft
    ? blockedWhenOff(state.draft.default_level, state.draft.governed_categories)
    : [];
  const uncertain = state.phase === "unknown" || state.phase === "conflict";
  // The bar is for a change waiting to be saved. With nothing to save or report it stays out of the way.
  const idle = state.phase === "clean" && controller.canWrite && !state.retryFields.length &&
    (!state.message || state.message === "Current settings loaded.");
  const otherOn = state.draft ? OTHER_ACTIONS.filter((category) => state.draft!.governed_categories.includes(category)).length : 0;
  const actionRow = (category: (typeof ACTION_CATEGORIES)[number]) => {
    const warning = blocked.find((row) => row.category === category);
    return (
      <li key={category}>
        <div className="brief-row">
          <span className="brief-row-copy">
            <span className="brief-row-title">{CATEGORY_LABELS[category]}</span>
          </span>
          <BriefSwitch
            label={CATEGORY_LABELS[category]}
            checked={state.draft!.governed_categories.includes(category)}
            disabled={disabled}
            onCheckedChange={(on) => controller.toggle(category, on)}
          />
        </div>
        {warning && (
          <p className="brief-page-note" role="status">
            {CATEGORY_LABELS[category]} is Off and your level ({state.draft!.default_level}) is below the{" "}
            {warning.needs} it needs. Workflow steps that {warning.what} will be blocked, not sent without asking,
            unless an override or rule allows them.{" "}
            {state.draft!.default_level >= ASK_FLOOR
              ? `Turn ${CATEGORY_LABELS[category]} On to be asked first, or raise the level.`
              : `Raise the level to at least ${ASK_FLOOR} for Pillow to ask first.`}
          </p>
        )}
      </li>
    );
  };
  return (
    <section
      ref={room}
      className="brief-page brief-account brief-authority"
      data-save-bar
      aria-busy={state.availability === "loading"}
    >
      <header className="brief-page-head">
        <h1>Authority</h1>
      </header>
      {state.saved && state.draft ? (
        <>
          {state.saved.emergency_state !== "normal" && (
            <p className="brief-page-note" data-attention role="status">
              {state.saved.emergency_state === "paused"
                ? "Paused: tool actions are held until you resume."
                : "Emergency stop is active: tools are refused and agent runs are stopped until you reset. Settings cannot be changed until you reset."}{" "}
              {pause ? "Resume or reset under Pause or stop." : ""}
            </p>
          )}
          {pause}
          {computer}
          <section
            className="brief-group"
            aria-labelledby="authority-level-heading"
          >
            <h2 className="brief-group-label" id="authority-level-heading">Default authority level</h2>
            <div className="brief-list brief-authority-level">
              <AuthoritySlider
                value={state.draft.default_level}
                disabled={disabled}
                beginInteraction={controller.beginInteraction}
                endInteraction={controller.endInteraction}
                onChange={(level) => controller.setLevel(level)}
              />
              <p className="brief-page-note">{levelSummary(state.draft.default_level)}</p>
            </div>
          </section>
          <section
            className="brief-group"
            aria-labelledby="authority-governed-heading"
          >
            <h2 className="brief-group-label" id="authority-governed-heading">
              Ask before these actions
            </h2>
            <ul className="brief-list brief-authority-actions">
              {MAIN_ACTIONS.map(actionRow)}
              <li>
                <button type="button" className="brief-row" data-fold aria-expanded={more} onClick={() => setMore((open) => !open)}>
                  <span className="brief-row-copy">
                    <span className="brief-row-title">More actions</span>
                    <span className="brief-row-sub">
                      {OTHER_ACTIONS.length} more kinds of action.{otherOn ? ` ${otherOn} set to ask first.` : ""}
                    </span>
                  </span>
                  <ChevronDown aria-hidden="true" />
                </button>
              </li>
              {more && OTHER_ACTIONS.map(actionRow)}
            </ul>
            <p className="brief-page-note">
              On always asks you first. Off follows the level above and your rules.
            </p>
          </section>
          {advanced && (
            <section className="brief-group" aria-label="Advanced">
              <div className="brief-list">
                <button type="button" className="brief-row" data-fold aria-expanded={showAdvanced} onClick={() => setShowAdvanced((open) => !open)}>
                  <span className="brief-row-copy">
                    <span className="brief-row-title">Advanced</span>
                    <span className="brief-row-sub">Rules for single actions, and the history of decisions.</span>
                  </span>
                  <ChevronDown aria-hidden="true" />
                </button>
              </div>
            </section>
          )}
          {showAdvanced && advanced}
          <div className="brief-save-bar brief-authority-save" hidden={idle}>
            <p role="status" aria-live="polite">
              {!controller.canWrite && "Read-only settings. "}
              {state.message}
            </p>
            <div>
              <button
                type="button"
                className="brief-act"
                data-kind="plain"
                disabled={state.phase === "saving" || state.reading}
                onClick={() => void controller.refresh(true)}
              >
                {state.phase === "dirty"
                  ? state.retryFields.length
                    ? "Discard retry"
                    : "Discard changes"
                  : "Reload settings"}
              </button>
              <BriefButton
                className="brief-act"
                data-kind="primary"
                variant="primary"
                disabled={state.phase !== "dirty" || !controller.editable()}
                state={
                  state.phase === "saving"
                    ? "pending"
                    : state.phase === "saved"
                      ? "success"
                      : "idle"
                }
                stateLabels={{ pending: "Saving…", success: "Saved" }}
                onClick={() => void controller.save()}
              >
                {state.retryFields.length ? "Retry save" : "Save changes"}
              </BriefButton>
            </div>
          </div>
          {uncertain && (
            <p className="brief-page-note">
              Your edits remain visible for comparison. No further save will run
              until current settings are reloaded.
            </p>
          )}
        </>
      ) : (
        <PageState
          kind={state.availability === "loading" ? "loading" : state.availability === "unsupported" || state.availability === "unavailable" ? "empty" : "error"}
          title={
            state.availability === "loading"
              ? "Loading authority settings…"
              : state.availability === "unsupported"
                ? "Authority settings are not supported by this connection."
                : state.availability === "unavailable"
                  ? "Authority settings are unavailable."
                  : "Could not load authority settings."
          }
          action={
            state.availability !== "loading" ? (
              <button
                type="button"
                className="brief-act"
                disabled={state.reading}
                onClick={() => void controller.refresh(true)}
              >
                Retry
              </button>
            ) : undefined
          }
        />
      )}
    </section>
  );
}
export function authorityRegistration(
  useBinding: (shell: BriefShellPort) => AuthorityBinding | undefined,
): BriefRoomModule {
  return {
    id: "authority",
    title: "Authority",
    legacyRoom: "authority",
    Body: ({ shell }) => (
      <AuthorityWorkspace shell={shell} binding={useBinding(shell)} />
    ),
  };
}
