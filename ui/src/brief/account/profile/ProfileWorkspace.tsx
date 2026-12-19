import React, {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { UserRound } from "lucide-react";
import { isBriefCapabilityEnabled } from "../../../../../src/brief/capabilities";
import type { BriefRoomModule, BriefShellPort } from "../../contracts";
import {
  BriefButton,
  BriefInput,
  BriefTextarea,
} from "../../components/controls";
import { PageState } from "../../components/PageState";
import { ProfileController } from "./controller";
import { PROFILE_FIELDS } from "./model";
import { hasProfileNavigationGuard } from "./navigation";
import "../account.css";
import "./profile.css";

export interface ProfileBinding {
  controller: ProfileController;
  source: "fixture" | "live";
  scopeId: string;
  capabilities?: unknown;
}
export function profileAvailable(
  shell: BriefShellPort,
  binding?: ProfileBinding,
) {
  return (
    !!binding &&
    binding.source === binding.controller.source &&
    binding.scopeId === binding.controller.scopeId &&
    hasProfileNavigationGuard(shell, binding.controller) &&
    (shell.mode === "preview"
      ? binding.source === "fixture"
      : binding.source === "live" &&
        isBriefCapabilityEnabled(binding.capabilities, "profileSettings"))
  );
}
export function ProfileWorkspace({
  shell,
  binding,
  setup,
}: {
  shell: BriefShellPort;
  binding?: ProfileBinding;
  /** The tutorial replay, shown last. The host supplies the live group. */
  setup?: React.ReactNode;
}) {
  const allowed = profileAvailable(shell, binding),
    previous = useRef<ProfileController | undefined>(undefined);
  useLayoutEffect(() => {
    if (previous.current !== binding?.controller)
      previous.current?.setAccess(false);
    previous.current = binding?.controller;
    binding?.controller.setAccess(allowed);
  }, [allowed, binding?.controller]);
  if (!allowed || !binding)
    return (
      <section className="brief-page brief-account brief-profile">
        <header className="brief-page-head">
          <h1>Profile</h1>
        </header>
        <PageState title="Profile is unavailable here." />
      </section>
    );
  return (
    <ProfileBody
      key={`${binding.source}:${binding.scopeId}`}
      controller={binding.controller}
      setup={setup}
    />
  );
}
const FIELD_ERROR = "Use 4,000 characters or fewer.";
const RESERVE_STATUS =
  "Profile changed elsewhere. Cancel edits to load the current values.";
function ProfileBody({ controller, setup }: { controller: ProfileController; setup?: React.ReactNode }) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.snapshot,
    controller.snapshot,
  );
  const dialog = useRef<HTMLDialogElement>(null),
    returnFocus = useRef<HTMLElement | null>(null),
    id = useId();
  useEffect(() => {
    void controller.refresh(); // A return through the account menu reads canonical data.
    const refresh = () => {
      if (document.visibilityState !== "hidden") void controller.refresh();
    };
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (controller.hasEdits()) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    const timer = setInterval(refresh, 5000);
    window.addEventListener("focus", refresh);
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [controller]);
  useLayoutEffect(() => {
    if (state.prompt && dialog.current && !dialog.current.open) {
      returnFocus.current = document.activeElement as HTMLElement;
      dialog.current.showModal();
    } else if (!state.prompt && dialog.current?.open) {
      dialog.current.close();
      if (returnFocus.current?.isConnected)
        returnFocus.current.focus({ preventScroll: true });
    }
  }, [state.prompt]);
  const field = (item: (typeof PROFILE_FIELDS)[number]) => {
    const value = item.questionId ? controller.value(item.questionId) : "";
    const shared = {
      label: item.label,
      value,
      disabled: !item.questionId || !controller.canWrite || state.discarding,
      readOnly: !controller.editable(),
      onChange: (
        e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
      ) => {
        if (item.questionId) controller.edit(item.questionId, e.target.value);
      },
      hint: item.questionId
        ? undefined
        : "Managed by your sign-in provider. Not available here.",
      error: value.length > 4000 ? FIELD_ERROR : undefined,
      reserveMessage: item.questionId ? FIELD_ERROR : undefined,
      autoComplete: "off",
    };
    // All canonical answers may contain legacy line breaks. Keep the element
    // type stable while editing or polling, with compact fields still at 44px.
    return item.questionId ? (
      <BriefTextarea
        key={item.id}
        {...shared}
        rows={item.multiline ? 3 : 1}
        className={
          item.multiline
            ? "brief-profile-multiline"
            : "brief-profile-singleline"
        }
      />
    ) : (
      <BriefInput key={item.id} {...shared} />
    );
  };
  const invalid = Object.values(state.draft).some((v) => v!.length > 4000);
  // The bar is for edits waiting to be saved. With nothing to save or report it stays out of the way.
  const idle = state.phase === "clean" && !controller.hasEdits() && controller.canWrite && (!state.message || state.message === "Current profile loaded.") && !state.discarding;
  return (
    <section
      className="brief-page brief-account brief-profile"
      data-save-bar
      aria-busy={state.availability === "loading"}
    >
      <header className="brief-page-head">
        <h1>Profile</h1>
      </header>
      {state.base ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void controller.save();
          }}
        >
          {!!state.base.interviewFacts?.length && <section className="brief-group" aria-labelledby={`${id}-interview`}>
            <h2 className="brief-group-label" id={`${id}-interview`}>From your interview</h2>
            <dl className="brief-list brief-profile-interview">
              {state.base.interviewFacts.map((fact, index) => <div className="brief-row" key={`${fact.theme}:${index}`}>
                <dt>{fact.theme}</dt><dd>{fact.summary}</dd>
              </div>)}
            </dl>
            <p className="brief-page-note brief-profile-interview-help">Saved during onboarding. You can correct or forget these details in Memory.</p>
          </section>}
          <section className="brief-group" aria-labelledby={`${id}-about`}>
            <h2 className="brief-group-label" id={`${id}-about`}>About you</h2>
            <div className="brief-list brief-profile-fields">
              {PROFILE_FIELDS.slice(0, 4).filter((item) => item.questionId).map(field)}
            </div>
          </section>
          <section className="brief-group" aria-labelledby={`${id}-context`}>
            <h2 className="brief-group-label" id={`${id}-context`}>Your context</h2>
            <div className="brief-list brief-profile-context">
              {PROFILE_FIELDS.slice(4).map(field)}
            </div>
          </section>
          {setup}
          <div className="brief-save-bar brief-profile-save" hidden={idle}>
            <div className="brief-profile-feedback">
              <span aria-hidden="true">
                Read-only profile. {RESERVE_STATUS}
              </span>
              <p role="status" aria-live="polite">
                {!controller.canWrite && "Read-only profile. "}
                {state.message}
              </p>
            </div>
            <div className="brief-profile-actions">
              <button type="button" className="brief-act" data-kind="plain"
                disabled={state.phase === "saving" || state.reading}
                onClick={() => controller.cancel()}
              >
                {controller.hasEdits() ? "Cancel" : "Reload profile"}
              </button>
              <BriefButton className="brief-act" data-kind="primary"
                type="submit"
                variant="primary"
                disabled={
                  !controller.canWrite ||
                  state.availability !== "ready" ||
                  invalid ||
                  state.discarding ||
                  !["dirty", "error", "unknown", "saving"].includes(state.phase)
                }
                state={
                  state.phase === "saving"
                    ? "pending"
                    : state.phase === "saved"
                      ? "success"
                      : state.phase === "error" || state.phase === "unknown"
                        ? "error"
                        : "idle"
                }
                stateLabels={{
                  pending: "Saving…",
                  success: "Saved",
                  error: "Retry save",
                }}
              >
                Save changes
              </BriefButton>
            </div>
          </div>
          {state.availability === "stale" && (
            <button type="button" className="brief-act" data-kind="plain"
              disabled={state.reading}
              onClick={() => void controller.refresh()}
            >
              Refresh profile
            </button>
          )}
        </form>
      ) : (
        <PageState
          kind={state.availability === "loading" ? "loading" : state.availability === "unsupported" || state.availability === "unavailable" ? "empty" : "error"}
          icon={<UserRound aria-hidden="true" />}
          title={
            state.availability === "loading"
              ? "Loading profile…"
              : state.availability === "unsupported"
                ? "This connection does not support Profile yet."
                : state.availability === "unavailable"
                  ? "Profile is unavailable."
                  : "Could not load your profile."
          }
          action={
            state.availability !== "loading" ? (
              <button type="button" className="brief-act"
                disabled={state.reading}
                onClick={() => void controller.refresh()}
              >
                Retry
              </button>
            ) : undefined
          }
        />
      )}
      <dialog
        ref={dialog}
        className="brief-account-dialog"
        aria-labelledby={`${id}-confirm`}
        onCancel={(e) => {
          e.preventDefault();
          void controller.resolvePrompt(false);
        }}
      >
        <h2 id={`${id}-confirm`}>Discard unsaved changes?</h2>
        <p>
          Your edits have not been confirmed.{" "}
          {state.phase === "unknown"
            ? "A previous save may already have applied. "
            : ""}
          {state.prompt === "leave"
            ? "Leaving discards only your local edits."
            : "Current saved values will replace this draft after a successful reload."}
        </p>
        <div>
          <button type="button" className="brief-act"
            autoFocus
            onClick={() => void controller.resolvePrompt(false)}
          >
            Keep editing
          </button>
          <button type="button" className="brief-act" data-kind="primary"
            onClick={() => void controller.resolvePrompt(true)}
          >
            {state.prompt === "leave"
              ? "Leave without saving"
              : "Discard edits"}
          </button>
        </div>
      </dialog>
    </section>
  );
}
export function profileRegistration(
  useBinding: (shell: BriefShellPort) => ProfileBinding | undefined,
): BriefRoomModule {
  return {
    id: "profile",
    title: "Profile",
    legacyRoom: "settings",
    Body: ({ shell }) => (
      <ProfileWorkspace shell={shell} binding={useBinding(shell)} />
    ),
  };
}
