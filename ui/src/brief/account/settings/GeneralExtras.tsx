import React, { useState } from "react";
import { Bell, Globe, Mic, Monitor, RotateCcw, ShieldCheck } from "lucide-react";
import { BriefInput, BriefSelect } from "../../components/controls";
import { useSettingsData, type STTProvider } from "../../../v2/rooms/settings/useSettingsData";
import { useSystemPermissions } from "../../../v2/onboarding/useSystemPermissions";
import { displayRows } from "../../../v2/onboarding/permission-rows";
import { resetOnboarding } from "../../../v2/onboarding/resetClient";
import "./general-extras.css";

type Result = { ok: boolean; message: string };
const failed = (message: string) => `That did not work: ${message}`;

// ── Speech to text ─────────────────────────────────────────────────────

/** Providers that turn speech into text with a key of the user's own. */
const KEYED = ["openai", "groq", "sarvam"] as const;
type Keyed = (typeof KEYED)[number];
const isKeyed = (provider: string): provider is Keyed => (KEYED as readonly string[]).includes(provider);
const PROVIDER_NAMES: Record<string, string> = {
  usejarvis: "Pillow AI (included)", openai: "OpenAI Whisper", groq: "Groq Whisper", sarvam: "Sarvam AI", local: "Local Whisper (whisper.cpp)",
};

/** What the speech to text rows read and do. The live rows fill it from the settings the old dashboard already used. */
export interface SpeechProviderData {
  /** The provider in use now. */
  provider: string;
  /** Whether the voice that comes with the plan can be chosen. */
  includedAvailable: boolean;
  /** Whether a key is saved for each provider that needs one. The key itself is never sent here. */
  hasKey: Record<Keyed, boolean>;
  /** Server address and type of the local option. */
  endpoint: string;
  serverType: string;
  /** Saves the provider. Choosing the included voice clears the choice, so the plan default applies again. */
  save(provider: string, extras: { api_key?: string; endpoint?: string; server_type?: string }): Promise<Result>;
}

/** The rows that go inside the Voice list: which provider turns speech into text, and what it needs. */
export function SpeechProviderRowsView({ data }: { data: SpeechProviderData }) {
  const [provider, setProvider] = useState(data.provider);
  const [key, setKey] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [endpoint, setEndpoint] = useState(data.endpoint);
  const [serverType, setServerType] = useState(data.serverType || "whisper_cpp");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const keyed = isKeyed(provider);
  const saved = keyed && data.hasKey[provider as Keyed];
  const local = provider === "local";
  const changed = provider !== data.provider || key !== ""
    || (local && (endpoint !== data.endpoint || serverType !== (data.serverType || "whisper_cpp")));
  const canSave = changed && (!keyed || saved || key !== "") && (!local || endpoint.trim() !== "");
  const hasForm = keyed || local || changed;
  const edit = () => setNote(null);

  const save = async () => {
    setBusy(true); setNote(null);
    try {
      const extras = local ? { endpoint: endpoint.trim(), server_type: serverType } : key ? { api_key: key } : {};
      const result = await data.save(provider, extras);
      if (result.ok) { setKey(""); setReplacing(false); }
      setNote({ ok: result.ok, text: result.ok ? "Saved." : failed(result.message) });
    } finally {
      setBusy(false);
    }
  };

  return <>
    <div className="brief-row">
      <Mic aria-hidden="true" />
      <div className="brief-row-copy">
        <h3 className="brief-row-title">Speech to text</h3>
        <p className="brief-row-sub">The service that turns what you say into text.</p>
      </div>
      <BriefSelect label="Speech to text" value={provider} disabled={busy}
        onChange={event => { setProvider(event.target.value); setKey(""); setReplacing(false); edit(); }}>
        {data.includedAvailable && <option value="usejarvis">{PROVIDER_NAMES.usejarvis}</option>}
        {!data.includedAvailable && provider === "usejarvis" && <option value="usejarvis">{PROVIDER_NAMES.usejarvis}</option>}
        <option value="openai">{PROVIDER_NAMES.openai}</option>
        <option value="groq">{PROVIDER_NAMES.groq}</option>
        <option value="sarvam">{PROVIDER_NAMES.sarvam}</option>
        <option value="local">{PROVIDER_NAMES.local}</option>
      </BriefSelect>
    </div>
    {hasForm && <div className="brief-row">
      <div className="brief-row-copy">
        <h3 className="brief-row-title">{keyed ? "Key" : local ? "Local server" : "Included voice"}</h3>
        <p className="brief-row-sub">{keyed ? (saved && !replacing ? "Key saved" : `The key for ${PROVIDER_NAMES[provider]}.`)
          : local ? "The server that runs Whisper on your network." : "Uses the voice that comes with your plan."}</p>
      </div>
      <div className="brief-extras-fields">
        {keyed && (!saved || replacing) && <BriefInput label="Key" type="password" autoComplete="off" spellCheck={false} value={key}
          placeholder="Paste your key" onChange={event => { setKey(event.target.value); edit(); }} />}
        {local && <>
          <BriefInput label="Server address" autoComplete="off" spellCheck={false} value={endpoint}
            onChange={event => { setEndpoint(event.target.value); edit(); }} />
          <BriefSelect label="Server type" value={serverType} onChange={event => { setServerType(event.target.value); edit(); }}>
            <option value="whisper_cpp">whisper.cpp</option>
            <option value="openai_compatible">OpenAI compatible</option>
          </BriefSelect>
        </>}
      </div>
      {keyed && saved && !replacing && <button type="button" className="brief-act" disabled={busy} onClick={() => setReplacing(true)}>Replace key</button>}
      <button type="button" className="brief-act" data-kind="primary" disabled={busy || !canSave} onClick={() => void save()}>Save</button>
    </div>}
    {note && <div className="brief-row">
      <p className="brief-page-note brief-extras-note" role="status" aria-live="polite" data-error={note.ok ? undefined : true}>{note.text}</p>
    </div>}
  </>;
}

