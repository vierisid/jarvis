import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ChevronRight, ExternalLink, Monitor, Plus, Search, Smartphone, Sparkles } from "lucide-react";
import { isBriefCapabilityEnabled } from "../../../../src/brief/capabilities";
import type { LibraryEntry } from "../../v2/rooms/workflows/useLibrary";
import type { BriefShellPort, ConnectionsSection } from "../contracts";
import { BriefButton, BriefIconButton } from "../components/controls";
import { PageState } from "../components/PageState";
import { ConnectionIcon } from "./AppIcon";
import { buildAppDirectory, groupAppsByCategory, normalizeAppId, searchAppDirectory, type AppDirectoryItem } from "./catalog-view";
import { AddComputer, ComputerForm } from "./ComputerForms";
import { ConnectionsController } from "./controller";
import { createCustomConnectorsPort, type CustomConnector, type CustomConnectorsPort, type CustomConnectorsState } from "./custom";
import { CustomConnectorForm } from "./CustomConnectorForm";
import { connectionStatus, SAVED_NOT_CHECKED, type ConnectionItem } from "./model";
import type { SetupCall } from "./setup-calls";
import { ConfirmButton, SetupForm } from "./SetupForms";
import "./connections.css";

type LibraryResult = { ok: boolean; message: string; partial?: boolean };
export interface ConnectionsLibraryPort {
  read: () => Promise<{ managed: boolean; entries: LibraryEntry[] }>;
  install?: (id: string) => Promise<LibraryResult>;
  uninstall?: (id: string) => Promise<LibraryResult>;
}

export interface ConnectionsAiSummary {
  title: string;
  detail: string;
  warn?: boolean;
}

export interface ConnectionsBinding {
  controller: ConnectionsController;
  scopeId: string;
  source: "live" | "fixture";
  capabilities?: unknown;
  library?: ConnectionsLibraryPort;
  ai?: ConnectionsAiSummary | null;
  /** Connectors added by hand. A live page without one talks to the daemon itself. */
  custom?: CustomConnectorsPort;
  /** Saves what the setup forms collect. Without one, such as in a preview, nothing can be set up. */
  call?: SetupCall;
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

const SECTION_TITLES: Record<ConnectionsSection, string> = { apps: "Apps", phone: "Phone", ai: "AI", computers: "Computers" };
const SECTION_SUBTITLES: Record<ConnectionsSection, string> = {
  apps: "Connect the tools and services that Pillow works with.",
  phone: "Connect a chat app to message Pillow when you’re away from your computer.",
  ai: "The AI model Pillow thinks with.",
  computers: "Computers Pillow can run workflows and commands on.",
};
const SOURCE_NAMES: Record<string, string> = { devices: "computers", google: "Google", channels: "chat apps", pieces: "installed apps", accounts: "saved accounts" };
const PREVIEW_LIMIT = 6;
const liveCustomConnectors = createCustomConnectorsPort();

/** The page that is open inside Connections, as the address holds it: what kind of thing, and which one. */
type OpenPage = { kind: "service" | "account" | "app" | "custom" | "category" | "computer"; id: string };
function readOpen(value: string | undefined): OpenPage | null {
  const [, kind, id] = /^(service|account|app|custom|category|computer):(.+)$/s.exec(value ?? "") ?? [];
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
  const { controller, library, ai, call } = binding;
  const customPort = binding.custom ?? (binding.source === "live" ? liveCustomConnectors : undefined);
  const section: ConnectionsSection = shell.route.selection.section ?? "apps";
  const open = readOpen(shell.route.selection.open);
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot);
  const [libraryState, setLibraryState] = useState<{ managed: boolean; entries: LibraryEntry[]; loaded: boolean; failed: boolean }>(
    { managed: false, entries: [], loaded: !library, failed: false });
  const [custom, setCustom] = useState<CustomConnectorsState | null>(null);
  const [customFailed, setCustomFailed] = useState(false);

