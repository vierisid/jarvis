import { PageActions } from "../shell/navigation/header-slot";
import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { ArrowUpRight } from "lucide-react";
import { isBriefCapabilityEnabled } from "../../../../src/brief/capabilities";
import type { BriefRoomModule, BriefShellPort } from "../contracts";
import { BriefButton, BriefSwitch } from "../components/controls";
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
}: {
  shell: BriefShellPort;
  binding?: AuthorityBinding;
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
      <section className="brief-page brief-authority">
        <header className="brief-page-head">
          <h1>Authority</h1>
        </header>
        <p role="status" className="brief-authority-note">Authority settings are unavailable here.</p>
      </section>
    );
  return (
    <AuthorityBody
      key={`${binding.source}:${binding.scopeId}`}
      controller={binding.controller}
    />
  );
}
function AuthorityBody({ controller }: { controller: AuthorityController }) {
  const room = useRef<HTMLElement>(null);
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
  return (
    <section
      ref={room}
      className="brief-page brief-authority"
      aria-busy={state.availability === "loading"}
    >
      <header className="brief-page-head">
        <h1>Authority</h1>
        <PageActions><nav
          className="brief-authority-advanced"
          aria-label="Advanced authority controls"
        >
          <BriefButton
            variant="text"
            disabled={!controller.destinations["advanced-authority"]}
            onClick={() => void controller.navigate("advanced-authority")}
          >
            Advanced overrides <ArrowUpRight size={14} aria-hidden="true" />
          </BriefButton>
          <BriefButton
            variant="secondary"
            disabled={!controller.destinations["emergency-controls"]}
            onClick={() => void controller.navigate("emergency-controls")}
          >
            Emergency controls <ArrowUpRight size={14} aria-hidden="true" />
          </BriefButton>
        </nav></PageActions>
      </header>
      <p className="brief-authority-note" role="status">
        {state.navigationMessage ||
          (!controller.destinations["advanced-authority"] ||
          !controller.destinations["emergency-controls"]
            ? "Advanced controls are unavailable in this connection."
            : "")}
      </p>
      {state.saved && state.draft ? (
        <>
          {state.saved.emergency_state !== "normal" && (
            <p className="brief-authority-notice" role="status">
              {state.saved.emergency_state === "paused"
                ? "Paused: tool actions are held until you resume."
                : "Emergency stop is active: tools are refused and agent runs are stopped until you reset. Settings cannot be changed until you reset."}{" "}
              Use Emergency controls to review the current state.
            </p>
          )}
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
              <p>{levelSummary(state.draft.default_level)}</p>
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
              {ACTION_CATEGORIES.map((category) => {
                const warning = blocked.find((row) => row.category === category);
                return (
                  <li key={category}>
                    <div className="brief-row">
                      <span className="brief-row-copy">
                        <span className="brief-row-title">
                          {CATEGORY_LABELS[category]}
                        </span>
                        <span className="brief-row-sub">
                          Needs level {AUTHORITY_REQUIREMENTS[category]}
                        </span>
                      </span>
                      <BriefSwitch
                        label={CATEGORY_LABELS[category]}
                        checked={state.draft!.governed_categories.includes(
                          category,
                        )}
                        disabled={disabled}
                        onCheckedChange={(on) => controller.toggle(category, on)}
                      />
                    </div>
                    {warning && (
                      <p className="brief-authority-warning" role="status">
                        {CATEGORY_LABELS[category]} is Off and your level (
                        {state.draft!.default_level}) is below the{" "}
                        {warning.needs} it needs. Workflow steps that{" "}
                        {warning.what} will be blocked, not sent without asking,
                        unless an override or rule allows them.{" "}
                        {state.draft!.default_level >= ASK_FLOOR
                          ? `Turn ${CATEGORY_LABELS[category]} On to be asked first, or raise the level.`
                          : `Raise the level to at least ${ASK_FLOOR} for Pillow to ask first.`}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="brief-authority-legend">
              <p>
                On asks for approval before the action, even when the level
                allows it.
              </p>
              <p>
                Off uses the authority level and other rules: overrides, context
                rules and the approval asked after Pillow reads outside content
                still apply.
              </p>
              <p>
                A rule that says Always allow skips this approval for its action,
                but a matching Deny rule always wins over any Allow, whatever
                order they were added in.
              </p>
            </div>
          </section>
          <div className="brief-authority-save">
            <p role="status" aria-live="polite">
              {!controller.canWrite && "Read-only settings. "}
              {state.message}
            </p>
            <div>
              <BriefButton
                variant="text"
                disabled={state.phase === "saving" || state.reading}
                onClick={() => void controller.refresh(true)}
              >
                {state.phase === "dirty"
                  ? state.retryFields.length
                    ? "Discard retry"
                    : "Discard changes"
                  : "Reload settings"}
              </BriefButton>
              <BriefButton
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
            <p className="brief-authority-note">
              Your edits remain visible for comparison. No further save will run
              until current settings are reloaded.
            </p>
          )}
        </>
      ) : (
        <div className="brief-authority-empty" role="status">
          <p>
            {state.availability === "loading"
              ? "Loading authority settings…"
              : state.availability === "unsupported"
                ? "Authority settings are not supported by this connection."
                : state.availability === "unavailable"
                  ? "Authority settings are unavailable."
                  : "Could not load authority settings."}
          </p>
          {state.availability !== "loading" && (
            <BriefButton
              disabled={state.reading}
              onClick={() => void controller.refresh(true)}
            >
              Retry
            </BriefButton>
          )}
        </div>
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
