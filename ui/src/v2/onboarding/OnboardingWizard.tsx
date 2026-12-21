import { CHAT_MODEL_SUGGESTIONS } from "../../../../src/llm/model-catalog";
import { ClickUpConnection } from "../integrations/ClickUpConnection";
import { MailchimpConnection } from "../integrations/MailchimpConnection";
import { AsanaConnection } from "../integrations/AsanaConnection";
import { ZoomConnection } from "../integrations/ZoomConnection";
import { GitLabConnection } from "../integrations/GitLabConnection";
import { PipedriveConnection } from "../integrations/PipedriveConnection";
import { HelpScoutConnection } from "../integrations/HelpScoutConnection";
import { MondayConnection } from "../integrations/MondayConnection";
import { TodoistConnection } from "../integrations/TodoistConnection";
import { FigmaConnection } from "../integrations/FigmaConnection";
import { WebflowConnection } from "../integrations/WebflowConnection";
import { GitHubConnection } from "../integrations/GitHubConnection";
import { DropboxConnection } from "../integrations/DropboxConnection";
import { TrelloConnection } from "../integrations/TrelloConnection";
import { LinearConnection } from "../integrations/LinearConnection";
import { WrikeConnection } from "../integrations/WrikeConnection";
import { TypeformConnection } from "../integrations/TypeformConnection";
import { AirtableConnection } from "../integrations/AirtableConnection";
import { SlackConnection } from "../integrations/SlackConnection";
import { IntercomConnection } from "../integrations/IntercomConnection";
import { CalendlyConnection } from "../integrations/CalendlyConnection";
import { NotionConnection } from "../integrations/NotionConnection";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { openExternal, openedOrHandedOff } from "./external-open";
import { useInterviewSession } from "./useInterviewSession";
import { BriefWorkflowActivation } from "../../brief/onboarding/WorkflowActivation";
import type { OnboardingDraft } from "../../brief/onboarding/draft";
import { BRIEF_TOUR, ONBOARDING_TARGETS, TUTORIAL_STEPS, tutorialIndex, tutorialStepId } from "../../brief/onboarding/targets";
import { WorkflowActivation } from "./WorkflowActivation";
import type { OnboardingStatus } from "./useOnboardingStatus";
import "./OnboardingWizard.css";
import {
  NVIDIA_FALLBACK_MODELS, modelForOnboardingTest, onboardingDefaultModelRef, selectLiveNvidiaModel,
} from "./llm-setup";
import { localSTTSetup, type LocalSTTServerType } from "./stt-setup";
import { modKey } from "../ui/platform";
import { ProviderSetupGuideButton } from "../ui/ProviderSetupGuide";
import { useSystemPermissions } from "./useSystemPermissions";
import {
  allSettled, autoRequestable, displayRows, needsRestartNote, outstandingRequired, PERM_COPY, unavailableCopy,
} from "./permission-rows";
import { PillowSymbol, PillowWord, type PillowFace } from "../../components/brand/Pillow";

/* ═══════════════════ Onboarding · the nine-screen first-run flow ═══════════
   Faithful to the design (usejarvis-onboarding.html): Welcome · Permissions
   · The brain · Hearing · Speaking · Connect · The interview · The tour · All
   set. The ported steps (brain / hearing / speaking / interview) keep the real
   daemon wiring; the new steps (welcome / permissions / connect / tour / all
   set) are built to the design. The Pebble is the only thing alive. */

type StepKey =
  | "welcome" | "perms" | "brain" | "hear" | "speak" | "connect" | "interview" | "tour" | "allset";

export const STEPS: ReadonlyArray<[StepKey, string]> = [
  ["welcome", "Welcome"], ["perms", "Permissions"], ["brain", "The brain"],
  ["hear", "Hearing"], ["speak", "Speaking"], ["connect", "Connect"],
  ["interview", "The interview"], ["tour", "The tour"], ["allset", "All set"],
];

/** Steps the platform answers on a hosted install — hidden there, and the
 * setup POST omits their config entirely (the daemon enforces that too). */
export const HOSTED_PROVISIONED: ReadonlySet<StepKey> = new Set<StepKey>(["brain", "hear", "speak"]);

/** The step list an install actually walks. Exported for tests: the
 * hosted/self-hosted split is the whole point of this screen set. */
export function stepsFor(hosted: boolean, setupOnly = false): ReadonlyArray<[StepKey, string]> {
  const steps = hosted ? STEPS.filter(([k]) => !HOSTED_PROVISIONED.has(k)) : STEPS;
  return setupOnly ? steps.filter(([k]) => ['perms', 'brain', 'hear', 'speak'].includes(k)) : steps;
}

export type HostedProbe = "unknown" | "hosted" | "self";

/** True when a screen must show the probe-resolving gate instead of its
 * content: the provisioned screens are exactly the ones whose answers the
 * server guard drops on hosted installs, so they never render while the
 * probe is unresolved — a slow/erroring probe used to read as self-hosted
 * and walk a hosted user into typing credentials that were then silently
 * discarded (review pr7#4 / pr3#10). */
export function stepGatedOnProbe(probe: HostedProbe, key: StepKey): boolean {
  return probe === "unknown" && HOSTED_PROVISIONED.has(key);
}

/** The key to render when the stored step key is momentarily absent from the
 * current list (the probe resolved under a hidden screen): Permissions — the
 * same target the repair effect commits — never the terminal screen (which
 * mounted "All set" mid-flow) and never index 0 (which flashed Welcome). */
export function resolveStepKey(
  steps: ReadonlyArray<[StepKey, string]>,
  stepKey: StepKey,
): StepKey {
  return steps.some(([k]) => k === stepKey) ? stepKey : "perms";
}

/** Steps that show the progress bar (everything between Welcome and the
 * interview). Key-based: an index range breaks the moment the list shrinks. */
const PROGRESS_STEPS: ReadonlySet<StepKey> = new Set<StepKey>([
  "perms", "brain", "hear", "speak", "connect",
]);

/* — inline SVG glyphs (design I{}) — */
const SVG: Record<string, string> = {
  access: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 3l4.5 13 2-5.5 5.5-2z"/></svg>',
  screen: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 10s3-5.5 8-5.5 8 5.5 8 5.5-3 5.5-8 5.5-8-5.5-8-5.5z"/><circle cx="10" cy="10" r="2.4"/></svg>',
  auto: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="5.5" height="5.5" rx="1.2"/><rect x="11.5" y="3" width="5.5" height="5.5" rx="1.2"/><rect x="3" y="11.5" width="5.5" height="5.5" rx="1.2"/><rect x="11.5" y="11.5" width="5.5" height="5.5" rx="1.2"/></svg>',
  files: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M3 6a1 1 0 0 1 1-1h3.6l1.6 2H16a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/></svg>',
  mic: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><rect x="7" y="2.5" width="6" height="9.5" rx="3"/><path d="M4.5 9.5a5.5 5.5 0 0 0 11 0"/><path d="M10 15v2.5"/></svg>',
  micoff: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><rect x="7" y="2.5" width="6" height="9.5" rx="3"/><path d="M4.5 9.5a5.5 5.5 0 0 0 11 0"/><path d="M10 15v2.5"/><path d="M3 3l14 14"/></svg>',
  vol: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M4 8h3l4-3v10l-4-3H4z"/><path d="M14 7a4 4 0 0 1 0 6"/></svg>',
  voloff: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l4-3v10l-4-3H4z"/><path d="M13.5 8l4 4M17.5 8l-4 4"/></svg>',
  calendar: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="4.5" width="14" height="12.5" rx="2"/><path d="M3 8.5h14M7 3v3M13 3v3"/></svg>',
  send: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M17 3L8.5 11.5M17 3l-5.5 14-3-6-6-3z"/></svg>',
  bell: '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 8a4.5 4.5 0 0 1 9 0c0 3 1 4.5 1.5 5.2H4c.5-.7 1.5-2.2 1.5-5.2z"/><path d="M8.2 16a2 2 0 0 0 3.6 0"/></svg>',
  check: '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13 4.5 6.5 11.5 3 8"/></svg>',
};
const Glyph = ({ k }: { k: string }) => <span dangerouslySetInnerHTML={{ __html: SVG[k] ?? "" }} />;

/* — providers (backend kind ids); model lists per the design — */
type Provider = {
  id: string; name: string; abbr: string; kind: string; reco?: boolean; paidOnly?: boolean;
  noConfig?: boolean; needsKey?: boolean; keyOptional?: boolean; needsBaseUrl?: boolean; optionalBaseUrl?: boolean; freeModel?: boolean;
  keyLabel?: string; urlLabel?: string; urlPh?: string; models?: string[]; hint?: string;
};
const OMNIROUTE_DEFAULT_URL = "http://localhost:20128/v1";
const PROVIDERS: Provider[] = [
  // Hosted brain. `paidOnly: true` is the self-hosted default; the wizard flips
  // it off when GET /api/config/llm reports hosted_llm (see provList below).
  { id: "jarvis", name: "Pillow AI", abbr: "PA", kind: "included", paidOnly: true, noConfig: true },
  { id: "anthropic", name: "Anthropic", abbr: "A", kind: "API key", needsKey: true, optionalBaseUrl: true, keyLabel: "API key", urlLabel: "Custom endpoint URL", urlPh: "https://gateway.example.com", models: CHAT_MODEL_SUGGESTIONS.anthropic, hint: "Enable the custom endpoint option to use ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN-style authentication." },
  { id: "openai", name: "OpenAI", abbr: "O", kind: "API key", needsKey: true, models: CHAT_MODEL_SUGGESTIONS.openai },
  { id: "groq", name: "Groq", abbr: "G", kind: "API key", needsKey: true, models: CHAT_MODEL_SUGGESTIONS.groq, hint: "Loads the current model catalog from Groq so decommissioned models are never suggested." },
  { id: "gemini", name: "Gemini", abbr: "Ge", kind: "API key", needsKey: true, models: CHAT_MODEL_SUGGESTIONS.gemini },
  { id: "ollama", name: "Ollama", abbr: "Ol", kind: "local", needsBaseUrl: true, urlLabel: "Ollama base URL", urlPh: "http://localhost:11434", models: CHAT_MODEL_SUGGESTIONS.ollama },
  { id: "openrouter", name: "OpenRouter", abbr: "OR", kind: "API key", needsKey: true, models: CHAT_MODEL_SUGGESTIONS.openrouter },
  { id: "nvidia", name: "NVIDIA NIM", abbr: "N", kind: "API key", needsKey: true, models: [...NVIDIA_FALLBACK_MODELS], hint: "The catalog includes chat, embedding and vision models. Test connection confirms the selected model supports chat." },
  { id: "openai_compatible", name: "OpenAI-compatible", abbr: "C", kind: "self-hosted", needsKey: true, keyOptional: true, needsBaseUrl: true, freeModel: true, urlLabel: "Base URL", urlPh: "http://localhost:8080/v1", hint: "Any server that speaks /v1/chat/completions: llama.cpp, vLLM, LM Studio, TGI. Include the /v1 suffix." },
  { id: "litellm", name: "LiteLLM", abbr: "L", kind: "proxy", needsKey: true, keyOptional: true, needsBaseUrl: true, freeModel: true, urlLabel: "LiteLLM proxy URL", urlPh: "http://localhost:4000/v1", hint: "The model below must match an alias defined on your proxy." },
  { id: "omniroute", name: "OmniRoute", abbr: "Om", kind: "gateway", needsKey: true, keyOptional: true, needsBaseUrl: true, urlLabel: "OmniRoute API URL", urlPh: "http://localhost:20128/v1", models: ["auto"], hint: "Loads every route and combo from your OmniRoute instance. Tool calls and streaming are supported through its OpenAI-compatible API." },
];

const EDGE_VOICES = [
  { label: "Aria · US Female", id: "en-US-AriaNeural" },
  { label: "Guy · US Male", id: "en-US-GuyNeural" },
  { label: "Sonia · UK Female", id: "en-GB-SoniaNeural" },
  { label: "Natasha · AU Female", id: "en-AU-NatashaNeural" },
  { label: "Jenny · US Female", id: "en-US-JennyNeural" },
  { label: "Davis · US Male", id: "en-US-DavisNeural" },
];