  const go = (page: string | null, to: ConnectionsSection = section) => shell.navigate({
    room: "connected-workspace", selection: { ...(to === "apps" ? {} : { section: to }), ...(page ? { open: page } : {}) } });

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
  const view = `${section}:${shell.route.selection.open ?? ""}`, shown = useRef<string | null>(null);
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
  const accounts = apps.filter((row) => row.identity.kind !== "library_piece" && ["Connected", "Reconnect needed", SAVED_NOT_CHECKED].includes(connectionStatus(row).text));
  // An installed app has a row of its own only until it has an account.
  const yourApps = apps.filter((row) => row.identity.kind === "library_piece"
    ? !normalizeAppId(row.identity.sourceId.replace(/^piece:/, "")).startsWith("jarvis-") && !accounts.some((account) => account.setupServiceId && account.setupServiceId === row.setupServiceId)
    : accounts.includes(row));
  const directory = useMemo(() => buildAppDirectory({ catalog: data?.catalog ?? [], connections: apps, libraryEntries: libraryState.entries }),
    [data?.catalog, apps, libraryState.entries]);
  const logos = useMemo(() => new Map(directory.flatMap((item) => item.iconUrl ? [[normalizeAppId(item.id), item.iconUrl] as const] : [])), [directory]);
  const logo = (id: string) => logos.get(normalizeAppId(id.replace(/^(native|piece|account|channel):/, ""))) ?? null;
  const categories = useMemo(() => groupAppsByCategory(directory), [directory]);
  const matches = useMemo(() => searchAppDirectory(directory, state.search), [directory, state.search]);
  const chatCatalog = data?.catalog.filter((service) => service.kind === "channel" && !service.existingOnly
    && !chats.some((row) => row.setupServiceId === service.id && connectionStatus(row).text !== "Not connected")) ?? [];
  const customConnectors = custom?.connectors ?? [];

  /* ------------------------------------------------------------- What is open */
  const account = open?.kind === "account" ? data?.connections.find((row) => row.identity.sourceId === open.id) : undefined;
  const serviceId = open?.kind === "service" ? open.id : account?.setupServiceId;
  const service = serviceId && (account ? account.identity.permissions.canConnect : true)
    ? data?.catalog.find((item) => item.id === serviceId && (account || !item.existingOnly)) : undefined;
  const computer = open?.kind === "computer" ? devices.find((row) => row.identity.accountId === open.id && row.identity.permissions.canInspect) : undefined;
  const app = open?.kind === "app" ? libraryState.entries.find((entry) => entry.id === open.id) : undefined;
  const connector = open?.kind === "custom" ? customConnectors.find((item) => item.id === open.id) : undefined;
  const category = open?.kind === "category" ? categories.find((item) => item.id === open.id) : undefined;
  const adding = open?.id === "new" && (open.kind === "custom" || open.kind === "computer") ? open.kind : null;
  const heading = !open ? SECTION_TITLES[section]
    : adding === "custom" ? "Add a custom connector" : adding === "computer" ? "Add a computer"
    : account?.identity.kind === "workflow_connection" ? account.name
    : service?.name ?? computer?.name ?? app?.displayName ?? connector?.name ?? category?.label ?? SECTION_TITLES[section];

  const row = (item: ConnectionItem) => {
    const { identity } = item, status = connectionStatus(item, stale), device = identity.kind === "device";
    const target = device ? (identity.permissions.canInspect ? `computer:${identity.accountId}` : null)
      : !item.setupServiceId || !identity.permissions.canConnect || !data?.catalog.some((entry) => entry.id === item.setupServiceId) ? null
      : identity.kind === "library_piece" ? `service:${item.setupServiceId}` : `account:${identity.sourceId}`;
    const word = identity.kind === "library_piece" ? "Set up" : status.text === "Reconnect needed" ? "Reconnect" : null;
    const owner = item.accountLabel ?? item.detail ?? (item.device?.updateLabel ? `${item.device.updateLabel} is available` : null);
    return (
      <li className="brief-row brief-connection-row" key={identity.sourceId} data-connection-key={identity.sourceId}>
        <ConnectionIcon icon={item.icon} iconUrl={logo(identity.kind === "workflow_connection" ? item.setupServiceId ?? "" : identity.sourceId)} serviceId={item.setupServiceId ?? identity.sourceId} />
        <div className="brief-row-copy brief-connection-label">
          <strong className="brief-row-title">{item.name}</strong>
          {owner && <span className="brief-row-sub">{owner}</span>}
        </div>
        <span className="brief-state brief-connection-status" data-tone={status.tone === "warn" ? "wait" : status.tone}>{status.text}</span>
        <div className="brief-connection-actions">
          {target && (word
            ? <BriefButton variant="text" size="sm" data-opens={target} onClick={() => go(target)}>{word}</BriefButton>
            : <BriefIconButton size="sm" label={`Manage ${item.name}`} icon={<ChevronRight size={16} />} data-opens={target} onClick={() => go(target)} />)}
        </div>
      </li>
    );
  };

