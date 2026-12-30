import React, { useState } from "react";
import { BriefButton, BriefInput, BriefSelect, BriefSwitch } from "../../components/controls";
import {
  KEY_BASED_KINDS, LLM_PROVIDER_KINDS, LLM_PROVIDER_KIND_LABELS, OPTIONAL_BASE_URL_KINDS, OPTIONAL_KEY_KINDS, URL_BASED_KINDS,
  parseModelRef, sendsAuthHeader, useSettingsData,
  type LLMConfig, type LLMConfigProviderView, type LLMProviderKind, type LLMTier,
} from "../../../v2/rooms/settings/useSettingsData";
import {
  DEFAULT_BASE_URLS, pickerProviders, providerModels, useLiveProviderCatalogs, useOllamaModels, type CatalogStatus,
} from "../../../v2/rooms/settings/tabs/LLMTab";
import "../account.css";
import "./ai.css";

type Result = { ok: boolean; message: string };
type ProviderInput = { kind?: LLMProviderKind; api_key?: string; base_url?: string; auth_header?: string };
type TestInput = { kind?: LLMProviderKind; apiKey?: string; baseUrl?: string; authHeader?: string };

/** What the page reads and does. The live page fills it from the settings calls the old provider screen already used. */
export interface AiData {
  /** Null until the saved setup is read. */
  llm: LLMConfig | null;
  /** The providers a model can be picked from: the user's own and, on a hosted plan, Pillow AI. */
  providers: Record<string, LLMConfigProviderView>;
  models(name: string): string[];
  catalogStatus: Record<string, CatalogStatus>;
  retryCatalogs(): void;
  saveProvider(name: string, input: ProviderInput): Promise<Result>;
  removeProvider(name: string): Promise<Result>;
  testProvider(name: string, input: TestInput): Promise<Result>;
  setDefault(ref: string | null): Promise<Result>;
  setTier(tier: LLMTier, ref: string | null): Promise<Result>;
  setMode(mode: "single" | "multi-tier"): Promise<Result>;
}

const HOSTED: LLMProviderKind = "usejarvis_ai";
const OTHER = "__other__";
const TASKS: readonly { id: LLMTier; title: string; sub: string }[] = [
  { id: "conversation", title: "Chat", sub: "Talks with you and hands harder work on." },
  { id: "high", title: "Hard tasks", sub: "Planning, long reasoning and deep code work." },
  { id: "medium", title: "Everyday tasks", sub: "Tools, workflows and structured work." },
  { id: "low", title: "Quick tasks", sub: "Sorting, summaries and other short calls." },
];
const providerTitle = (name: string, entry: LLMConfigProviderView) => name === entry.kind ? LLM_PROVIDER_KIND_LABELS[entry.kind] : name;
const failed = (text: string) => `That did not work: ${text}`;
const trimUrl = (value: string) => value.trim().replace(/\/+$/, "");

