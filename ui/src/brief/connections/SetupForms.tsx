import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { HOSTED_CONNECTION_PROVIDERS, type HostedConnectionProvider } from "../../../../src/integrations/connection-providers";
import type { ConnectionSetupTarget } from "../../../../src/brief/connected-workspace-contracts";
import { uuid } from "../../lib/uuid";
import { BriefButton, BriefInput, BriefSelect, BriefSwitch, BriefTextarea } from "../components/controls";
import { PageState } from "../components/PageState";
import { allowedFieldText, parseDiscordIds, parseTelegramIds } from "../../v2/rooms/settings/tabs/channel-ids";
import { recipientNotice } from "../../v2/rooms/settings/tabs/channel-recipient";
import { accountId, credentialValue, fieldsFor, isOAuth, safeLink, startValues, type AuthField, type FieldValues, type SetupCall } from "./setup-calls";

type Result = { tone?: "good" | "bad"; text: string } | null;
const words = (error: unknown) => error instanceof Error && error.message ? error.message : "Pillow did not answer. Try again.";

/** One action at a time, with its answer under the form. */
export function useWork() {
  const [busy, setBusy] = useState<string | null>(null), [result, setResult] = useState<Result>(null);
  const running = useRef(false);
  const run = async (name: string, work: () => Promise<string | void>) => {
    if (running.current) return;
    running.current = true; setBusy(name); setResult(null);
    try { const text = await work(); if (text) setResult({ tone: "good", text }); }
    catch (error) { setResult({ tone: "bad", text: words(error) }); }
    finally { running.current = false; setBusy(null); }
  };
  return { busy, result, setResult, run };
}

/** Reads once, again on `again()`, and when the person comes back from another window. */
export function useRead<T>(read: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null), [failed, setFailed] = useState(false), turn = useRef(0);
  const again = useCallback(async () => {
    const mine = ++turn.current;
    try { const next = await read(); if (mine === turn.current) { setData(next); setFailed(false); } return next; }
    catch { if (mine === turn.current) setFailed(true); return null; }
  }, deps);
  useEffect(() => {
    setData(null); setFailed(false); void again();
    const back = () => void again();
    window.addEventListener("focus", back);
    return () => { turn.current++; window.removeEventListener("focus", back); };
  }, [again]);
  return { data, failed, again };
}
export const Waiting = ({ failed, again }: { failed: boolean; again: () => unknown }) => failed
  ? <PageState kind="error" title="Could not load this setup" action={<button type="button" className="brief-act" onClick={() => again()}>Try again</button>} />
  : <PageState kind="loading" title="Loading" />;