  const customRow = (item: CustomConnector) => (
    <li className="brief-row brief-connection-row" key={item.id}>
      <ConnectionIcon icon="service" />
      <div className="brief-row-copy brief-connection-label">
        <strong className="brief-row-title">{item.name}</strong>
        <span className="brief-row-sub">Custom connector, {item.transport === "http" ? new URL(item.url).host : item.command}</span>
      </div>
      <span className="brief-state" data-tone="quiet">{item.tools.length} {item.tools.length === 1 ? "tool" : "tools"}</span>
      <div className="brief-connection-actions">
        <BriefIconButton size="sm" label={`Manage ${item.name}`} icon={<ChevronRight size={16} />} data-opens={`custom:${item.id}`} onClick={() => go(`custom:${item.id}`)} />
      </div>
    </li>
  );

  const card = (key: string, icon: React.ReactNode, name: string, description: string, action: React.ReactNode) => (
    <li key={key} className="brief-app-card">
      {icon}
      <div className="brief-row-copy"><strong className="brief-row-title">{name}</strong><small className="brief-row-sub">{description}</small></div>
      <div className="brief-app-card-action">{action}</div>
    </li>
  );
  const connect = (page: string, label: React.ReactNode = <><Plus size={14} aria-hidden="true" />Connect</>, quiet = false) =>
    <BriefButton variant={quiet ? "secondary" : "primary"} size="sm" data-opens={page} onClick={() => go(page)}>{label}</BriefButton>;
  const appCard = (item: AppDirectoryItem) => {
    const { setupService: setup, libraryEntry: entry } = item, connected = item.connectionState?.text === "Connected";
    const status = (text: string, tone: string) => <span className="brief-state" data-tone={tone}>{text}</span>;
    const action = connected ? (setup ? connect(`service:${setup.id}`, status("Connected", "good"), true) : status("Connected", "good"))
      : setup ? connect(`service:${setup.id}`)
      : !entry ? null
      : libraryState.managed ? status("Available", "quiet")
      : entry.installed ? connect(`app:${entry.id}`, "Installed", true)
      : library?.install ? connect(`app:${entry.id}`) : null;
    return card(item.id, <ConnectionIcon icon={item.icon} iconUrl={item.iconUrl} serviceId={setup?.id ?? item.id} />, item.name, item.description, action);
  };