// ElevenLabs premade voice ids — stable, no /voices call needed (so a key
// that can synthesize but lacks the voices_read scope still works).
const ELEVEN_PREMADE = [
  { voice_id: "21m00Tcm4TlvDq8ikWAM", name: "Rachel · calm" },
  { voice_id: "AZnzlk1XvdvUeBnXmlld", name: "Domi · strong" },
  { voice_id: "EXAVITQu4vr4xnSDxMaL", name: "Bella · soft" },
  { voice_id: "ErXwobaYiN019PkySvjV", name: "Antoni · warm" },
  { voice_id: "MF3mGyEYCl7XYWbV9V6O", name: "Elli · emotional" },
  { voice_id: "TxGEqnHWrfWFTfGW9XjX", name: "Josh · deep" },
];


/**
 * The System Settings deep links used to live here, and the rows opened them
 * with window.open. That could never work: a panel routes window.open to the
 * sidecar host, which allowlists http(s) (isExternallyOpenable in
 * sidecar/panels_extnav.go), so the custom scheme was dropped with a log line
 * and no window appeared; an ordinary browser blocks the scheme too. The pane
 * is opened by the sidecar process now, over POST /api/system/permissions/
 * request, which is the only place an `open` can actually run.
 */

// Play MP3 bytes returned by /api/tts/preview in the dashboard itself.
async function playPreviewAudio(res: Response): Promise<void> {
  const buf = await res.arrayBuffer();
  const url = URL.createObjectURL(new Blob([buf], { type: "audio/mpeg" }));
  const a = new Audio(url);
  a.onended = () => URL.revokeObjectURL(url);
  a.onerror = () => URL.revokeObjectURL(url);
  try { await a.play(); } catch (error) { URL.revokeObjectURL(url); throw error; }
}

const TOUR = [
  { title: "Give the repetition a workflow", sm: "Turn repeated work into steps you can inspect and steer. Use programmatic steps for known operations, and AI where judgment is needed.", t: "Workflows is where you review and manage those steps.", focus: "workflows", pos: { left: "calc(var(--mrail-w) + 12px)", top: 58 } },
  { title: "Build it together", sm: "Describe a routine in Talk. Pillow can draft its steps, prompts and variables with you. Review the workflow before testing and enabling it.", t: `After setup, open Talk with ${modKey("J")} or the Pebble.`, focus: "talk", pos: { right: 18, bottom: 50 } },
  { title: "A cofounder with context", sm: "Awareness can surface patterns worth automating. Memory and goals help Pillow understand what matters to you, and why a workflow would help.", t: "Give Pillow context as you work together.", focus: "context", pos: { left: "calc(var(--mrail-w) + 12px)", top: 104 } },
  { title: "Work across your apps", sm: "Workflows can use connected tools, browser control and desktop control. Computer actions need that paired computer awake, connected and permitted.", t: "The Pebble keeps the conversation nearby.", focus: "apps", pos: { right: 18, bottom: 50 } },
  { title: "Decide where approval belongs", sm: "Set action permissions and approval rules in Authority. Inspect your workflow, test the result, then deliberately publish and enable it when ready.", t: "Your preferences in the interview are context. Set the rules in Authority.", focus: "authority", pos: { left: "calc(var(--mrail-w) + 12px)", top: 150 } },
];

type TestState = { status: "idle" | "testing" | "ok" | "err"; msg?: string; validatedModel?: string };