/** The live rows. Reads and writes are the ones the old Channels screen made. */
export function SpeechProviderRows() {
  const data = useSettingsData();
  const cfg = data.sttCfg;
  if (!cfg) return null;
  return <SpeechProviderRowsView key={`${cfg.provider}:${cfg.local_endpoint ?? ""}:${cfg.local_server_type}`} data={{
    provider: cfg.provider,
    includedAvailable: cfg.usejarvis_available === true,
    hasKey: { openai: cfg.has_openai_key, groq: cfg.has_groq_key, sarvam: cfg.has_sarvam_key },
    endpoint: cfg.local_endpoint ?? "",
    serverType: cfg.local_server_type,
    save: (provider, extras) => provider === "usejarvis" ? data.resetVoiceProvider("stt") : data.setSTTProvider(provider as STTProvider, extras),
  }} />;
}

// ── Permissions ────────────────────────────────────────────────────────

export interface PermissionRowData {
  name: string;
  label: string;
  /** One plain sentence on what the permission is for. */
  sub: string;
  allowed: boolean;
  /** How it is given: asked for in a window, or switched on in the system settings. Absent when nothing can be done yet. */
  grant?: "prompt" | "pane";
  /** What has to happen first, when nothing can be asked yet. */
  waitingFor?: string;
}
/** What the permissions group reads and does. An empty list means there is nothing to manage on this computer. */
export interface PermissionsData {
  rows: PermissionRowData[];
  /** The permission being asked for now. */
  pending: string | null;
  /** The plain reason the last request did not work, if it did not. */
  error: string | null;
  request(name: string, label: string): Promise<void>;
}

const PERMISSION_ICONS: Record<string, typeof Bell> = { screen: Monitor, microphone: Mic, automation: Globe, notifications: Bell };