/** A button that asks once more in place before it does something that cannot be taken back. */
export function ConfirmButton({ label, question, yes, busy, onConfirm }: {
  label: string; question: string; yes: string; busy: boolean; onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  return <div className="brief-custom-remove" role={asking ? "alertdialog" : undefined} aria-label={asking ? question : undefined}>
    {asking ? <>
      <p>{question}</p>
      <BriefButton variant="secondary" size="sm" disabled={busy} autoFocus onClick={() => setAsking(false)}>Cancel</BriefButton>
      <BriefButton variant="danger" size="sm" disabled={busy} onClick={() => { setAsking(false); onConfirm(); }}>{yes}</BriefButton>
    </> : <BriefButton variant="secondary" size="sm" disabled={busy} onClick={() => setAsking(true)}>{label}</BriefButton>}
  </div>;
}

export function Actions({ result, busyText, children }: { result: Result; busyText?: string | false | null; children?: React.ReactNode }) {
  return <div className="brief-custom-actions"><p role="status" data-tone={busyText ? undefined : result?.tone}>{busyText || result?.text}</p>{children}</div>;
}
const LinkButton = ({ href, children }: { href: string; children: React.ReactNode }) =>
  <a className="brief-act" data-kind="primary" href={href} target="_blank" rel="noopener noreferrer">{children}<ArrowUpRight size={14} aria-hidden="true" /></a>;

export interface SetupFormProps {
  call: SetupCall;
  target: ConnectionSetupTarget;
  name: string;
  /** The saved account being changed, or null for a new one. */
  account: { id: string; name: string } | null;
  /** The list behind this page is out of date. */
  onChanged: () => void;
  /** This page has nothing left to show. */
  onClose: () => void;
  openGoogle?: () => void;
}
export function SetupForm(props: SetupFormProps) {
  const { target } = props;
  switch (target.kind) {
    case "google": return <GoogleForm {...props} />;
    case "channel": return <ChannelForm key={target.channel} {...props} channel={target.channel} />;
    case "hosted_integration": return <HostedForm {...props} provider={target.provider} />;
    case "piece_credentials": return <CredentialsForm key={`${target.pieceName}:${props.account?.id}`} {...props} piece={target} />;
    default: return null;
  }
}

/* ---------------------------------------------------------------- Google */
interface GoogleStatus {
  status: "not_configured" | "credentials_saved" | "reconnect_required" | "connected"; is_authenticated: boolean; managed?: boolean;
  connect_url?: string; can_send?: boolean; send_available?: boolean; reconnect_reason?: string;
}
const SEND_HINT = "Pillow can then send mail as you. Every send still waits for your approval.";
function GoogleForm({ call, onChanged, onClose }: SetupFormProps) {
  const { data: google, failed, again } = useRead(() => call<GoogleStatus>("/api/auth/google/status"), [call]);
  const { data: origin } = useRead(() => call<{ google_callback?: string; warnings?: string[] }>("/api/system/external-origin"), [call]);
  const { busy, result, setResult, run } = useWork();
  const [id, setId] = useState(""), [secret, setSecret] = useState(""), [send, setSend] = useState(false), [editing, setEditing] = useState(false);
  const [waiting, setWaiting] = useState<{ link: string; send: boolean | null } | null>(null);

  // The sign-in happens in Google's own window. Its message is only a nudge: the server says whether it worked.
  useEffect(() => {
    if (!waiting) return;
    let live = true, tries = 0;
    const look = async () => {
      const next = await again();
      if (!live || !next?.is_authenticated || next.status !== "connected") return;
      // Already connected before this sign-in: only the changed access shows that it finished.
      if (waiting.send !== null && !!next.can_send !== waiting.send) return;
      setWaiting(null); setResult({ tone: "good", text: waiting.send === null ? "Google is connected." : "Saved." }); onChanged();
    };
    const timer = setInterval(() => {
      if (++tries > 100) { setWaiting(null); setResult({ tone: "bad", text: "Google did not answer. Try again." }); } else void look();
    }, 3000);
    const told = (event: MessageEvent) => { if (event.origin === window.location.origin && event.data === "google-auth-complete") void look(); };
    window.addEventListener("message", told);
    return () => { live = false; clearInterval(timer); window.removeEventListener("message", told); };
  }, [waiting]);

  if (!google) return <Waiting failed={failed} again={again} />;
  const connected = google.is_authenticated && google.status !== "reconnect_required";
  const access = google.can_send ? "Reads your mail and calendar, and sends mail after you approve it." : "Reads your mail and calendar. Cannot send or change anything.";

  if (google.managed) {
    const link = safeLink(google.connect_url);
    return <div className="brief-custom"><div className="brief-custom-card">
      <p className="brief-custom-note">{connected ? access : google.reconnect_reason ?? "Sign in with Google in your browser. Pillow reads your mail and calendar, and you can disconnect at any time."}</p>
    </div><Actions result={result}>{link ? <LinkButton href={link}>{connected ? "Manage on your account page" : "Connect Google"}</LinkButton>
      : <p>Google sign-in is not available right now.</p>}</Actions></div>;
  }

  const connect = (allowSend: boolean) => run("connect", async () => {
    const { auth_url } = await call<{ auth_url: string }>("/api/auth/google/init", "POST", { send: allowSend });
    const link = safeLink(auth_url);
    if (!link) throw new Error("Google sign-in could not start.");
    // A blocked window leaves the same address as a button.
    window.open(link, "google-auth", "width=600,height=700");
    setWaiting({ link, send: connected ? allowSend : null });
  });
  const waitingPart = waiting && <div className="brief-custom-actions"><p role="status">Finish signing in with Google in the other window.</p>
    <BriefButton variant="secondary" size="sm" onClick={() => setWaiting(null)}>Cancel</BriefButton><LinkButton href={waiting.link}>Open the window again</LinkButton></div>;

  if (connected) return <div className="brief-custom">
    <div className="brief-custom-card">
      <div className="brief-setup-row"><div><strong>Send mail</strong><span>{SEND_HINT} Google asks you to sign in again when you change this.</span></div>
        <BriefSwitch label="Send mail" checked={!!google.can_send} disabled={!!busy || !!waiting} onCheckedChange={(next) => void connect(next)} /></div>
      <p className="brief-custom-note">{access}</p>
    </div>
    {waitingPart || <Actions result={result} />}
    <ConfirmButton label="Disconnect Google" yes="Disconnect" busy={!!busy} question="Disconnect Google? Pillow can no longer read your mail or calendar until you sign in again."
      onConfirm={() => void run("remove", async () => { await call("/api/auth/google/disconnect", "POST", {}); onChanged(); onClose(); })} />
  </div>;

  if (google.status === "not_configured" || editing) return <form className="brief-custom" onSubmit={(event) => { event.preventDefault();
    void run("save", async () => { await call("/api/config/google", "POST", { client_id: id.trim(), client_secret: secret.trim() }); setId(""); setSecret(""); setEditing(false); await again(); onChanged(); }); }}>
    <div className="brief-custom-card">
      <ol className="brief-setup-steps">
        <li>In <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer">Google Cloud</a>, turn on the Gmail API and the Google Calendar API.</li>
        <li>Create an OAuth client ID of the type "Web application".</li>
        <li>Add this redirect address to it: <code>{origin?.google_callback ?? `${window.location.origin}/api/auth/google/callback`}</code></li>
      </ol>
      {origin?.warnings?.map((warning) => <p className="brief-custom-note" key={warning}>{warning}</p>)}
      <BriefInput label="Client ID" autoComplete="off" spellCheck={false} value={id} onChange={(event) => setId(event.target.value)} />
      <BriefInput label="Client secret" type="password" autoComplete="off" value={secret} onChange={(event) => setSecret(event.target.value)} />
    </div>
    <Actions result={result}>{editing && <BriefButton variant="secondary" size="sm" onClick={() => setEditing(false)}>Cancel</BriefButton>}
      <BriefButton type="submit" variant="primary" size="sm" disabled={!id.trim() || !secret.trim()} state={busy ? "pending" : "idle"}>Save and continue</BriefButton></Actions>
  </form>;

  return <div className="brief-custom">
    <div className="brief-custom-card">
      {google.status === "reconnect_required" && <p className="brief-custom-note">{google.reconnect_reason ?? "Google no longer accepts the saved sign-in. Sign in again."}</p>}
      <div className="brief-setup-row"><div><strong>Also allow sending mail</strong><span>{SEND_HINT}</span></div>
        <BriefSwitch label="Also allow sending mail" checked={send} disabled={!!busy || !!waiting} onCheckedChange={setSend} /></div>
    </div>
    {waitingPart || <Actions result={result}><BriefButton variant="secondary" size="sm" disabled={!!busy} onClick={() => setEditing(true)}>Change client ID</BriefButton>
      <BriefButton variant="primary" size="sm" state={busy === "connect" ? "pending" : "idle"} onClick={() => void connect(send)}>Sign in with Google</BriefButton></Actions>}
  </div>;
}

/* ------------------------------------------------------ Telegram, Discord */
interface ChannelConfig {
  enabled: boolean; has_token: boolean; allowed_users: (number | string)[]; allowed_users_rejected?: string[]; allowed_users_problems?: string[];
  allowed_users_entries?: string[]; owner_id?: number | string | null; guild_id?: string | null;
}
const CHANNELS = {
  telegram: { name: "Telegram", steps: [<>In Telegram, message <strong>@BotFather</strong> and send <code>/newbot</code>. It gives you a bot token.</>, <>Message <strong>@userinfobot</strong> to get your own user ID.</>] },
  discord: { name: "Discord", steps: [<>In the <a href="https://discord.com/developers/applications" target="_blank" rel="noopener noreferrer">Discord developer page</a>, create an app, add a bot and copy its token.</>,
    <>On the same page, turn on <strong>Message Content Intent</strong>, then invite the bot to your server.</>, <>In Discord, turn on Developer Mode, right-click your name and choose Copy User ID.</>] },
};
function ChannelForm({ call, channel, onChanged }: SetupFormProps & { channel: "telegram" | "discord" }) {
  const { name, steps } = CHANNELS[channel];
  const { data, failed, again } = useRead(async () => {
    const [config, status] = await Promise.all([call<Record<string, ChannelConfig>>("/api/config/channels"), call<any>("/api/channels/status").catch(() => null)]);
    return { config: config[channel]!, connected: status?.channels?.[channel] === true, recipient: status?.recipients?.[channel] };
  }, [call, channel]);
  const { busy, result, setResult, run } = useWork();
  const [token, setToken] = useState(""), [owner, setOwner] = useState(""), [others, setOthers] = useState(""), [guild, setGuild] = useState("");
  // Filled from the server when its saved value changes, so a refresh never wipes what is being typed.
  const saved = data ? allowedFieldText(data.config) : null, savedGuild = data?.config.guild_id ?? "";
  useEffect(() => {
    if (saved === null) return;
    const [first = "", ...rest] = saved.split(",").map((part) => part.trim()).filter(Boolean);
    setOwner(first); setOthers(rest.join(", "));
  }, [saved]);
  useEffect(() => { setGuild(savedGuild); }, [savedGuild]);
  if (!data) return <Waiting failed={failed} again={again} />;
  const { config } = data, ready = config.has_token;

  const post = async (input: Record<string, unknown>) => { await call("/api/config/channels", "POST", { [channel]: input }); await again(); onChanged(); };
  const save = () => run("save", async () => {
    // The first ID owns the channel, so another person's must never move into its place.
    if (!owner.trim()) throw new Error("Enter your own user ID. Pillow takes orders only from it.");
    if (owner.includes(",")) throw new Error("Enter one ID as your own. Put other people below.");
    const ids = (channel === "telegram" ? parseTelegramIds : parseDiscordIds)([owner, others].join(","));
    if (!ids.ok) throw new Error(ids.message);
    await post({ allowed_users: ids.ids, ...(token.trim() ? { bot_token: token.trim() } : {}), ...(ready ? {} : { enabled: true }),
      ...(channel === "discord" ? { guild_id: guild.trim() || null } : {}) });
    setToken("");
    return ready ? "Saved." : `Saved. Send your bot a message in ${name} to start.`;
  });
  const notice = config.enabled ? recipientNotice(name, data.recipient) : null;
  return <form className="brief-custom" onSubmit={(event) => { event.preventDefault(); void save(); }}>
    {ready && <div className="brief-custom-card brief-setup-gap"><div className="brief-setup-row">
      <div><strong>{name} bot</strong><span>{!config.enabled ? "Off. Nobody can reach Pillow here." : data.connected ? "On and connected." : "On, but not connected yet."}</span></div>
      <BriefSwitch label={`${name} bot`} checked={config.enabled} disabled={!!busy} onCheckedChange={(enabled) => void run("switch", () => post({ enabled }))} />
    </div>{notice && <p className="brief-custom-note">{notice}</p>}</div>}
    <div className="brief-custom-card">
      {!ready && <ol className="brief-setup-steps">{steps.map((step, index) => <li key={index}>{step}</li>)}</ol>}
      <BriefInput label="Bot token" type="password" autoComplete="off" placeholder={ready ? "Saved. Type a new one to replace it" : ""} value={token} onChange={(event) => { setToken(event.target.value); setResult(null); }} />
      <div><BriefInput label="Your user ID" inputMode="numeric" autoComplete="off" value={owner} onChange={(event) => { setOwner(event.target.value); setResult(null); }} />
        <p className="brief-custom-note">Only you get Pillow with your tools, and only you can approve things.</p></div>
      <div><BriefInput label="Other people (optional)" autoComplete="off" placeholder="User IDs, separated by commas" value={others} onChange={(event) => { setOthers(event.target.value); setResult(null); }} />
        <p className="brief-custom-note">They can chat with a plain assistant that knows nothing about you. In a group, everyone sees what Pillow answers you.</p></div>
      {channel === "discord" && <BriefInput label="Server ID (optional)" inputMode="numeric" autoComplete="off" placeholder="Answer only in this server" value={guild} onChange={(event) => { setGuild(event.target.value); setResult(null); }} />}
      {!!config.allowed_users_problems?.length && <p className="brief-custom-note">Some saved IDs are ignored: {config.allowed_users_problems.join("; ")}</p>}
    </div>
    <Actions result={result} busyText={busy === "save" && "Saving…"}>
      <BriefButton type="submit" variant="primary" size="sm" disabled={!ready && !token.trim() || !!busy && busy !== "save"} state={busy === "save" ? "pending" : "idle"}>{ready ? "Save" : `Connect ${name}`}</BriefButton></Actions>
  </form>;
}

/* ------------------------------------- Apps connected on the account page */
function HostedForm({ call, provider, name }: SetupFormProps & { provider: HostedConnectionProvider }) {
  const label = HOSTED_CONNECTION_PROVIDERS[provider] ?? name;
  const { data, failed, again } = useRead(() => call<{ connected: boolean; reconnect?: boolean; connect_url?: string; account?: { label?: string } | null; reason?: string }>(`/api/integrations/${provider}`), [call, provider]);
  if (!data) return <Waiting failed={failed} again={again} />;
  const link = safeLink(data.connect_url), connected = data.connected && !data.reconnect;
  return <div className="brief-custom"><div className="brief-custom-card">
    <p className="brief-custom-note">{data.reason || (connected ? `Connected${data.account?.label ? ` as ${data.account.label}` : ""}. Workflow steps can use this account.`
      : data.reconnect ? `${label} no longer accepts the saved sign-in. Sign in again.` : `Sign in to ${label} in your browser, then come back here.`)}</p>
  </div><Actions result={link ? null : { text: `${label} sign-in is not available on this Pillow.` }}>
    {link && <LinkButton href={link}>{connected ? `Manage ${label}` : `Connect ${label}`}</LinkButton>}</Actions></div>;
}

/* --------------------------------------------- An app's key or password */
const GOOGLE_READ = new Set(["@activepieces/piece-gmail", "@activepieces/piece-google-calendar"]);
type Piece = Extract<ConnectionSetupTarget, { kind: "piece_credentials" }>;
function CredentialsForm({ call, piece, name, account, onChanged, onClose, openGoogle }: SetupFormProps & { piece: Piece }) {
  const { data, failed, again } = useRead(async () => {
    const [pieces, impact] = await Promise.all([call<any>("/api/workflows/pieces"),
      account ? call<{ message?: string }>(`/api/workflows/connections/${encodeURIComponent(account.id)}/rotation-impact`).catch(() => null) : null]);
    const list: any[] = Array.isArray(pieces) ? pieces : pieces.pieces ?? [];
    return { auth: list.find((entry) => entry.name === piece.pieceName)?.auth ?? null, impact: impact?.message || null };
  }, [call, piece.pieceName, account?.id]);
  const { busy, result, setResult, run } = useWork();
  const [label, setLabel] = useState(account?.name ?? `My ${name}`), [values, setValues] = useState<FieldValues | null>(null);
  if (!data) return <Waiting failed={failed} again={again} />;
  const oauth = isOAuth(piece.authType), fields = fieldsFor(piece.authType, data.auth), start = startValues(fields), now = values ?? start;
  const touched = fields.some((field) => now[field.name] !== start[field.name]);
  const change = (field: string, value: string | boolean) => { setValues({ ...now, [field]: value }); setResult(null); };

  const save = () => run("save", async () => {
    if (!label.trim()) throw new Error("Give this account a name.");
    const made = !account || touched ? credentialValue(piece.authType, fields, now) : null;
    if (made && "problem" in made) throw new Error(made.problem);
    if (account) {
      const answer = await call<{ notice?: string }>(`/api/workflows/connections/${encodeURIComponent(account.id)}`, "PATCH",
        { displayName: label.trim(), ...(made ? { value: made.value, status: "ACTIVE" } : {}) });
      setValues(null); onChanged();
      return answer.notice ?? "Saved.";
    }
    await call("/api/workflows/connections", "POST", { externalId: accountId(label, uuid()), displayName: label.trim(), type: piece.authType,
      pieceName: piece.pieceName, pieceVersion: piece.pieceVersion, value: made!.value });
    onChanged(); onClose();
  });
  const input = (field: AuthField) => {
    const shared = { label: field.required ? field.label : `${field.label} (optional)`, disabled: !!busy };
    const value = String(now[field.name] ?? "");
    const control = field.kind === "boolean" ? <div className="brief-setup-row"><div><strong>{field.label}</strong></div>
        <BriefSwitch label={field.label} checked={now[field.name] === true} disabled={!!busy} onCheckedChange={(next) => change(field.name, next)} /></div>
      : field.kind === "select" ? <BriefSelect {...shared} value={value} onChange={(event) => change(field.name, event.target.value)}>
        <option value="-1">Choose one</option>{field.options?.map((option, index) => <option key={index} value={String(index)}>{option.label}</option>)}</BriefSelect>
      : field.kind === "long_text" || field.kind === "json" ? <BriefTextarea {...shared} rows={4} spellCheck={false} value={value} onChange={(event) => change(field.name, event.target.value)} />
      : <BriefInput {...shared} type={field.kind === "secret" ? "password" : "text"} inputMode={field.kind === "number" ? "decimal" : undefined} autoComplete="off" spellCheck={false}
        placeholder={account && field.kind === "secret" ? "Saved. Type a new one to replace it" : ""} value={value} onChange={(event) => change(field.name, event.target.value)} />;
    return <div key={field.name}>{control}{field.description && <p className="brief-custom-note brief-setup-help">{plain(field.description)}</p>}</div>;
  };
  return <form className="brief-custom" onSubmit={(event) => { event.preventDefault(); void save(); }}>
    <div className="brief-custom-card">
      {oauth && <p className="brief-custom-note">{GOOGLE_READ.has(piece.pieceName) && openGoogle
        ? <>To read mail and calendar, <button type="button" className="brief-setup-link" onClick={openGoogle}>connect Google</button> instead. A token here is only needed for steps that send, change or delete.</>
        : `${name} has no sign-in button in Pillow yet, so it needs a token from ${name}. With the optional fields filled in, Pillow keeps the token fresh. Without them it stops working when it expires.`}</p>}
      <BriefInput label="Name" maxLength={80} autoComplete="off" disabled={!!busy} value={label} onChange={(event) => { setLabel(event.target.value); setResult(null); }} />
      {fields.map(input)}
      {!fields.length && <p className="brief-custom-note">{name} asks for nothing else.</p>}
      {account && data.impact && touched && <p className="brief-custom-note">{data.impact}</p>}
    </div>
    <Actions result={result} busyText={busy === "save" && "Saving…"}>
      <BriefButton type="submit" variant="primary" size="sm" disabled={!!busy && busy !== "save"} state={busy === "save" ? "pending" : "idle"}>{account ? "Save" : `Connect ${name}`}</BriefButton></Actions>
    {account && <ConfirmButton label="Remove account" yes="Remove" busy={!!busy} question={`Remove ${account.name}? Its saved details are deleted, and workflows that use it stop working.`}
      onConfirm={() => void run("remove", async () => { await call(`/api/workflows/connections/${encodeURIComponent(account.id)}`, "DELETE"); onChanged(); onClose(); })} />}
  </form>;
}
/** App authors write these in Markdown; only its marks are dropped, the words and addresses stay. */
const plain = (text: string) => text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, "$1 ($2)").replace(/(\*\*|__|`)/g, "").replace(/^#+\s*/gm, "").trim();
