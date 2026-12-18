import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  ExternalLink,
  Plus,
  Search,
  Sparkles,
} from "lucide-react";
import { isBriefCapabilityEnabled } from "../../../../src/brief/capabilities";
import type { LibraryEntry } from "../../v2/rooms/workflows/useLibrary";
import type {
  BriefRoomModule,
  BriefShellPort,
  ConnectionsSection,
} from "../contracts";
import {
  BriefButton,
  BriefIconButton,
  BriefInput,
  BriefSelect,
} from "../components/controls";
import { ConnectionIcon } from "./AppIcon";
import {
  buildAppDirectory,
  groupAppsByCategory,
  normalizeAppId,
  searchAppDirectory,
  type AppCategoryId,
  type AppDirectoryItem,
} from "./catalog-view";
import { ConnectionsController } from "./controller";
import {
  connectionKey,
  connectionStatus,
  type ConnectionItem,
} from "./model";
import "./connections.css";

export interface ConnectionsLibraryPort {
  read: () => Promise<{ managed: boolean; entries: LibraryEntry[] }>;
  install?: (
    id: string,
  ) => Promise<{ ok: boolean; message: string; partial?: boolean }>;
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
  renderLibrary?: (query: string, onReturn: () => void) => React.ReactNode;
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

const SECTION_TITLES: Record<ConnectionsSection, string> = {
  apps: "Apps",
  phone: "Phone",
  ai: "AI",
  computers: "Computers",
};

const SECTION_SUBTITLES: Record<ConnectionsSection, string> = {
  apps: "Connect the tools and services that Pillow works with.",
  phone: "Connect a chat app to message Pillow when you’re away from your computer.",
  ai: "The AI model Pillow thinks with.",
  computers: "Computers Pillow can run workflows and commands on.",
};

const PREVIEW_LIMIT = 6;

export function ConnectedWorkspace({
  shell,
  binding,
}: {
  shell: BriefShellPort;
  binding?: ConnectionsBinding;
}) {
  const allowed = connectionsAvailable(shell, binding);
  useLayoutEffect(() => {
    binding?.controller.setAccess(allowed);
  }, [binding?.controller, allowed]);
  if (!binding || !allowed)
    return (
      <section className="brief-page brief-connections">
        <header className="brief-page-head">
          <h1>Connections</h1>
        </header>
        <p role="status" className="brief-connections-empty">
          Connections are unavailable here.
        </p>
      </section>
    );
  const section: ConnectionsSection = shell.route.selection.section ?? "apps";
  return (
    <ConnectedBody
      key={`${binding.source}:${binding.scopeId}`}
      section={section}
      controller={binding.controller}
      library={binding.library}
      ai={binding.ai}
      renderLibrary={binding.renderLibrary}
      openSettings={() => shell.navigate({ room: "settings", selection: {} })}
    />
  );
}

function ConnectedBody({
  section,
  controller,
  library,
  ai,
  renderLibrary,
  openSettings,
}: {
  section: ConnectionsSection;
  controller: ConnectionsController;
  library?: ConnectionsLibraryPort;
  ai?: ConnectionsAiSummary | null;
  renderLibrary?: ConnectionsBinding["renderLibrary"];
  openSettings: () => void;
}) {
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [picking, setPicking] = useState<"app" | "chat">("app");
  const [selectedCategory, setSelectedCategory] =
    useState<AppCategoryId | null>(null);
  const [libraryState, setLibraryState] = useState<{
    managed: boolean;
    entries: LibraryEntry[];
    loading: boolean;
    error: string | null;
  }>({
    managed: false,
    entries: [],
    loading: false,
    error: null,
  });
  const [installTargetId, setInstallTargetId] = useState<string | null>(null);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const [installNote, setInstallNote] = useState<string | null>(null);

  const state = useSyncExternalStore(
    controller.subscribe,
    controller.snapshot,
    controller.snapshot,
  );
  const root = useRef<HTMLElement>(null),
    title = useRef<HTMLHeadingElement>(null),
    setupHeading = useRef<HTMLHeadingElement>(null);
  const previousView = useRef<string>(`${section}:${state.panel}`),
    positions = useRef(controller.scrollPositions),
    focus = useRef(new Map<string, HTMLElement>());

  const loadLibrary = useCallback(async () => {
    if (!library) return;
    setLibraryState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const result = await library.read();
      setLibraryState({
        managed: result.managed === true,
        entries: Array.isArray(result.entries) ? result.entries : [],
        loading: false,
        error: null,
      });
    } catch {
      setLibraryState((prev) => ({
        ...prev,
        loading: false,
        error: "Could not load the apps catalog.",
      }));
    }
  }, [library]);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  const active =
    state.setupState === "unknown" ||
    (!!state.attemptId &&
      !["expired", "cancelled", "confirmed", "configured"].includes(
        state.setupState,
      ));

