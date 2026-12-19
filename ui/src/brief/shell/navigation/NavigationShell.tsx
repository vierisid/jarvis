import React, { useState, useId, useLayoutEffect, useRef } from "react";
import { BriefTooltip } from "../../components/controls";
import type { BriefRoomRegistry, BriefShellPort } from "../../contracts";
import { ChevronRight, Settings } from "lucide-react";
import { badgeLabel, breadcrumbs, canMountNavigation, connectionLabel, connectionWord, menuRoom, navigationData,
  navigationRoute, NAV_LABELS, pageTabs, PRIMARY_NAV, tabLabel, UNKNOWN_NAVIGATION,
  type BriefNavigationBinding, type BriefNavigationData, type NavRoom, AGENT_ROOM,
} from "./model";
import { PanelEdge, usePanelOpen, usePanelWidth } from "../../components/panel-edge/PanelEdge";
import { BackForwardButtons } from "./BackForward";
import { ConversationHeaderSlot, ConversationShell, ConversationTrailingSlot, PageActionsSlot, PageNameSlot } from "./header-slot";
import { RailIcon } from "./icons";
import { ConnectionsNav } from "./ConnectionsNav";
import { SettingsNav } from "./SettingsNav";
import { ThemeMenu } from "./ThemeMenu";
import "./navigation.css";
import { PebbleLayout, type BriefConversationBinding } from "../pebble-layout/PebbleLayout";

export interface NavigationShellProps {
  shell: BriefShellPort;
  rooms: BriefRoomRegistry;
  binding?: BriefNavigationBinding;
  conversation?: BriefConversationBinding;
  reducedMotion?: boolean;
  illustrative?: boolean;
  /** The live dashboard lands on the conversation. Previews keep the landing room itself in view. */
  conversationHome?: boolean;
  children: React.ReactNode;
}

/** D-01 owns routing and state; this shell only lays out those persistent children.
 * F-25 activation and a live view are required before replacing released navigation. */
export function NavigationShell({ shell, rooms, binding, conversation, reducedMotion, illustrative = false, conversationHome = false, children }: NavigationShellProps) {
  const id = useId();
  const content = useRef<HTMLElement>(null);
  const active = canMountNavigation(shell.mode, binding);
  const data = active && binding ? navigationData(binding.view) : UNKNOWN_NAVIGATION;
  const home = conversationHome && shell.route.room === AGENT_ROOM;
  // Settings and Connections each have a second menu beside the page. Other grouped pages use tabs above it.
  const settings = active && menuRoom(shell.route.room) === "settings";
  const connections = active && menuRoom(shell.route.room) === "connected-workspace";
  const sideNav = settings || connections;
  const tabs = home || sideNav ? null : pageTabs(shell.route.room);
  // A page on the menu carries the menu's name. Where pages share a row, the tab says which of them is open.
  const row = menuRoom(shell.route.room), named = home ? AGENT_ROOM : tabs || sideNav || row === shell.route.room ? row : null;
  const trail = breadcrumbs(shell.route, named ? NAV_LABELS[named] : rooms[shell.route.room]?.title ?? NAV_LABELS.today, data.objectTitle);
  // Inside Settings the side menu marks the place, so the bar names Settings alone.
  const crumbs = settings ? { ...trail, parent: null } : trail;
  const statusLabel = connectionLabel(data);
  const [slot, setSlot] = useState<HTMLElement | null>(null), [trailingSlot, setTrailingSlot] = useState<HTMLElement | null>(null);
  const [nameSlot, setNameSlot] = useState<HTMLElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
  // A new destination starts at its heading. Local selection, theme, chat and
  // sidebar changes keep their current offset; they are not room navigation.
  useLayoutEffect(() => {
    if (content.current) { content.current.scrollTop = 0; content.current.scrollLeft = 0; }
  }, [shell.route.room, shell.route.selection.section]);
  // Keep the content's entire ancestor chain mounted as readiness changes.
  // Only navigation chrome is gated, so an outage cannot discard local edits.
  return <div className="brief-navigation" data-navigation-active={active} data-chat-open={shell.chatOpen}>
    {active && <a className="brief-skip" href={`#${id}-content`} onClick={event => {
      event.preventDefault(); content.current?.focus();
    }}>Skip to content</a>}
    {active && <Rail shell={shell} data={data} id={id} illustrative={illustrative} reduced={reducedMotion} />}
    <div className="brief-frame-body">
    {/* Beside the menu, over the page: back, forward and where you are, in the same place on every page. */}
    {active && <header className="brief-frame-bar" data-home={home} data-settings={settings || undefined} data-side-nav={sideNav || undefined} inert={illustrative}>
      <div className="brief-strip"><BackForwardButtons /></div>
      {home && <div className="brief-header-slot" ref={setSlot} />}
      <div className="brief-frame-name">
        <div className="brief-page-name-slot" ref={setNameSlot} />
        <nav className="brief-breadcrumb" aria-label="Breadcrumb">
          {crumbs.parent && <><button type="button" onClick={() => shell.navigate(crumbs.parent!.route)}>{crumbs.parent.label}</button><ChevronRight size={14} aria-hidden="true" /></>}
          <strong aria-current="page" title={crumbs.current}>{crumbs.current}</strong>
        </nav>
      </div>
      {/* Quiet while connected. The state shows only when something is wrong. */}
      {data.connection !== "connected" && <BriefTooltip label={statusLabel}>
        <button type="button" className="brief-connection" aria-label={`${statusLabel}. Open Connections`}
          onClick={() => { if (shell.route.room !== "connected-workspace") shell.navigate({ room: "connected-workspace", selection: {} }); }}>
          <span className="brief-connection-dot" data-state={data.connection} aria-hidden="true" />
          <span className="brief-connection-text" data-state={data.connection}>{connectionWord(data.connection)}</span>
        </button>
      </BriefTooltip>}
      <div className="brief-frame-end">
        <ThemeMenu />
        {home && <div className="brief-header-trailing-slot" ref={setTrailingSlot} />}
      </div>
    </header>}
    <div className="brief-workspace" data-settings={settings || undefined} data-side-nav={sideNav || undefined}>
      {settings && <SettingsNav shell={shell} rooms={rooms} inert={illustrative} />}
      {connections && <ConnectionsNav shell={shell} inert={illustrative} />}
      {active && tabs && <header className="brief-workspace-header" inert={illustrative}>
        <nav className="brief-page-tabs" aria-label={`${NAV_LABELS[menuRoom(shell.route.room)!]} pages`}>
          {tabs.map(room => {
            const count = badgeLabel(data.badges[room as keyof typeof data.badges]);
            return <button type="button" key={room} aria-current={room === shell.route.room ? "page" : undefined}
              onClick={() => { if (room !== shell.route.room) shell.navigate({ room, selection: {} }); }}>
              {tabLabel(room, rooms[room]?.title)}
              {count !== null && count !== "0" && <span className="brief-page-tab-count">{count}</span>}
            </button>;
          })}
        </nav>
        <div className="brief-page-actions-slot" ref={setActionsSlot} />
      </header>}
      <ConversationShell.Provider value={shell}><ConversationHeaderSlot.Provider value={home && active ? slot : null}><ConversationTrailingSlot.Provider value={home && active ? trailingSlot : null}>
      <PageNameSlot.Provider value={active ? nameSlot : null}><PageActionsSlot.Provider value={active && tabs ? actionsSlot : null}>
      <PebbleLayout shell={shell} enabled={active} conversation={conversation} reducedMotion={reducedMotion} home={home} floating={!conversationHome}>
      <main ref={content} className="brief-workspace-content" id={`${id}-content`} tabIndex={-1} data-brief-room={shell.route.room}>
        {children}
      </main>
      </PebbleLayout>
      </PageActionsSlot.Provider></PageNameSlot.Provider>
      </ConversationTrailingSlot.Provider></ConversationHeaderSlot.Provider></ConversationShell.Provider>
    </div>
    </div>
  </div>;
}

