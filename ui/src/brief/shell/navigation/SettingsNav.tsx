import React from "react";
import { Activity, BookOpen, CreditCard, Settings, ShieldCheck, Sparkles, Target, UserRound, type LucideIcon } from "lucide-react";
import type { BriefRoomId, BriefRoomRegistry, BriefShellPort } from "../../contracts";
import { PanelEdge, usePanelWidth } from "../../components/panel-edge/PanelEdge";
import { parentRoom, SETTINGS_GROUPS, tabLabel } from "./model";

const WIDTH = { initial: 240, min: 180, max: 340 };
const ICONS: Partial<Record<BriefRoomId, LucideIcon>> = { settings: Settings, ai: Sparkles, authority: ShieldCheck, memory: BookOpen, goals: Target, activity: Activity, profile: UserRound, billing: CreditCard };

/** The second menu, inside the page: every settings page in one list, so each opens with one click. */
export function SettingsNav({ shell, rooms, inert }: { shell: BriefShellPort; rooms: BriefRoomRegistry; inert: boolean }) {
  const [width, setWidth] = usePanelWidth("settings", WIDTH);
  return <aside className="brief-side-nav" style={{ width }} inert={inert}>
    <nav aria-label="Settings pages">
      {SETTINGS_GROUPS.map(group => <div className="brief-side-nav-group" key={group.label ?? "first"} role={group.label ? "group" : undefined} aria-label={group.label}>
        {group.label && <p className="brief-side-nav-label" aria-hidden="true">{group.label}</p>}
        {group.pages.map(room => {
          const Icon = ICONS[room] ?? Settings, open = room === shell.route.room, current = open || parentRoom(shell.route.room) === room;
          return <button type="button" key={room} aria-current={current ? "page" : undefined}
            onClick={() => { if (!open) shell.navigate({ room, selection: {} }); }}>
            <Icon size={16} strokeWidth={1.65} aria-hidden="true" /><span>{tabLabel(room, rooms[room]?.title)}</span>
          </button>;
        })}
      </div>)}
    </nav>
    <PanelEdge label="Settings menu width" side="right" width={width} {...WIDTH} onResize={setWidth} />
  </aside>;
}
