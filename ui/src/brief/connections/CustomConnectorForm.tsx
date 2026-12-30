import React, { useEffect, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { BriefButton, BriefIconButton, BriefInput, BriefSegments } from "../components/controls";
import { useSignIn } from "./useSignIn";
import type { CustomConnector, CustomConnectorInput, CustomConnectorsPort, CustomRefusal } from "./custom";

type Row = { id: number; key: string; value: string; saved: boolean };
type Result = { tone: "good" | "bad"; text: string } | null;
let nextRow = 0;
const emptyRow = (key = ""): Row => ({ id: nextRow++, key, value: "", saved: false });
const savedRows = (keys: string[]): Row[] => keys.map((key) => ({ ...emptyRow(key), saved: true }));
const counted = (count: number) => `${count} ${count === 1 ? "tool" : "tools"}`;

/** Add or change one custom connector. Saving connects first, so what is saved has worked. */
export function CustomConnectorForm({ port, connector, localPrograms, onSaved, onRemoved }: {
  port: CustomConnectorsPort;
  connector: CustomConnector | null;
  localPrograms: boolean;
  onSaved: (connector: CustomConnector) => void;
  onRemoved: () => void;
}) {
  const [name, setName] = useState(connector?.name ?? "");
  const [transport, setTransport] = useState<"http" | "stdio">(connector?.transport ?? "http");
  const [url, setUrl] = useState(connector?.transport === "http" ? connector.url : "");
  const [headers, setHeaders] = useState<Row[]>(() => connector?.transport === "http" ? savedRows(connector.headers) : []);
  const [command, setCommand] = useState(connector?.transport === "stdio" ? connector.command : "");
  const [args, setArgs] = useState<Row[]>(() => connector?.transport === "stdio" ? connector.args.map((arg) => emptyRow(arg)) : []);
  const [env, setEnv] = useState<Row[]>(() => connector?.transport === "stdio" ? savedRows(connector.env) : []);
  const [busy, setBusy] = useState<"test" | "save" | "remove" | null>(null);
  const [result, setResult] = useState<Result>(null);
  const [confirming, setConfirming] = useState(false);
  const signIn = useSignIn(port, onSaved), [mayAsk, setMayAsk] = useState(false);
  const form = useRef<HTMLFormElement>(null), wantsKey = useRef(false);
  useEffect(() => {
    if (!wantsKey.current) return;
    wantsKey.current = false;
    form.current?.querySelector<HTMLInputElement>('[data-rows="header"] input[type="password"]')?.focus();
  });

  const changed = <T,>(set: (value: T) => void) => (value: T) => { set(value); setResult(null); setMayAsk(false); };
  const pairs = (rows: Row[]) => rows.filter((row) => row.key.trim() || row.value)
    .map((row) => row.value ? { key: row.key, value: row.value } : { key: row.key });
  const input = (): CustomConnectorInput => transport === "http"
    ? { name, transport, url, headers: pairs(headers) }
    : { name, transport, command, args: args.map((row) => row.key).filter(Boolean), env: pairs(env) };

  const refuse = (answer: CustomRefusal) => {
    setResult({ tone: "bad", text: answer.message });
    if (answer.kind !== "refused" || transport !== "http") return;
    // Without a key so far, most services let a person sign in instead.
    if (!pairs(headers).length && !mayAsk) { setMayAsk(true); setResult({ tone: "bad", text: `${name.trim() || "This server"} wants to know who you are.` }); return; }
    wantKey();
  };
  const wantKey = () => {
    // The server wants a key: put the person where it goes.
    if (!headers.length) setHeaders([emptyRow("Authorization")]);
    wantsKey.current = true;
  };
  const signInThere = async () => {
    setResult(null);
    const refusal = await signIn.start(connector ? { id: connector.id } : { name, url });
    if (refusal?.kind === "refused") wantKey();
  };
  const run = async (kind: "test" | "save" | "remove", work: () => Promise<void>) => {
    if (busy) return;
    setBusy(kind); setResult(null);
    try { await work(); } catch { setResult({ tone: "bad", text: "Pillow did not answer. Try again." }); }
    finally { setBusy(null); }
  };
  const test = () => run("test", async () => {
    const answer = await port.test(input(), connector?.id ?? null);
    if (answer.ok) setResult({ tone: "good", text: `Connected, ${counted(answer.tools)}` }); else refuse(answer);
  });
  const save = () => run("save", async () => {
    const answer = await port.save(input(), connector?.id ?? null);
    if (!answer.ok) return refuse(answer);
    setResult({ tone: "good", text: `Saved. Connected, ${counted(answer.connector.tools.length)}` });
    onSaved(answer.connector);
  });
  const remove = () => run("remove", async () => {
    if (await port.remove(connector!.id)) onRemoved(); else setResult({ tone: "bad", text: "Could not remove this connector. Try again." });
  });

  const typeCommand = (value: string) => {
    if (/^https?:\/\//i.test(value.trim())) { setTransport("http"); setUrl(value.trim()); setCommand(""); setResult(null); return; }
    changed(setCommand)(value);
  };
  // "npx -y some-server" pasted in one piece becomes the command and its arguments.
  const pasteCommand = (event: React.ClipboardEvent) => {
    const words = event.clipboardData.getData("text").trim().split(/\s+/);
    if (command || args.length || words.length < 2 || /["'\\/]/.test(words[0]!)) return;
    if (/["'\\]/.test(words.join(""))) return;
    event.preventDefault();
    setCommand(words[0]!); setArgs(words.slice(1).map((word) => emptyRow(word))); setResult(null);
  };

  const rows = (kind: string, list: Row[], set: (rows: Row[]) => void, placeholder: string, withValue = true) => {
    const update = (id: number, patch: Partial<Row>) => changed(set)(list.map((row) => row.id === id ? { ...row, ...patch } : row));
    const Kind = `${kind[0]!.toUpperCase()}${kind.slice(1)}`;
    return <div className="brief-custom-rows" data-rows={kind}>
      {list.map((row, index) => <div className="brief-custom-row" key={row.id}>
        <input className="brief-custom-input" aria-label={withValue ? `${Kind} ${index + 1} name` : `${Kind} ${index + 1}`} placeholder={placeholder}
          autoComplete="off" spellCheck={false} value={row.key} onChange={(event) => update(row.id, { key: event.target.value, saved: false })} />
        {withValue && <input className="brief-custom-input" type="password" aria-label={`${Kind} ${index + 1} value`}
          placeholder={row.saved ? "Saved" : "Value"} autoComplete="off" value={row.value} onChange={(event) => update(row.id, { value: event.target.value })} />}
        <BriefIconButton size="sm" label={`Remove ${kind} ${index + 1}`} icon={<Trash2 size={15} />}
          onClick={() => changed(set)(list.filter((other) => other.id !== row.id))} />
      </div>)}
      <BriefButton variant="text" size="sm" icon={<Plus size={14} />} onClick={() => changed(set)([...list, emptyRow()])}>Add {kind}</BriefButton>
    </div>;
  };

  const ready = !!name.trim() && !!(transport === "http" ? url : command).trim();
  return <form ref={form} className="brief-custom" onSubmit={(event) => { event.preventDefault(); if (ready) void save(); }}>
    <div className="brief-custom-head">
      {localPrograms && <BriefSegments label="How Pillow reaches it" value={transport}
        options={[{ value: "http", label: "Server URL" }, { value: "stdio", label: "Local program" }]}
        onValueChange={(value) => changed(setTransport)(value as "http" | "stdio")} />}
    </div>
    <div className="brief-custom-card">
      <BriefInput label="Name" placeholder="My connector" maxLength={40} autoComplete="off" value={name} onChange={(event) => changed(setName)(event.target.value)} />
      {transport === "http" ? <>
        <BriefInput label="Server URL" placeholder="https://mcp.example.com/mcp" inputMode="url" autoComplete="off" spellCheck={false}
          value={url} onChange={(event) => changed(setUrl)(event.target.value)} />
        <div><span className="brief-custom-label">Headers</span>{rows("header", headers, setHeaders, "Authorization")}</div>
      </> : <>
        <BriefInput label="Command" placeholder="npx" autoComplete="off" spellCheck={false} value={command}
          onPaste={pasteCommand} onChange={(event) => typeCommand(event.target.value)} />
        <div><span className="brief-custom-label">Arguments</span>{rows("argument", args, setArgs, "-y", false)}</div>
        <div><span className="brief-custom-label">Environment variables</span>{rows("variable", env, setEnv, "API_KEY")}</div>
        <p className="brief-custom-note">This program runs on your computer with your permissions. Add only programs you trust.</p>
      </>}
    </div>
    <div className="brief-custom-actions">
      <p role="status" data-tone={result?.tone}>{busy === "test" || busy === "save" ? "Connecting…" : result?.text}</p>
      <BriefButton variant="secondary" size="sm" disabled={!ready || (!!busy && busy !== "test")} state={busy === "test" ? "pending" : "idle"} onClick={() => void test()}>Test connection</BriefButton>
      <BriefButton type="submit" variant="primary" size="sm" disabled={!ready || (!!busy && busy !== "save")} state={busy === "save" ? "pending" : "idle"}>{connector ? "Save" : "Add connector"}</BriefButton>
    </div>
    {(mayAsk || signIn.state.step !== "idle" || (connector?.transport === "http" && connector.signedIn === false)) && <div className="brief-custom-signin">
      <p role="status">{signIn.state.step === "waiting" ? <>Finish signing in in the other tab. <a href={signIn.state.page} target="_blank" rel="noopener noreferrer">Open it again</a></>
        : signIn.state.step === "failed" ? signIn.state.message : "Sign in on its own page, or add a key as a header above."}</p>
      {signIn.state.step === "waiting" ? <BriefButton variant="secondary" size="sm" onClick={signIn.cancel}>Cancel</BriefButton>
        : <BriefButton variant="primary" size="sm" disabled={!ready} state={signIn.state.step === "opening" ? "pending" : "idle"} onClick={() => void signInThere()}>Sign in</BriefButton>}
    </div>}
    {connector && <>
      <div className="brief-custom-head"><h2>Tools</h2></div>
      <ul className="brief-list">{connector.tools.map((tool) => <li className="brief-row" key={tool.name}>
        <div className="brief-row-copy"><strong className="brief-row-title">{tool.name}</strong>{tool.description && <span className="brief-row-sub">{tool.description}</span>}</div>
        <span className="brief-state" data-tone="quiet">{tool.readOnly ? "Only reads" : "Asks you first"}</span>
      </li>)}</ul>
      <div className="brief-custom-remove" role={confirming ? "alertdialog" : undefined} aria-label={confirming ? "Confirm removing this connector" : undefined}>
        {confirming ? <>
          <p>Remove {connector.name}? Pillow can no longer use it, and its saved keys are deleted.</p>
          <BriefButton variant="secondary" size="sm" disabled={!!busy} autoFocus onClick={() => setConfirming(false)}>Keep</BriefButton>
          <BriefButton variant="danger" size="sm" disabled={!!busy} onClick={() => void remove()}>Remove</BriefButton>
        </> : <BriefButton variant="secondary" size="sm" disabled={!!busy} onClick={() => setConfirming(true)}>Remove connector</BriefButton>}
      </div>
    </>}
  </form>;
}
