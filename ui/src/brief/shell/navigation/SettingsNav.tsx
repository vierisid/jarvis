import React from "react";
import { BookOpen, CreditCard, Settings, ShieldCheck, Sparkles } from "lucide-react";
import type { BriefShellPort } from "../../contracts";
import { PanelEdge, usePanelWidth } from "../../components/panel-edge/PanelEdge";
import { parentRoom, sectionPages, SETTINGS_SECTIONS, type BriefNavigationData } from "./model";

const WIDTH = { initial: 220, min: 180, max: 340 };
const ICONS = [Settings, Sparkles, ShieldCheck, BookOpen, CreditCard];

/** The second menu, inside the page: every part of Settings in one short list. */
export function SettingsNav({ shell, hosting, inert }: { shell: BriefShellPort; hosting: BriefNavigationData["hosting"]; inert: boolean }) {
  const [width, setWidth] = usePanelWidth("settings", WIDTH), room = shell.route.room, page = parentRoom(room) ?? room;
  return <aside className="brief-side-nav" style={{ width }} inert={inert}>
    <nav aria-label="Settings pages">
      {SETTINGS_SECTIONS.map(({ label, pages, behind }, index) => {
        if (!sectionPages(pages, hosting, room).length) return null;
        const Icon = ICONS[index]!;
        return <button type="button" key={label} aria-current={pages.includes(page) || behind?.includes(page) ? "page" : undefined}
          onClick={() => { if (room !== pages[0]) shell.navigate({ room: pages[0]!, selection: {} }); }}>
          <Icon size={18} strokeWidth={1.7} aria-hidden="true" /><span>{label}</span>
        </button>;
      })}
    </nav>
    <PanelEdge label="Settings menu width" side="right" width={width} {...WIDTH} onResize={setWidth} />
  </aside>;
}