  useEffect(() => {
    setInstallTargetId(null);
    setInstallError(null);
    setInstallNote(null);
    setSelectedCategory(null);
    setLibraryOpen(false);
    const current = controller.snapshot();
    if (current.panel !== "workspace" && !active) {
      controller.back();
    }
  }, [section, controller]);

  const viewKey = installTargetId
    ? `${section}:install`
    : `${section}:${state.panel}`;

  const scroller = () =>
    root.current?.closest<HTMLElement>(".brief-workspace-content");

  useLayoutEffect(() => {
    const parent = scroller();
    if (parent) parent.scrollTop = positions.current.get(viewKey) ?? 0;
  }, []);

  useLayoutEffect(() => {
    if (previousView.current !== viewKey) {
      const parent = scroller();
      if (parent) parent.scrollTop = positions.current.get(viewKey) ?? 0;
      const target = focus.current.get(viewKey);
      if (target?.isConnected && !target.closest("[hidden]"))
        target.focus({ preventScroll: true });
      else title.current?.focus({ preventScroll: true });
      previousView.current = viewKey;
    }
  }, [viewKey]);

  useEffect(() => {
    const returned = () => {
      const current = controller.snapshot();
      if (
        current.panel === "setup" &&
        ["pending", "unknown"].includes(current.setupState)
      )
        void controller.check();
    };
    window.addEventListener("focus", returned);
    return () => window.removeEventListener("focus", returned);
  }, [controller]);

  useLayoutEffect(() => {
    if (
      ["confirmed", "configured", "cancelled", "expired", "unknown"].includes(
        state.setupState,
      )
    )
      setupHeading.current?.focus({ preventScroll: true });
  }, [state.setupState]);

  const data = "data" in state.read ? state.read.data : null;
  const stale = state.read.state === "stale";
  const usable = state.read.state === "ready" && !state.busy;

  const devices =
    data?.connections.filter((row) => row.identity.kind === "device") ?? [];
  const chats =
    data?.connections.filter((row) => row.identity.kind === "channel") ?? [];
  const apps =
    data?.connections.filter(
      (row) =>
        row.identity.kind !== "device" && row.identity.kind !== "channel",
    ) ?? [];

  const yourApps = useMemo(
    () =>
      apps.filter((row) => {
        if (
          row.identity.kind === "library_piece" &&
          normalizeAppId(row.identity.sourceId.replace(/^piece:/, "")).startsWith(
            "jarvis-",
          )
        )
          return false;
        const status = connectionStatus(row, false);
        return (
          status.text === "Connected" ||
          status.text === "Reconnect needed" ||
          status.text === "Configured · not verified" ||
          row.identity.kind === "library_piece"
        );
      }),
    [apps],
  );

  const directory = useMemo(
    () =>
      buildAppDirectory({
        catalog: data?.catalog ?? [],
        connections: apps,
        libraryEntries: libraryState.entries,
      }),
    [data?.catalog, apps, libraryState.entries],
  );