/** One dropdown of every model, grouped by provider. "Other model" takes a name the list does not hold. */
function ModelPick({ label, value, unset, data, busy, onPick }: {
  label: string; value: string | null; unset: string; data: AiData; busy: boolean; onPick(ref: string | null): void;
}) {
  const names = Object.keys(data.providers).sort();
  const own = names.filter(name => data.providers[name]!.kind !== HOSTED);
  const [other, setOther] = useState(false);
  const [otherProvider, setOtherProvider] = useState("");
  const [otherModel, setOtherModel] = useState("");
  const current = parseModelRef(value);
  if (other) {
    const provider = own.includes(otherProvider) ? otherProvider : own[0] ?? "";
    return <span className="brief-ai-pick" data-other="true">
      <BriefSelect label={`${label}: provider`} value={provider} onChange={event => setOtherProvider(event.target.value)}>
        {own.map(name => <option key={name} value={name}>{providerTitle(name, data.providers[name]!)}</option>)}
      </BriefSelect>
      <BriefInput label={`${label}: model name`} placeholder="Model name" value={otherModel} autoComplete="off" spellCheck={false}
        onChange={event => setOtherModel(event.target.value)} />
      <BriefButton className="brief-act" data-kind="plain" variant="text" onClick={() => setOther(false)}>Cancel</BriefButton>
      <BriefButton className="brief-act" disabled={busy || !provider || !otherModel.trim()}
        onClick={() => { onPick(`${provider}:${otherModel.trim()}`); setOther(false); setOtherModel(""); }}>Use</BriefButton>
    </span>;
  }
  return <span className="brief-ai-pick">
    <BriefSelect label={label} value={value ?? ""} disabled={busy} onChange={event => {
      const next = event.target.value;
      if (next === OTHER) setOther(true); else if (next) onPick(next);
    }}>
      {!value && <option value="" disabled>{unset}</option>}
      {value && !(current && data.providers[current.provider]) && <option value={value}>{current?.model ?? value}</option>}
      {names.map(name => {
        const entry = data.providers[name]!, listed = data.models(name);
        const models = current?.provider === name && !listed.includes(current.model) ? [current.model, ...listed] : listed;
        if (!models.length) return entry.kind !== HOSTED ? null : <optgroup key={name} label="Pillow AI">
          <option value="__wait__" disabled>{data.catalogStatus[name] === "failed" ? "Your plan's models could not be loaded" : "Loading your plan's models"}</option>
        </optgroup>;
        return <optgroup key={name} label={providerTitle(name, entry)}>
          {models.map(model => <option key={model} value={`${name}:${model}`}>{model}</option>)}
        </optgroup>;
      })}
      {own.length > 0 && <option value={OTHER}>Other model…</option>}
    </BriefSelect>
    {value && <BriefButton className="brief-act" data-kind="plain" variant="text" disabled={busy} aria-label={`Clear ${label}`}
      onClick={() => onPick(null)}>Clear</BriefButton>}
  </span>;
}

