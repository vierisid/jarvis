import React, {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import {
  ChevronRight,
  Mic,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  type LucideIcon,
} from "lucide-react";
import { isBriefCapabilityEnabled } from "../../../../../src/brief/capabilities";
import type { BriefRoomModule, BriefShellPort } from "../../contracts";
import { BriefButton, BriefSelect } from "../../components/controls";
import { RunHistoryRetention } from "./RunHistoryRetention";
import { SettingsController, type SettingsState } from "./controller";
import type { SettingsDestination } from "./model";
import "../account.css";
import "./settings.css";
export interface SettingsBinding {
  controller: SettingsController;
  scopeId: string;
  source: "live" | "fixture";
  capabilities?: unknown;
}
export function settingsAvailable(
  shell: BriefShellPort,
  binding?: SettingsBinding,
) {
  return (
    !!binding &&
    binding.scopeId === binding.controller.scopeId &&
    binding.source === binding.controller.source &&
    (shell.mode === "preview"
      ? binding.source === "fixture"
      : binding.source === "live" &&
        isBriefCapabilityEnabled(binding.capabilities, "profileSettings") &&
        isBriefCapabilityEnabled(
          binding.capabilities,
          "navigationCompatibility",
        ) &&
        binding.controller.destinations.authority &&
        binding.controller.destinations.connections &&
        binding.controller.destinations["voice-settings"] &&
        binding.controller.destinations["advanced-settings"])
  );
}
export function SettingsWorkspace({
  shell,
  binding,
  showSpokenVoice = false,
}: {
  shell: BriefShellPort;
  binding?: SettingsBinding;
  /**
   * The realtime voice row and the spoken voice choice. Hidden since the
   * notch replaced the spoken voice: nothing speaks, so choosing a voice did
   * nothing (owner, 10 Dec 2026). The code behind them stays.
   */
  showSpokenVoice?: boolean;
}) {
  const allowed = settingsAvailable(shell, binding),
    previous = useRef<SettingsController | undefined>(undefined);
  useLayoutEffect(() => {
    if (previous.current !== binding?.controller)
      previous.current?.setAccess(false);
    previous.current = binding?.controller;
    binding?.controller.setAccess(allowed);
  }, [allowed, binding?.controller]);
  if (!allowed || !binding)
    return (
      <section className="brief-page brief-account brief-settings">
        <header className="brief-page-head">
          <h1>General</h1>
        </header>
        <p role="status" className="brief-page-empty">
          Settings are unavailable here.
        </p>
      </section>
    );
  return (
    <SettingsBody
      key={`${binding.source}:${binding.scopeId}`}
      controller={binding.controller}
      showSpokenVoice={showSpokenVoice}
    />
  );
}
function aiRow(ai: SettingsState["ai"], hosted: boolean) {
  if (ai === null) return { title: "AI provider", text: "Loading…", warn: false, action: "" };
  if (ai === "error")
    return {
      title: "AI provider",
      text: "Could not read your AI provider.",
      warn: false,
      action: hosted ? "" : "Change AI provider",
    };
  if (ai.state === "managed")
    return {
      title: "Pillow AI",
      text: ai.model
        ? `Included with your plan. Model: ${ai.model}.`
        : "Included with your plan. Nothing to set up.",
      warn: false,
      action: "",
    };
  if (ai.state === "missing")
    return {
      title: ai.provider ?? "No AI provider",
      text: "Pillow can't reach your AI provider. Update your key.",
      warn: true,
      action: "Change AI provider",
    };
  return {
    title: ai.provider,
    text: `Model: ${ai.model}`,
    warn: false,
    action: "Change AI provider",
  };
}
function SettingsBody({
  controller,
  showSpokenVoice,
}: {
  controller: SettingsController;
  showSpokenVoice: boolean;
}) {
  const state = useSyncExternalStore(
      controller.subscribe,
      controller.snapshot,
      controller.snapshot,
    ),
    id = useId();
  const dialog = useRef<HTMLDialogElement>(null),
    returnFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    void controller.refresh();
    const refresh = () => {
      if (document.visibilityState !== "hidden") void controller.refresh();
    };
    const timer = setInterval(refresh, 5000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [controller]);
  const confirming = state.replay === "confirm";
  useLayoutEffect(() => {
    if (confirming && dialog.current && !dialog.current.open) {
      returnFocus.current = document.activeElement as HTMLElement;
      dialog.current.showModal();
    } else if (!confirming && dialog.current?.open) {
      dialog.current.close();
      if (returnFocus.current?.isConnected)
        returnFocus.current.focus({ preventScroll: true });
    }
  }, [confirming]);
  const data = state.base,
    voice = data?.voice,
    value = controller.value(),
    pending = state.phase === "saving";
  const retry = ["unknown", "error"].includes(state.phase);
  // The page reads its own settings every few seconds. A button to do it appears only when something stopped it.
  const settled = state.availability === "ready" && state.draft === null && !state.message && !state.actionMessage && !retry && !pending;
  const quiet = settled && controller.canWrite && !showSpokenVoice;
  const ai = aiRow(state.ai, data?.setup.deployment === "hosted");
  const link = (
    destination: SettingsDestination,
    label: string,
    description: string,
    Icon: LucideIcon,
  ) => (
    <button
      type="button"
      className="brief-row brief-settings-destination"
      disabled={
        !controller.destinations[destination] || state.replay === "pending"
      }
      onClick={() => void controller.navigate(destination)}
    >
      <Icon aria-hidden="true" />
      <span className="brief-row-copy">
        <strong className="brief-row-title">{label}</strong>
        <small className="brief-row-sub">
          {description}
          {!controller.destinations[destination] && " · Unavailable here"}
        </small>
      </span>
      <ChevronRight aria-hidden="true" />
    </button>
  );
  return (
    <section
      className="brief-page brief-account brief-settings"
      aria-busy={state.availability === "loading"}
    >
      <header className="brief-page-head">
        <h1>General</h1>
      </header>
      <section className="brief-group" aria-labelledby={`${id}-ai`}>
        <h2 className="brief-group-label" id={`${id}-ai`}>AI provider</h2>
        <div className="brief-list"><div className="brief-row">
          <Sparkles aria-hidden="true" />
          <div className="brief-row-copy">
            <h3 className="brief-row-title">{ai.title}</h3>
            <p className="brief-row-sub" id={`${id}-ai-status`} role={ai.warn ? "alert" : undefined}>
              {ai.text}
            </p>
          </div>
          {ai.action && (
            <BriefButton
              className="brief-act"
              variant="text"
              disabled={!controller.destinations.credentials}
              aria-describedby={`${id}-ai-status`}
              onClick={() => void controller.navigate("credentials")}
            >
              {ai.action}
            </BriefButton>
          )}
        </div></div>
      </section>
      <section className="brief-group" aria-labelledby={`${id}-conversation`} data-bare={showSpokenVoice ? undefined : true} data-quiet={quiet || undefined}>
        <h2 className="brief-group-label" id={`${id}-conversation`}>Conversation</h2>
        <div className="brief-list">
        {showSpokenVoice && (
        <div className="brief-row">
          <Mic aria-hidden="true" />
          <div className="brief-row-copy">
            <h3 className="brief-row-title">Natural realtime voice</h3>
            <p className="brief-row-sub">Live conversation voice is managed separately.</p>
          </div>
          <BriefButton
              className="brief-act"
            variant="text"
            disabled={!controller.destinations["voice-settings"]}
            onClick={() => void controller.navigate("voice-settings")}
          >
            Open voice settings
          </BriefButton>
        </div>
        )}
        {showSpokenVoice && (
        <div className="brief-row brief-settings-voice">
          <Volume2 aria-hidden="true" />
          <div className="brief-row-copy">
            <h3 className="brief-row-title">Voice</h3>
            <p className="brief-row-sub">
              {voice?.state === "editable"
                ? voice.enabled
                  ? "Voice for spoken responses."
                  : "Voice for spoken responses. Spoken responses are currently off."
                : voice?.reason === "settings_unreadable"
                  ? "Voice settings could not be read."
                  : "Voice selection is unavailable here."}
            </p>
          </div>
          <BriefSelect
            label="Voice"
            value={value}
            disabled={!controller.editable()}
            onChange={(e) => void controller.selectVoice(e.target.value)}
            aria-describedby={`${id}-voice-status`}
          >
            {!voice?.choices.some((c) => c.id === value) && (
              <option value={value}>
                {value
                  ? "Current voice unavailable"
                  : state.availability === "loading"
                    ? "Loading…"
                    : "Unavailable"}
              </option>
            )}
            {voice?.choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </BriefSelect>
        </div>
        )}
        <div className="brief-row brief-settings-feedback">
          <p id={`${id}-voice-status`} role="status" aria-live="polite">
            {state.availability === "loading"
              ? "Loading settings…"
              : ["unsupported", "unavailable"].includes(state.availability)
                ? "Settings are unavailable from this connection."
                : state.message ||
                  (!controller.canWrite ? "Read-only settings." : "")}
          </p>
          <div>
            {!settled && <BriefButton
              className="brief-act" data-kind="plain"
              variant="text"
              disabled={pending || state.reading}
              onClick={() => void controller.refresh(state.draft !== null)}
            >
              {state.draft !== null
                ? "Discard change and reload"
                : "Refresh settings"}
            </BriefButton>}
            <BriefButton
              variant="primary"
              className={
                !retry && !pending
                  ? "brief-act brief-settings-retry-hidden"
                  : "brief-act"
              }
              data-kind="primary"
              aria-hidden={!retry && !pending}
              tabIndex={!retry && !pending ? -1 : undefined}
              disabled={!controller.editable() || !retry}
              state={pending ? "pending" : "idle"}
              onClick={() => void controller.save()}
            >
              Retry save
            </BriefButton>
          </div>
        </div>
        </div>
      </section>
      <section className="brief-group" aria-labelledby={`${id}-workspace`}>
        <h2 className="brief-group-label" id={`${id}-workspace`}>Workspace</h2>
        <div className="brief-list">
        {link(
          "advanced-settings",
          "Advanced settings",
          data?.setup.deployment === "hosted"
            ? "Provider setup is managed by your hosted service."
            : data?.setup.deployment === "self_hosted"
              ? "Local setup and support"
              : "Setup and support",
          SlidersHorizontal,
        )}
        <div className="brief-row">
          <RotateCcw aria-hidden="true" />
          <div className="brief-row-copy">
            <h3 className="brief-row-title">Replay the tutorial</h3>
            <p className="brief-row-sub">Your profile and provider setup stay unchanged.</p>
          </div>
          <BriefButton
              className="brief-act"
            disabled={
              !controller.canWrite ||
              !controller.canReplayTutorial ||
              !data?.replay.includes("tutorial") ||
              state.availability !== "ready" ||
              state.draft !== null ||
              ["pending", "unknown", "replayed"].includes(state.replay)
            }
            state={state.replay === "pending" ? "pending" : "idle"}
            onClick={() => controller.requestReplay()}
          >
            Replay
          </BriefButton>
        </div>
        </div>
        <p
          role="status"
          aria-live="polite"
          className="brief-page-note brief-settings-action-status"
        >
          {state.actionMessage ||
            (!controller.canReplayTutorial
              ? "Tutorial replay is unavailable here."
              : "")}
        </p>
      </section>
      {controller.source === "live" && <RunHistoryRetention />}
      <dialog
        ref={dialog}
        className="brief-account-dialog"
        aria-labelledby={`${id}-replay-title`}
        onCancel={(e) => {
          e.preventDefault();
          void controller.confirmReplay(false);
        }}
      >
        <h2 id={`${id}-replay-title`}>Replay the tutorial?</h2>
        <p>
          The page will reload to the tutorial. Your profile and provider setup
          stay unchanged.
        </p>
        <div>
          <BriefButton
              className="brief-act" data-kind="plain"
            autoFocus
            variant="text"
            onClick={() => void controller.confirmReplay(false)}
          >
            Keep settings
          </BriefButton>
          <BriefButton
              className="brief-act" data-kind="primary"
            variant="primary"
            onClick={() => void controller.confirmReplay(true)}
          >
            Replay tutorial
          </BriefButton>
        </div>
      </dialog>
    </section>
  );
}
export function settingsRegistration(
  binding?: SettingsBinding,
): BriefRoomModule {
  return {
    id: "settings",
    title: "Settings",
    legacyRoom: "settings",
    Body: ({ shell }) => <SettingsWorkspace shell={shell} binding={binding} />,
  };
}
