import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { isBriefCapabilityEnabled } from "../../../../src/brief/capabilities";
import type { BriefRoomModule, BriefShellPort } from "../contracts";
import { BriefButton, BriefSwitch } from "../components/controls";
import { PageState } from "../components/PageState";
import { AuthorityController } from "./controller";
import { ACTION_CATEGORIES, CATEGORY_LABELS } from "./model";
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
/** Three answers to one question. Each is a level the server already knows; `upTo` is the last level that means the same. */
export const FREEDOM = [
  { level: 3, upTo: 4, name: "Careful", what: "Reads, writes and sends messages. Bigger things are off or ask you first." },
  { level: 5, upTo: 6, name: "Balanced", what: "Also uses your browser and apps, and runs commands." },
  { level: 10, upTo: 10, name: "Full", what: "Does everything, including email, payments and deleting." },
] as const;
const FULL = FREEDOM[2];
/** The answer a saved level stands for, or null for one in between that was set elsewhere. */
export function freedomOf(level: number) {
  if (level === 9) return FULL;
  return level < 3 ? null : FREEDOM.find((choice) => level >= choice.level && level <= choice.upTo) ?? null;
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
  /** Desktop control for this computer. The host supplies the live row. */
  computer?: React.ReactNode;
  /** Pause or stop. The host supplies the live row. */
  pause?: React.ReactNode;
  /** Rules for single actions, behind the More row. The host supplies the live ones. */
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
      openActivity={() => shell.navigate({ room: "activity", selection: {} })}
    />
  );
}
/** The actions most people want a say in. The rest sit behind "More". */
const MAIN_ACTIONS = ACTION_CATEGORIES.filter((category) =>
  ["send_email", "send_message", "make_payment", "delete_data", "execute_command"].includes(category));
const OTHER_ACTIONS = ACTION_CATEGORIES.filter((category) => !MAIN_ACTIONS.includes(category));

