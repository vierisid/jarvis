import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ChevronRight, ExternalLink, Plus } from "lucide-react";
import { catalogEntry, CONNECTOR_CATALOG } from "../../../../src/connectors/catalog";
import { isBriefCapabilityEnabled } from "../../../../src/brief/capabilities";
import type { LibraryEntry } from "../../v2/rooms/workflows/useLibrary";
import type { BriefShellPort } from "../contracts";
import { BriefButton, BriefIconButton } from "../components/controls";
import { PageState } from "../components/PageState";
import { ConnectionIcon } from "./AppIcon";
import { normalizeAppId } from "./app-id";
import { AddComputer, ComputerForm } from "./ComputerForms";
import { ConnectionsController } from "./controller";
import { createCustomConnectorsPort, type CustomConnector, type CustomConnectorsPort, type CustomConnectorsState } from "./custom";
import { CustomConnectorForm } from "./CustomConnectorForm";
import { Directory, logoOf, type Tile } from "./Directory";
import { ServicePage } from "./ServicePage";
import { connectionStatus, SAVED_NOT_CHECKED, type CatalogService, type ConnectionItem } from "./model";
import type { SetupCall } from "./setup-calls";
import { ConfirmButton, SetupForm } from "./SetupForms";
import "./connections.css";

type LibraryResult = { ok: boolean; message: string; partial?: boolean };
export interface ConnectionsLibraryPort {
  read: () => Promise<{ managed: boolean; entries: LibraryEntry[] }>;
  install?: (id: string) => Promise<LibraryResult>;
  uninstall?: (id: string) => Promise<LibraryResult>;
}

export interface ConnectionsBinding {
  controller: ConnectionsController;
  scopeId: string;
  source: "live" | "fixture";
  capabilities?: unknown;
  library?: ConnectionsLibraryPort;
  /** Connectors added by hand. A live page without one talks to the daemon itself. */
  custom?: CustomConnectorsPort;
  /** Saves what the setup forms collect. Without one, such as in a preview, nothing can be set up. */
  call?: SetupCall;
  /** Puts words in the message box of the chat with Pillow, and goes there. */
  tellPillow?: (text: string) => void;
}

export function connectionsAvailable(
  shell: BriefShellPort,
  binding?: ConnectionsBinding,
) {
  return (
    !!binding &&
    binding.controller.scopeId === binding.scopeId &&
    binding.controller.source === binding.source &&
    (shell.mode === "preview"
      ? binding.source === "fixture"
      : binding.source === "live" &&
        isBriefCapabilityEnabled(binding.capabilities, "connections") &&
        isBriefCapabilityEnabled(
          binding.capabilities,
          "navigationCompatibility",
        ))
  );
}

const TITLE = "Connections";
const SOURCE_NAMES: Record<string, string> = { devices: "computers", google: "Google", channels: "chat apps", pieces: "installed apps", accounts: "saved accounts" };
/** The three shelves of Connections. Apps is the one it opens on, so it needs no address of its own. */
const TABS = [{ id: null, label: "Apps" }, { id: "chat", label: "Chat apps" }, { id: "computers", label: "Computers" }] as const;
type TabId = (typeof TABS)[number]["id"];
const liveCustomConnectors = createCustomConnectorsPort();

/** The page that is open inside Connections, as the address holds it: what kind of thing, and which one. */
type OpenPage = { kind: "service" | "account" | "app" | "connector" | "custom" | "computer"; id: string };
function readOpen(value: string | undefined): OpenPage | null {
  const [, kind, id] = /^(service|account|app|connector|custom|computer):(.+)$/s.exec(value ?? "") ?? [];
  return kind && id ? { kind: kind as OpenPage["kind"], id } : null;
}

export function ConnectedWorkspace({ shell, binding }: { shell: BriefShellPort; binding?: ConnectionsBinding }) {
  const allowed = connectionsAvailable(shell, binding);
  useLayoutEffect(() => {
    binding?.controller.setAccess(allowed);
  }, [binding?.controller, allowed]);
  if (!binding || !allowed)
    return (
      <section className="brief-page brief-connections">
        <header className="brief-page-head"><h1>Connections</h1></header>
        <PageState kind="error" title="Connections are unavailable here" />
      </section>
    );
  return <ConnectedBody key={`${binding.source}:${binding.scopeId}`} shell={shell} binding={binding} />;
}