const RAIL = { closed: 52, initial: 200, min: 160, max: 280 };
/** Pages as icons. A click on the rail's edge opens it so every name can be read, dragging the edge sizes it, and it stays as it was left. */
function Rail({ shell, data, id, illustrative, reduced }: {
  shell: BriefShellPort; data: BriefNavigationData; id: string; illustrative: boolean; reduced?: boolean;
}) {
  const selected = menuRoom(shell.route.room);
  const [open, setOpen] = usePanelOpen("rail", false), [width, setWidth] = usePanelWidth("rail", RAIL);
  const button = (room: NavRoom) => {
    const label = NAV_LABELS[room];
    const count = badgeLabel(data.badges[room as keyof typeof data.badges]);
    const route = navigationRoute(room, shell.route);
    const row = <button type="button" className="brief-nav-row" aria-label={label} aria-describedby={count === null ? undefined : `${id}-${room}-count`} aria-current={selected === room ? "page" : undefined}
      onClick={() => { if (route !== shell.route) shell.navigate(route); }}>
      <RailIcon room={room} />
      <span className="brief-nav-label" aria-hidden="true">{label}</span>
      <span id={`${id}-${room}-count`} className="brief-nav-count" data-attention={room === "needs-you" && count !== "0"}
        aria-label={count === null ? undefined : `${data.badges[room as keyof typeof data.badges]} ${label.toLowerCase()}`}>
        {count}
      </span>
    </button>;
    // The open rail shows every name, so a tooltip would only repeat it.
    return <BriefTooltip key={room} label={label} placement="right" disabled={open}>{row}</BriefTooltip>;
  };
  return <aside className="brief-sidebar" aria-label="Workspace navigation" inert={illustrative} data-open={open} data-reduced={reduced}
    style={open ? { width } : undefined}>
    <nav id={`${id}-navigation`} className="brief-navigation-rows" aria-label="Main navigation">
      <div className="brief-nav-primary">{[AGENT_ROOM, ...PRIMARY_NAV].map(button)}</div>
    </nav>
    <div className="brief-rail-foot">
      <BriefTooltip label={NAV_LABELS.settings} placement="right" disabled={open}>
        <button type="button" className="brief-nav-row" aria-label={NAV_LABELS.settings} aria-current={selected === "settings" ? "page" : undefined}
          onClick={() => { const route = navigationRoute("settings", shell.route); if (route !== shell.route) shell.navigate(route); }}>
          <Settings className="brief-rail-icon" size={20} aria-hidden="true" />
          <span className="brief-nav-label" aria-hidden="true">{NAV_LABELS.settings}</span>
        </button>
      </BriefTooltip>
    </div>
    <PanelEdge label="Menu width" side="right" width={width} {...RAIL} onResize={setWidth}
      closing={{ open, closed: RAIL.closed, click: true, onOpen: setOpen }} />
  </aside>;
}
