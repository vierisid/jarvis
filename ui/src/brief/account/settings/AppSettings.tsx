import { SpeechProviderRowsView } from "./GeneralExtras";
import type { STTProvider } from "../../../v2/rooms/settings/useSettingsData";
import React, { useState } from "react";
import { Languages, Power, RotateCw } from "lucide-react";
import { BriefSelect } from "../../components/controls";
import { useSettingsData } from "../../../v2/rooms/settings/useSettingsData";

type Result = { ok: boolean; message: string };
/** What the two groups read and do. The live page fills it from the settings the old dashboard already used. */
export interface AppSettingsData {
  /** Whether Pillow is set to start with the computer. Null when that cannot be read. */
  startsAtLogin: boolean | null;
  canRestart: boolean;
  restart(): Promise<Result>;
  /** The language speech is written down in; "" lets Pillow detect it. Null when there is no choice to make. */
  language: string | null;
  setLanguage(language: string): Promise<Result>;
}

/** The names each language gives itself, so the right one is easy to find. */
const LANGUAGES: readonly (readonly [string, string])[] = [
  ["en", "English"], ["it", "Italiano"], ["es", "Español"], ["fr", "Français"], ["de", "Deutsch"], ["pt", "Português"],
  ["nl", "Nederlands"], ["pl", "Polski"], ["tr", "Türkçe"], ["ru", "Русский"], ["ar", "العربية"], ["hi", "हिन्दी"],
  ["ja", "日本語"], ["ko", "한국어"], ["zh", "中文"],
];

/** Startup and voice: the settings of the app on this computer. Each is saved or done as it is used. */
/** `voice` is the speech to text rows, drawn first in the Voice list. */
export function AppSettingsView({ data, voice }: { data: AppSettingsData; voice?: React.ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState<{ where: "startup" | "voice"; text: string } | null>(null);
  const run = async (where: "startup" | "voice", work: () => Promise<Result>, done: string) => {
    setBusy(true);
    try {
      const result = await work();
      setNote({ where, text: result.ok ? done : `That did not work: ${result.message}` });
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };
  return <>
    {(data.startsAtLogin !== null || data.canRestart) && <section className="brief-group" aria-labelledby="settings-startup-heading">
      <h2 className="brief-group-label" id="settings-startup-heading">Startup</h2>
      <div className="brief-list">
        {data.startsAtLogin !== null && <div className="brief-row">
          <Power aria-hidden="true" />
          <div className="brief-row-copy">
            <h3 className="brief-row-title">Start with this computer</h3>
            <p className="brief-row-sub">{data.startsAtLogin ? "Pillow starts when you sign in and keeps running." : "Pillow runs only while you have it open."}</p>
          </div>
          <span className="brief-settings-state">{data.startsAtLogin ? "On" : "Off"}</span>
        </div>}
        {data.canRestart && <div className="brief-row">
          <RotateCw aria-hidden="true" />
          <div className="brief-row-copy">
            <h3 className="brief-row-title">Restart Pillow</h3>
            <p className="brief-row-sub">This page reconnects after a few seconds.</p>
          </div>
          {confirm
            ? <span className="brief-settings-confirm">
                <button type="button" className="brief-act" data-kind="plain" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
                <button type="button" className="brief-act" disabled={busy} onClick={() => void run("startup", data.restart, "Pillow is restarting.")}>Restart now</button>
              </span>
            : <button type="button" className="brief-act" disabled={busy} onClick={() => setConfirm(true)}>Restart</button>}
        </div>}
      </div>
      <p className="brief-page-note brief-settings-action-status" role="status" aria-live="polite">{note?.where === "startup" ? note.text : ""}</p>
    </section>}
    {(data.language !== null || !!voice) && <section className="brief-group" aria-labelledby="settings-voice-heading">
      <h2 className="brief-group-label" id="settings-voice-heading">Voice</h2>
      <div className="brief-list">
        {voice}
        {data.language !== null && <div className="brief-row brief-settings-voice">
          <Languages aria-hidden="true" />
          <div className="brief-row-copy">
            <h3 className="brief-row-title">Language you speak</h3>
            <p className="brief-row-sub">Detecting it works well. Pick one only if your words come out wrong.</p>
          </div>
          <BriefSelect label="Language you speak" value={data.language} disabled={busy}
            onChange={event => void run("voice", () => data.setLanguage(event.target.value), "Language saved.")}>
            <option value="">Detect it</option>
            {!LANGUAGES.some(([code]) => code === data.language) && data.language !== "" && <option value={data.language}>{data.language}</option>}
            {LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </BriefSelect>
        </div>}
      </div>
      <p className="brief-page-note brief-settings-action-status" role="status" aria-live="polite">{note?.where === "voice" ? note.text : ""}</p>
    </section>}
  </>;
}

/** The live groups. The reads and writes are the ones the old General and voice screens made. */
export function AppSettings() {
  const data = useSettingsData();
  const stt = data.sttCfg;
  // The same read feeds the provider rows and the language row, so a new provider shows in both at once.
  const voice = stt ? <SpeechProviderRowsView key={`${stt.provider}:${stt.local_endpoint ?? ""}:${stt.local_server_type}`} data={{
    provider: stt.provider,
    includedAvailable: stt.usejarvis_available === true,
    hasKey: { openai: stt.has_openai_key, groq: stt.has_groq_key, sarvam: stt.has_sarvam_key },
    endpoint: stt.local_endpoint ?? "",
    serverType: stt.local_server_type,
    save: (provider, extras) => provider === "usejarvis" ? data.resetVoiceProvider("stt") : data.setSTTProvider(provider as STTProvider, extras),
  }} /> : undefined;
  return <AppSettingsView voice={voice} data={{
    startsAtLogin: data.autostart ? data.autostart.installed : null,
    canRestart: data.autostart?.restart_supported === true,
    restart: data.restartDaemon,
    // One provider picks the language itself, so there is nothing to choose with it.
    language: data.sttCfg && data.sttCfg.provider !== "sarvam" ? data.sttCfg.language ?? "" : null,
    setLanguage: data.setSTTLanguage,
  }} />;
}