  /* -------------------------------------------------------- One thing's page */
  const gone = <PageState title="This is not here any more" action={<button type="button" className="brief-act" onClick={() => go(null)}>Show {SECTION_TITLES[section].toLowerCase()}</button>} />;
  const waiting = <PageState kind="loading" title="Loading" />;
  const openPage = () => {
    if (!open || open.kind === "category") return null;
    if (open.kind === "custom") {
      if (!customPort || (custom && !connector && !adding)) return gone;
      if (!custom) return customFailed ? <PageState kind="error" title="Could not load your custom connectors" action={<button type="button" className="brief-act" onClick={() => void loadCustom()}>Try again</button>} /> : waiting;
      return <CustomConnectorForm key={open.id} port={customPort} connector={connector ?? null} localPrograms={custom.localPrograms}
        onSaved={(saved) => {
          setCustom((now) => now && { ...now, connectors: now.connectors.some((item) => item.id === saved.id)
            ? now.connectors.map((item) => item.id === saved.id ? saved : item) : [...now.connectors, saved] });
          if (saved.id !== open.id) go(`custom:${saved.id}`);
        }}
        onRemoved={() => { go(null); void loadCustom(); }} />;
    }
    if (open.kind === "app") return !libraryState.loaded ? waiting : !app || !library ? gone
      : <AppPage key={app.id} app={app} library={library} installed={async () => {
          await Promise.all([loadLibrary(), controller.refresh(true)]);
          const now = controller.snapshot().read;
          const ready = "data" in now && now.data.catalog.find((item) => !item.existingOnly && item.kind !== "channel" && normalizeAppId(item.id) === normalizeAppId(app.id));
          if (ready) go(`service:${ready.id}`);
          return !!ready;
        }} removed={() => { go(null); void loadLibrary(); changed(); }} />;
    if (!call) return <PageState title="Nothing can be set up in this preview" />;
    if (adding === "computer") return data?.addComputer ? <AddComputer call={call} hosted={data.addComputer === "hosted_sign_in"} onChanged={changed} /> : gone;
    if (computer) return <ComputerForm key={open.id} call={call} id={computer.identity.accountId!} name={computer.name} canRevoke={computer.identity.permissions.canRevoke}
      onChanged={changed} onClose={() => go(null)} />;
    if (!service) return gone;
    const added = directory.find((item) => item.setupService?.id === service.id)?.libraryEntry;
    const google = data?.catalog.find((item) => item.target.kind === "google");
    return <>
      <SetupForm key={shell.route.selection.open} call={call} target={service.target} name={service.name}
        account={account?.identity.kind === "workflow_connection" ? { id: account.identity.accountId!, name: account.accountLabel ?? account.name } : null}
        onChanged={changed} onClose={() => go(null)} openGoogle={google && (() => go(`service:${google.id}`, "apps"))} />
      {open.kind === "service" && added?.installed && library?.uninstall && <AppPage key={added.id} app={added} library={library} compact removed={() => { go(null); void loadLibrary(); changed(); }} />}
    </>;
  };