/** The fields for one provider, opened in its own row. With no `entry` it adds a new one. */
function ProviderForm({ data, name, entry, existing, onDone }: {
  data: AiData; name?: string; entry?: LLMConfigProviderView; existing: readonly string[]; onDone(saved?: string): void;
}) {
  const [kind, setKind] = useState<LLMProviderKind>(entry?.kind ?? "anthropic");
  const [newName, setNewName] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(entry?.base_url ?? "");
  const [authHeader, setAuthHeader] = useState(entry?.auth_header ?? "Authorization");
  const usesUrl = URL_BASED_KINDS.has(kind), optionalUrl = OPTIONAL_BASE_URL_KINDS.has(kind);
  const [custom, setCustom] = useState(optionalUrl && Boolean(entry?.base_url));
  const [busy, setBusy] = useState<"test" | "save" | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const supportsUrl = usesUrl || (optionalUrl && custom);
  const usesKey = KEY_BASED_KINDS.has(kind), needsKey = usesKey && !OPTIONAL_KEY_KINDS.has(kind);
  const sendsHeader = sendsAuthHeader(kind, supportsUrl);
  const target = name ?? (newName.trim() || kind);
  const taken = !entry && (existing.includes(target) || target === HOSTED);
  // A key saved for one address must not be sent to another, so a changed address asks for the key again.
  const addressChanged = !!entry && (usesUrl || optionalUrl) && entry.has_api_key
    && (supportsUrl ? trimUrl(baseUrl) : "") !== trimUrl(entry.base_url ?? "");
  const headerChanged = !!entry && sendsHeader && authHeader !== (entry.auth_header ?? "Authorization");
  const incomplete = entry
    ? (custom && !baseUrl.trim()) || (addressChanged && !apiKey)
    : taken || (needsKey && !apiKey) || (supportsUrl && !baseUrl.trim());
  const unchanged = !!entry && !apiKey && baseUrl === (entry.base_url ?? "") && !headerChanged;
  const edit = <T,>(set: (value: T) => void) => (value: T) => { set(value); setNote(null); };

  const test = async () => {
    setBusy("test"); setNote(null);
    // Back on the provider's own address, a header kept from a gateway would send the key as the wrong credential.
    const url = entry ? (optionalUrl ? (custom ? baseUrl : "") : baseUrl || undefined) : supportsUrl ? baseUrl || undefined : undefined;
    const result = await data.testProvider(target, {
      kind, apiKey: apiKey || undefined, baseUrl: url,
      ...(sendsHeader ? { authHeader } : entry && url === "" ? { authHeader: "" } : {}),
    });
    setNote({ ok: result.ok, text: result.ok ? "Connected." : `Could not connect: ${result.message}` });
    setBusy(null);
  };
  const save = async () => {
    setBusy("save"); setNote(null);
    const input: ProviderInput = entry ? {} : { kind };
    if (apiKey) input.api_key = apiKey;
    if (entry ? usesUrl || optionalUrl : Boolean(baseUrl)) input.base_url = supportsUrl ? baseUrl : "";
    if (sendsHeader) input.auth_header = authHeader;
    if (entry && input.base_url === "") input.auth_header = "";
    const result = await data.saveProvider(target, input);
    setBusy(null);
    if (result.ok) onDone(entry ? "Provider saved." : "Provider added."); else setNote({ ok: false, text: failed(result.message) });
  };

  return <div className="brief-ai-form">
    {!entry && <BriefSelect label="Provider" value={kind} onChange={event => {
      setKind(event.target.value as LLMProviderKind); setApiKey(""); setBaseUrl(""); setCustom(false); setNote(null);
    }}>
      {LLM_PROVIDER_KINDS.map(option => <option key={option} value={option}>{LLM_PROVIDER_KIND_LABELS[option]}</option>)}
    </BriefSelect>}
    {!entry && (existing.includes(kind) || newName !== "") && <BriefInput label="Name" placeholder={kind} value={newName} autoComplete="off" spellCheck={false}
      error={taken ? "You already have one with this name. Give this one another name." : undefined}
      onChange={event => edit(setNewName)(event.target.value)} />}
    {optionalUrl && <div className="brief-ai-form-switch">
      <span>Use my own address for {LLM_PROVIDER_KIND_LABELS[kind]}</span>
      <BriefSwitch label={`Use my own address for ${LLM_PROVIDER_KIND_LABELS[kind]}`} checked={custom}
        onCheckedChange={on => { setCustom(on); setApiKey(""); setBaseUrl(""); setNote(null); }} />
    </div>}
    {usesKey && <BriefInput type="password" autoComplete="off" value={apiKey}
      label={optionalUrl && custom ? "Access token" : needsKey ? "API key" : "API key (optional)"}
      placeholder={entry?.has_api_key ? "Saved. Type a new one to replace it." : "Paste your key"}
      hint={addressChanged && !apiKey ? "Enter the key again to test or save a new address." : undefined}
      onChange={event => edit(setApiKey)(event.target.value)} />}
    {supportsUrl && <BriefInput label="Address" autoComplete="off" spellCheck={false} value={baseUrl}
      placeholder={DEFAULT_BASE_URLS[kind] ?? "https://gateway.example.com"}
      hint={kind === "anthropic" ? "Pillow adds /v1/messages to it." : undefined}
      onChange={event => edit(setBaseUrl)(event.target.value)} />}
    {sendsHeader && <BriefSelect label="Send the key as" value={authHeader} onChange={event => edit(setAuthHeader)(event.target.value)}>
      <option value="Authorization">Authorization: Bearer</option>
      <option value="x-api-key">x-api-key</option>
    </BriefSelect>}
    <div className="brief-ai-form-actions">
      <BriefButton className="brief-act" data-kind="primary" disabled={busy !== null || incomplete || unchanged} onClick={() => void save()}>
        {busy === "save" ? "Saving" : entry ? "Save" : "Add"}</BriefButton>
      <BriefButton className="brief-act" disabled={busy !== null || incomplete} onClick={() => void test()}>
        {busy === "test" ? "Testing" : "Test"}</BriefButton>
      <BriefButton className="brief-act" data-kind="plain" variant="text" disabled={busy !== null} onClick={() => onDone()}>Cancel</BriefButton>
      <span className="brief-ai-result" role="status" aria-live="polite" data-error={note ? !note.ok : undefined}>{note?.text}</span>
    </div>
  </div>;
}