  const iconByNormId = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of directory) {
      if (item.iconUrl) map.set(normalizeAppId(item.id), item.iconUrl);
    }
    return map;
  }, [directory]);

  const iconUrlForItem = (item: { id?: string; sourceId?: string }) => {
    const raw = item.id ?? item.sourceId ?? "";
    const norm = normalizeAppId(
      raw.replace(/^(native|piece|account|channel):/, ""),
    );
    return iconByNormId.get(norm) ?? null;
  };

  const categories = useMemo(
    () => groupAppsByCategory(directory),
    [directory],
  );

  const searchMatches = useMemo(
    () => searchAppDirectory(directory, state.search),
    [directory, state.search],
  );

  const expandedCategory = useMemo(
    () =>
      selectedCategory
        ? categories.find((c) => c.id === selectedCategory) ?? null
        : null,
    [categories, selectedCategory],
  );

  const offered = (data?.catalog ?? []).filter(
    (service) =>
      !service.existingOnly &&
      (service.kind === "channel") === (picking === "chat"),
  );
  const found = offered.filter((service) =>
    `${service.name} ${service.description}`
      .toLocaleLowerCase()
      .includes(state.search.toLocaleLowerCase()),
  );
  const chatCatalog = (data?.catalog ?? []).filter(
    (service) => !service.existingOnly && service.kind === "channel",
  );

  const selectedDevice = devices.find(
    (row) => connectionKey(row.identity) === state.deviceKey,
  );
  const reconnectAccount = data?.connections.find(
    (row) => connectionKey(row.identity) === state.reconnectKey,
  );

  const installTarget = installTargetId
    ? libraryState.entries.find((e) => e.id === installTargetId) ?? null
    : null;

  const openAppConnect = (item: AppDirectoryItem, reconnect = false) => {
    if (item.setupService) {
      setPicking("app");
      controller.select(item.setupService.id, reconnect ? item.reconnectKey : null);
      return;
    }
    if (item.libraryEntry && !libraryState.managed) {
      setInstallError(null);
      setInstallNote(null);
      setInstallTargetId(item.libraryEntry.id);
    }
  };

  const handleInstallAndConnect = async (entry: LibraryEntry) => {
    if (!library?.install || installingId) return;
    setInstallingId(entry.id);
    setInstallError(null);
    setInstallNote(null);
    try {
      const result = await library.install(entry.id);
      if (!result.ok) {
        setInstallError(result.message);
        return;
      }
      await Promise.all([loadLibrary(), controller.refresh()]);
      const fresh = controller.snapshot();
      const freshCatalog =
        "data" in fresh.read ? fresh.read.data.catalog : [];
      const norm = normalizeAppId(entry.id);
      const match = freshCatalog.find(
        (s) =>
          !s.existingOnly &&
          s.kind !== "channel" &&
          normalizeAppId(s.id) === norm,
      );
      if (match) {
        setInstallTargetId(null);
        setPicking("app");
        controller.select(match.id);
      } else {
        setInstallNote(
          result.partial
            ? result.message
            : `${entry.displayName} is installed and ready to use in workflows.`,
        );
      }
    } finally {
      setInstallingId(null);
    }
  };

  const row = (item: ConnectionItem) => {
    const key = connectionKey(item.identity),
      status = connectionStatus(item, stale),
      device = item.identity.kind === "device";
    return (
      <li
        className="brief-row brief-connection-row"
        key={key}
        data-connection-key={key}
      >
        <ConnectionIcon
          icon={item.icon}
          iconUrl={iconUrlForItem({ sourceId: item.identity.sourceId })}
          serviceId={item.setupServiceId ?? item.identity.sourceId}
        />
        <div className="brief-row-copy brief-connection-label">
          <strong className="brief-row-title">{item.name}</strong>
          <span className="brief-row-sub">
            {item.accountLabel ??
              item.detail ??
              (device
                ? "No details from this device yet"
                : "Account name unknown")}
          </span>
          {item.device?.updateLabel && <small>{item.device.updateLabel}</small>}
        </div>
        <span
          className="brief-state brief-connection-status"
          data-tone={status.tone === "warn" ? "wait" : status.tone}
        >
          {status.text}
        </span>
        <div className="brief-connection-actions">
          {device && item.identity.permissions.canInspect && (
            <BriefIconButton
              size="sm"
              label={`Manage ${item.name}`}
              icon={<ChevronRight size={16} />}
              disabled={!usable}
              onClick={() => controller.device(key)}
            />
          )}
          {!device &&
            item.setupServiceId &&
            item.identity.permissions.canConnect &&
            status.text !== "Connected" && (
              <BriefButton
                variant="text"
                size="sm"
                disabled={
                  !usable ||
                  !data?.catalog.some((s) => s.id === item.setupServiceId)
                }
                onClick={() => {
                  setPicking(
                    item.identity.kind === "channel" ? "chat" : "app",
                  );
                  controller.select(
                    item.setupServiceId!,
                    item.identity.kind === "library_piece" ? null : key,
                  );
                }}
              >
                {item.identity.kind === "library_piece"
                  ? "Set up"
                  : item.observedStatus === "configured"
                    ? "Edit setup"
                    : "Reconnect"}
              </BriefButton>
            )}
        </div>
      </li>
    );
  };

  const renderAppCard = (item: AppDirectoryItem) => {
    const isConnected = item.connectionState?.text === "Connected";
    const isInstalled =
      item.libraryEntry?.installed != null ||
      (item.libraryEntry != null && libraryState.managed);
    const canInstall =
      !item.setupService &&
      !!item.libraryEntry &&
      !libraryState.managed &&
      !item.libraryEntry.installed &&
      !!library?.install;

    return (
      <li key={item.id} className="brief-app-card">
        <ConnectionIcon
          icon={item.icon}
          iconUrl={item.iconUrl}
          serviceId={item.setupService?.id ?? item.id}
        />
        <div className="brief-row-copy">
          <strong className="brief-row-title">{item.name}</strong>
          <small className="brief-row-sub">{item.description}</small>
        </div>
        <div className="brief-app-card-action">
          {isConnected ? (
            item.setupService ? (
              <BriefButton
                variant="secondary"
                size="sm"
                disabled={!usable || active}
                data-service-id={item.setupService.id}
                onClick={() => openAppConnect(item)}
              >
                <span className="brief-state" data-tone="good">
                  Connected
                </span>
              </BriefButton>
            ) : (
              <span className="brief-state" data-tone="good">
                Connected
              </span>
            )
          ) : item.setupService ? (
            <BriefButton
              variant="primary"
              size="sm"
              disabled={!usable || active}
              data-service-id={item.setupService.id}
              onClick={() => openAppConnect(item)}
            >
              <Plus size={14} aria-hidden="true" />
              Connect
            </BriefButton>
          ) : canInstall ? (
            <BriefButton
              variant="primary"
              size="sm"
              disabled={!usable || active}
              data-app-id={item.id}
              onClick={() => openAppConnect(item)}
            >
              <Plus size={14} aria-hidden="true" />
              Connect
            </BriefButton>
          ) : isInstalled ? (
            <span className="brief-state" data-tone="quiet">
              {libraryState.managed ? "Available" : "Installed"}
            </span>
          ) : null}
        </div>
      </li>
    );
  };

  if (libraryOpen && renderLibrary)
    return (
      <section className="brief-page brief-connections">
        {renderLibrary(state.search, () => {
          setLibraryOpen(false);
          void controller.refresh();
        })}
      </section>
    );

  const inSetup = state.panel === "setup" && !!(state.service || state.attemptId);
  const inDevice = section === "computers" && state.panel === "device";
  const inCatalog = state.panel === "catalog";
  const inInstall =
    section === "apps" && !!installTarget && !inSetup && !inCatalog;
  const subpage = inSetup || inDevice || inCatalog || inInstall;

  const headingText = inCatalog
    ? picking === "chat"
      ? "Connect a chat app"
      : "Connect an app"
    : inSetup
      ? (state.service?.name ?? "Service setup")
      : inInstall
        ? installTarget!.displayName
        : inDevice
          ? (selectedDevice?.name ?? "Device")
          : SECTION_TITLES[section];

  const backLabel =
    inSetup &&
    !state.reconnectKey &&
    !["confirmed", "configured"].includes(state.setupState) &&
    state.returnPanel === "catalog"
      ? picking === "chat"
        ? "All chat apps"
        : "All apps"
      : SECTION_TITLES[section];

  return (
    <section
      className="brief-page brief-connections"
      ref={root}
      onClickCapture={(event) => {
        positions.current.set(viewKey, scroller()?.scrollTop ?? 0);
        const target = (event.target as HTMLElement).closest<HTMLElement>(
          "button, input, a",
        );
        if (target) focus.current.set(viewKey, target);
      }}
    >
      <header
        className="brief-page-head brief-connections-heading"
        data-titled="true"
      >
        {subpage && (
          <BriefButton
            variant="text"
            size="sm"
            disabled={state.busy || active || !!installingId}
            onClick={() => {
              if (inInstall) {
                setInstallTargetId(null);
                setInstallError(null);
                setInstallNote(null);
              } else {
                controller.back();
              }
            }}
          >
            <ArrowLeft size={15} aria-hidden="true" />
            {backLabel}
          </BriefButton>
        )}
        <h1 tabIndex={-1} ref={title}>
          {headingText}
        </h1>
        {!subpage && section === "computers" && !!data && (
          <div className="brief-page-actions">
            <BriefButton
              variant="primary"
              size="sm"
              disabled={!usable}
              onClick={() => void controller.addDevice()}
            >
              Add a computer
              <ArrowUpRight size={14} aria-hidden="true" />
            </BriefButton>
          </div>
        )}
      </header>

      {!subpage && (
        <p className="brief-page-sub">{SECTION_SUBTITLES[section]}</p>
      )}

      {section === "ai" && !subpage ? (
        <section className="brief-group" aria-labelledby="connected-ai-heading">
          <h2 className="brief-connections-hidden" id="connected-ai-heading">
            AI provider
          </h2>
          <ul className="brief-list">
            <li className="brief-row brief-connection-row">
              <span className="brief-connection-icon">
                <Sparkles size={16} strokeWidth={1.65} aria-hidden="true" />
              </span>
              <div className="brief-row-copy brief-connection-label">
                <strong className="brief-row-title">
                  {ai?.title ?? "AI provider"}
                </strong>
                <span className="brief-row-sub">
                  {ai?.detail ??
                    "The AI Pillow thinks with. It is chosen in Settings."}
                </span>
              </div>
              <div className="brief-connection-actions">
                <BriefButton
                  variant="secondary"
                  size="sm"
                  onClick={openSettings}
                >
                  Open AI provider in Settings
                </BriefButton>
              </div>
            </li>
          </ul>
        </section>
      ) : state.read.state === "loading" ? (
        <p role="status" className="brief-connections-empty">
          Loading connections…
        </p>
      ) : !data ? (
        <div className="brief-connections-empty">
          <h2>Connections aren’t available</h2>
          <p role="status">
            {state.read.state === "unsupported"
              ? "This workspace does not provide Connections yet."
              : "Could not check your computers or connected accounts. Try refreshing."}
          </p>
          <BriefButton
            variant="secondary"
            disabled={state.busy}
            onClick={() => void controller.refresh(true)}
          >
            Refresh
          </BriefButton>
        </div>
      ) : (
        <>
          {stale && (
            <p role="status" className="brief-connections-notice">
              These details need a refresh. Setup and device actions are
              unavailable until then.
            </p>
          )}
          {!!data.unavailableSources?.length && (
            <p role="status" className="brief-connections-notice">
              Some sources could not be refreshed:{" "}
              {data.unavailableSources.join(", ")}. Their missing rows do not
              mean they are disconnected.
            </p>
          )}

          {/* Main page content for the selected section */}
          <div hidden={subpage}>
            {section === "apps" && (
              <>
                <div className="brief-connections-search">
                  <label className="brief-page-search">
                    <Search
                      size={16}
                      strokeWidth={1.65}
                      aria-hidden="true"
                    />
                    <span className="brief-connections-hidden">Search apps</span>
                    <input
                      type="search"
                      placeholder="Search apps"
                      aria-label="Search apps"
                      value={state.search}
                      onChange={(e) => controller.setSearch(e.target.value)}
                    />
                  </label>
                </div>

                {libraryState.error && (
                  <p role="status" className="brief-connections-notice">
                    {libraryState.error}
                  </p>
                )}

                {state.search.trim() ? (
                  <section aria-label="Search results">
                    <div className="brief-apps-category-head">
                      <h2 className="brief-apps-category-title">
                        Search results{" "}
                        <span className="brief-apps-count">
                          {searchMatches.length}
                        </span>
                      </h2>
                    </div>
                    {searchMatches.length ? (
                      <ul className="brief-apps-grid">
                        {searchMatches.map(renderAppCard)}
                      </ul>
                    ) : (
                      <p className="brief-connections-empty" role="status">
                        Nothing matches this search.
                      </p>
                    )}
                    {renderLibrary && (
                      <div className="brief-connections-library">
                        <p>
                          Looking for another app? Find it in Library, then
                          return here to connect an account.
                        </p>
                        <BriefButton
                          variant="secondary"
                          disabled={!usable || active}
                          onClick={() => setLibraryOpen(true)}
                        >
                          Find more apps in Library
                        </BriefButton>
                      </div>
                    )}
                  </section>
                ) : expandedCategory ? (
                  <section aria-label={expandedCategory.label}>
                    <div className="brief-apps-back">
                      <BriefButton
                        variant="text"
                        size="sm"
                        onClick={() => setSelectedCategory(null)}
                      >
                        <ArrowLeft size={15} aria-hidden="true" />
                        All categories
                      </BriefButton>
                    </div>
                    <div className="brief-apps-category-head">
                      <h2 className="brief-apps-category-title">
                        {expandedCategory.label}{" "}
                        <span className="brief-apps-count">
                          {expandedCategory.items.length}
                        </span>
                      </h2>
                    </div>
                    <ul className="brief-apps-grid">
                      {expandedCategory.items.map(renderAppCard)}
                    </ul>
                  </section>
                ) : (
                  <>
                    <section
                      className="brief-group"
                      aria-labelledby="connected-apps-heading"
                    >
                      <div className="brief-group-label">
                        <h2 id="connected-apps-heading">Your apps</h2>
                      </div>
                      {yourApps.length > 0 ? (
                        <ul className="brief-list">{yourApps.map(row)}</ul>
                      ) : (
                        <p className="brief-connections-empty">
                          No apps connected yet. Connect one below so Pillow can
                          work in it.
                        </p>
                      )}
                    </section>

                    {categories.length > 0 && (
                      <div className="brief-apps-categories">
                        {categories.map((cat) => (
                          <section
                            key={cat.id}
                            aria-labelledby={`apps-cat-${cat.id}`}
                          >
                            <div className="brief-apps-category-head">
                              <h2
                                id={`apps-cat-${cat.id}`}
                                className="brief-apps-category-title"
                              >
                                {cat.label}{" "}
                                <span className="brief-apps-count">
                                  {cat.items.length}
                                </span>
                              </h2>
                              {cat.items.length > PREVIEW_LIMIT && (
                                <button
                                  type="button"
                                  className="brief-apps-see-all"
                                  onClick={() => setSelectedCategory(cat.id)}
                                >
                                  See all
                                  <ChevronRight size={14} aria-hidden="true" />
                                </button>
                              )}
                            </div>
                            <ul className="brief-apps-grid">
                              {cat.items
                                .slice(0, PREVIEW_LIMIT)
                                .map(renderAppCard)}
                            </ul>
                          </section>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </>
            )}

            {section === "phone" && (
              <>
                <section
                  className="brief-group"
                  aria-labelledby="connected-phone-heading"
                >
                  <div className="brief-group-label">
                    <h2 id="connected-phone-heading">Chat apps</h2>
                    {chatCatalog.length > 0 && (
                      <BriefButton
                        variant="primary"
                        size="sm"
                        disabled={!usable || active}
                        onClick={() => {
                          setPicking("chat");
                          controller.catalog();
                        }}
                      >
                        <Plus size={15} aria-hidden="true" />
                        Connect a chat app
                      </BriefButton>
                    )}
                  </div>
                  {chats.length ? (
                    <ul className="brief-list">{chats.map(row)}</ul>
                  ) : (
                    <p className="brief-connections-empty">
                      No chat app connected yet. Connect one to message Pillow
                      when you are away from your computer.
                    </p>
                  )}
                </section>
                {chatCatalog.length > 0 && (
                  <section aria-labelledby="available-phone-heading">
                    <div className="brief-apps-category-head">
                      <h2
                        id="available-phone-heading"
                        className="brief-apps-category-title"
                      >
                        Available chat apps{" "}
                        <span className="brief-apps-count">
                          {chatCatalog.length}
                        </span>
                      </h2>
                    </div>
                    <ul className="brief-apps-grid">
                      {chatCatalog.map((service) => (
                        <li key={service.id} className="brief-app-card">
                          <ConnectionIcon
                            icon={service.icon}
                            iconUrl={iconUrlForItem({ id: service.id })}
                            serviceId={service.id}
                          />
                          <div className="brief-row-copy">
                            <strong className="brief-row-title">
                              {service.name}
                            </strong>
                            <small className="brief-row-sub">
                              {service.description}
                            </small>
                          </div>
                          <div className="brief-app-card-action">
                            <BriefButton
                              variant="primary"
                              size="sm"
                              disabled={!usable || active}
                              data-service-id={service.id}
                              onClick={() => {
                                setPicking("chat");
                                controller.select(service.id);
                              }}
                            >
                              <Plus size={14} aria-hidden="true" />
                              Connect
                            </BriefButton>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </>
            )}

            {section === "computers" && (
              <section
                className="brief-group"
                aria-labelledby="connected-devices-heading"
              >
                <div className="brief-group-label">
                  <h2 id="connected-devices-heading">Your computers</h2>
                </div>
                {devices.length ? (
                  <ul className="brief-list">{devices.map(row)}</ul>
                ) : (
                  <p className="brief-connections-empty">
                    No computers yet. Add one so Pillow can work on it.
                  </p>
                )}
              </section>
            )}

            <div className="brief-connections-refresh">
              <BriefButton
                variant="text"
                size="sm"
                disabled={state.busy}
                onClick={() => {
                  void controller.refresh(
                    state.setupState === "unknown" && !state.attemptId,
                  );
                  if (section === "apps") void loadLibrary();
                }}
              >
                Refresh status
              </BriefButton>
            </div>
          </div>

          {/* Legacy catalog panel (kept reachable via controller.catalog()) */}
          <div hidden={state.panel !== "catalog"}>
            <div className="brief-connections-search">
              <BriefInput
                type="search"
                label={
                  picking === "chat" ? "Search chat apps" : "Search apps"
                }
                placeholder={
                  picking === "chat" ? "Search chat apps" : "Search apps"
                }
                value={state.search}
                onChange={(e) => controller.setSearch(e.target.value)}
              />
            </div>
            <ul className="brief-list">
              {found.map((service) => (
                <li key={service.id}>
                  <button
                    className="brief-row brief-connections-catalog-row"
                    disabled={!usable}
                    onClick={() => controller.select(service.id)}
                    data-service-id={service.id}
                  >
                    <ConnectionIcon
                      icon={service.icon}
                      iconUrl={iconUrlForItem({ id: service.id })}
                      serviceId={service.id}
                    />
                    <span className="brief-row-copy">
                      <strong className="brief-row-title">
                        {service.name}
                      </strong>
                      <small className="brief-row-sub">
                        {service.description}
                      </small>
                    </span>
                    <ArrowUpRight size={16} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            {!offered.length ? (
              <p className="brief-connections-empty">
                {picking === "chat"
                  ? "No chat app can be set up here yet."
                  : "No app can be set up here yet."}
              </p>
            ) : (
              !found.length && (
                <p className="brief-connections-empty" role="status">
                  Nothing matches this search.
                </p>
              )
            )}
            {renderLibrary && picking === "app" && (
              <div className="brief-connections-library">
                <p>
                  Looking for another app? Find it in Library, then return here
                  to connect an account.
                </p>
                <BriefButton
                  variant="secondary"
                  disabled={!usable || active}
                  onClick={() => setLibraryOpen(true)}
                >
                  Find more apps in Library
                </BriefButton>
              </div>
            )}
          </div>

          {/* Install & connect panel for library apps not yet installed */}
          {inInstall && installTarget && (
            <div className="brief-connections-setup">
              <div className="brief-connections-service">
                <ConnectionIcon
                  icon="service"
                  iconUrl={installTarget.iconUrl}
                  serviceId={installTarget.id}
                  size="lg"
                />
                <div>
                  <h2>{installTarget.displayName}</h2>
                  <p>
                    {installTarget.description || installTarget.npmPackage}
                  </p>
                </div>
              </div>
              <div className="brief-connections-meta">
                <span>
                  {installTarget.tier === "verified"
                    ? "Verified integration"
                    : "Community integration"}
                </span>
                {installTarget.vettedVersion && (
                  <span>Version {installTarget.vettedVersion}</span>
                )}
                {installTarget.licenseSpdx && (
                  <span>{installTarget.licenseSpdx}</span>
                )}
                {installTarget.estimatedSizeMb != null && (
                  <span>~{installTarget.estimatedSizeMb} MB</span>
                )}
                {installTarget.sourceUrl && (
                  <a
                    href={installTarget.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Source <ExternalLink size={11} aria-hidden="true" />
                  </a>
                )}
              </div>
              {installTarget.tier === "community" && (
                <p className="brief-connections-note">
                  Community integrations install from npm and run with Pillow’s
                  permissions. Review the source link above before installing.
                </p>
              )}
              {installError && (
                <p role="alert" className="brief-connections-note">
                  {installError}
                </p>
              )}
              {installNote ? (
                <>
                  <p role="status">{installNote}</p>
                  <BriefButton
                    variant="primary"
                    onClick={() => {
                      setInstallTargetId(null);
                      setInstallNote(null);
                    }}
                  >
                    Done
                  </BriefButton>
                </>
              ) : (
                <div className="brief-connections-buttons">
                  <BriefButton
                    variant="primary"
                    disabled={!usable || !!installingId}
                    state={
                      installingId === installTarget.id ? "pending" : "idle"
                    }
                    onClick={() => void handleInstallAndConnect(installTarget)}
                  >
                    {installingId === installTarget.id
                      ? "Installing…"
                      : "Install integration"}
                  </BriefButton>
                </div>
              )}
            </div>
          )}

          {/* Setup flow for native services, channels, and installed pieces */}
          {inSetup && (
            <div className="brief-connections-setup">
              <div className="brief-connections-service">
                <ConnectionIcon
                  icon={state.service?.icon ?? "service"}
                  iconUrl={
                    state.service
                      ? iconUrlForItem({ id: state.service.id })
                      : null
                  }
                  serviceId={state.service?.id}
                  size="lg"
                />
                <div>
                  <h2>{state.service?.name ?? "Service unavailable"}</h2>
                  <p>
                    {state.service?.description ??
                      "This app is no longer available. You can cancel this setup and return to Connections."}
                  </p>
                  {reconnectAccount && (
                    <p>
                      Reconnecting{" "}
                      {reconnectAccount.accountLabel ??
                        reconnectAccount.identity.accountId ??
                        "this account"}
                    </p>
                  )}
                </div>
              </div>
              {state.setupState === "idle" ? (
                <>
                  <h3 ref={setupHeading} tabIndex={-1}>
                    {state.reconnectKey
                      ? "Reconnect your account"
                      : `Connect ${state.service?.name ?? "service"}`}
                  </h3>
                  <p>
                    {state.service?.setup === "browser"
                      ? "Continue in your browser to choose an account and review access. You’ll return here to check the connection."
                      : "Open service settings to enter your credentials and finish setup."}
                  </p>
                  {reconnectAccount?.identity.kind ===
                    "workflow_connection" && (
                    <p className="brief-connections-note" data-binding-notice>
                      Workflows that use this connection pause after it changes.
                      Enable them again to accept the change.
                    </p>
                  )}
                  <BriefButton
                    variant="primary"
                    disabled={!usable || !state.service}
                    onClick={() => void controller.start()}
                  >
                    Start setup
                  </BriefButton>
                </>
              ) : ["confirmed", "configured"].includes(state.setupState) ? (
                <>
                  <h3 ref={setupHeading} tabIndex={-1}>
                    {state.setupState === "configured"
                      ? "Credentials saved"
                      : "Connection confirmed"}
                  </h3>
                  <p>
                    {state.setupState === "configured"
                      ? "The credentials are configured. This does not verify authentication with the service."
                      : "Your account was verified. It is now listed in Connections."}
                  </p>
                  <BriefButton
                    variant="primary"
                    disabled={state.busy}
                    onClick={() => controller.back()}
                  >
                    Done
                  </BriefButton>
                </>
              ) : state.setupState === "expired" ||
                state.setupState === "cancelled" ? (
                <>
                  <h3 ref={setupHeading} tabIndex={-1}>
                    {state.setupState === "expired"
                      ? "Setup expired"
                      : "Setup canceled"}
                  </h3>
                  <p>
                    {state.setupState === "expired"
                      ? "Start a fresh setup to continue with this service."
                      : "You can choose another service or start again."}
                  </p>
                  <BriefButton
                    variant="primary"
                    disabled={!usable || !state.service}
                    onClick={() => void controller.start()}
                  >
                    Start again
                  </BriefButton>
                </>
              ) : (
                <>
                  <h3 ref={setupHeading} tabIndex={-1}>
                    {state.setupState === "unknown"
                      ? "Connection not verified"
                      : "Finish connecting your account"}
                  </h3>
                  <p>
                    Finish setup in your browser or service settings. We’ll show
                    this account as connected once the service confirms it.
                  </p>
                  {state.ticket && (
                    <p className="brief-connections-note">
                      Setup expires{" "}
                      {new Date(state.ticket.expiresAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                      .
                    </p>
                  )}
                  {!!state.candidateKeys.length && (
                    <div className="brief-connections-account">
                      <BriefSelect
                        label="Account to verify"
                        value={state.selectedKey}
                        onChange={(event) =>
                          controller.selectAccount(event.target.value)
                        }
                      >
                        <option value="">Choose the account you set up</option>
                        {state.candidateKeys.map((key) => {
                          const item = data.connections.find(
                            (r) => connectionKey(r.identity) === key,
                          );
                          return (
                            item && (
                              <option key={key} value={key}>
                                {item.name} ·{" "}
                                {item.accountLabel ?? item.identity.sourceId}
                              </option>
                            )
                          );
                        })}
                      </BriefSelect>
                    </div>
                  )}
                  <div className="brief-connections-buttons">
                    {state.ticket &&
                      state.service &&
                      state.setupState === "pending" && (
                        <BriefButton
                          variant="primary"
                          disabled={state.busy}
                          onClick={() => void controller.handoff()}
                        >
                          {state.service.setup === "browser"
                            ? "Continue in browser"
                            : "Open service settings"}
                          <ArrowUpRight size={16} aria-hidden="true" />
                        </BriefButton>
                      )}
                    <BriefButton
                      variant="secondary"
                      disabled={state.busy}
                      onClick={() => void controller.check()}
                    >
                      Check connection
                    </BriefButton>
                    <BriefButton
                      variant="text"
                      disabled={state.canceling}
                      onClick={() => void controller.cancel()}
                    >
                      Cancel setup
                    </BriefButton>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Device details on Computers page */}
          {inDevice &&
            (selectedDevice ? (
              <div className="brief-connections-setup">
                <div className="brief-connections-service">
                  <ConnectionIcon icon={selectedDevice.icon} size="lg" />
                  <div>
                    <h2>{selectedDevice.name}</h2>
                    <p>
                      {selectedDevice.accountLabel ?? selectedDevice.detail}
                    </p>
                  </div>
                </div>
                <dl className="brief-connections-device">
                  <div>
                    <dt>Status</dt>
                    <dd>{connectionStatus(selectedDevice, stale).text}</dd>
                  </div>
                  <div>
                    <dt>Version</dt>
                    <dd>{selectedDevice.device?.version ?? "Not reported"}</dd>
                  </div>
                </dl>
                {selectedDevice.device?.updateLabel && (
                  <p>{selectedDevice.device.updateLabel}</p>
                )}
                <p>
                  Open device settings to review configuration, update this
                  device or revoke its access.
                </p>
                {selectedDevice.identity.permissions.canRevoke && (
                  <p className="brief-connections-note" data-binding-notice>
                    Workflows set to run on this computer pause if its access
                    is revoked, until you enable them again.
                  </p>
                )}
                <div className="brief-connections-buttons">
                  <BriefButton
                    variant="secondary"
                    disabled={!usable}
                    onClick={() => void controller.manageDevice("inspect")}
                  >
                    Device settings
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </BriefButton>
                  {selectedDevice.device?.canUpdate && (
                    <BriefButton
                      variant="secondary"
                      disabled={!usable}
                      onClick={() => void controller.manageDevice("update")}
                    >
                      Update device
                    </BriefButton>
                  )}
                  {selectedDevice.identity.permissions.canRevoke && (
                    <BriefButton
                      variant="text"
                      disabled={!usable}
                      onClick={() => void controller.manageDevice("revoke")}
                    >
                      Revoke access
                    </BriefButton>
                  )}
                </div>
              </div>
            ) : (
              <p role="status">
                This device is no longer available. Return to Computers for its
                current status.
              </p>
            ))}
        </>
      )}
      <p
        role="status"
        aria-live="polite"
        className="brief-connections-feedback"
      >
        {state.message || (state.busy ? "Checking workspace…" : "")}
      </p>
    </section>
  );
}

export function connectionsRegistration(
  useBinding: () => ConnectionsBinding | undefined,
): BriefRoomModule {
  return {
    id: "connected-workspace",
    title: "Connections",
    legacyRoom: "settings",
    Body: ({ shell }) => (
      <ConnectedWorkspace shell={shell} binding={useBinding()} />
    ),
  };
}