/** The permissions this computer gives Pillow. Renders nothing when there are none to manage. */
export function PermissionsGroupView({ data }: { data: PermissionsData }) {
  if (data.rows.length === 0) return null;
  return <section className="brief-group" aria-labelledby="settings-permissions-heading">
    <h2 className="brief-group-label" id="settings-permissions-heading">Permissions</h2>
    <div className="brief-list">
      {data.rows.map(row => {
        const Icon = PERMISSION_ICONS[row.name] ?? ShieldCheck;
        return <div className="brief-row" key={row.name}>
          <Icon aria-hidden="true" />
          <div className="brief-row-copy">
            <h3 className="brief-row-title">{row.label}</h3>
            <p className="brief-row-sub">{row.waitingFor ?? row.sub}</p>
          </div>
          <span className="brief-state" data-tone={row.allowed ? "good" : "bad"}>{row.allowed ? "Allowed" : "Not allowed"}</span>
          {!row.allowed && row.grant && <button type="button" className="brief-act" disabled={data.pending !== null}
            aria-label={`${row.grant === "pane" ? "Open settings" : "Allow"}: ${row.label}`}
            onClick={() => void data.request(row.name, row.label)}>{row.grant === "pane" ? "Open settings" : "Allow"}</button>}
        </div>;
      })}
    </div>
    <p className="brief-page-note brief-extras-note" role="status" aria-live="polite" data-error={data.error ? true : undefined}>{data.error ?? ""}</p>
  </section>;
}

const PERMISSION_SUBS: Record<string, string> = {
  accessibility: "Lets Pillow use keyboard shortcuts and control your apps.",
  screen: "Lets Pillow see your screen.",
  microphone: "Lets Pillow hear you when you use your voice.",
  automation: "Lets Pillow see which site is open in your browser.",
  notifications: "Lets Pillow tell you when something needs a decision.",
};

/** The live group. It reads the computer's permissions the way the old setup screen did, and checks again every two seconds. */
export function PermissionsGroup() {
  const permissions = useSystemPermissions(true);
  const rows = permissions.report ? displayRows(permissions.report).filter(row => row.hasState || row.actionable).map(row => ({
    name: row.name,
    label: row.label,
    sub: PERMISSION_SUBS[row.name] ?? "",
    allowed: row.status === "granted",
    grant: row.actionable ? (row.grant === "pane" ? "pane" as const : "prompt" as const) : undefined,
    waitingFor: row.waitingFor,
  })) : [];
  return <PermissionsGroupView data={{
    rows,
    pending: permissions.pending,
    error: permissions.requestError,
    request: async (name, label) => { await permissions.request(name, label); },
  }} />;
}

// ── Setup ──────────────────────────────────────────────────────────────

/** What the setup group does. */
export interface SetupData {
  /** Clears the setup answers so the first-run steps start over. */
  runAgain(): Promise<Result>;
}

/** One row that starts the first-run setup over, after a second click. */
export function SetupGroupView({ data }: { data: SetupData }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setError(null);
    try {
      const result = await data.runAgain();
      if (!result.ok) setError(failed(result.message));
    } finally {
      setBusy(false); setConfirm(false);
    }
  };
  return <section className="brief-group" aria-labelledby="settings-setup-heading">
    <h2 className="brief-group-label" id="settings-setup-heading">Setup</h2>
    <div className="brief-list">
      <div className="brief-row">
        <RotateCcw aria-hidden="true" />
        <div className="brief-row-copy">
          <h3 className="brief-row-title">Run setup again</h3>
          <p className="brief-row-sub">Goes through the first steps again, such as connecting your accounts and allowing this computer.</p>
        </div>
        {confirm
          ? <span className="brief-extras-confirm">
              <button type="button" className="brief-act" data-kind="plain" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
              <button type="button" className="brief-act" data-kind="danger" disabled={busy} onClick={() => void run()}>Run setup again</button>
            </span>
          : <button type="button" className="brief-act" disabled={busy} onClick={() => setConfirm(true)}>Run again</button>}
      </div>
    </div>
    <p className="brief-page-note brief-extras-note" role="status" aria-live="polite" data-error={error ? true : undefined}>{error ?? ""}</p>
  </section>;
}

/** The live group. The page reloads when the reset is done. */
export function SetupGroup() {
  return <SetupGroupView data={{
    runAgain: async () => {
      try { await resetOnboarding("setup"); return { ok: true, message: "" }; }
      catch (error) { return { ok: false, message: error instanceof Error ? error.message : "Something went wrong." }; }
    },
  }} />;
}