function ConnectedBody({ shell, binding }: { shell: BriefShellPort; binding: ConnectionsBinding }) {
  const { controller, library, call } = binding;
  const customPort = binding.custom ?? (binding.source === "live" ? liveCustomConnectors : undefined);
  const open = readOpen(shell.route.selection.open), tab: TabId = TABS.find((item) => item.id && `tab:${item.id}` === shell.route.selection.open)?.id ?? null;
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot);
  const [libraryState, setLibraryState] = useState<{ managed: boolean; entries: LibraryEntry[]; loaded: boolean; failed: boolean }>(
    { managed: false, entries: [], loaded: !library, failed: false });
  const [custom, setCustom] = useState<CustomConnectorsState | null>(null);
  const [customFailed, setCustomFailed] = useState(false);

  const go = (page: string | null) => shell.navigate({ room: "connected-workspace", selection: page ? { open: page } : {} });

  const loadLibrary = useCallback(async () => {
    if (!library) return;
    try {
      const result = await library.read();
      setLibraryState({ managed: result.managed === true, entries: Array.isArray(result.entries) ? result.entries : [], loaded: true, failed: false });
    } catch {
      setLibraryState((now) => ({ ...now, loaded: true, failed: true }));
    }
  }, [library]);
  const loadCustom = useCallback(async () => {
    if (!customPort) return;
    try { setCustom(await customPort.read()); setCustomFailed(false); }
    catch { setCustomFailed(true); }
  }, [customPort]);
  useEffect(() => { void loadLibrary(); }, [loadLibrary]);
  useEffect(() => { void loadCustom(); }, [loadCustom]);
  const changed = () => void controller.refresh(true);

  // Each page keeps its own scroll position and the button it was left from, so stepping back lands where you were.
  const root = useRef<HTMLElement>(null), title = useRef<HTMLHeadingElement>(null);
  const positions = controller.scrollPositions, focus = useRef(new Map<string, HTMLElement>());
  const view = shell.route.selection.open ?? "", shown = useRef<string | null>(null);
  const scroller = () => root.current?.closest<HTMLElement>(".brief-workspace-content");
  useLayoutEffect(() => {
    const first = shown.current === null;
    if (shown.current === view) return;
    shown.current = view;
    const parent = scroller();
    if (parent) parent.scrollTop = positions.get(view) ?? 0;
    if (first) return;
    const left = focus.current.get(view);
    // The button itself was drawn again, so it is found by the page it opens.
    const button = left && (left.isConnected ? left : [...(root.current?.querySelectorAll<HTMLElement>("[data-opens]") ?? [])].find((node) => node.dataset.opens === left.dataset.opens));
    (button ?? title.current)?.focus({ preventScroll: true });
  }, [view]);

  const data = "data" in state.read ? state.read.data : null;
  const stale = state.read.state === "stale";
  const of = (...kinds: ConnectionItem["identity"]["kind"][]) => data?.connections.filter((row) => kinds.includes(row.identity.kind)) ?? [];
  const devices = of("device"), chats = of("channel");
  const apps = useMemo(() => data?.connections.filter((row) => row.identity.kind !== "device" && row.identity.kind !== "channel") ?? [], [data]);
  const services = data?.catalog.filter((service) => !service.existingOnly) ?? [];
  const google = services.filter((service) => service.target.kind === "google"), isGoogle = (row: ConnectionItem) => google.some((service) => service.id === row.setupServiceId) || row.identity.sourceId === "native:google";
  const chatApps = services.filter((service) => service.kind === "channel");
  const entryOf = (id: string) => libraryState.entries.find((entry) => normalizeAppId(entry.id) === normalizeAppId(id));
  const logo = (id: string) => entryOf(id)?.iconUrl ?? null;
  // Everything else a workflow can sign in to: what already has an account, then what still waits for one.
  const forWorkflows = apps.filter((row) => !isGoogle(row) && !normalizeAppId(row.identity.sourceId).startsWith("jarvis-"));
  const accounts = forWorkflows.filter((row) => row.identity.kind !== "library_piece" && ["Connected", "Reconnect needed", SAVED_NOT_CHECKED].includes(connectionStatus(row).text));
  const waitingApps = forWorkflows.filter((row) => !accounts.includes(row) && !accounts.some((account) => account.setupServiceId && account.setupServiceId === row.setupServiceId)
    && (row.identity.permissions.canConnect || (row.identity.kind === "library_piece" && !!entryOf(row.identity.sourceId)?.installed && !libraryState.managed)));
  const customConnectors = custom?.connectors ?? [];
  /** The service of the directory behind a connector, also where its address was typed in by hand. */
  const entryFor = (item: CustomConnector) => item.transport === "http" ? catalogEntry(item.service ?? "") ?? CONNECTOR_CATALOG.find((entry) => entry.url === item.url) ?? null : null;

  /* ------------------------------------------------------------- What is open */
  const account = open?.kind === "account" ? data?.connections.find((row) => row.identity.sourceId === open.id) : undefined;
  const serviceId = open?.kind === "service" ? open.id : account?.setupServiceId;
  const service = serviceId && (account ? account.identity.permissions.canConnect : true)
    ? data?.catalog.find((item) => item.id === serviceId && (account || !item.existingOnly)) : undefined;
  const computer = open?.kind === "computer" ? devices.find((row) => row.identity.accountId === open.id && row.identity.permissions.canInspect) : undefined;
  const app = open?.kind === "app" ? libraryState.entries.find((entry) => entry.id === open.id) : undefined;
  const connector = open?.kind === "custom" ? customConnectors.find((item) => item.id === open.id) : undefined;
  const entry = open?.kind === "connector" ? catalogEntry(open.id) : null;
  const adding = open?.id === "new" && (open.kind === "custom" || open.kind === "computer") ? open.kind : null;
  const heading = !open ? TITLE
    : adding === "custom" ? "Add a custom connector" : adding === "computer" ? "Add a computer"
    : account?.identity.kind === "workflow_connection" ? account.name
    : service?.name ?? computer?.name ?? app?.displayName ?? connector?.name ?? TITLE;

  const connect = (page: string, label: string, name: string) =>
    <BriefButton variant="secondary" size="sm" aria-label={`${label} ${name}`} data-opens={page} onClick={() => go(page)}>{label}</BriefButton>;
  const row = (item: ConnectionItem, sub?: string) => {
    const { identity } = item, status = connectionStatus(item, stale), device = identity.kind === "device", installed = identity.kind === "library_piece";
    const target = device ? (identity.permissions.canInspect ? `computer:${identity.accountId}` : null)
      : item.setupServiceId && identity.permissions.canConnect && data?.catalog.some((entry) => entry.id === item.setupServiceId)
        ? installed || status.text === "Not connected" ? `service:${item.setupServiceId}` : `account:${identity.sourceId}`
      : installed && entryOf(identity.sourceId)?.installed ? `app:${entryOf(identity.sourceId)!.id}` : null;
    const word = target?.startsWith("service:") ? "Connect" : status.text === "Reconnect needed" ? "Reconnect" : null;
    const owner = item.accountLabel ?? (installed ? null : item.detail) ?? (item.device?.updateLabel ? `${item.device.updateLabel} is available` : null) ?? sub;
    return (
      <li className="brief-row brief-connection-row" key={identity.sourceId} data-connection-key={identity.sourceId}>
        <ConnectionIcon icon={item.icon} iconUrl={device ? null : logo(identity.kind === "workflow_connection" ? item.setupServiceId ?? "" : identity.sourceId)} serviceId={isGoogle(item) ? "google" : item.setupServiceId ?? identity.sourceId} />
        <div className="brief-row-copy brief-connection-label">
          <strong className="brief-row-title">{item.name}</strong>
          {owner && <span className="brief-row-sub">{owner}</span>}
        </div>
        {/* The button already says that it is not connected. */}
        {word !== "Connect" && <span className="brief-state brief-connection-status" data-tone={status.tone === "warn" ? "wait" : status.tone}>{status.text}</span>}
        <div className="brief-connection-actions">
          {target && (word ? connect(target, word, item.name)
            : <BriefIconButton size="sm" label={`Manage ${item.name}`} icon={<ChevronRight size={16} />} data-opens={target} onClick={() => go(target)} />)}
        </div>
      </li>
    );
  };
  /** A service Pillow supports itself, whether or not it was ever connected. */
  const serviceRow = (item: CatalogService, rows: readonly ConnectionItem[], sub: string) => {
    const known = rows.filter((entry) => entry.setupServiceId === item.id);
    return known.length ? known.map((entry) => row(entry, sub)) : (
      <li className="brief-row brief-connection-row" key={item.id}>
        <ConnectionIcon icon={item.icon} iconUrl={logo(item.id)} serviceId={item.target.kind === "google" ? "google" : item.id} />
        <div className="brief-row-copy brief-connection-label"><strong className="brief-row-title">{item.name}</strong><span className="brief-row-sub">{sub}</span></div>
        <div className="brief-connection-actions">{connect(`service:${item.id}`, "Connect", item.name)}</div>
      </li>
    );
  };


  /* -------------------------------------------------------- One thing's page */
  const gone = <PageState title="This is not here any more" action={<button type="button" className="brief-act" onClick={() => go(null)}>Back to Connections</button>} />;
  const waiting = <PageState kind="loading" title="Loading" />;
  const failedToLoad = <PageState kind="error" title="Could not load your connectors" action={<button type="button" className="brief-act" onClick={() => void loadCustom()}>Try again</button>} />;
  const openPage = () => {
    if (!open) return null;
    if (open.kind === "connector") {
      if (!entry || !customPort) return gone;
      if (!custom) return customFailed ? failedToLoad : waiting;
      const own = customConnectors.find((item) => entryFor(item)?.id === entry.id), used = forWorkflows.filter((item) => normalizeAppId(item.setupServiceId ?? item.identity.sourceId) === entry.id && (accounts.includes(item) || waitingApps.includes(item)));
      return <ServicePage key={entry.id} entry={entry} connector={own?.transport === "http" ? own : null} port={customPort} heading={title} tellPillow={binding.tellPillow} onChanged={() => void loadCustom()}
        workflows={used.length > 0 && <section className="brief-group"><div className="brief-group-label"><h2>Account for your workflows</h2></div><ul className="brief-list">{used.map((item) => row(item, "A workflow signs in by itself, with its own account."))}</ul></section>} />;
    }
    if (open.kind === "custom") {
      if (!customPort || (custom && !connector && !adding)) return gone;
      if (!custom) return customFailed ? failedToLoad : waiting;
      return <CustomConnectorForm key={open.id} port={customPort} connector={connector ?? null} localPrograms={custom.localPrograms}
        onSaved={(saved) => {
          setCustom((now) => now && { ...now, connectors: now.connectors.some((item) => item.id === saved.id)
            ? now.connectors.map((item) => item.id === saved.id ? saved : item) : [...now.connectors, saved] });
          if (saved.id !== open.id) go(entryFor(saved) ? `connector:${entryFor(saved)!.id}` : `custom:${saved.id}`);
        }}
        onRemoved={() => { go(null); void loadCustom(); }} />;
    }
    if (open.kind === "app") return !libraryState.loaded ? waiting : !app?.installed || !library ? gone
      : <AppPage key={app.id} app={app} library={library} updated={() => { void loadLibrary(); changed(); }} removed={() => { go(null); void loadLibrary(); changed(); }} />;
    if (!call) return <PageState title="Nothing can be set up in this preview" />;
    if (adding === "computer") return data?.addComputer ? <AddComputer call={call} hosted={data.addComputer === "hosted_sign_in"} onChanged={changed} /> : gone;
    if (computer) return <ComputerForm key={open.id} call={call} id={computer.identity.accountId!} name={computer.name} canRevoke={computer.identity.permissions.canRevoke}
      onChanged={changed} onClose={() => go(null)} />;
    if (!service) return gone;
    const added = entryOf(service.id);
    return <>
      <SetupForm key={shell.route.selection.open} call={call} target={service.target} name={service.name}
        account={account?.identity.kind === "workflow_connection" ? { id: account.identity.accountId!, name: account.accountLabel ?? account.name } : null}
        onChanged={changed} onClose={() => go(null)} openGoogle={google[0] && (() => go(`service:${google[0]!.id}`))} />
      {open.kind === "service" && added?.installed && library?.uninstall && <AppPage key={added.id} app={added} library={library} compact updated={changed} removed={() => { go(null); void loadLibrary(); changed(); }} />}
    </>;
  };

  /* --------------------------------------------------------------- The shelves */
  const pageOf = (item: ConnectionItem) => item.setupServiceId && item.identity.permissions.canConnect && data?.catalog.some((known) => known.id === item.setupServiceId)
    ? accounts.includes(item) ? `account:${item.identity.sourceId}` : `service:${item.setupServiceId}`
    : entryOf(item.identity.sourceId)?.installed ? `app:${entryOf(item.identity.sourceId)!.id}` : null;
  const appTile = (item: ConnectionItem, line: string, state: Tile["state"] = null): Tile[] => {
    const page = pageOf(item);
    return page ? [{ page, name: item.name, line, state, icon: item.icon, iconUrl: logo(item.identity.kind === "workflow_connection" ? item.setupServiceId ?? "" : item.identity.sourceId), serviceId: item.setupServiceId ?? item.identity.sourceId }] : [];
  };
  const needsPerson = (item: ConnectionItem) => connectionStatus(item, stale).text === "Reconnect needed";
  const appsTab = () => {
    const signedIn = google.flatMap((item): Tile[] => {
      const known = apps.find((other) => other.setupServiceId === item.id), status = known && connectionStatus(known, stale), on = status?.tone === "good" || (!!known && needsPerson(known));
      return [{ page: `service:${item.id}`, name: item.name, line: item.name.includes("Calendar") ? "Follow your new events" : item.name === "Google" ? "Follow your mail and calendar" : "Follow your new mail", icon: item.icon, iconUrl: logo(item.id), serviceId: "google", category: "Work", popular: true,
        state: !on ? null : needsPerson(known!) ? { tone: "wait", text: "Sign in again" } : { tone: "good", text: known!.accountLabel ?? "Connected" } }];
    });
    const own = customConnectors.map((item): Tile => {
      const known = entryFor(item), ended = item.transport === "http" && item.signedIn === false;
      return { page: known ? `connector:${known.id}` : `custom:${item.id}`, name: item.name, line: "", icon: "service", iconUrl: known && logoOf(known), category: known?.category,
        state: ended ? { tone: "wait", text: "Sign in again" } : { tone: "good", text: `${item.tools.length} ${item.tools.length === 1 ? "tool" : "tools"}` } };
    });
    return <>
      {customFailed && <p role="status" className="brief-connections-notice">Could not load your connectors.</p>}
      <Directory services={!!customPort} search={state.search} setSearch={(value) => controller.setSearch(value)} open={go}
        connected={[...signedIn.filter((tile) => tile.state), ...own, ...accounts.flatMap((item) => appTile(item, "", needsPerson(item) ? { tone: "wait", text: "Sign in again" } : { tone: "good", text: `${item.accountLabel ?? "Account"}, for workflows` }))]}
        others={signedIn.filter((tile) => !tile.state)} more={waitingApps.flatMap((item) => appTile(item, entryOf(item.identity.sourceId)?.description || "An account for your workflows"))}
        addCustom={customPort && <BriefButton variant="secondary" disabled={!custom} data-opens="custom:new" onClick={() => go("custom:new")}><Plus size={16} aria-hidden="true" />Add custom</BriefButton>} />
    </>;
  };
  const chatTab = () => <ul className="brief-list brief-connection-cards">
    {chatApps.map((item) => serviceRow(item, chats, `Message Pillow from ${item.name}`))}{chats.filter((item) => !chatApps.some((service) => service.id === item.setupServiceId)).map((item) => row(item))}</ul>;
  const computersTab = () => <>
    {devices.length ? <ul className="brief-list brief-connection-cards">{devices.map((item) => row(item))}</ul> : <PageState title="No computers yet">Pillow opens apps, files and the browser on the computers you add.</PageState>}
    {data?.addComputer && <div className="brief-shelf-foot"><BriefButton variant="secondary" data-opens="computer:new" onClick={() => go("computer:new")}><Plus size={16} aria-hidden="true" />Add computer</BriefButton></div>}
  </>;
  const listPage = () => <>
    <nav className="brief-page-tabs brief-connections-tabs" aria-label="Kinds of connection">{TABS.map((item) =>
      <button type="button" key={item.label} aria-current={item.id === tab ? "page" : undefined} onClick={() => { if (item.id !== tab) go(item.id && `tab:${item.id}`); }}>{item.label}</button>)}</nav>
    {tab === "chat" ? chatTab() : tab === "computers" ? computersTab() : appsTab()}
  </>;

  return (
    <section className="brief-page brief-connections" ref={root} onClickCapture={(event) => {
      positions.set(view, scroller()?.scrollTop ?? 0);
      const target = (event.target as HTMLElement).closest<HTMLElement>("[data-opens]");
      if (target) focus.current.set(view, target);
    }}>
      {!(entry && custom && customPort && data) && <header className="brief-page-head brief-connections-heading" data-titled={open ? "true" : undefined}>
        {open && (service || app || computer) && <ConnectionIcon size="xl" icon={service?.icon ?? computer?.icon ?? "service"} iconUrl={service ? logo(service.id) : app?.iconUrl}
          serviceId={service ? service.target.kind === "google" ? "google" : service.id : app?.id} />}
        {/* Alone, the name stands on the frame above, and the hidden heading takes no room. */}
        {open ? <div><h1 tabIndex={-1} ref={title}>{heading}</h1>{service && <p>{entryOf(service.id)?.description || service.description}</p>}</div>
          : <h1 tabIndex={-1} ref={title}>{heading}</h1>}</header>}

      {state.read.state === "loading" ? <PageState kind="loading" title="Loading connections" />
      : !data ? <PageState kind="error" title="Connections could not be loaded"
          action={<button type="button" className="brief-act" disabled={state.busy} onClick={() => void controller.refresh()}>Try again</button>}>
          {state.read.state === "unsupported" ? "This workspace does not offer Connections yet." : "Your accounts and computers are safe."}</PageState>
      : <>
        {stale && <p role="status" className="brief-connections-notice">Could not refresh this page. What you see may be out of date.</p>}
          {!open && !!data.unavailableSources?.length && <p role="status" className="brief-connections-notice">
          Could not check your {data.unavailableSources.map((name) => SOURCE_NAMES[name] ?? name).join(", ")} just now, so some may be missing here.</p>}
        {open ? openPage() : listPage()}
      </>}
    </section>
  );
}

