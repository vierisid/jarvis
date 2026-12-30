import React, { useState } from "react";
import { ArrowUpRight, Check } from "lucide-react";
import type { CatalogEntry } from "../../../../src/connectors/catalog";
import { BriefButton, BriefInput } from "../components/controls";
import { PillowFace } from "../components/face/PillowFace";
import { ConnectionIcon } from "./AppIcon";
import type { CustomConnector, CustomConnectorsPort } from "./custom";
import { logoOf } from "./Directory";
import { ConfirmButton } from "./SetupForms";
import { useSignIn } from "./useSignIn";

/** A tool's own name, as words and without the app it belongs to: "notion-create-pages" on Notion's page is "Create pages". */
export function toolLabel(name: string, app = ""): string {
  const own = app.toLowerCase().replace(/[^a-z0-9]+/g, ""), at = name.search(/[_\-.:]/);
  const words = (own && at > 0 && name.slice(0, at).toLowerCase() === own ? name.slice(at + 1) : name).replace(/^[a-z0-9]+[.:](?=.)/i, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_\-.]+/g, " ").trim().toLowerCase();
  return words ? words[0]!.toUpperCase() + words.slice(1) : name;
}
export function ToolList({ tools, app }: { tools: CustomConnector["tools"]; app: string }) {
  const [all, setAll] = useState(false), SHOWN = 6;
  const part = (label: string, rows: CustomConnector["tools"]) => rows.length > 0 && <section className="brief-group">
    <div className="brief-group-label"><h2>{label}</h2></div>
    <ul className="brief-list">{(all ? rows : rows.slice(0, SHOWN)).map((tool) => <li className="brief-row" key={tool.name}>
      <div className="brief-row-copy"><strong className="brief-row-title">{toolLabel(tool.name, app)}</strong>{tool.description && <span className="brief-row-sub" title={tool.description}>{tool.description}</span>}</div></li>)}</ul>
  </section>;
  const reads = tools.filter((tool) => tool.readOnly), changes = tools.filter((tool) => !tool.readOnly);
  return <>{part("Pillow can look at", reads)}{part("Pillow asks you before", changes)}
    {(reads.length > SHOWN || changes.length > SHOWN) && <button type="button" className="brief-act" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${tools.length}`}</button>}</>;
}

/** One service: what it is, one button to connect it, and what a person can ask for. */
export function ServicePage({ entry, connector, port, heading, tellPillow, onChanged, workflows }: {
  entry: CatalogEntry;
  connector: Extract<CustomConnector, { transport: "http" }> | null;
  port: CustomConnectorsPort;
  /** The page's own heading, which takes the focus when the page opens. */
  heading: React.Ref<HTMLHeadingElement>;
  /** Puts words in the message box of the chat with Pillow. */
  tellPillow?: (text: string) => void;
  onChanged: () => void;
  /** The account a workflow uses for the same service, which is a separate thing. */
  workflows?: React.ReactNode;
}) {
  const [key, setKey] = useState(""), [busy, setBusy] = useState(false), [note, setNote] = useState(""), [fresh, setFresh] = useState(false);
  const signIn = useSignIn(port, () => { setFresh(true); onChanged(); });
  const { state } = signIn, ended = connector?.signedIn === false, ready = !!connector && !ended, waiting = state.step === "waiting";
  const saveKey = async (event: React.FormEvent) => {
    event.preventDefault();
    const value = key.trim(), how = entry.key!;
    if (!value || busy) return;
    setBusy(true); setNote("");
    try {
      const answer = await port.save({ name: entry.name, transport: "http", url: entry.url, headers: [{ key: how.header, value: how.prefix + value }] }, null);
      if (answer.ok) { setKey(""); setFresh(true); onChanged(); }
      else setNote(answer.kind === "refused" ? `${entry.name} did not accept this key. Check that you copied all of it.` : answer.message);
    } catch { setNote("Pillow did not answer. Try again."); }
    setBusy(false);
  };
  const remove = async () => {
    setBusy(true); setNote("");
    if (await port.remove(connector!.id).catch(() => false)) { setFresh(false); onChanged(); } else setNote(`Could not disconnect ${entry.name}. Try again.`);
    setBusy(false);
  };
  return <div className="brief-service">
    <header className="brief-service-head">
      <span className="brief-service-logos" data-joined={ready && fresh ? "true" : waiting ? "waiting" : undefined}>
        <ConnectionIcon icon="service" iconUrl={logoOf(entry)} size="xl" />
        {(waiting || (ready && fresh)) && <><i aria-hidden="true" /><span className="brief-service-face"><PillowFace size={40} mood={ready ? "happy" : "think"} /></span></>}
      </span>
      <div className="brief-service-title">
        <div><h1 tabIndex={-1} ref={heading}>{entry.name}</h1><p>{entry.line}</p></div>
        {ready ? <span className="brief-service-on"><Check size={18} strokeWidth={2.2} aria-hidden="true" />Connected</span>
          : waiting ? <BriefButton variant="secondary" onClick={signIn.cancel}>Cancel</BriefButton>
          : entry.access !== "key" && <BriefButton variant="primary" state={state.step === "opening" ? "pending" : "idle"} icon={state.step === "opening" ? undefined : null}
              onClick={() => void signIn.start(connector ? { id: connector.id } : { service: entry.id })}>{ended ? "Sign in again" : "Connect"}</BriefButton>}
      </div>
    </header>
    {ended && !waiting && <p className="brief-service-note" role="status"><mark className="brief-marker">{entry.name} ended the sign-in.</mark> Sign in again to keep using it.</p>}
    {waiting && <p className="brief-service-note" role="status">{state.blocked ? "Your browser blocked the new tab. " : `Finish signing in to ${entry.name} in the tab that opened. `}
      <a href={state.page} target="_blank" rel="noopener noreferrer">{state.blocked ? "Open the sign-in page" : "Open it again"}<ArrowUpRight size={14} aria-hidden="true" /></a></p>}
    {state.step === "failed" && <p className="brief-service-note" data-tone="bad" role="alert">{state.message}</p>}
    {entry.key && !ready && <form className="brief-service-key" onSubmit={(event) => void saveKey(event)}>
      <BriefInput label={entry.key.hint} type="password" autoComplete="off" value={key} onChange={(event) => { setKey(event.target.value); setNote(""); }} />
      <BriefButton type="submit" variant="primary" disabled={!key.trim()} state={busy ? "pending" : "idle"}>Connect</BriefButton>
      <p>You make one on the <a href={entry.key.page} target="_blank" rel="noopener noreferrer">{entry.name} site<ArrowUpRight size={14} aria-hidden="true" /></a>. Pillow stores it encrypted and never shows it again.</p>
    </form>}
    {note && <p className="brief-service-note" data-tone="bad" role="alert">{note}</p>}

    <section className="brief-group"><div className="brief-group-label"><h2>{ready ? "Try asking" : "Once connected, you can ask"}</h2></div>
      <ul className="brief-service-ask">{entry.ask.map((text) => <li key={text}>{ready && tellPillow
        ? <button type="button" onClick={() => tellPillow(`In ${entry.name}: ${text}`)}>{text}<ArrowUpRight size={16} aria-hidden="true" /></button> : <span>{text}</span>}</li>)}</ul></section>
    {ready ? <ToolList tools={connector.tools} app={entry.name} />
      : <p className="brief-service-small">Pillow reads by itself and asks you before it changes anything. It talks straight to {new URL(entry.url).host}, which {entry.name} runs.</p>}
    {workflows}
    {connector && <ConfirmButton label="Disconnect" yes="Disconnect" busy={busy} question={`Disconnect ${entry.name}? Pillow can no longer use it.`} onConfirm={() => void remove()} />}
  </div>;
}