function AuthorityBody({ controller, advanced, computer, pause, openActivity }: { controller: AuthorityController; advanced?: React.ReactNode; computer?: React.ReactNode; pause?: React.ReactNode; openActivity(): void }) {
  const room = useRef<HTMLElement>(null);
  const [more, setMore] = useState(false);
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
  // Only what truly locks the page greys it out. A save or a read in progress does not: that would take the focus away.
  const locked = !controller.canWrite || state.availability !== "ready" || state.saved?.emergency_state === "killed" ||
    state.phase === "unknown" || state.phase === "conflict";
  const disabled = locked;
  // A change made while another one is being saved waits for it, then is saved too.
  const waiting = useRef<(() => void)[]>([]);
  const flush = () => {
    if (!waiting.current.length) return;
    if (locked) { waiting.current = []; return; }
    if (!controller.editable()) return;
    const edits = waiting.current;
    waiting.current = [];
    for (const edit of edits) edit();
    void controller.save();
  };
  useEffect(flush);
  const change = (edit: () => void) => { waiting.current.push(edit); flush(); };
  const [confirmFull, setConfirmFull] = useState(false);
  const choose = (level: number) => {
    // Full covers payments and deleting, so it is never one click away.
    if (level === FULL.level) { setConfirmFull(true); return; }
    setConfirmFull(false);
    change(() => controller.setLevel(level));
  };
  const blocked = state.draft
    ? blockedWhenOff(state.draft.default_level, state.draft.governed_categories)
    : [];
  const uncertain = state.phase === "unknown" || state.phase === "conflict";
  // Every change is saved as it is made. The bar is only for one that did not get through.
  const idle = controller.canWrite && !state.retryFields.length && ["clean", "saving", "saved"].includes(state.phase) && state.availability === "ready";
  const choice = state.draft ? freedomOf(state.draft.default_level) : null;
  const otherOn = state.draft ? OTHER_ACTIONS.filter((category) => state.draft!.governed_categories.includes(category)).length : 0;
  const actionRow = (category: (typeof ACTION_CATEGORIES)[number]) => {
    const warning = blocked.find((row) => row.category === category);
    const needs = state.draft!.default_level < AUTHORITY_REQUIREMENTS[category]
      ? `Needs ${FREEDOM.find((option) => option.level >= AUTHORITY_REQUIREMENTS[category])!.name}.` : "";
    return (
      <li key={category}>
        <div className="brief-row">
          <span className="brief-row-copy">
            <span className="brief-row-title">{CATEGORY_LABELS[category]}</span>
            {needs && <span className="brief-row-sub">
              {needs}{warning && state.draft!.default_level >= ASK_FLOOR ? " Or switch this on to be asked." : ""}
            </span>}
          </span>
          <BriefSwitch
            label={CATEGORY_LABELS[category]}
            checked={state.draft!.governed_categories.includes(category)}
            disabled={disabled}
            onCheckedChange={(on) => change(() => controller.toggle(category, on))}
          />
        </div>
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
              {pause ? "Resume or reset under Control." : ""}
            </p>
          )}
          <section className="brief-group" aria-labelledby="authority-level-heading">
            <h2 className="brief-group-label" id="authority-level-heading">What Pillow may do by itself</h2>
            <div className="brief-authority-freedom" role="radiogroup" aria-labelledby="authority-level-heading">
              {FREEDOM.map((option) => <label key={option.name} data-chosen={choice === option || undefined}>
                <input type="radio" name="authority-freedom" checked={choice === option} disabled={disabled}
                  onChange={() => choose(option.level)} />
                <span className="brief-row-title">{option.name}</span>
                <span className="brief-row-sub">{option.what}</span>
              </label>)}
            </div>
            {confirmFull && !locked && <div className="brief-row brief-authority-ask" role="alertdialog" aria-label="Choose Full?">
              <p className="brief-row-copy">Pillow could then pay, delete and change settings without asking, except for what you switch on below.</p>
              <span className="brief-authority-confirm">
                <button type="button" className="brief-act" data-kind="plain" autoFocus onClick={() => setConfirmFull(false)}>Cancel</button>
                <button type="button" className="brief-act" data-kind="primary" onClick={() => { setConfirmFull(false); change(() => controller.setLevel(FULL.level)); }}>Choose Full</button>
              </span>
            </div>}
            {!choice && <p className="brief-page-note">Level {state.draft.default_level} was set somewhere else and matches none of these. Choose one to replace it.</p>}
          </section>
          <section className="brief-group" aria-labelledby="authority-governed-heading">
            <h2 className="brief-group-label" id="authority-governed-heading">Always ask me before</h2>
            <ul className="brief-list brief-authority-actions">{MAIN_ACTIONS.map(actionRow)}</ul>
          </section>
          {(computer || pause) && <section className="brief-group" aria-labelledby="authority-control-heading">
            <h2 className="brief-group-label" id="authority-control-heading">Control</h2>
            <div className="brief-list">{computer}{pause}</div>
          </section>}
          <section className="brief-group" aria-label="More">
            <div className="brief-list">
              <div><button type="button" className="brief-row" onClick={openActivity}>
                <span className="brief-row-copy">
                  <span className="brief-row-title">Activity</span>
                  <span className="brief-row-sub">What Pillow did, and what was allowed or refused.</span>
                </span>
                <ChevronRight aria-hidden="true" />
              </button></div>
              <div><button type="button" className="brief-row" data-fold aria-expanded={more} onClick={() => setMore((open) => !open)}>
                <span className="brief-row-copy">
                  <span className="brief-row-title">More</span>
                  <span className="brief-row-sub">{otherOn ? `Other actions, ${otherOn} set to ask first, and your own rules.` : "Other actions and your own rules."}</span>
                </span>
                <ChevronDown aria-hidden="true" />
              </button></div>
            </div>
          </section>
          {more && <section className="brief-group" aria-labelledby="authority-other-heading">
            <h2 className="brief-group-label" id="authority-other-heading">Also ask me before</h2>
            <ul className="brief-list brief-authority-actions">{OTHER_ACTIONS.map(actionRow)}</ul>
          </section>}
          {more && advanced}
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
