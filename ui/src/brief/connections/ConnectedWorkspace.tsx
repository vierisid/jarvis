import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  CalendarDays,
  FileText,
  Mail,
  MessageSquare,
  Monitor,
  Plug,
  ArrowLeft,
  ArrowUpRight,
  Plus,
  ChevronRight,
  Sparkles,
} from "lucide-react";
import { isBriefCapabilityEnabled } from "../../../../src/brief/capabilities";
import type { BriefRoomModule, BriefShellPort } from "../contracts";
import {
  BriefButton,
  BriefIconButton,
  BriefInput,
  BriefSelect,
} from "../components/controls";
import { ConnectionsController } from "./controller";
import {
  connectionKey,
  connectionStatus,
  type ConnectionItem,
  type ServiceIcon,
} from "./model";
import "./connections.css";

export interface ConnectionsBinding {
  controller: ConnectionsController;
  scopeId: string;
  source: "live" | "fixture";
  capabilities?: unknown;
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
const icons = {
  mail: Mail,
  calendar: CalendarDays,
  document: FileText,
  message: MessageSquare,
  monitor: Monitor,
  service: Plug,
};
export function ConnectionIcon({ icon }: { icon: ServiceIcon }) {
  const Icon = icons[icon];
  return (
    <span className="brief-connection-icon">
      <Icon size={16} strokeWidth={1.65} aria-hidden="true" />
    </span>
  );
}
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
        <p role="status" className="brief-connections-empty">Connections are unavailable here.</p>
      </section>
    );
  return (
    <ConnectedBody
      key={`${binding.source}:${binding.scopeId}`}
      controller={binding.controller}
      renderLibrary={binding.renderLibrary}
      openSettings={() => shell.navigate({ room: "settings", selection: {} })}
    />
  );
}
function ConnectedBody({ controller, renderLibrary, openSettings }: {
  controller: ConnectionsController;
  renderLibrary?: ConnectionsBinding["renderLibrary"];
  openSettings: () => void;
}) {
  const [libraryOpen, setLibraryOpen] = useState(false);
  // The one picker lists apps or chat apps, depending on the section it was opened from.
  const [picking, setPicking] = useState<"app" | "chat">("app");
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.snapshot,
    controller.snapshot,
  );
  const root = useRef<HTMLElement>(null),
    title = useRef<HTMLHeadingElement>(null),
    setupHeading = useRef<HTMLHeadingElement>(null);
  const previous = useRef(state.panel),
    positions = useRef(controller.scrollPositions),
    focus = useRef(new Map<string, HTMLElement>());
  const scroller = () =>
    root.current?.closest<HTMLElement>(".brief-workspace-content");
  useLayoutEffect(() => {
    const parent = scroller();
    if (parent) parent.scrollTop = positions.current.get(state.panel) ?? 0;
  }, []);
  useLayoutEffect(() => {
    if (previous.current !== state.panel) {
      const parent = scroller();
      if (parent) parent.scrollTop = positions.current.get(state.panel) ?? 0;
      const target = focus.current.get(state.panel);
      if (target?.isConnected && !target.closest("[hidden]"))
        target.focus({ preventScroll: true });
      else title.current?.focus({ preventScroll: true });
      previous.current = state.panel;
    }
  }, [state.panel]);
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
  const active =
    state.setupState === "unknown" ||
    (!!state.attemptId &&
      !["expired", "cancelled", "confirmed", "configured"].includes(
        state.setupState,
      ));
  const devices =
    data?.connections.filter((row) => row.identity.kind === "device") ?? [];
  const chats =
    data?.connections.filter((row) => row.identity.kind === "channel") ?? [];
  const apps =
    data?.connections.filter((row) => row.identity.kind !== "device" && row.identity.kind !== "channel") ?? [];
  const offered = (data?.catalog ?? []).filter((service) => !service.existingOnly &&
    (service.kind === "channel") === (picking === "chat"));
  const found = offered.filter((service) => `${service.name} ${service.description}`
    .toLocaleLowerCase().includes(state.search.toLocaleLowerCase()));
  const chatSetup = !!data?.catalog.some((service) => service.kind === "channel" && !service.existingOnly);
  const pick = (kind: "app" | "chat") => { setPicking(kind); controller.catalog(); };
  const selectedDevice = devices.find(
    (row) => connectionKey(row.identity) === state.deviceKey,
  );
  const reconnectAccount = data?.connections.find(
    (row) => connectionKey(row.identity) === state.reconnectKey,
  );
  const row = (item: ConnectionItem) => {
    const key = connectionKey(item.identity),
      status = connectionStatus(item, stale),
      device = item.identity.kind === "device";
    return (
      <li className="brief-row brief-connection-row" key={key} data-connection-key={key}>
        <ConnectionIcon icon={item.icon} />
        <div className="brief-row-copy brief-connection-label">
          <strong className="brief-row-title">{item.name}</strong>
          <span className="brief-row-sub">
            {item.accountLabel ??
              item.detail ??
              (device ? "No details from this device yet" : "Account name unknown")}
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
                onClick={() =>
                  controller.select(
                    item.setupServiceId!,
                    item.identity.kind === "library_piece" ? null : key,
                  )
                }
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
  if (libraryOpen && renderLibrary) return <section className="brief-page brief-connections">
    {renderLibrary(state.search, () => { setLibraryOpen(false); void controller.refresh(); })}
  </section>;
  return (
    <section
      className="brief-page brief-connections"
      ref={root}
      onClickCapture={(event) => {
        positions.current.set(state.panel, scroller()?.scrollTop ?? 0);
        const target = (event.target as HTMLElement).closest<HTMLElement>(
          "button, input, a",
        );
        if (target) focus.current.set(state.panel, target);
      }}
    >
      <header className="brief-page-head brief-connections-heading" data-titled={state.panel !== "workspace"}>
        {state.panel !== "workspace" && (
          <BriefButton
            variant="text"
            size="sm"
            disabled={state.busy || active}
            onClick={() => controller.back()}
          >
            <ArrowLeft size={15} aria-hidden="true" />
            {state.panel === "setup" &&
            !state.reconnectKey &&
            !["confirmed", "configured"].includes(state.setupState)
              ? picking === "chat" ? "All chat apps" : "All apps"
              : "Connections"}
          </BriefButton>
        )}
        <h1 tabIndex={-1} ref={title}>
          {state.panel === "catalog"
            ? picking === "chat" ? "Connect a chat app" : "Connect an app"
            : state.panel === "setup"
              ? (state.service?.name ?? "Service setup")
              : state.panel === "device"
                ? (selectedDevice?.name ?? "Device")
                : "Connections"}
        </h1>
      </header>
      {state.read.state === "loading" ? (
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
          <div hidden={state.panel !== "workspace"}>
            <section className="brief-group" aria-labelledby="connected-apps-heading">
              <div className="brief-group-label">
                <h2 id="connected-apps-heading">Apps</h2>
                <BriefButton
                  variant="primary"
                  size="sm"
                  disabled={!usable || active}
                  onClick={() => pick("app")}
                >
                  <Plus size={15} aria-hidden="true" />
                  Connect an app
                </BriefButton>
              </div>
              {apps.length ? (
                <ul className="brief-list">{apps.map(row)}</ul>
              ) : (
                <p className="brief-connections-empty">
                  No apps connected yet. Connect one so Pillow can work in it.
                </p>
              )}
            </section>
            <section className="brief-group" aria-labelledby="connected-phone-heading">
              <div className="brief-group-label">
                <h2 id="connected-phone-heading">Phone</h2>
                {chatSetup && <BriefButton
                  variant="text"
                  size="sm"
                  disabled={!usable || active}
                  onClick={() => pick("chat")}
                >
                  <Plus size={15} aria-hidden="true" />
                  Connect a chat app
                </BriefButton>}
              </div>
              {chats.length ? (
                <ul className="brief-list">{chats.map(row)}</ul>
              ) : (
                <p className="brief-connections-empty">
                  No chat app connected yet. Connect one to message Pillow when you are away from your computer.
                </p>
              )}
            </section>
            <section className="brief-group" aria-labelledby="connected-ai-heading">
              <div className="brief-group-label">
                <h2 id="connected-ai-heading">AI</h2>
              </div>
              <ul className="brief-list">
                <li className="brief-row brief-connection-row">
                  <span className="brief-connection-icon"><Sparkles size={16} strokeWidth={1.65} aria-hidden="true" /></span>
                  <div className="brief-row-copy brief-connection-label">
                    <strong className="brief-row-title">AI provider</strong>
                    <span className="brief-row-sub">The AI Pillow thinks with. It is chosen in Settings.</span>
                  </div>
                  <div className="brief-connection-actions">
                    <BriefIconButton size="sm" label="Open AI provider in Settings" icon={<ChevronRight size={16} />} onClick={openSettings} />
                  </div>
                </li>
              </ul>
            </section>
            <section className="brief-group" aria-labelledby="connected-devices-heading">
              <div className="brief-group-label">
                <h2 id="connected-devices-heading">Computers</h2>
                <BriefButton
                  variant="text"
                  size="sm"
                  disabled={!usable}
                  onClick={() => void controller.addDevice()}
                >
                  Add a computer
                  <ArrowUpRight size={14} aria-hidden="true" />
                </BriefButton>
              </div>
              {devices.length ? (
                <ul className="brief-list">{devices.map(row)}</ul>
              ) : (
                <p className="brief-connections-empty">
                  No computers yet. Add one so Pillow can work on it.
                </p>
              )}
            </section>
            <div className="brief-connections-refresh">
              <BriefButton
                variant="text"
                size="sm"
                disabled={state.busy}
                onClick={() =>
                  void controller.refresh(
                    state.setupState === "unknown" && !state.attemptId,
                  )
                }
              >
                Refresh status
              </BriefButton>
            </div>
          </div>
          {!!data.unavailableSources?.length && (
            <p role="status" className="brief-connections-notice">
              Some sources could not be refreshed:{" "}
              {data.unavailableSources.join(", ")}. Their missing rows do not
              mean they are disconnected.
            </p>
          )}
          <div hidden={state.panel !== "catalog"}>
            <div className="brief-connections-search">
              <BriefInput
                type="search"
                label={picking === "chat" ? "Search chat apps" : "Search apps"}
                placeholder={picking === "chat" ? "Search chat apps" : "Search apps"}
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
                      <ConnectionIcon icon={service.icon} />
                      <span className="brief-row-copy">
                        <strong className="brief-row-title">{service.name}</strong>
                        <small className="brief-row-sub">{service.description}</small>
                      </span>
                      <ArrowUpRight size={16} aria-hidden="true" />
                    </button>
                  </li>
                ))}
            </ul>
            {!offered.length ? (
              <p className="brief-connections-empty">
                {picking === "chat" ? "No chat app can be set up here yet." : "No app can be set up here yet."}
              </p>
            ) : (
              !found.length && (
                <p className="brief-connections-empty" role="status">
                  Nothing matches this search.
                </p>
              )
            )}
            {renderLibrary && picking === "app" && <div className="brief-connections-library">
              <p>Looking for another app? Find it in Library, then return here to connect an account.</p>
              <BriefButton variant="secondary" disabled={!usable || active} onClick={() => setLibraryOpen(true)}>
                Find more apps in Library
              </BriefButton>
            </div>}
          </div>
          {state.panel === "setup" && (state.service || state.attemptId) && (
            <div className="brief-connections-setup">
              <div className="brief-connections-service">
                <ConnectionIcon icon={state.service?.icon ?? "service"} />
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
                  {reconnectAccount?.identity.kind === "workflow_connection" && (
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
          {state.panel === "device" &&
            (selectedDevice ? (
              <div className="brief-connections-setup">
                <div className="brief-connections-service">
                  <ConnectionIcon icon={selectedDevice.icon} />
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
                This device is no longer available. Return to Connected
                workspace for its current status.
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