  /* --------------------------------------------------------------- The lists */
  const grid = (items: AppDirectoryItem[]) => <ul className="brief-apps-grid">{items.map(appCard)}</ul>;
  const groupHead = (id: string, label: string, count: number, more?: React.ReactNode) => (
    <div className="brief-apps-category-head">
      <h2 id={id} className="brief-apps-category-title">{label} <span className="brief-apps-count">{count}</span></h2>{more}
    </div>
  );
  const appsPage = () => {
    const query = state.search.trim().toLowerCase();
    const ownMatches = customConnectors.filter((item) => item.name.toLowerCase().includes(query));
    return <>
      <div className="brief-connections-search">
        <label className="brief-page-search">
          <Search size={16} strokeWidth={1.65} aria-hidden="true" />
          <input type="search" placeholder="Search apps" aria-label="Search apps" value={state.search} onChange={(event) => controller.setSearch(event.target.value)} />
        </label>
        {customPort && <BriefButton variant="primary" size="sm" disabled={!custom} data-opens="custom:new" onClick={() => go("custom:new")}><Plus size={14} aria-hidden="true" />Add custom</BriefButton>}
      </div>
      {customFailed && <p role="status" className="brief-connections-notice">Could not load your custom connectors.</p>}
      {libraryState.failed && <p role="status" className="brief-connections-notice">Could not load the list of apps.</p>}
      {query ? <section aria-label="Search results">
        {groupHead("apps-found", "Search results", matches.length + ownMatches.length)}
        {ownMatches.length > 0 && <ul className="brief-list brief-custom-found">{ownMatches.map(customRow)}</ul>}
        {matches.length ? grid(matches) : !ownMatches.length && <PageState title="No app matches this search" />}
      </section> : category ? grid(category.items) : <>
        {yourApps.length + customConnectors.length > 0 && <section className="brief-group" aria-labelledby="connected-apps-heading">
          <div className="brief-group-label"><h2 id="connected-apps-heading">Your apps</h2></div>
          <ul className="brief-list">{yourApps.map(row)}{customConnectors.map(customRow)}</ul>
        </section>}
        {categories.length > 0 && <div className="brief-apps-categories">{categories.map((item) => (
          <section key={item.id} aria-labelledby={`apps-cat-${item.id}`}>
            {groupHead(`apps-cat-${item.id}`, item.label, item.items.length, item.items.length > PREVIEW_LIMIT && (
              <button type="button" className="brief-apps-see-all" data-opens={`category:${item.id}`} aria-label={`See all ${item.label}`} onClick={() => go(`category:${item.id}`)}>See all<ChevronRight size={14} aria-hidden="true" /></button>
            ))}
            {grid(item.items.slice(0, PREVIEW_LIMIT))}
          </section>
        ))}</div>}
        {!yourApps.length && !customConnectors.length && !categories.length && libraryState.loaded && <PageState title="No apps to connect here yet" />}
      </>}
    </>;
  };
  const listPage = () => {
    if (section === "apps") return appsPage();
    if (section === "phone") {
      const yours = chats.filter((item) => item.setupServiceId && !chatCatalog.some((entry) => entry.id === item.setupServiceId));
      return <>
        {yours.length > 0 && <section className="brief-group" aria-labelledby="connected-phone-heading">
          <div className="brief-group-label"><h2 id="connected-phone-heading">Your chat apps</h2></div><ul className="brief-list">{yours.map(row)}</ul></section>}
        {chatCatalog.length > 0 && <ul className="brief-apps-grid" aria-label="Chat apps to connect">{chatCatalog.map((item) =>
          card(item.id, <ConnectionIcon icon={item.icon} iconUrl={logo(item.id)} serviceId={item.id} />, item.name, item.description, connect(`service:${item.id}`)))}</ul>}
        {!yours.length && !chatCatalog.length && <PageState icon={<Smartphone aria-hidden="true" />} title="No chat app can be connected here yet" />}
      </>;
    }
    return devices.length ? <section className="brief-group" aria-label="Your computers"><ul className="brief-list">{devices.map(row)}</ul></section>
      : <PageState icon={<Monitor aria-hidden="true" />} title="No computers yet">Add one so Pillow can work on it.</PageState>;
  };

  return (
    <section className="brief-page brief-connections" ref={root} onClickCapture={(event) => {
      positions.set(view, scroller()?.scrollTop ?? 0);
      const target = (event.target as HTMLElement).closest<HTMLElement>("[data-opens]");
      if (target) focus.current.set(view, target);
    }}>
      <header className="brief-page-head brief-connections-heading" data-titled="true">
        <h1 tabIndex={-1} ref={title}>{heading}</h1>
        {!open && section === "computers" && data?.addComputer && <div className="brief-page-actions">
          <BriefButton variant="primary" size="sm" data-opens="computer:new" onClick={() => go("computer:new")}><Plus size={14} aria-hidden="true" />Add a computer</BriefButton></div>}
      </header>
      {!open && <p className="brief-page-sub">{SECTION_SUBTITLES[section]}</p>}
      {service && open && <p className="brief-page-sub">{directory.find((item) => item.setupService?.id === service.id)?.description ?? service.description}</p>}

      {section === "ai" && !open ? (
        <ul className="brief-list">
          <li className="brief-row brief-connection-row">
            <span className="brief-connection-icon"><Sparkles size={16} strokeWidth={1.65} aria-hidden="true" /></span>
            <div className="brief-row-copy brief-connection-label">
              <strong className="brief-row-title">{ai?.title ?? "AI provider"}</strong>
              <span className="brief-row-sub">{ai?.detail ?? "The AI Pillow thinks with. It is chosen in Settings."}</span>
            </div>
            <div className="brief-connection-actions">
              <BriefButton variant="secondary" size="sm" onClick={() => shell.navigate({ room: "ai", selection: {} })}>Open AI model settings</BriefButton>
            </div>
          </li>
        </ul>
      ) : state.read.state === "loading" ? <PageState kind="loading" title="Loading connections" />
      : !data ? <PageState kind="error" title="Connections could not be loaded"
          action={<button type="button" className="brief-act" disabled={state.busy} onClick={() => void controller.refresh()}>Try again</button>}>
          {state.read.state === "unsupported" ? "This workspace does not offer Connections yet." : "Your accounts and computers are safe."}</PageState>
      : <>
        {stale && <p role="status" className="brief-connections-notice">Could not refresh this page. What you see may be out of date.</p>}
        {!open && !!data.unavailableSources?.length && <p role="status" className="brief-connections-notice">
          Could not check your {data.unavailableSources.map((name) => SOURCE_NAMES[name] ?? name).join(", ")} just now, so some may be missing here.</p>}
        {open && open.kind !== "category" ? openPage() : listPage()}
      </>}
    </section>
  );
}