/** Model, providers and models by task. Each change is saved as it is made. */
export function AiView({ data }: { data: AiData }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ where: "model" | "providers" | "tasks"; ok: boolean; text: string } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const run = async (where: "model" | "providers" | "tasks", work: () => Promise<Result>, done: string) => {
    setBusy(true);
    try {
      const result = await work();
      setNote({ where, ok: result.ok, text: result.ok ? done : failed(result.message) });
    } finally {
      setBusy(false); setRemoving(null);
    }
  };
  const status = (where: "model" | "providers" | "tasks", idle = "") =>
    <p className="brief-page-note" role="status" aria-live="polite" data-error={note?.where === where && !note.ok ? true : undefined}>
      {note?.where === where ? note.text : idle}</p>;
  const { llm } = data;
  if (!llm) return <section className="brief-group" aria-label="Model">
    <div className="brief-list"><div className="brief-row"><span className="brief-row-sub">Loading…</span></div></div>
  </section>;

  const names = Object.keys(data.providers).sort(), own = names.filter(name => data.providers[name]!.kind !== HOSTED);
  const multi = llm.mode === "multi-tier";
  const current = parseModelRef(llm.default), currentEntry = current ? data.providers[current.provider] : undefined;
  const listed = current ? data.models(current.provider) : [];
  const retired = currentEntry?.kind === "nvidia" && data.catalogStatus[current!.provider] === "ok" && listed.length > 0 && !listed.includes(current!.model);
  const stale = names.filter(name => (data.providers[name]!.kind === HOSTED || data.providers[name]!.kind === "nvidia")
    && (data.catalogStatus[name] === "failed" || data.catalogStatus[name] === "degraded"));
  const unsetTask = (tier: LLMTier) => {
    const hint = llm.effective?.tiers[tier];
    if (!hint?.ref || hint.source === "choice") return llm.default ? "Uses the model above" : "Choose a model";
    return `${hint.source === "plan" ? "Plan default" : "Default"}: ${parseModelRef(hint.ref)?.model ?? hint.ref}`;
  };
  const state = (entry: LLMConfigProviderView) => {
    const needsKey = KEY_BASED_KINDS.has(entry.kind) && !OPTIONAL_KEY_KINDS.has(entry.kind);
    return needsKey && !entry.has_api_key ? "Key missing" : URL_BASED_KINDS.has(entry.kind) && !entry.base_url?.trim() ? "Address missing" : "Ready";
  };

  return <>
    {names.length > 0 && <section className="brief-group" aria-labelledby="ai-model-heading">
      <h2 className="brief-group-label" id="ai-model-heading">Model</h2>
      <div className="brief-list">
        <div className="brief-row">
          <div className="brief-row-copy">
            <h3 className="brief-row-title">Default model</h3>
            <p className="brief-row-sub">{multi ? "Used when a task below has no model of its own." : "Pillow uses this one for everything."}</p>
          </div>
          <ModelPick label="Model" value={llm.default} unset="Choose a model" data={data} busy={busy}
            onPick={ref => void run("model", () => data.setDefault(ref), ref ? "Model saved." : "Model cleared.")} />
        </div>
      </div>
      {retired
        ? <p className="brief-page-note" data-error>NVIDIA no longer lists {current!.model}, so requests to it will fail. Pick a current model.</p>
        : stale.length > 0 && !(note?.where === "model")
          ? <p className="brief-page-note">The list of models could not be loaded, so it may be out of date.{" "}
              <button type="button" className="brief-ai-retry" onClick={data.retryCatalogs}>Try again</button></p>
          : status("model")}
    </section>}

    <section className="brief-group" aria-labelledby="ai-providers-heading">
      <h2 className="brief-group-label" id="ai-providers-heading">Providers</h2>
      <ul className="brief-list">
        {llm.hosted_llm && <li><div className="brief-row">
          <div className="brief-row-copy">
            <h3 className="brief-row-title">Pillow AI</h3>
            <p className="brief-row-sub">Included with your plan. Nothing to set up.</p>
          </div>
        </div></li>}
        {own.map(name => {
          const entry = data.providers[name]!, title = providerTitle(name, entry);
          return <li key={name}>
            <div className="brief-row">
              <div className="brief-row-copy">
                <h3 className="brief-row-title">{title}</h3>
                <p className="brief-row-sub">{name === entry.kind ? "" : `${LLM_PROVIDER_KIND_LABELS[entry.kind]} · `}{state(entry)}</p>
              </div>
              {removing === name
                ? <span className="brief-ai-actions">
                    <BriefButton className="brief-act" data-kind="plain" variant="text" disabled={busy} onClick={() => setRemoving(null)}>Cancel</BriefButton>
                    <BriefButton className="brief-act brief-ai-remove" disabled={busy}
                      onClick={() => void run("providers", () => data.removeProvider(name), `${title} removed, with its saved key.`)}>Remove now</BriefButton>
                  </span>
                : open !== name && <span className="brief-ai-actions">
                    <BriefButton className="brief-act" data-kind="plain" variant="text" disabled={busy} aria-label={`Remove ${title}`}
                      onClick={() => setRemoving(name)}>Remove</BriefButton>
                    <BriefButton className="brief-act" disabled={busy} aria-label={`Edit ${title}`}
                      onClick={() => { setOpen(name); setNote(null); }}>Edit</BriefButton>
                  </span>}
            </div>
            {open === name && <ProviderForm data={data} name={name} entry={entry} existing={names}
              onDone={saved => { setOpen(null); if (saved) setNote({ where: "providers", ok: true, text: saved }); }} />}
          </li>;
        })}
        <li>{open === "" 
          ? <ProviderForm data={data} existing={names}
              onDone={saved => { setOpen(null); if (saved) setNote({ where: "providers", ok: true, text: saved }); }} />
          : <div className="brief-row">
              <span className="brief-row-copy"><span className="brief-row-sub">{own.length || llm.hosted_llm ? "" : "No provider yet. Add one to give Pillow a model."}</span></span>
              <BriefButton className="brief-act" variant={own.length || llm.hosted_llm ? "secondary" : "primary"} disabled={busy} onClick={() => { setOpen(""); setNote(null); }}>Add provider</BriefButton>
            </div>}</li>
      </ul>
      {status("providers")}
    </section>

    {names.length > 0 && <section className="brief-group" aria-labelledby="ai-tasks-heading">
      <h2 className="brief-group-label" id="ai-tasks-heading">Models by task</h2>
      <ul className="brief-list">
        <li><div className="brief-row">
          <div className="brief-row-copy">
            <h3 className="brief-row-title">Use different models for different tasks</h3>
            <p className="brief-row-sub">A fast model for chat and stronger ones for harder work.</p>
          </div>
          <BriefSwitch label="Use different models for different tasks" checked={multi} disabled={busy}
            onCheckedChange={on => void run("tasks", () => data.setMode(on ? "multi-tier" : "single"),
              on ? "On. Pick a model for each task." : "Off. The task models are cleared.")} />
        </div></li>
        {multi && TASKS.map(task => <li key={task.id}><div className="brief-row">
          <div className="brief-row-copy">
            <h3 className="brief-row-title">{task.title}</h3>
            <p className="brief-row-sub">{task.sub}</p>
          </div>
          <ModelPick label={task.title} value={llm.tiers[task.id]} unset={unsetTask(task.id)} data={data} busy={busy}
            onPick={ref => void run("tasks", () => data.setTier(task.id, ref), ref ? `${task.title} model saved.` : `${task.title} model cleared.`)} />
        </div></li>)}
      </ul>
      {status("tasks", multi ? "A task with no model of its own uses the next stronger one, then the model at the top." : "")}
    </section>}
  </>;
}

