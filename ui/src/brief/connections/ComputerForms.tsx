import React, { useState } from "react";
import { ChevronDown } from "lucide-react";
import { BriefButton, BriefInput, BriefSwitch, BriefTextarea } from "../components/controls";
import { manualUpdateHint, requestSidecarUpdate, updateActionFor, updateInProgress, updatePending, updateProgressLabel } from "../../v2/shell/sidecar-update";
import type { SidecarInfo } from "../../v2/rooms/settings/useSettingsData";
import { Actions, ConfirmButton, useRead, useWork, Waiting } from "./SetupForms";
import type { SetupCall } from "./setup-calls";

/** A hosted Pillow adds computers by signing in on them; on your own computer a one-time command does it. */
export function AddComputer({ call, hosted, onChanged }: { call: SetupCall; hosted: boolean; onChanged: () => void }) {
  const { busy, result, setResult, run } = useWork();
  const [name, setName] = useState(""), [added, setAdded] = useState<{ name: string; command: string } | null>(null);
  if (hosted) return <div className="brief-custom"><div className="brief-custom-card"><ol className="brief-setup-steps">
    <li>Install Pillow on the other computer.</li><li>Sign in there with the same account.</li><li>The computer appears here by itself.</li></ol></div></div>;
  if (added) return <div className="brief-custom"><div className="brief-custom-card">
    <p className="brief-custom-note">Run this on {added.name}. It is shown only once, and anyone who has it can connect as this computer.</p>
    <code className="brief-setup-code">{added.command}</code></div>
    <Actions result={result}><BriefButton variant="primary" size="sm" onClick={() => {
      const failed = () => setResult({ tone: "bad", text: "Could not copy. Select the command and copy it yourself." });
      if (!navigator.clipboard) return failed();
      navigator.clipboard.writeText(added.command).then(() => setResult({ tone: "good", text: "Copied." }), failed);
    }}>Copy command</BriefButton></Actions></div>;
  return <form className="brief-custom" onSubmit={(event) => { event.preventDefault(); void run("add", async () => {
    const answer = await call<{ token: string; sidecar?: { name?: string } }>("/api/sidecars/enroll", "POST", { name: name.trim() });
    setAdded({ name: answer.sidecar?.name ?? name.trim(), command: `jarvis --token ${answer.token}` }); onChanged();
  }); }}>
    <div className="brief-custom-card"><BriefInput label="Name" placeholder="Work laptop" maxLength={80} autoComplete="off" value={name} onChange={(event) => { setName(event.target.value); setResult(null); }} /></div>
    <Actions result={result}><BriefButton type="submit" variant="primary" size="sm" disabled={!name.trim()} state={busy ? "pending" : "idle"}>Get the command</BriefButton></Actions>
  </form>;
}

interface ComputerConfig { capabilities: string[]; [section: string]: any }
const USES: [string, string, string][] = [
  ["terminal", "Run commands", "In the terminal"], ["filesystem", "Files", "Read and change files"], ["desktop", "Control apps", "Click and type in apps"],
  ["browser", "Browser", "Open and use web pages"], ["clipboard", "Clipboard", "Read and set what is copied"], ["screenshot", "Screenshots", "See the screen when asked"],
  ["system_info", "System details", "Read its name, system and load"], ["awareness", "Screen awareness", "Notice what you work on over time"]];
const LIMITS: { section: string; key: string; label: string; kind: "list" | "number" | "text" }[] = [
  { section: "terminal", key: "blocked_commands", label: "Blocked commands, one per line", kind: "list" },
  { section: "filesystem", key: "blocked_paths", label: "Blocked folders and files, one per line", kind: "list" },
  { section: "filesystem", key: "max_file_size_kb", label: "Largest file (KB)", kind: "number" },
  { section: "terminal", key: "timeout_ms", label: "Stop a command after (ms)", kind: "number" },
  { section: "terminal", key: "default_shell", label: "Shell", kind: "text" },
  { section: "browser", key: "profile_dir", label: "Browser profile folder", kind: "text" },
  { section: "browser", key: "cdp_port", label: "Browser control port", kind: "number" },
  { section: "awareness", key: "screen_interval_ms", label: "Look at the screen every (ms)", kind: "number" },
  { section: "awareness", key: "window_interval_ms", label: "Check the open window every (ms)", kind: "number" },
  { section: "awareness", key: "min_change_threshold", label: "Smallest screen change to notice", kind: "number" },
  { section: "awareness", key: "stuck_threshold_ms", label: "Offer help when stuck for (ms)", kind: "number" }];