const older = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true }) < 0;

/** An app from the list: what it is, and adding or removing it. `compact` shows only the removal, under its sign-in form. */
function AppPage({ app, library, compact = false, installed, removed }: {
  app: LibraryEntry; library: ConnectionsLibraryPort; compact?: boolean;
  /** Reads the lists again and opens the sign-in form if the app has one. */
  installed?: () => Promise<boolean>; removed: () => void;
}) {
  const [busy, setBusy] = useState<"add" | "remove" | null>(null), [note, setNote] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const here = app.installed, update = here && !app.withdrawn && app.vettedVersion && older(here.resolvedVersion, app.vettedVersion);
  const run = async (kind: "add" | "remove", work?: (id: string) => Promise<LibraryResult>) => {
    if (!work || busy) return;
    setBusy(kind); setNote(null);
    const result = await work(app.id).catch((): LibraryResult => ({ ok: false, message: "Pillow did not answer. Try again." }));
    const opened = result.ok && kind === "add" ? await installed?.() : false;
    setBusy(null);
    if (!result.ok) setNote({ tone: "bad", text: result.message });
    else if (kind === "remove") removed();
    else if (!opened) setNote({ tone: "good", text: result.partial ? result.message : `${app.displayName} is ready to use in workflows.` });
  };
  const remove = here && library.uninstall && <ConfirmButton label="Remove app" yes="Remove" busy={!!busy}
    question={`Remove ${app.displayName}? Workflows that use it stop working. Saved accounts stay.`} onConfirm={() => void run("remove", library.uninstall)} />;
  if (compact) return <>{remove}{note && <p role="status" className="brief-custom-note">{note.text}</p>}</>;
  return <div className="brief-custom">
    <div className="brief-custom-card">
      <p className="brief-custom-note">{app.description || app.npmPackage}</p>
      {app.withdrawn && <p className="brief-custom-note">{app.withdrawn.reason} It keeps working until you remove it.</p>}
      {app.tier === "community" && !here && <p className="brief-custom-note">Made by the community. It runs with Pillow’s permissions, so check its source before you add it.</p>}
      <div className="brief-connections-meta">
        {(here?.resolvedVersion ?? app.vettedVersion) && <span>Version {here?.resolvedVersion ?? app.vettedVersion}</span>}
        {app.licenseSpdx && <span>{app.licenseSpdx}</span>}
        {app.estimatedSizeMb != null && !here && <span>About {app.estimatedSizeMb} MB</span>}
        {app.sourceUrl && <a href={app.sourceUrl} target="_blank" rel="noopener noreferrer">Source <ExternalLink size={11} aria-hidden="true" /></a>}
      </div>
    </div>
    <div className="brief-custom-actions">
      <p role="status" data-tone={note?.tone}>{busy === "add" ? `Adding ${app.displayName}. This can take a minute.` : note?.text}</p>
      {(!here || update) && library.install && <BriefButton variant="primary" size="sm" state={busy === "add" ? "pending" : "idle"} onClick={() => void run("add", library.install)}>
        {update ? `Update to ${app.vettedVersion}` : "Add app"}</BriefButton>}
    </div>
    {remove}
  </div>;
}