export function OnboardingWizard({
  status,
  onComplete,
  brief,
  setupOnly = false,
  onBack,
  onLeave,
}: {
  status: OnboardingStatus | null;
  brief?: OnboardingDraft;
  /** Host-owned onboarding resumes immediately after the existing setup writer. */
  setupOnly?: boolean;
  onComplete: (prompt?: string) => void | Promise<void>;
  /** Back from the first setup step, when the host has a screen before it. */
  onBack?: () => void | Promise<void>;
  /** Lets the person into the dashboard. `setupSaved` is true only after the AI step was skipped and
   * setup was saved without a provider; otherwise nothing was saved and setup stays incomplete. */
  onLeave?: (outcome: { setupSaved: boolean }) => void | Promise<void>;
}) {
  const startKey = useMemo<StepKey>(() => {
    if (setupOnly) return "perms";
    if (!status?.setup_completed) return "welcome";
    if (!status.profile_completed && !status.setup_skipped_profile) return "interview";
    if (!status.tutorial_completed && !status.tutorial_dismissed) return "tour";
    return "allset";
  }, [status, setupOnly]);

  // Position is tracked by KEY, not index. The step list shrinks when the
  // hosted probe resolves (three steps disappear), and an index captured
  // before that would silently point at a different screen afterwards.
  const [stepKey, setStepKey] = useState<StepKey>(startKey);
  // True when the wizard is running the setup steps in this session (fresh
  // start) — a resume at the interview/tour never touched brain/voice state,
  // so the recap must not print those defaults as if they were saved.
  const configuredThisSession = setupOnly || startKey === "welcome";

  // welcome
  const [theme, setTheme] = useState<"light" | "dark">(
    () => (document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light"),
  );
  const applyTheme = (t: "light" | "dark") => {
    setTheme(t);
    document.documentElement.setAttribute("data-theme", t);
    try { localStorage.setItem("jarvis-theme", t); } catch { /* ignore */ }
  };

  // brain
  // Hosted install? GET /api/config/llm reports hosted_llm when the
  // system-owned usejarvis_ai block is live. TRI-state on purpose: a slow or
  // erroring probe used to read as self-hosted, so a hosted user racing a
  // booting daemon was walked through brain/hearing/speaking, typed three
  // API keys, and the server guard then silently discarded all of them while
  // the recap claimed success (review pr7#4 / pr3#10). While 'unknown', the
  // provisioned screens gate on the probe and the setup POST refuses to fire.
  const [hostedProbe, setHostedProbe] = useState<"unknown" | "hosted" | "self">("unknown");
  const [probeAttempt, setProbeAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/config/llm")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: { hosted_llm?: boolean } | null) => {
        if (!cancelled) setHostedProbe(d?.hosted_llm ? "hosted" : "self");
      })
      .catch(() => {
        // Unreachable daemon stays UNKNOWN (blocked + retryable), never
        // silently self-hosted. Auto-retry with a short backoff — the common
        // cause is the daemon still booting under the wizard.
        if (cancelled) return;
        setTimeout(() => { if (!cancelled) setProbeAttempt((n) => n + 1); }, 1500);
      });
    return () => { cancelled = true; };
  }, [probeAttempt]);
  const hosted = hostedProbe === "hosted";
  // Sections the setup route's hosted guard reported as stripped from OUR
  // request — the recap must not print them as saved.
  const [droppedSections, setDroppedSections] = useState<string[]>([]);
  const provList = useMemo(
    () => PROVIDERS.map((p) => (p.id === "jarvis" ? { ...p, paidOnly: !hosted } : p)),
    [hosted],
  );

  // On a hosted install the platform already answers brain / hearing /
  // speaking, so those screens are dropped: asking is noise, and — worse —
  // answering WRITES intent (an llm.default that disables the uj-* tier
  // wiring, a tts.provider that pins the account off its included voice).
  // Self-hosted keeps all nine: there, configuring an LLM is mandatory or
  // nothing works.
  const steps = useMemo(
    () => stepsFor(hosted, setupOnly),
    [hosted, setupOnly],
  );
  // While the key is momentarily absent (the probe resolved under a hidden
  // screen, repaired below), resolve to Permissions DURING RENDER — the same
  // target the repair effect commits to. The previous `steps.length - 1`
  // fallback mounted the terminal "All set" screen (and its onComplete
  // wiring) for one pre-paint commit mid-flow; snapping to 0 would be no
  // better, flashing Welcome's "I'll do this later".
  const key = resolveStepKey(steps, stepKey);
  const step = steps.findIndex(([k]) => k === key);

  // Live permission state for the Permissions screen. Polled ONLY while that
  // screen is the one on show: the two macOS rows with no dialog are granted
  // by the user leaving for System Settings and coming back, and a row turning
  // green while they watch is the only feedback the OS makes possible. A user
  // parked on a later step for ten minutes should not be paying for that.
  const perms = useSystemPermissions(key === "perms");
  // Automation works by default: the screen asks for it by itself as soon as
  // an open browser has not been asked (autoRequestable), so the person only
  // answers macOS's own window. Once per browser per visit: a browser opened
  // later is asked when it shows up, and an unanswered window is not stacked.
  const autoAsked = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (key !== "perms" || perms.pending) return;
    for (const name of autoRequestable(perms.report)) {
      const row = perms.report?.available ? perms.report.permissions.find((p) => p.name === name) : undefined;
      const waiting = (row?.apps ?? []).filter((a) => a.status === "undetermined").map((a) => `${name}:${a.name}`);
      const fresh = waiting.filter((k) => !autoAsked.current.has(k));
      if (fresh.length === 0) continue;
      for (const k of fresh) autoAsked.current.add(k);
      void perms.request(name, PERM_COPY[name]?.label ?? name);
    }
  }, [key, perms.report, perms.pending, perms.request]);
  // Whether the user has been sent to the Screen Recording pane in this
  // session, which is the only moment the "macOS keeps handing a running app
  // its old answer" note is useful rather than noise.
  const [screenPaneVisited, setScreenPaneVisited] = useState(false);

  // If the probe resolves while the user is standing on a now-hidden screen,
  // send them BACK to Permissions, not forward. Permissions is where the
  // hosted setup POST fires; repairing forward to `connect` would skip it
  // silently, leaving onboarding never marked complete — the wizard then
  // replays on the next launch and "Open Pillow" appears to do nothing.
  useLayoutEffect(() => {
    if (!steps.some(([k]) => k === stepKey)) setStepKey("perms");
  }, [steps, stepKey]);
  const [provId, setProvId] = useState("anthropic");
  const prov = provList.find((p) => p.id === provId)!;
  const [baseUrl, setBaseUrl] = useState("");
  const [customEndpoint, setCustomEndpoint] = useState(false);
  // One key per destination, never one shared field (#1066). A single apiKey
  // survived a provider switch, so an OpenAI key typed first went to the URL
  // typed for LiteLLM, OpenAI-compatible or OmniRoute: by the catalog read,
  // by Test, and in the saved settings. The custom Anthropic endpoint is its
  // own slot for the same reason. Derived during render rather than reset by
  // an effect, so no commit ever pairs the new provider with the old key.
  const [keyBySlot, setKeyBySlot] = useState<Record<string, string>>({});
  const keySlot = provId === "anthropic" && customEndpoint ? "anthropic:custom" : provId;
  const apiKey = keyBySlot[keySlot] ?? "";
  const setApiKey = (value: string) => setKeyBySlot((keys) => ({ ...keys, [keySlot]: value }));
  const [model, setModel] = useState("");
  const [test, setTest] = useState<TestState>({ status: "idle" });
  // The model catalog read from a custom Anthropic gateway. Kept outside the
  // test verdict so picking a model from it doesn't wipe the list.
  const [discoveredModels, setDiscoveredModels] = useState<string[] | null>(null);
  // Stale-response guard: bumped whenever the inputs a running test was
  // started with change, so a slow response can't resurrect a cleared
  // verdict (or install a catalog read from a since-edited endpoint).
  const testEpoch = useRef(0);
  // hearing
  const [stt, setStt] = useState<"skip" | "openai" | "groq" | "local">("skip");
  // Per provider for the same reason as the brain key: an OpenAI Whisper key
  // must not be saved as the Groq one.
  const [sttKeyByProvider, setSttKeyByProvider] = useState<Record<string, string>>({});
  const sttKey = sttKeyByProvider[stt] ?? "";
  const setSttKey = (value: string) => setSttKeyByProvider((keys) => ({ ...keys, [stt]: value }));
  const [sttEndpoint, setSttEndpoint] = useState("http://localhost:8080");
  const [sttServerType, setSttServerType] = useState<LocalSTTServerType>("whisper_cpp");
  const [localSTTLoaded, setLocalSTTLoaded] = useState(false);
  const localSTTTouched = useRef({ endpoint: false, serverType: false });
  // speaking
  const [tts, setTts] = useState<"off" | "edge" | "elevenlabs">("edge");
  const [edgeVoice, setEdgeVoice] = useState(EDGE_VOICES[0]!.id);
  const [elevenKey, setElevenKey] = useState("");
  const [elevenVoice, setElevenVoice] = useState(ELEVEN_PREMADE[0]!.voice_id);
  const [elevenModel, setElevenModel] = useState("eleven_flash_v2_5");
  const [ttsTest, setTtsTest] = useState<TestState>({ status: "idle" });
  const [previewing, setPreviewing] = useState(false);
  const previewRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    setPreviewing(false);
    return () => { previewRequest.current?.abort(); previewRequest.current = null; };
  }, [key, tts]);
  // connect
  const [connected, setConnected] = useState<Set<string>>(new Set());
  const [googleState, setGoogleState] = useState<"idle" | "pending" | "connected">("idle");
  const [connectErr, setConnectErr] = useState<string | null>(null);
  const [tgOpen, setTgOpen] = useState(false);
  const [tgToken, setTgToken] = useState("");
  const [tgBusy, setTgBusy] = useState(false);
  // tour
  const [tourI, setTourI] = useState(() => brief ? tutorialIndex(status?.tutorial_progress_step) : 0);
  const tourWrite = useRef(false);
  const [tourSaving, setTourSaving] = useState(false);

  // A rerun must show and preserve the local server's existing dialect. The
  // endpoint alone cannot distinguish whisper.cpp's /inference API from an
  // OpenAI-compatible /v1/audio/transcriptions server. A field the user already
  // edited while this read was in flight keeps their value.
  useEffect(() => {
    if (hosted) return;
    let cancelled = false;
    fetch("/api/config/stt")
      .then((response) => response.ok ? response.json() : null)
      .then((current: { local_endpoint?: unknown; local_server_type?: unknown } | null) => {
        if (cancelled || !current) return;
        const touched = localSTTTouched.current;
        if (!touched.endpoint && typeof current.local_endpoint === "string" && current.local_endpoint) {
          setSttEndpoint(current.local_endpoint);
        }
        if (!touched.serverType && (current.local_server_type === "whisper_cpp" || current.local_server_type === "openai_compatible")) {
          setSttServerType(current.local_server_type);
        }
        setLocalSTTLoaded(true);
      })
      .catch(() => { /* defaults remain usable while the daemon is unavailable */ });
    return () => { cancelled = true; };
  }, [hosted]);
  // The spotlight is remounted per slide (see renderTour), and a remount drops
  // keyboard focus to <body> - so a keyboard user who advanced with Enter had
  // to Tab back into the card on every slide, and a screen reader lost its
  // place. Put focus back on the button they just used, but ONLY when they
  // actually used it: on the tour's first paint nothing has been activated
  // yet, and grabbing focus there would be its own bug.
  const tourNextRef = useRef<HTMLButtonElement | null>(null);
  const tourAdvanced = useRef(false);
  useLayoutEffect(() => {
    if (!tourAdvanced.current) return;
    tourAdvanced.current = false;
    tourNextRef.current?.focus();
  }, [tourI]);
  // flow
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset the ElevenLabs test whenever the key changes or the provider flips.
  useEffect(() => { setTtsTest({ status: "idle" }); }, [elevenKey, tts]);

  // Restore the URL last typed for each provider instead of clobbering it
  // with the default every time the user toggles between providers.
  const urlByProvider = useRef<Record<string, string>>({});
  useEffect(() => {
    const p = PROVIDERS.find((x) => x.id === provId)!;
    setModel(p.models?.[0] ?? "");
    const nextBaseUrl = urlByProvider.current[provId]
      ?? (provId === "omniroute" ? OMNIROUTE_DEFAULT_URL : "");
    setBaseUrl(nextBaseUrl);
    setCustomEndpoint(provId === "anthropic" && Boolean(nextBaseUrl));
    testEpoch.current++;
    setTest({ status: "idle" });
    setDiscoveredModels(null);
  }, [provId]);

  // Same for the brain test: a changed key, base URL, or endpoint mode
  // invalidates a previous "Connected" verdict — and the gateway catalog,
  // which was read with those inputs.
  useEffect(() => {
    testEpoch.current++;
    setTest((t) => (t.status === "idle" ? t : { status: "idle" }));
    setDiscoveredModels(null);
  }, [apiKey, baseUrl, customEndpoint]);
  // A model change invalidates the verdict too — except when it's the model
  // the daemon itself just validated (runTest snaps the picker to it).
  useEffect(() => {
    if (test.status === "idle" || test.validatedModel === model) return;
    testEpoch.current++;
    setTest({ status: "idle" });
  }, [model]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ollama serves only what the operator pulled, and every id carries a tag
  // ("qwen2.5:3b"). The curated list is untagged guesswork — picking from it
  // yields ":latest", usually not pulled, and the first chat 404s. Ask the
  // daemon for the real catalog instead — debounced, since the base URL
  // arrives one keystroke at a time and every probe of a half-typed host is
  // a doomed network call. Falls back to the curated list when Ollama is
  // unreachable (empty base URL means "let the daemon pick its default").
  const [ollamaModels, setOllamaModels] = useState<string[] | null>(null);
  const [ollamaLoading, setOllamaLoading] = useState(false);
  useEffect(() => {
    if (provId !== "ollama") return;
    let cancelled = false;
    setOllamaLoading(true);
    const timer = window.setTimeout(() => {
      fetch(`/api/config/llm/ollama/models?base_url=${encodeURIComponent(baseUrl.trim())}`)
        .then((r) => r.json())
        .then((d: { ok: boolean; models?: string[] }) => {
          if (cancelled) return;
          setOllamaModels(d.ok && d.models && d.models.length > 0 ? d.models : []);
        })
        .catch(() => { if (!cancelled) setOllamaModels([]); })
        .finally(() => { if (!cancelled) setOllamaLoading(false); });
    }, 400);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [provId, baseUrl]);

  // Snap the untagged curated default to its installed sibling once the real
  // list arrives ("qwen2.5" -> "qwen2.5:3b"), so the test button works
  // without the user having to notice the mismatch. The model field is a
  // strict select here, so the selection always came from a list we offered —
  // snapping can't clobber a hand-typed id. The [apiKey, baseUrl, model]
  // effect above resets a stale test verdict when this fires.
  useEffect(() => {
    if (provId !== "ollama") return;
    if (!ollamaModels || ollamaModels.length === 0) return;
    if (!ollamaModels.includes(model)) {
      const sameFamily = ollamaModels.find((m) => m.split(":")[0] === model.split(":")[0]);
      setModel(sameFamily ?? ollamaModels[0]!);
    }
  }, [ollamaModels, provId]); // eslint-disable-line react-hooks/exhaustive-deps

  // OmniRoute's catalog is installation-specific: it includes configured
  // providers, free routes, and custom combos. Read it live instead of
  // shipping a stale shortlist. The key travels in a POST body, never a URL.
  // In the commit that switches to OmniRoute, baseUrl still holds the previous
  // provider's URL until the [provId] effect above restores OmniRoute's. Read
  // only when baseUrl IS OmniRoute's URL, so its key never goes to another
  // provider's URL whatever the effect order or debounce (#1066).
  const [omniRouteModels, setOmniRouteModels] = useState<string[] | null>(null);
  const [omniRouteLoading, setOmniRouteLoading] = useState(false);
  useEffect(() => {
    if (provId !== "omniroute") return;
    if (baseUrl !== (urlByProvider.current.omniroute ?? OMNIROUTE_DEFAULT_URL)) return;
    // No URL to probe: also drop a catalog fetched with earlier inputs so a
    // stale list doesn't linger on screen.
    if (!baseUrl.trim()) { setOmniRouteModels(null); return; }
    let cancelled = false;
    setOmniRouteLoading(true);
    const timer = window.setTimeout(() => {
      fetch("/api/config/llm/omniroute/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ base_url: baseUrl.trim(), ...(apiKey ? { api_key: apiKey } : {}) }),
      })
        .then((r) => r.json())
        .then((d: { ok: boolean; models?: string[] }) => {
          if (!cancelled) setOmniRouteModels(d.ok && d.models ? d.models : []);
        })
        .catch(() => { if (!cancelled) setOmniRouteModels([]); })
        .finally(() => { if (!cancelled) setOmniRouteLoading(false); });
    }, 400);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [provId, baseUrl, apiKey]);

  useEffect(() => {
    if (provId !== "omniroute" || !omniRouteModels?.length) return;
    if (!omniRouteModels.includes(model)) setModel(omniRouteModels.includes("auto") ? "auto" : omniRouteModels[0]!);
  }, [omniRouteModels, provId]); // model intentionally snaps when the catalog arrives

  const [groqModels, setGroqModels] = useState<string[] | null>(null);
  const [groqLoading, setGroqLoading] = useState(false);
  useEffect(() => {
    if (provId !== "groq" || !apiKey) {
      setGroqModels(null); // drop a catalog fetched with a previous key
      setGroqLoading(false); // a cancelled in-flight fetch never clears this
      return;
    }
    let cancelled = false;
    setGroqLoading(true);
    const timer = window.setTimeout(() => {
      fetch("/api/config/llm/groq/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: apiKey }),
      })
        .then((r) => r.json())
        .then((d: { ok: boolean; models?: string[] }) => {
          if (!cancelled) setGroqModels(d.ok && d.models ? d.models : []);
        })
        .catch(() => { if (!cancelled) setGroqModels([]); })
        .finally(() => { if (!cancelled) setGroqLoading(false); });
    }, 400);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [provId, apiKey]);

  useEffect(() => {
    if (provId !== "groq" || !groqModels?.length) return;
    if (!groqModels.includes(model)) setModel(groqModels.includes("openai/gpt-oss-20b") ? "openai/gpt-oss-20b" : groqModels[0]!);
  }, [groqModels, model, provId]);

  // NVIDIA rotates its hosted catalog regularly. The daemon exposes the
  // provider's public /v1/models result, so do not strand onboarding on a
  // hardcoded model that NVIDIA has retired.
  const [nvidiaModels, setNvidiaModels] = useState<string[] | null>(null);
  const [nvidiaLoading, setNvidiaLoading] = useState(false);
  const [nvidiaFilter, setNvidiaFilter] = useState("");
  useEffect(() => {
    if (provId !== "nvidia" || nvidiaModels !== null) return;
    let cancelled = false;
    setNvidiaLoading(true);
    fetch("/api/config/llm/nvidia/models")
      .then((r) => r.json())
      .then((d: { ok: boolean; models?: string[] }) => {
        if (!cancelled) setNvidiaModels(d.ok && d.models?.length ? d.models : []);
      })
      .catch(() => { if (!cancelled) setNvidiaModels([]); })
      .finally(() => { if (!cancelled) setNvidiaLoading(false); });
    return () => { cancelled = true; };
  }, [provId, nvidiaModels]);

  useEffect(() => {
    if (provId !== "nvidia" || !nvidiaModels?.length) return;
    const next = selectLiveNvidiaModel(model, nvidiaModels);
    if (next !== model) setModel(next);
  }, [model, nvidiaModels, provId]);

  // The Google OAuth poll outlives the click handler — keep its id in a ref so
  // finishing/unmounting the wizard stops it (it ran for up to 5 min after).
  const googlePollRef = useRef<number | null>(null);
  const stopGooglePoll = useCallback(() => {
    if (googlePollRef.current != null) { window.clearInterval(googlePollRef.current); googlePollRef.current = null; }
  }, []);
  useEffect(() => stopGooglePoll, [stopGooglePoll]);

  const goKey = (k: StepKey) => { setError(null); setStepKey(k); };
  const go = (n: number) => goKey(steps[Math.min(Math.max(0, n), steps.length - 1)]![0]);
  const next = () => go(step + 1);
  const back = () => {
    if (step === 0 && onBack) { void onBack(); return; }
    go(step - 1);
  };
  const [leaving, setLeaving] = useState(false);
  const leave = async () => {
    if (!onLeave) return;
    setLeaving(true);
    try { await onLeave({ setupSaved: false }); } finally { setLeaving(false); }
  };
  // The AI step was skipped: setup is saved without a provider and the person
  // goes straight to the dashboard, where chat and workflows say what is missing.
  const [brainSkipped, setBrainSkipped] = useState(false);

  /* — brain: test connection — */
  const runTest = useCallback(async () => {
    const epoch = ++testEpoch.current;
    setTest({ status: "testing" });
    try {
      // Name the destination in full. Without kind and base_url the daemon
      // inherits them from a provider already saved under this name, so on a
      // setup re-run a key typed for the official API went to a gateway URL
      // saved earlier. An empty base_url means the provider's own origin.
      const body: Record<string, unknown> = { provider: provId, kind: provId, base_url: "" };
      // A custom Anthropic gateway may not recognize public Anthropic model
      // ids. Until its catalog is known, let the daemon discover a model,
      // validate it, and return the exact id that succeeded; afterwards the
      // user's pick from that catalog is validated as-is.
      const testModel = modelForOnboardingTest(provId, customEndpoint, model, discoveredModels);
      if (testModel) body.model = testModel;
      if (prov.needsKey) {
        if (!apiKey && !prov.keyOptional) { setTest({ status: "err", msg: "Enter an API key first." }); return; }
        if (apiKey) body.api_key = apiKey;
      }
      if (prov.needsBaseUrl) { if (!baseUrl.trim()) { setTest({ status: "err", msg: "Enter a base URL first." }); return; } body.base_url = baseUrl.trim(); }
      if (prov.optionalBaseUrl && customEndpoint) {
        if (!baseUrl.trim()) { setTest({ status: "err", msg: "Enter a custom endpoint URL first." }); return; }
        body.base_url = baseUrl.trim();
      }
      // On the provider's own origin, its own auth header too: a header kept
      // from an earlier gateway would send the key as the wrong credential.
      if (body.base_url === "") body.auth_header = "";
      const r = await fetch("/api/config/llm/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await r.json()) as { ok: boolean; model?: string; models?: string[]; error?: string };
      if (epoch !== testEpoch.current) return; // inputs changed mid-flight — verdict is stale
      if (data.ok) {
        const validatedModel = data.model ?? model;
        setTest({ status: "ok", msg: validatedModel, validatedModel });
        if (data.models?.length) {
          // Discovery ran: surface the gateway catalog in the model picker
          // and snap the selection to the id that actually passed the test.
          setDiscoveredModels(data.models);
          setModel(validatedModel);
        }
      }
      else setTest({ status: "err", msg: data.error ?? "Test failed." });
    } catch (e) {
      if (epoch !== testEpoch.current) return;
      setTest({ status: "err", msg: e instanceof Error ? e.message : "Test failed." });
    }
  }, [provId, model, apiKey, baseUrl, customEndpoint, discoveredModels, prov]);

  const brainReady = !prov.paidOnly && (prov.noConfig || test.status === "ok");

  /* — the setup POST: fires when leaving Speaking (llm + stt + tts) — */
  const saveSetup = useCallback(async () => {
    // Never post while the hosted probe is unresolved: the server guard
    // decides what to keep by hostedness, and a wrong guess here is how
    // typed-in credentials get silently discarded. The gated screens make
    // this unreachable in practice; this is the backstop.
    if (hostedProbe === "unknown") {
      setError("Still checking what your plan includes — one moment, then try again.");
      return;
    }
    setBusy(true); setError(null);
    try {
      // "No voice" sends NO provider field: declining the voice step is not
      // a provider choice, and stamping 'edge' would permanently mark the
      // user as having chosen (hosted installs would then never default to
      // the included Pillow AI voice when TTS is enabled later).
      const ttsBlock: Record<string, unknown> = { enabled: tts !== "off" };
      if (tts !== "off") ttsBlock.provider = tts;
      if (tts === "edge") { ttsBlock.voice = edgeVoice; ttsBlock.rate = "+0%"; }
      else if (tts === "elevenlabs") ttsBlock.elevenlabs = { api_key: elevenKey, voice_id: elevenVoice, model: elevenModel };

      // Hosted: the brain/hearing/speaking screens never ran, so this
      // component's provider state is untouched defaults — posting it would
      // record choices the user was never shown, pinning them off their own
      // plan. (The daemon drops those fields too; this keeps the request
      // honest at the source.)
      //
      // `tts.enabled` is the exception and MUST be sent: it is not a provider
      // choice, and DEFAULT_CONFIG has it false, so omitting it ships a
      // hosted install mute — while Welcome and the recap both promise voice
      // is included. Sending `{enabled:true}` alone keeps the row
      // provider-free, so effectiveTtsForBinding still fills in the included
      // uj voice.
      const payload: Record<string, unknown> = hosted
        ? { llm: { mode: "multi-tier" }, tts: { enabled: true } }
        : { tts: ttsBlock };
      if (hosted) {
        // nothing further: provider config is the platform's job
      } else if (brainSkipped) {
        // No `llm` block: nothing was tested, so nothing is saved.
      } else if (provId === "jarvis") {
        // Hosted needs no provider or default — the daemon's carve-out injects
        // the provider, and the uj-* tier wiring lives in the routing view.
        //
        // But the MODE must still be persisted. Without it getLLMSettings
        // INFERS "single" (no default, no tiers stored), so the LLM tab shows
        // "Single LLM · default unset" for an install that is actually running
        // four tiers. The user then picks a default to fill the blank, which
        // sets config.llm.default — and effectiveLlmForBinding returns early
        // on that, tearing down all four hosted tiers so everything collapses
        // onto uj-chat. Recording the mode makes the tab tell the truth.
        payload.llm = { mode: "multi-tier" };
      } else {
        const entry: Record<string, unknown> = { kind: provId };
        if (prov.needsKey && apiKey) entry.api_key = apiKey;
        // Explicit, as in the Test above: an omitted base_url keeps one saved
        // earlier, which would pair the key typed here with that gateway.
        entry.base_url = "";
        if (prov.needsBaseUrl) entry.base_url = baseUrl.trim();
        if (prov.optionalBaseUrl && customEndpoint && baseUrl.trim()) entry.base_url = baseUrl.trim();
        if (entry.base_url === "") entry.auth_header = "";
        const validatedModel = test.status === "ok" ? test.validatedModel : undefined;
        payload.llm = {
          providers: { [provId]: entry },
          default: onboardingDefaultModelRef(provId, model, validatedModel),
        };
      }
      if (!hosted && stt !== "skip") {
        const sttBlock: Record<string, unknown> = { provider: stt };
        if ((stt === "openai" || stt === "groq") && sttKey) sttBlock[stt] = { api_key: sttKey };
        else if (stt === "local") {
          const local = localSTTSetup({
            endpoint: sttEndpoint,
            serverType: sttServerType,
            loaded: localSTTLoaded,
            touched: localSTTTouched.current,
          });
          if (local) sttBlock.local = local;
        }
        payload.stt = sttBlock;
      }
      const r = await fetch("/api/onboarding/setup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      if (!r.ok) throw new Error((await r.text().catch(() => "")) || `HTTP ${r.status}`);
      // The server reports any sections its hosted guard stripped — keep
      // them so the recap tells the truth instead of printing dropped
      // provider config as saved.
      const resBody = await r.json().catch(() => null) as { dropped?: string[] } | null;
      setDroppedSections(resBody?.dropped ?? []);
      if (brainSkipped && !hosted && onLeave) await onLeave({ setupSaved: true });
      else if (setupOnly) await onComplete(); else goKey("connect");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Setup failed.");
    } finally { setBusy(false); }
  }, [brainSkipped, onLeave, hosted, hostedProbe, prov, provId, apiKey, baseUrl, customEndpoint, model, test, tts, edgeVoice, elevenKey, elevenVoice, elevenModel, stt, sttKey, sttEndpoint, sttServerType, localSTTLoaded, setupOnly, onComplete]);

  const skipAll = useCallback(async () => {
    setBusy(true);
    try {
      const r = await fetch("/api/onboarding/skip", { method: "POST" });
      if (!r.ok) throw new Error((await r.text().catch(() => "")) || `HTTP ${r.status}`);
    } catch (e) {
      // Closing anyway would replay onboarding next launch — surface it instead.
      setError(e instanceof Error && e.message ? `Couldn't save the skip: ${e.message}` : "Couldn't reach the daemon — try again.");
      setBusy(false);
      return;
    }
    try {
      await onComplete();
    } catch {
      // The skip is saved; only loading the dashboard failed, and retrying is safe.
      setError("Skip saved, but Pillow couldn't load your dashboard. Try again.");
    } finally { setBusy(false); }
  }, [onComplete]);

  /* — speaking: ElevenLabs test via real synthesis — */
  // A synthesis call exercises the exact TTS path the app uses (and plays the
  // sample), so it validates the key without depending on the voices-list
  // scope. If it 401s, the key is genuinely bad.
  const testElevenLabs = useCallback(async () => {
    if (!elevenKey.trim()) { setTtsTest({ status: "err", msg: "Paste your ElevenLabs key first." }); return; }
    setTtsTest({ status: "testing" });
    try {
      const r = await fetch("/api/tts/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: "elevenlabs", api_key: elevenKey.trim(), voice_id: elevenVoice, model: elevenModel }) });
      if (!r.ok) {
        const t = await r.json().catch(() => ({ error: "" })) as { error?: string };
        const m = (t.error || "").includes("401") ? "ElevenLabs rejected this key. Check it's valid and has text-to-speech access." : (t.error || "Test failed.").slice(0, 90);
        setTtsTest({ status: "err", msg: m });
        return;
      }
      await playPreviewAudio(r);
      setTtsTest({ status: "ok", msg: "voice ready" });
    } catch (e) {
      setTtsTest({ status: "err", msg: e instanceof Error ? e.message : "Test failed." });
    }
  }, [elevenKey, elevenVoice, elevenModel]);

  /* — connect actions — */
  // Google: real OAuth. Open the consent URL, then poll status until the
  // round-trip completes (covers both Calendar + Gmail — one Google grant).
  const connectGoogle = useCallback(async () => {
    setConnectErr(null);
    setGoogleState("pending");
    try {
      // HOSTED (managed) instances connect through the control plane, never here:
      // this daemon's OAuth redirect URI is its own hostname, which is not
      // registered with Google and cannot be. Send the user to their account
      // page instead. The poll below still finishes the job, because completing
      // it there DELIVERS the tokens to this instance, which is exactly what the
      // poll watches for.
      const managed = await fetch("/api/auth/google/status")
        .then((res) => res.json() as Promise<{ managed?: boolean; connect_url?: string }>)
        .catch(() => ({}) as { managed?: boolean; connect_url?: string });
      if (managed.managed && managed.connect_url) {
        // NO `noopener` in the features, deliberately: with it, window.open
        // returns NULL by specification — so this branch ALWAYS fell into the
        // error path below, which opens no tab and, worse, returns before
        // starting the poll. A user who opened the link by hand and connected
        // successfully watched this step sit unfinished forever. (The hosted
        // account panel hit the identical bug and fixed it the same way.)
        const acct = openExternal(managed.connect_url);
        if (!openedOrHandedOff(acct)) {
          // Genuinely blocked, or a webview that refuses window.open. Tell the
          // user where to go, but KEEP POLLING: completing it over there is what
          // finishes this step, and that works whether or not we opened the tab.
          //
          // Suppressed when the host routes new windows itself: there a null is
          // the hand-off succeeding, and this message would be printed over a
          // browser window opening in front of the user.
          setConnectErr(`Open ${managed.connect_url} to connect Google, then come back here.`);
        }
        stopGooglePoll();
        googlePollRef.current = window.setInterval(async () => {
          try {
            const s = await fetch("/api/auth/google/status");
            const d = (await s.json()) as { status?: string; is_authenticated?: boolean };
            if (d.is_authenticated || d.status === "connected") {
              stopGooglePoll();
              setGoogleState("connected");
              setConnected((c) => new Set(c).add("google"));
            }
          } catch { /* ignore */ }
        }, 2000);
        return;
      }
      const r = await fetch("/api/auth/google/init", { method: "POST" });
      const d = (await r.json().catch(() => ({}))) as { auth_url?: string; error?: string };
      if (!r.ok || !d.auth_url) {
        // Most common: no Google app credentials configured on this daemon.
        setGoogleState("idle");
        setConnectErr(
          (d.error || "").toLowerCase().includes("credential")
            ? "Google needs its API credentials first. Add them in Settings → Integrations, then connect here."
            : (d.error || "Couldn't start Google sign-in.").slice(0, 120),
        );
        return;
      }
      // Via openExternal for the reason spelled out in the managed branch
      // above: `window.open` with `noopener` returns null BY SPECIFICATION, so
      // the check below fired on every single click and told the user their
      // popup was blocked while the consent screen opened perfectly well behind
      // the message. Same bug, same fix, one branch later.
      const win = openExternal(d.auth_url);
      if (!openedOrHandedOff(win)) {
        // No popup → no sign-in in flight; don't sit in "Connecting…" polling.
        setGoogleState("idle");
        setConnectErr("Your browser blocked the sign-in window. Allow pop-ups, or open Settings → Integrations to connect.");
        return;
      }
    } catch {
      setGoogleState("idle");
      setConnectErr("Couldn't reach the daemon to start Google sign-in.");
      return;
    }
    let tries = 0;
    stopGooglePoll();
    googlePollRef.current = window.setInterval(async () => {
      tries += 1;
      try {
        const s = await fetch("/api/auth/google/status");
        const d = (await s.json()) as { status?: string; is_authenticated?: boolean };
        if (d.is_authenticated || d.status === "connected") {
          stopGooglePoll();
          setGoogleState("connected");
          setConnected((c) => new Set(c).add("google"));
        }
      } catch { /* ignore */ }
      if (tries > 150) { stopGooglePoll(); setGoogleState((g) => (g === "pending" ? "idle" : g)); } // ~5 min cap
    }, 2000);
  }, [stopGooglePoll]);

  const cancelGoogle = useCallback(() => {
    stopGooglePoll();
    setGoogleState("idle");
  }, [stopGooglePoll]);

  // Telegram: real — needs a bot token, saved to the channels config.
  const saveTelegram = useCallback(async () => {
    if (!tgToken.trim()) return;
    setTgBusy(true);
    setConnectErr(null);
    try {
      const r = await fetch("/api/config/channels", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ telegram: { bot_token: tgToken.trim(), enabled: true } }) });
      // The route hot-applies the config and can return HTTP 200 with
      // ok:false when the save succeeded but connecting the bot failed —
      // treat that as a failure so the wizard doesn't claim "connected".
      const body = r.ok ? await r.json().catch(() => null) as { ok?: boolean; message?: string } | null : null;
      if (r.ok && body?.ok !== false) { setConnected((c) => new Set(c).add("telegram")); setTgOpen(false); setTgToken(""); }
      else if (r.ok) setConnectErr((body?.message || "Telegram token saved, but the bot couldn't connect.").slice(0, 120));
      else setConnectErr(((await r.text().catch(() => "")) || `Couldn't save the Telegram token (HTTP ${r.status}).`).slice(0, 120));
    } catch { setConnectErr("Couldn't reach the daemon to save the Telegram token."); }
    finally { setTgBusy(false); }
  }, [tgToken]);

  /* — tour + finish — */
  // Both check the response: silently swallowing a failed POST would replay
  // the whole tour on next launch.
  const endTour = useCallback(async (endpoint: string) => {
    if (tourWrite.current) return;
    tourWrite.current = true; setTourSaving(true);
    try {
      const r = await fetch(endpoint, { method: "POST" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      goKey("allset");
    } catch {
      setError("Couldn't reach the daemon to save your progress — try again.");
    } finally { tourWrite.current = false; setTourSaving(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const finishTour = useCallback(() => endTour("/api/onboarding/tutorial/complete"), [endTour]);
  const skipTour = useCallback(() => endTour("/api/onboarding/tutorial/dismiss"), [endTour]);

  // Real preview: synthesize a sample and play the returned MP3 in the
  // dashboard (no config round-trip, no Pebble dependency).
  const preview = useCallback(async () => {
    if (previewing) return;
    const controller = new AbortController(); previewRequest.current = controller;
    setPreviewing(true); setError(null);
    try {
      const body: Record<string, unknown> = { provider: tts === "elevenlabs" ? "elevenlabs" : "edge" };
      if (tts === "elevenlabs") { body.api_key = elevenKey.trim(); body.voice_id = elevenVoice; body.model = elevenModel; }
      else body.voice = edgeVoice;
      const r = await fetch("/api/tts/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) });
      if (!r.ok) throw new Error('Preview unavailable');
      await playPreviewAudio(r);
    } catch { if (!controller.signal.aborted) setError('Voice preview is unavailable. Try again, choose another voice, or continue with No voice.'); }
    finally { if (previewRequest.current === controller) { previewRequest.current = null; setPreviewing(false); } }
  }, [previewing, tts, edgeVoice, elevenKey, elevenVoice, elevenModel]);

  const speakReady = tts !== "elevenlabs" || ttsTest.status === "ok";

  /* — progress bar (steps 1..5 only) — */
  const showProgress = PROGRESS_STEPS.has(key);
  const progress = showProgress && (
    <>
      <div className="obw-steps">
        {steps.map((_, i) => <i key={i} className={i < step ? "done" : i === step ? "cur" : ""} />)}
      </div>
      <div className="obw-steplab">Step {step + 1} of {steps.length} · {steps[step]![1]}</div>
    </>
  );

  const drop = (cls = "", size = 60) => <ObwDrop cls={cls} size={size} />;

  return (
    <div className="obw">
      <div className="obw-bar">
        <i /><i /><i />
        <span className="obw-wt">{key === "welcome" || key === "interview" || key === "tour" || key === "allset" ? "Pillow" : "Pillow · Setup"}</span>
        {onLeave && PROGRESS_STEPS.has(key) && (
          <button type="button" className="obw-skip obw-later" disabled={busy || leaving} onClick={() => void leave()}>Finish later</button>
        )}
      </div>
      {progress}

      {key === "interview" ? (
        <InterviewStep onComplete={() => goKey("tour")} />
      ) : key === "tour" ? (
        renderTour()
      ) : (
        <div className="obw-scroll">{renderStep()}</div>
      )}
    </div>
  );

  /* ─────────── step renderers ─────────── */
  function renderStep() {
    // The provisioned screens are exactly the ones whose answers the server
    // guard drops on hosted installs — never show them (or the "Pillow AI ·
    // Soon" mislabel) until the probe has actually said which install this
    // is. Blocking here also blocks the path to the setup POST.
    if (stepGatedOnProbe(hostedProbe, key)) {
      return (
        <div className="obw-body mid"><div className="obw-wrap">
          <h2>Checking what your plan includes…</h2>
          <div className="obw-sub" style={{ maxWidth: "36ch", margin: "9px auto 0" }}>
            One moment — confirming whether the AI and voice are already part
            of your plan, so you aren’t asked to configure something you
            already have.
          </div>
          <div style={{ marginTop: 22, display: "flex", justifyContent: "center" }}>
            <button className="obw-btn" onClick={() => setProbeAttempt((n) => n + 1)}>
              Check again
            </button>
          </div>
        </div></div>
      );
    }
    switch (key) {
      case "welcome": return (
        <div className="obw-body mid"><div className="obw-wrap">
          <div style={{ display: "flex", justifyContent: "center", marginBottom: 20, position: "relative" }}>
            <span className="obw-bloom" style={{ width: 150, height: 150, left: "50%", top: "50%", transform: "translate(-50%,-52%)" }} />
            {drop("", 60)}
          </div>
          <div className="obw-word" style={{ marginBottom: 11 }}><PillowWord width={74} plain /></div>
          <h2>Your AI cofounder.<br />Let’s make room to build.</h2>
          <div className="obw-sub" style={{ maxWidth: "40ch", margin: "9px auto 0" }}>
            Give repetitive work a workflow. Pillow helps you find what to automate,
            build the steps, and use AI where judgment matters. First, let’s connect
            your tools and learn how you work.
          </div>
          <div className="obw-hint" style={{ maxWidth: "44ch", margin: "12px auto 0" }}>
            {hosted
              ? "AI and voice are included with your plan. The interview is written. After setup, voice replies start enabled; change or turn them off in Settings → Channels."
              : "Choose your AI and optional voice, then tell Pillow a little about your work. You can skip optional steps and return later."}
          </div>
          <div style={{ marginTop: 22, display: "flex", flexDirection: "column", gap: 11, alignItems: "center" }}>
            <div className="obw-themelab">Choose your look</div>
            <div className="obw-themeseg">
              <button className={theme === "light" ? "on" : ""} onClick={() => applyTheme("light")}>Light</button>
              <button className={theme === "dark" ? "on" : ""} onClick={() => applyTheme("dark")}>Dark</button>
            </div>
            <button className="obw-btn obw-btn-pri" style={{ minWidth: 208, marginTop: 8 }} onClick={next}>Set up Pillow</button>
            {!setupOnly && <button className="obw-skip" disabled={busy} onClick={skipAll}>I’ll do this later</button>}
            {error && <div className="obw-hint" style={{ color: "var(--listen)" }}>{error}</div>}
          </div>
        </div></div>
      );

      case "perms": {
        // Everything on this screen comes from the machine itself now (see
        // permission-rows.ts for what the old static version could not do).
        // The platform comes from the sidecar's runtime.GOOS rather than the
        // user agent, which is what platform.ts's own comment asks for: a
        // WebKit build on Linux can carry a mac-shaped agent string, and this
        // screen is the one place that would have handed such a user a button
        // opening an Apple settings pane.
        const rows = displayRows(perms.report ?? { available: false, reason: "no_sidecar" });
        const outstanding = outstandingRequired(rows);
        const unavailable = perms.report && !perms.report.available ? perms.report : null;
        const mac = perms.report?.available && perms.report.platform === "darwin";
        const unbundled = perms.report?.available === true && perms.report.bundled === false;

        return (
          <div className="obw-body"><div className="obw-wrap wide">
            {perms.phase === "loading" ? (
              <>
                <h2>Checking this machine…</h2>
                <div className="obw-sub">Asking the Pillow desktop app what it already has.</div>
              </>
            ) : perms.phase === "error" ? (
              // The BRAIN could not be reached, which is a different thing
              // from a report saying there is no machine to ask. Without this
              // branch a failed first fetch leaves report null, rows empty,
              // and the screen cheerfully announcing "nothing to set up" --
              // the confident wrong answer this whole change exists to delete.
              <>
                <h2>Couldn't check this machine.</h2>
                <div className="obw-sub">
                  Pillow couldn't be asked what it already has. You can carry on and grant
                  things later, or try again.
                </div>
                {perms.error && <div className="obw-hint" style={{ marginTop: 10 }}>{perms.error}</div>}
                <div style={{ marginTop: 14 }}>
                  <button className="obw-btn" onClick={perms.refresh}>Try again</button>
                </div>
              </>
            ) : unavailable ? (
              <>
                <h2>{unavailableCopy(unavailable.reason).title}</h2>
                <div className="obw-sub">{unavailableCopy(unavailable.reason).body}</div>
                {unavailable.detail && (
                  <div className="obw-hint" style={{ marginTop: 10 }}>{unavailable.detail}</div>
                )}
                <div style={{ marginTop: 14 }}>
                  <button className="obw-btn" onClick={perms.refresh}>Check again</button>
                </div>
              </>
            ) : rows.length === 0 ? (
              <>
                <h2>Nothing to set up here.</h2>
                <div className="obw-sub">
                  Pillow already has the access it needs on this machine. Nothing is gated
                  behind a permission you have to grant first.
                </div>
              </>
            ) : (
              <>
                <h2>Connect Pillow to this computer.</h2>
                <div className="obw-sub">
                  {unbundled
                    ? "Here is what this machine currently allows. None of it can be granted from here yet, for the reason below."
                    : mac
                      ? "These permissions let Pillow understand your screen and operate your apps. Each button asks the OS or opens its settings. You choose action approval rules separately in Authority."
                      : "One switch to check before Pillow can hear you."}
                </div>
                {unbundled && (
                  // A bare binary has no bundle identity, so macOS attaches
                  // grants to whatever launched it. Granting from here would
                  // permission the user's terminal and tell them Pillow had
                  // it. The rows stay visible as information; the buttons are
                  // gone, and the server refuses the request too.
                  <div className="obw-hint" style={{ marginTop: 12, color: "var(--listen)" }}>
                    Pillow is running as a bare binary rather than an installed app, so macOS
                    would attach these grants to whatever launched it. Install Jarvis.app and
                    run setup again to grant them properly.
                  </div>
                )}
                <div className="obw-rows" style={{ marginTop: 16 }}>
                  {rows.map((row) => {
                    const granted = row.status === "granted";
                    const busyRow = perms.pending === row.name;
                    return (
                      <div key={row.name} className="obw-prow">
                        <span className="pg"><Glyph k={row.glyph} /></span>
                        <div className="pt">
                          <div className="pn">
                            {row.label}
                            {row.required && !granted && <span className="req">required</span>}
                          </div>
                          <div className="pb">{row.body}</div>
                        </div>
                        {/* Nothing to offer, and nothing honest to claim: an
                            unbundled process reads the LAUNCHING app's grants,
                            so a "Granted" chip here would be reporting the
                            user's terminal as Pillow. */}
                        {unbundled ? null : granted ? (
                          <span className="obw-granted"><Glyph k="check" />Granted</span>
                        ) : (
                          <button
                            type="button"
                            className="obw-grant"
                            aria-label={`${row.grant === "pane" ? "Open settings for" : "Allow"} ${row.label}`}
                            aria-busy={busyRow}
                            disabled={!row.actionable || busyRow || unbundled}
                            onClick={() => {
                              void perms.request(row.name, row.paneName ?? row.label).then((opened) => {
                                // Only once the pane genuinely came up. Setting
                                // this on the click would tell a user whose
                                // System Settings never opened to go and check
                                // a toggle they could not reach.
                                if (opened && row.name === "screen") setScreenPaneVisited(true);
                              });
                            }}
                          >
                            {row.waitingFor
                              ? row.waitingFor
                              : busyRow
                              ? (row.grant === "pane" ? "Opening…" : "Asking…")
                              : row.grant === "pane" ? "Open settings ↗" : "Allow"}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                {perms.requestError && (
                  <div className="obw-hint" style={{ marginTop: 10, color: "var(--listen)" }}>
                    {perms.requestError}
                  </div>
                )}
                {needsRestartNote(rows, screenPaneVisited) && (
                  <div className="obw-hint" style={{ marginTop: 10 }}>
                    Switched Screen Recording on and this row is still amber? macOS keeps
                    handing a running app its old answer — quit Pillow and open it again.
                  </div>
                )}
                {rows.some((r) => r.hasState) && allSettled(rows) && (
                  <div className="obw-hint" style={{ marginTop: 10, color: "var(--ok)" }}>
                    That's everything this machine can be asked for.
                  </div>
                )}
                {mac && (
                  <div className="obw-hint" style={{ marginTop: 10 }}>
                    macOS asks about your files in the moment, the first time Pillow needs
                    them, and about a browser that was closed the first time the notch looks
                    at it. Review or revoke any of this later in System Settings, Privacy
                    &amp; Security.
                  </div>
                )}
              </>
            )}
            <div className="obw-btnrow">
              <button className="obw-btn obw-btn-ghost" disabled={setupOnly && !onBack} onClick={back}>Back</button>
              <span className="grow" />
              {/* Hosted skips brain/hearing/speaking, so this is the last
                  setup screen — the setup POST (which normally fires when
                  leaving Speaking) has to run here instead, or onboarding is
                  never marked complete and the wizard replays next launch. */}
              <button
                className="obw-btn obw-btn-pri"
                disabled={busy}
                onClick={hosted ? saveSetup : next}
              >
                {busy ? "Setting up…" : "Continue"}
              </button>
            </div>
            {/* Continue is never blocked on a grant. A managed Mac may refuse
                these outright, and onboarding you cannot finish is worse than
                a feature that is off - so say what will not work and let the
                user decide. */}
            {outstanding.length > 0 && (
              <div className="obw-hint" style={{ marginTop: 8 }}>
                You can continue without {outstanding.map((r) => r.label).join(" and ")}. Until
                {outstanding.length > 1 ? " they are" : " it is"} granted, the features above stay
                off and nothing will ask you again — switch
                {outstanding.length > 1 ? " them" : " it"} on any time in System Settings,
                Privacy &amp; Security.
              </div>
            )}
            {/* The hosted setup POST fires from THIS screen, so its failure
                has to surface here — otherwise the button just settles back
                to "Continue" with no explanation and onboarding replays. */}
            {error && (
              <div className="obw-hint" style={{ color: "var(--listen)", marginTop: 8 }}>{error}</div>
            )}
          </div></div>
        );
      }

      case "brain": return (
        <div className="obw-body"><div className="obw-wrap wide">
          <h2>Pick a brain for Pillow.</h2>
          <div className="obw-sub">
            Use AI to help design workflows and handle the steps that need judgment.{" "}
            {hosted
              ? "Pillow AI is included with your plan — nothing to configure. Prefer your own? Ollama runs locally with no key, or add an API key for Anthropic, OpenAI, and more. Change it anytime in Settings."
              : "Bring your own: Ollama runs locally with no key, or add an API key for Anthropic, OpenAI, and more. Pillow AI is available on paid plans. Change it anytime in Settings."}
          </div>
          <div className="obw-provgrid" style={{ marginTop: 14 }}>
            {provList.map((p) => (
              <button
                key={p.id}
                className={`obw-prov ${p.reco ? "reco" : ""} ${p.paidOnly ? "soon" : ""} ${provId === p.id ? "on" : ""}`}
                disabled={p.paidOnly}
                aria-disabled={p.paidOnly}
                onClick={() => { if (!p.paidOnly) setProvId(p.id); }}
              >
                <span className="pd">{p.abbr}</span>
                <div>
                  <div className="pn">{p.name}{p.paidOnly && <span className="obw-soon">Paid</span>}</div>
                  <div className="pk">{p.paidOnly ? "Available on paid plans" : p.kind}</div>
                </div>
              </button>
            ))}
          </div>
          <div className="obw-provdetail"><ProviderSetupGuideButton kind={provId} />{renderProvDetail()}</div>
          <div className="obw-btnrow"><button className="obw-btn obw-btn-ghost" onClick={back}>Back</button><span className="grow" />{onLeave && <button className="obw-skip" disabled={busy} onClick={() => { setBrainSkipped(true); next(); }}>Skip for now</button>}<button className="obw-btn obw-btn-pri" style={{ marginLeft: 12 }} disabled={!brainReady} onClick={() => { setBrainSkipped(false); next(); }}>Continue</button></div>
          {!brainReady && !prov.noConfig && <div className="obw-hint" style={{ marginTop: 8 }}>{onLeave ? "Test the connection to continue, or skip for now. Without an AI provider, chat and workflows stay off until you add one in Settings." : "Test the connection to continue."}</div>}
        </div></div>
      );

      case "hear": {
        const opts: Array<["skip" | "openai" | "groq" | "local", string, string, string]> = [
          ["skip", "micoff", "Skip for now", "Text only. Wire up speech later from Settings."],
          ["openai", "mic", "OpenAI Whisper", "Cloud Whisper. Accurate, needs an OpenAI key."],
          ["groq", "mic", "Groq Whisper", "Fastest hosted Whisper. Needs a Groq key."],
          ["local", "mic", "Local speech server", "whisper.cpp or an OpenAI-compatible server. No key needed."],
        ];
        return (
          <div className="obw-body"><div className="obw-wrap wide">
            <h2>How should Pillow hear you?</h2>
            <div className="obw-sub">Describe your work by voice when it suits you. The interview uses written answers. Skip voice setup if you only plan to type; add it later in Settings.</div>
            <div className="obw-choices" style={{ marginTop: 14 }}>
              {opts.map(([v, ic, nm, bd]) => (
                <button key={v} className={`obw-choice ${stt === v ? "on" : ""}`} onClick={() => setStt(v)}>
                  <span className="gi"><Glyph k={ic} /></span>
                  <div className="ct"><div className="cn">{nm}</div><div className="cb">{bd}</div></div>
                  <span className="rad" />
                </button>
              ))}
            </div>
            {(stt === "openai" || stt === "groq") && (
              <div className="obw-subctl"><input className="obw-inp" type="password" placeholder={`paste your ${stt === "openai" ? "OpenAI" : "Groq"} key`} value={sttKey} onChange={(e) => setSttKey(e.target.value)} /></div>
            )}
            {stt === "local" && (
              <div className="obw-subctl" style={{ display: "grid", gap: 8 }}>
                <select
                  className="obw-inp"
                  aria-label="Local speech server API"
                  value={sttServerType}
                  onChange={(e) => {
                    localSTTTouched.current.serverType = true;
                    setSttServerType(e.target.value as LocalSTTServerType);
                  }}
                >
                  <option value="whisper_cpp">whisper.cpp API</option>
                  <option value="openai_compatible">OpenAI-compatible API</option>
                </select>
                <input
                  className="obw-inp"
                  aria-label="Local speech server endpoint"
                  aria-describedby="obw-stt-endpoint-hint"
                  placeholder={sttServerType === "openai_compatible" ? "http://localhost:8000/v1" : "http://localhost:8080"}
                  value={sttEndpoint}
                  onChange={(e) => {
                    localSTTTouched.current.endpoint = true;
                    setSttEndpoint(e.target.value);
                  }}
                />
                <div id="obw-stt-endpoint-hint" className="obw-hint">
                  {sttServerType === "openai_compatible"
                    ? "The server's base URL. Pillow sends audio to /v1/audio/transcriptions."
                    : "The whisper.cpp server's URL. Pillow sends audio to /inference."}
                </div>
              </div>
            )}
            {stt !== "skip" && <MicLevelCheck />}
            <div className="obw-btnrow"><button className="obw-btn obw-btn-ghost" onClick={back}>Back</button><span className="grow" /><button className="obw-btn obw-btn-pri" onClick={next}>Continue</button></div>
          </div></div>
        );
      }

      case "speak": {
        const opts: Array<["off" | "edge" | "elevenlabs", string, string, string]> = [
          ["off", "voloff", "No voice", "Text replies only. Lightest option."],
          ["edge", "vol", "Edge TTS", "Free, no key needed. Microsoft does not serve it in every region. Pick a voice below."],
          ["elevenlabs", "vol", "ElevenLabs", "Higher fidelity. Needs an ElevenLabs key."],
        ];
        return (
          <div className="obw-body"><div className="obw-wrap wide">
            <h2>Should Pillow speak to you?</h2>
            <div className="obw-sub">Voice replies are optional. Hear a voice before you choose; you can change this in Settings later.</div>
            <div className="obw-choices" style={{ marginTop: 14 }}>
              {opts.map(([v, ic, nm, bd]) => (
                <button key={v} className={`obw-choice ${tts === v ? "on" : ""}`} onClick={() => setTts(v)}>
                  <span className="gi"><Glyph k={ic} /></span>
                  <div className="ct"><div className="cn">{nm}</div><div className="cb">{bd}</div></div>
                  <span className="rad" />
                </button>
              ))}
            </div>
            {tts === "edge" && (
              <div className="obw-subctl">
                <select className="obw-inp" style={{ flex: 1 }} value={edgeVoice} onChange={(e) => setEdgeVoice(e.target.value)}>
                  {EDGE_VOICES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                </select>
                <ObwDrop cls={previewing ? "s-speak" : ""} size={26} />
                <button className="obw-btn obw-btn-ghost sm" disabled={previewing} onClick={preview}>{previewing ? "Playing…" : "Preview"}</button>
                {previewing && <span className="obw-wave">{Array.from({ length: 5 }, (_, i) => <b key={i} style={{ animationDelay: `${(i * 0.12).toFixed(2)}s` }} />)}</span>}
              </div>
            )}
            {tts === "elevenlabs" && (
              <div style={{ marginTop: 9 }}>
                <div className="obw-subctl" style={{ flexWrap: "wrap" }}>
                  <select className="obw-inp" style={{ flex: 1, minWidth: 150 }} value={elevenVoice} onChange={(e) => setElevenVoice(e.target.value)}>
                    {ELEVEN_PREMADE.map((v) => <option key={v.voice_id} value={v.voice_id}>{v.name}</option>)}
                  </select>
                  <select className="obw-inp" style={{ width: 148 }} value={elevenModel} onChange={(e) => setElevenModel(e.target.value)}>
                    <option value="eleven_flash_v2_5">Flash v2.5 (fast)</option>
                    <option value="eleven_multilingual_v2">Multilingual v2</option>
                    <option value="eleven_turbo_v2_5">Turbo v2.5</option>
                  </select>
                </div>
                <div className="obw-subctl" style={{ flexWrap: "wrap" }}>
                  <input className="obw-inp" type="password" style={{ flex: 1, minWidth: 180 }} placeholder="paste your ElevenLabs key" value={elevenKey} onChange={(e) => setElevenKey(e.target.value)} />
                  <button className="obw-btn obw-btn-ghost sm" disabled={ttsTest.status === "testing" || !elevenKey.trim()} onClick={testElevenLabs}>{ttsTest.status === "testing" ? "Testing…" : "Test & hear"}</button>
                  <ObwDrop cls={previewing ? "s-speak" : ""} size={26} />
                  {ttsTest.status === "ok" && <span className="obw-testres ok"><span className="dot" />Connected · {ttsTest.msg}</span>}
                  {ttsTest.status === "err" && <span className="obw-testres err"><span className="dot" />{ttsTest.msg}</span>}
                </div>
              </div>
            )}
            {error && <div className="obw-hint" style={{ color: "var(--listen)", marginTop: 10 }}>{error}</div>}
            {!speakReady && <div className="obw-hint" style={{ marginTop: 10 }}>Test your ElevenLabs key and pick a voice to continue.</div>}
            <div className="obw-btnrow"><button className="obw-btn obw-btn-ghost" onClick={back}>Back</button><span className="grow" /><button className="obw-btn obw-btn-pri" disabled={busy || !speakReady} onClick={saveSetup}>{busy ? "Setting up…" : "Continue"}</button></div>
          </div></div>
        );
      }

      case "connect": {
        // ONE Google row, because there is one Google grant. Calendar and Gmail
        // were listed separately while both buttons ran the same consent and
        // both were satisfied by it — so connecting either flipped both to
        // "Connected", which reads like a bug even though it was correct.
        // Discord and WhatsApp are gone: they were stubs advertised as "Soon".
        const rows: Array<[string, string, string, string]> = [
          // READ-ONLY, and the copy says only what the grant allows. The scopes
          // are gmail.readonly and calendar.readonly, so "add holds" and "draft
          // mail" — inherited from the two rows this replaces — described things
          // no token from this consent can do. A first-run screen that promises
          // more than the consent grants is a promise broken later, quietly.
          ["google", "calendar", "Google", "Read-only access to your calendar and Gmail, giving Pillow context for your day and the routines you want to automate."],
          ["telegram", "send", "Telegram", "Talk to Pillow from your phone."],
        ];
        return (
          <div className="obw-body"><div className="obw-wrap wide">
            <h2>Connect your everyday tools.</h2>
            <ClickUpConnection optional /><GitHubConnection optional /><TrelloConnection optional /><MailchimpConnection optional /><SlackConnection optional /><DropboxConnection optional /><TodoistConnection optional /><AsanaConnection optional /><PipedriveConnection optional /><ZoomConnection optional /><HelpScoutConnection optional /><IntercomConnection optional /><CalendlyConnection optional /><AirtableConnection optional /><TypeformConnection optional /><NotionConnection optional /><LinearConnection optional /><GitLabConnection optional /><WrikeConnection optional /><MondayConnection optional /><FigmaConnection optional /><WebflowConnection optional />
            <div className="obw-sub">Start with the tools involved in your daily work. All optional, all revocable from Settings.</div>
            <div className="obw-rows" style={{ marginTop: 14 }}>
              {rows.map(([id, ic, nm, bd]) => {
                const isConnected = connected.has(id);
                return (
                  <div key={id} className="obw-prow" style={{ flexWrap: "wrap" }}>
                    <span className="pg"><Glyph k={ic} /></span>
                    <div className="pt"><div className="pn">{nm}</div><div className="pb">{bd}</div></div>
                    {isConnected ? <span className="obw-granted"><Glyph k="check" />Connected</span>
                      : id === "google" ? (
                        googleState === "pending"
                          ? <button className="obw-grant" onClick={cancelGoogle} title="Stop waiting for the sign-in">Connecting… ✕</button>
                          : <button className="obw-grant" onClick={connectGoogle}>Connect</button>
                      )
                      : id === "telegram" ? <button className="obw-grant" onClick={() => setTgOpen((o) => !o)}>Connect</button>
                      : null}
                    {id === "telegram" && tgOpen && !isConnected && (
                      <div style={{ flexBasis: "100%", display: "flex", gap: 8, marginTop: 10 }}>
                        <input className="obw-inp" style={{ flex: 1 }} placeholder="Bot token from @BotFather" value={tgToken} onChange={(e) => setTgToken(e.target.value)} />
                        <button className="obw-btn obw-btn-pri sm" disabled={tgBusy || !tgToken.trim()} onClick={saveTelegram}>{tgBusy ? "Saving…" : "Save"}</button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {connectErr && <div className="obw-hint" style={{ color: "var(--listen)", marginTop: 12 }}>{connectErr}</div>}
            <div className="obw-btnrow"><button className="obw-btn obw-btn-ghost" onClick={back}>Back</button><button className="obw-skip grow" onClick={next} style={{ textAlign: "left", marginLeft: 8 }}>Skip for now</button><button className="obw-btn obw-btn-pri" onClick={next}>Continue</button></div>
          </div></div>
        );
      }

      case "allset": return (
        <div className="obw-body mid"><div className="obw-wrap">
          <div style={{ display: "flex", justifyContent: "center", marginBottom: 18, position: "relative" }}>
            <span className="obw-bloom ok" style={{ width: 150, height: 150, left: "50%", top: "50%", transform: "translate(-50%,-52%)" }} />
            <ObwDrop cls="s-done" size={58} />
          </div>
          <h2>Let’s make room for your work.</h2>
          <div className="obw-sub" style={{ maxWidth: "33ch", margin: "9px auto 0" }}>
            {recapLine()} You can add more context as you work together.
          </div>
          <div className="obw-recap">
            {configuredThisSession && hosted ? (
              // Hosted never ran the brain/voice screens — report what the
              // plan provides rather than this component's untouched state.
              <>
                <div><span className="ok">✓</span> AI &amp; voice · included with your plan</div>
              </>
            ) : configuredThisSession ? (
              <>
                {droppedSections.includes("llm")
                  ? <div><span className="ok">✓</span> brain · included with your plan (the {prov.name} config wasn’t needed and wasn’t saved)</div>
                  : brainSkipped
                    ? <div><span className="ok">✓</span> brain · not set up yet. Add an AI provider in Settings.</div>
                    : <div><span className="ok">✓</span> brain · {prov.name}</div>}
                {droppedSections.includes("tts") || droppedSections.includes("stt")
                  ? <div><span className="ok">✓</span> voice · included with your plan (your provider entries weren’t needed and weren’t saved)</div>
                  : <div><span className="ok">✓</span> voice · {tts === "off" ? "text only" : tts === "edge" ? `Edge (${EDGE_VOICES.find((v) => v.id === edgeVoice)?.label.split(" ")[0]})` : "ElevenLabs"}{stt !== "skip" ? " + Whisper" : ""}</div>}
              </>
            ) : (
              // Resumed past the setup steps: this session never touched
              // brain/voice, so don't print their defaults as saved config.
              <div><span className="ok">✓</span> setup complete</div>
            )}
          </div>
          {brief ? <BriefWorkflowActivation draft={brief} onContinue={() => onComplete()} />
            : <WorkflowActivation onContinue={onComplete} />}
        </div></div>
      );

      default: return null;
    }
  }

  function recapLine() {
    if (!configuredThisSession) return "Pillow is ready for your next step.";
    if (hosted) return "Your plan’s AI and voice are ready.";
    return `${prov.name} is connected${tts !== "off" ? ", and voice is on" : ""}.`;
  }

  function renderProvDetail() {
    if (prov.noConfig) return <div className="obw-testres ok" style={{ fontSize: 12 }}><span className="dot" />Pillow AI is included with your plan. Nothing to configure.</div>;
    // The live catalog when we have one, the curated list otherwise. A custom
    // Anthropic gateway serves its own catalog — the curated public ids would
    // be misleading there, so before discovery the picker is replaced by a
    // hint instead of a list the gateway may not recognize.
    const customAnthropic = Boolean(prov.optionalBaseUrl && customEndpoint);
    const pickerModels = provId === "ollama" && ollamaModels && ollamaModels.length > 0
      ? ollamaModels
      : provId === "omniroute" && omniRouteModels && omniRouteModels.length > 0
        ? omniRouteModels
        : provId === "groq" && groqModels && groqModels.length > 0
          ? groqModels
          : provId === "nvidia" && nvidiaModels && nvidiaModels.length > 0
            ? nvidiaModels
          : customAnthropic
            ? (discoveredModels ?? [])
            : (prov.models ?? []);
    const nvidiaNeedle = nvidiaFilter.trim().toLowerCase();
    const visibleModels = provId === "nvidia" && nvidiaNeedle
      ? pickerModels.filter((candidate) => candidate.toLowerCase().includes(nvidiaNeedle))
      : pickerModels;
    const modelHiddenByFilter = provId === "nvidia" && pickerModels.includes(model) && !visibleModels.includes(model);
    return (
      <>
        {prov.optionalBaseUrl && (
          <label className="obw-toggle-row">
            <button
              type="button"
              className="obw-toggle"
              data-checked={customEndpoint}
              aria-checked={customEndpoint}
              role="switch"
              onClick={() => {
                setCustomEndpoint((enabled) => !enabled);
                urlByProvider.current[provId] = "";
                setBaseUrl("");
                // The gateway URL is gone, so is the token typed for it.
                setKeyBySlot(({ "anthropic:custom": _gone, ...keys }) => keys);
              }}
            />
            <span>Use a custom Anthropic endpoint</span>
          </label>
        )}
        {(prov.needsBaseUrl || (prov.optionalBaseUrl && customEndpoint)) && <div className="obw-field"><label>{prov.urlLabel}</label><input className="obw-inp" placeholder={prov.urlPh} value={baseUrl} onChange={(e) => { urlByProvider.current[provId] = e.target.value; setBaseUrl(e.target.value); }} /></div>}
        {prov.needsKey && <div className="obw-field"><label>{prov.optionalBaseUrl && customEndpoint ? "Auth token" : (prov.keyLabel ?? `API key${prov.keyOptional ? " (optional)" : ""}`)}</label><input className="obw-inp" type="password" placeholder="paste your key" value={apiKey} onChange={(e) => setApiKey(e.target.value)} /></div>}
        {prov.freeModel
          ? <div className="obw-field"><label>Model</label><input className="obw-inp" placeholder="model id" value={model} onChange={(e) => setModel(e.target.value)} /></div>
          : customAnthropic && pickerModels.length === 0
            ? <div className="obw-field"><label>Model</label><div className="obw-hint">Models are read from the gateway when you test the connection.</div></div>
            : <div className="obw-field">
                <label>Model</label>
                {provId === "nvidia" && (
                  <input
                    className="obw-inp"
                    value={nvidiaFilter}
                    onChange={(e) => setNvidiaFilter(e.target.value)}
                    placeholder={nvidiaLoading ? "Loading model catalog…" : `Filter ${pickerModels.length} models`}
                    autoComplete="off"
                    style={{ marginBottom: "var(--s-2)" }}
                  />
                )}
                <select
                  className="obw-inp"
                  value={modelHiddenByFilter ? "__hidden_by_filter" : model}
                  onChange={(e) => { if (e.target.value !== "__hidden_by_filter") setModel(e.target.value); }}
                >
                  {modelHiddenByFilter && <option value="__hidden_by_filter" disabled>{model} (hidden by filter)</option>}
                  {provId === "nvidia" && model && !pickerModels.includes(model) && <option value={model} disabled>{model} (unavailable)</option>}
                  {visibleModels.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>}
        {provId === "ollama" && ollamaLoading && <div className="obw-hint">Reading installed models from Ollama…</div>}
        {provId === "ollama" && !ollamaLoading && ollamaModels?.length === 0 && <div className="obw-hint">Could not reach Ollama at this URL — showing suggestions instead. Make sure Ollama is running (models must include their tag, e.g. qwen3.5:9b).</div>}
        {provId === "omniroute" && omniRouteLoading && <div className="obw-hint">Loading every OmniRoute model and combo…</div>}
        {provId === "omniroute" && !omniRouteLoading && omniRouteModels?.length === 0 && <div className="obw-hint">Could not read this OmniRoute catalog. Check the URL and API key; you can still test the auto route.</div>}
        {provId === "groq" && groqLoading && <div className="obw-hint">Loading currently supported Groq models…</div>}
        {provId === "groq" && !groqLoading && groqModels?.length === 0 && <div className="obw-hint">Could not read Groq’s live catalog — showing current fallback models.</div>}
        {provId === "nvidia" && nvidiaLoading && <div className="obw-hint">Loading NVIDIA’s current model catalog…</div>}
        {provId === "nvidia" && !nvidiaLoading && nvidiaModels?.length === 0 && <div className="obw-hint">Could not read NVIDIA’s live catalog — showing current fallback models. <button type="button" className="obw-advlink" style={{ marginTop: 0 }} onClick={() => setNvidiaModels(null)}>Retry</button></div>}
        <div className="obw-testrow">
          <button className="obw-btn obw-btn-ghost sm" disabled={test.status === "testing"} onClick={runTest}>{test.status === "testing" ? "Testing…" : "Test connection"}</button>
          {test.status === "ok" && <span className="obw-testres ok"><span className="dot" />Connected · {test.msg}</span>}
          {test.status === "err" && <span className="obw-testres err"><span className="dot" />{test.msg}</span>}
        </div>
        {prov.hint && <div className="obw-hint">{prov.hint}</div>}
      </>
    );
  }

  function renderTour() {
    const tour = brief ? BRIEF_TOUR : TOUR;
    const T = tour[tourI]!;
    const advance = async () => {
      if (tourWrite.current) return;
      if (tourI === tour.length - 1) { await finishTour(); return; }
      if (brief) {
        tourWrite.current = true; setTourSaving(true); setError(null);
        try {
          const response = await fetch("/api/onboarding/tutorial/progress", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ stepId: tutorialStepId(TUTORIAL_STEPS[tourI + 1]!) }),
          });
          if (!response.ok) throw Error("Progress unavailable");
        } catch {
          setError("Couldn't save your place in the tour. Try again."); return;
        } finally { tourWrite.current = false; setTourSaving(false); }
      }
      tourAdvanced.current = true; setTourI(tourI + 1);
    };
    const pos = T.pos as React.CSSProperties;
    return (
      <div className="obw-tourstage">
        <div className="obw-tourframe">
          <div className="obw-preview-label">Dashboard preview</div>
          {brief ? <div className="obw-miniapp" aria-hidden="true">
            <div className="mrail">
              <div className="mr">Today</div>
              <div className={`mr${T.focus === "workflows" ? " on" : ""}`}>Workflows</div>
              <div className="mr">Opportunities</div><div className="mr">Needs you</div>
              <div className="mh">The bigger picture</div><div className="mr">Goals</div>
              <div data-onboarding-target={ONBOARDING_TARGETS.context.id} className={`mr${T.focus === "context" ? " on" : ""}`}>Memory</div>
              <div data-onboarding-target={ONBOARDING_TARGETS.apps.id} className={`mr${T.focus === "apps" ? " on" : ""}`}>Connected workspace</div>
              <div data-onboarding-target={ONBOARDING_TARGETS.authority.id} className={`mr${T.focus === "authority" ? " on" : ""}`}>Authority &amp; settings</div>
            </div>
            <div className="mmain">
              <div className="mtop">Workflows</div>
              <div className="mcard" data-onboarding-target={ONBOARDING_TARGETS.workflows.id}>Create your workflow<br />Describe the work you want to automate…</div>
              <span data-onboarding-target={ONBOARDING_TARGETS.talk.id} className="mpeb"><ObwDrop size={26} /></span>
            </div>
          </div> : (
          <div className="obw-miniapp" aria-hidden="true">
            <div className="mrail">
              <div className="mh">Run</div><div className={`mr${T.focus === "workflows" || T.focus === "apps" ? " on" : ""}`}>Workflows</div><div className="mr">Agents</div><div className="mr">Tasks</div>
              <div className="mh">Know</div><div className={`mr${T.focus === "context" ? " on" : ""}`}>Memory</div><div className={`mr${T.focus === "context" ? " on" : ""}`}>Goals</div>
              <div className="mh">Guard</div><div className={`mr${T.focus === "authority" ? " on" : ""}`}>Authority <span className="bd">2</span></div><div className="mr">Now</div>
            </div>
            <div className="mmain">
              <div className="mtop">Now · good morning</div>
              <div className="mgrid"><div className="mcard" /><div className="mcard" /><div className="mcard" /><div className="mcard" /></div>
              <span className="mpeb"><ObwDrop size={26} /></span>
            </div>
          </div>
          )}
          <div className="obw-tourdim" />
          {/* Keyed by slide so each step mounts a NEW node instead of mutating
              one in place. React's output was always right - the DOM carried
              slide 4's copy, counter and `top` in the same commit - but the
              card is a stacking context (z-index) wrapping a descendant with
              an infinite transform+opacity animation (the pulsing dot), so the
              compositor hands it its own layer. Slides 3->4 and 4->5 change
              ONLY `top`; WebKit re-positioned that cached layer without
              re-rasterising it, and the user read slide 3's text over slide
              4's position. Slides 1->2->3 swap right/bottom for left/top, a
              big enough change to force a repaint, which is why only the tail
              of the tour showed it. A fresh node cannot be a stale one. */}
          <div key={tourI} className="obw-spot" style={pos} data-tour-target={brief ? ONBOARDING_TARGETS[TUTORIAL_STEPS[tourI]!].id : undefined}>
            <div className="sh"><ObwDrop size={18} /><span className="sl">Pillow · tour</span><span className="sc">{tourI + 1} of {tour.length}</span></div>
            <h3>{T.title}</h3>
            <div className="sm">{T.sm}</div>
            {T.t && <div className="stry">{T.t}</div>}
            {error && <div className="stry" style={{ color: "var(--listen)" }}>{error}</div>}
            <div className="sb">
              <button className="obw-skip" disabled={tourSaving} onClick={skipTour}>Skip tour</button><span className="grow" />
              <button
                ref={tourNextRef}
                className="obw-btn obw-btn-pri sm"
                disabled={tourSaving}
                onClick={() => void advance()}
              >{tourI === tour.length - 1 ? "Finish" : "Next"}</button>
            </div>
          </div>
        </div>
      </div>
    );
  }
}

/* ─────────── Mic level check (Hearing step) ───────────
   A REAL meter: getUserMedia + AnalyserNode drive the bars. Mounted only when
   an STT option is selected, so text-only users never see a mic prompt. Falls
   back to honest copy when access is denied/unavailable. */
function MicLevelCheck() {
  const [level, setLevel] = useState(0); // 0..1 RMS, boosted for visibility
  const [micState, setMicState] = useState<"requesting" | "live" | "denied">("requesting");
  useEffect(() => {
    let raf = 0;
    let ctx: AudioContext | null = null;
    let stream: MediaStream | null = null;
    let cancelled = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        ctx = new AudioContext();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);
        setMicState("live");
        const tick = () => {
          analyser.getByteTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) { const v = (buf[i]! - 128) / 128; sum += v * v; }
          setLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4));
          raf = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        if (!cancelled) setMicState("denied");
      }
    })();
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close().catch(() => { /* already closed */ });
    };
  }, []);
  const BARS = 9;
  return (
    <div className="obw-miccheck">
      <div className="obw-micbars live">
        {Array.from({ length: BARS }, (_, i) => <b key={i} className={micState === "live" && level * BARS >= i + 0.5 ? "on" : ""} />)}
      </div>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--ink)" }}>Default microphone</div>
        <div style={{ fontSize: 11, color: "var(--ink3)" }}>
          {micState === "denied"
            ? "Couldn't access the microphone — you can test it later in Settings."
            : micState === "live" ? "Say something to check your level" : "Requesting microphone access…"}
        </div>
      </div>
    </div>
  );
}

/* ─────────── The interview (step 7) ───────────
   Written answers keep the interview separate from normal assistant voice. */
// The drop is the Pillow symbol. What the old glass drop said with a colour,
// the eyes say: thinking they look around, done they rest, speaking they open
// wide. Standing still it blinks.
const OBW_FACE: Record<string, PillowFace> = { "s-think": "work", "s-speak": "listen", "s-done": "rest" };
function ObwDrop({ cls = "", size = 60, soft }: { cls?: string; size?: number; soft?: boolean }) {
  return <PillowSymbol className={`obw-drop ${cls}`} size={size} soft={soft} face={OBW_FACE[cls] ?? "awake"} blink={!OBW_FACE[cls]} />;
}

const IV_PHASE_CLASS: Record<string, string> = { thinking: "s-think", done: "s-done" };
const IV_PHASE_LABEL: Record<string, string> = { connecting: "connecting…", ready: "your turn", error: "needs attention", thinking: "thinking", done: "done" };

function InterviewStep({ onComplete }: { onComplete: () => void }) {
  const [composerText, setComposerText] = useState("");
  // A failed turn hands its answer back for a retry. Keep anything typed since.
  const session = useInterviewSession((text) => {
    setComposerText((current) => (current.trim() ? `${text}\n\n${current}` : text));
  });
  const canSend = session.phase === "ready" || session.phase === "error";
  const sendTyped = () => {
    if (session.sendUserMessage(composerText)) setComposerText("");
  };
  const [skipErr, setSkipErr] = useState<string | null>(null);
  const [skipping, setSkipping] = useState(false);
  const skip = async () => {
    if (skipping) return;
    setSkipping(true);
    setSkipErr(null);
    try {
      const r = await fetch("/api/onboarding/profile/skip", { method: "POST" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      onComplete();
    } catch {
      // Completing anyway would replay the interview next launch.
      setSkipErr("Couldn't reach the daemon. Try again.");
    } finally {
      setSkipping(false);
    }
  };

  if (session.phase === "done") {
    return (
      <div className="obw-scroll"><div className="obw-body mid"><div className="obw-wrap">
        <div style={{ display: "flex", justifyContent: "center", marginBottom: 16, position: "relative" }}>
          <span className="obw-bloom ok" style={{ width: 140, height: 140, left: "50%", top: "50%", transform: "translate(-50%,-52%)" }} />
          <ObwDrop cls="s-done" size={52} />
        </div>
        <h2>Got it.</h2>
        <div className="obw-sub" style={{ maxWidth: "34ch", margin: "9px auto 0" }}>{session.farewell || "I have plenty to start with. Welcome to Pillow."}</div>
        <div className="obw-recap" style={{ marginTop: 10 }}><div>{session.factsRecorded} {session.factsRecorded === 1 ? "fact" : "facts"} in your Vault</div></div>
        <div style={{ marginTop: 20 }}><button className="obw-btn obw-btn-pri" style={{ minWidth: 180 }} onClick={onComplete}>Continue</button></div>
      </div></div></div>
    );
  }

  const msgs = session.messages;
  const lastAsstIdx = msgs.map((m) => m.role).lastIndexOf("assistant");
  const currentQ = lastAsstIdx >= 0 ? msgs[lastAsstIdx]!.text : (session.phase === "connecting" ? "Getting ready to chat…" : "…");
  // Keep the newest written answer visible while Pillow is thinking, too.
  const history = msgs.filter((_, i) => i !== lastAsstIdx).slice(-4);

  return (
    <div className="obw-iv">
      <div className="obw-ivhead">
        <span className="l">Pillow · your work, in your words</span>
        <span className="r">
          <span className="facts"><b>{session.factsRecorded}</b> facts</span>
          {skipErr && <span className="obw-hint" style={{ color: "var(--listen)" }}>{skipErr}</span>}
          <button type="button" className="obw-skip" disabled={skipping} onClick={skip}>{skipping ? "Skipping…" : "Skip"}</button>
        </span>
      </div>
      <div className="obw-ivstage">
        <span className="obw-bloom" />
        <ObwDrop cls={IV_PHASE_CLASS[session.phase] ?? ""} size={54} soft={false} />
        <div className="obw-ivphase" role="status">{IV_PHASE_LABEL[session.phase] ?? session.phase}</div>
        <div className="obw-ivq" aria-live="polite">{currentQ}</div>
        <div className="obw-ivhelp">A few written answers about what you’re building, what repeats, and where you want help.</div>
        {history.length > 0 && (
          <div className="obw-ivtrans">
            {history.map((m, i) => <div key={i} className={`obw-bub ${m.role === "assistant" ? "jv" : "me"}`}>{m.text}</div>)}
          </div>
        )}
        {session.error && <div className="obw-iverror" role="alert">{session.error}</div>}
      </div>
      <div className="obw-ivcomposer">
        <textarea className="obw-inp" aria-label="Your written answer" placeholder="Type your answer" rows={2} value={composerText}
          onChange={(e) => setComposerText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); sendTyped(); } }} />
        <button type="button" className="obw-btn obw-btn-pri sm" disabled={!canSend || !composerText.trim()} onClick={sendTyped}>Send</button>
      </div>
    </div>
  );
}