export function ComputerForm({ call, id, name, canRevoke, onChanged, onClose }: {
  call: SetupCall; id: string; name: string; canRevoke: boolean; onChanged: () => void; onClose: () => void;
}) {
  const { data, failed, again } = useRead(async () => {
    const list = await call<any>("/api/sidecars");
    const computer = (Array.isArray(list) ? list : list.sidecars ?? []).find((item: SidecarInfo) => item.id === id) as SidecarInfo | undefined;
    const config = computer?.connected ? await call<ComputerConfig>(`/api/sidecars/${encodeURIComponent(id)}/config`).catch(() => null) : null;
    return { computer, config };
  }, [call, id]);
  const { busy, result, run } = useWork();
  const [draft, setDraft] = useState<Record<string, string>>({}), [limits, setLimits] = useState(false);
  if (!data) return <Waiting failed={failed} again={again} />;
  const { computer, config } = data;
  if (!computer) return <p className="brief-custom-note" role="status">This computer is no longer connected to Pillow.</p>;

  const patch = async (change: Record<string, unknown>) => { await call(`/api/sidecars/${encodeURIComponent(id)}/config`, "PATCH", change); await again(); };
  const action = updateActionFor(computer), updating = updateInProgress(computer.update_state);
  const canUpdate = computer.connected && computer.update_available && !updatePending(computer);
  const missing = new Map((computer.unavailable_capabilities ?? []).map((item) => [item.name, item.reason]));
  const shown = (limit: typeof LIMITS[number]) => draft[`${limit.section}.${limit.key}`] ?? (limit.kind === "list" ? (config?.[limit.section]?.[limit.key] ?? []).join("\n") : String(config?.[limit.section]?.[limit.key] ?? ""));
  const saveLimits = () => run("limits", async () => {
    const change: Record<string, any> = {};
    for (const limit of LIMITS) {
      const typed = draft[`${limit.section}.${limit.key}`];
      if (typed === undefined) continue;
      const value = limit.kind === "list" ? typed.split("\n").map((line) => line.trim()).filter(Boolean) : limit.kind === "number" ? Number(typed) : typed.trim();
      if (limit.kind === "number" && (!typed.trim() || !Number.isFinite(value) || (value as number) < 0)) throw new Error(`"${limit.label}" must be a number.`);
      change[limit.section] = { ...change[limit.section], [limit.key]: value };
    }
    await patch(change); setDraft({});
    return "Saved.";
  });
  return <div className="brief-custom">
    <div className="brief-custom-card brief-setup-gap">
      <dl className="brief-setup-facts">
        <div><dt>Status</dt><dd>{computer.connected ? "Connected" : "Offline"}</dd></div>
        {computer.os && <div><dt>System</dt><dd>{[computer.hostname, computer.os].filter(Boolean).join(", ")}</dd></div>}
        {computer.version && <div><dt>Version</dt><dd>{computer.version}</dd></div>}
        {computer.last_seen_at && !computer.connected && <div><dt>Last seen</dt><dd>{new Date(computer.last_seen_at).toLocaleString()}</dd></div>}
      </dl>
      {updating ? <p className="brief-custom-note">Updating: {updateProgressLabel(computer.update_state)}</p>
        : canUpdate && (action === "manual" ? <p className="brief-custom-note">Version {computer.latest_version} is out. To update, run this on {name}: <code>{manualUpdateHint(computer)}</code></p>
          : <div className="brief-setup-row"><div><strong>Update to {computer.latest_version ?? "the newest version"}</strong>
            <span>{computer.update_state?.phase === "failed" ? `The last update failed: ${computer.update_state.error ?? "unknown reason"}` : action === "prompt" ? `You confirm it on ${name}.` : "It restarts for a few seconds."}</span></div>
            <BriefButton variant="secondary" size="sm" disabled={!!busy} state={busy === "update" ? "pending" : "idle"} onClick={() => void run("update", async () => {
              const answer = await requestSidecarUpdate(computer, action, ((path: string, init?: RequestInit) => call(path, (init?.method ?? "GET") as "POST")
                .then((body) => Response.json(body), (error: Error) => Response.json({ error: error.message }, { status: 400 }))) as typeof fetch);
              if (!answer.ok) throw new Error(answer.message);
              await again(); return answer.message;
            })}>Update</BriefButton></div>)}
    </div>
    {config ? <>
      <div className="brief-custom-head"><h2>What Pillow may use here</h2></div>
      <div className="brief-custom-card brief-setup-gap">{USES.map(([key, label, hint]) => <div className="brief-setup-row" key={key}>
        <div><strong>{label}</strong><span>{missing.get(key) ?? hint}</span></div>
        <BriefSwitch label={label} checked={config.capabilities.includes(key)} disabled={!!busy} onCheckedChange={(on) => void run("use", () =>
          patch({ capabilities: on ? [...config.capabilities, key] : config.capabilities.filter((item) => item !== key) }))} />
      </div>)}</div>
      <div className="brief-list brief-setup-gap"><button type="button" className="brief-row" data-fold aria-expanded={limits} onClick={() => setLimits((open) => !open)}>
        <span className="brief-row-copy"><span className="brief-row-title">Limits</span>
          <span className="brief-row-sub">Blocked commands and folders, time limits and file sizes.</span></span><ChevronDown aria-hidden="true" /></button></div>
      {limits && <form onSubmit={(event) => { event.preventDefault(); void saveLimits(); }}><div className="brief-custom-card">
          {LIMITS.filter((limit) => config[limit.section]).map((limit) => {
            const key = `${limit.section}.${limit.key}`, props = { label: limit.label, value: shown(limit), spellCheck: false, autoComplete: "off",
              onChange: (event: { target: { value: string } }) => setDraft({ ...draft, [key]: event.target.value }) };
            return limit.kind === "list" ? <BriefTextarea key={key} rows={3} {...props} /> : <BriefInput key={key} inputMode={limit.kind === "number" ? "decimal" : undefined} {...props} />;
          })}</div>
          <Actions result={null}><BriefButton type="submit" variant="primary" size="sm" disabled={!Object.keys(draft).length || !!busy} state={busy === "limits" ? "pending" : "idle"}>Save limits</BriefButton></Actions>
        </form>}
    </> : <p className="brief-custom-note">{computer.connected ? "Its settings could not be read. Try again in a moment." : "Its settings can be changed while it is connected."}</p>}
    <Actions result={result} />
    {canRevoke && <ConfirmButton label="Remove computer" yes="Remove" busy={!!busy} question={`Remove ${name}? Pillow loses access to it, and workflows that run on it pause.`}
      onConfirm={() => void run("remove", async () => { await call(`/api/sidecars/${encodeURIComponent(id)}`, "DELETE"); onChanged(); onClose(); })} />}
  </div>;
}