const older = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true }) < 0;

/** An app a workflow uses: what it is, and updating or removing it. `compact` shows only the removal, under its sign-in form. */
function AppPage({ app, library, compact = false, updated, removed }: {
  app: LibraryEntry; library: ConnectionsLibraryPort; compact?: boolean; updated: () => void; removed: () => void;
}) {
  const [busy, setBusy] = useState<"update" | "remove" | null>(null), [note, setNote] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const here = app.installed, newer = here && !app.withdrawn && app.vettedVersion && older(here.resolvedVersion, app.vettedVersion);
  const run = async (kind: "update" | "remove", work?: (id: string) => Promise<LibraryResult>) => {
    if (!work || busy) return;
    setBusy(kind); setNote(null);
    const result = await work(app.id).catch((): LibraryResult => ({ ok: false, message: "Pillow did not answer. Try again." }));
    setBusy(null);
    if (!result.ok) setNote({ tone: "bad", text: result.message });
    else if (kind === "remove") removed();
    else { setNote({ tone: "good", text: result.partial ? result.message : `${app.displayName} is up to date.` }); updated(); }
  };
  const remove = here && library.uninstall && <ConfirmButton label="Remove app" yes="Remove" busy={!!busy}
    question={`Remove ${app.displayName}? Workflows that use it stop working. Saved accounts stay.`} onConfirm={() => void run("remove", library.uninstall)} />;
  if (compact) return <>{remove}{note && <p role="status" className="brief-custom-note">{note.text}</p>}</>;
  return <div className="brief-custom">
    <div className="brief-custom-card">
      <p className="brief-custom-note">{app.description || app.npmPackage}</p>
      {app.withdrawn && <p className="brief-custom-note">{app.withdrawn.reason} It keeps working until you remove it.</p>}
      <div className="brief-connections-meta">
        {here && <span>Version {here.resolvedVersion}</span>}
        {app.licenseSpdx && <span>{app.licenseSpdx}</span>}
        {app.sourceUrl && <a href={app.sourceUrl} target="_blank" rel="noopener noreferrer">Source <ExternalLink size={11} aria-hidden="true" /></a>}
      </div>
    </div>
    <div className="brief-custom-actions">
      <p role="status" data-tone={note?.tone}>{busy === "update" ? `Updating ${app.displayName}. This can take a minute.` : note?.text}</p>
      {newer && library.install && <BriefButton variant="primary" size="sm" state={busy === "update" ? "pending" : "idle"} onClick={() => void run("update", library.install)}>Update to {app.vettedVersion}</BriefButton>}
    </div>
    {remove}
  </div>;
}