/** The live page. The reads and writes are the ones the old provider screen made. */
function LiveAi() {
  const settings = useSettingsData();
  const llm = settings.llm ?? null;
  const providers = llm ? pickerProviders(llm) : {};
  const ollama = useOllamaModels(Object.values(providers).some(entry => entry.kind === "ollama"));
  const live = useLiveProviderCatalogs(providers);
  return <AiView data={{
    llm, providers,
    models: name => providerModels(providers, name, ollama, live.catalogs),
    catalogStatus: live.status, retryCatalogs: live.retry,
    saveProvider: settings.upsertProvider, removeProvider: settings.removeProvider, testProvider: settings.testProvider,
    setDefault: settings.setDefaultModel, setTier: settings.setTierModel, setMode: settings.setLLMMode,
  }} />;
}

/** Settings, AI model. On a hosted plan there is nothing to set up, so it shows one line. */
/** `usage` is the token count group the host puts at the foot of the page. */
export function AiWorkspace({ managed, usage }: { managed?: { model?: string } | null; usage?: React.ReactNode }) {
  return <section className="brief-page brief-account brief-ai" aria-labelledby="brief-ai-title">
    <header className="brief-page-head"><h1 id="brief-ai-title">AI model</h1></header>
    {managed
      ? <section className="brief-group" aria-label="Model"><div className="brief-list"><div className="brief-row">
          <div className="brief-row-copy">
            <h2 className="brief-row-title">Pillow AI</h2>
            <p className="brief-row-sub">{managed.model ? `Included with your plan. Model: ${managed.model}.` : "Included with your plan. Nothing to set up."}</p>
          </div>
        </div></div></section>
      : <LiveAi />}
    {usage}
  </section>;
}
