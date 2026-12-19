import React from "react";
import { LayoutGrid, Monitor, Smartphone, Sparkles, type LucideIcon } from "lucide-react";
import type { BriefShellPort, ConnectionsSection } from "../../contracts";
import { PanelEdge, usePanelWidth } from "../../components/panel-edge/PanelEdge";

const WIDTH = { initial: 240, min: 180, max: 340 };

export const CONNECTIONS_SECTIONS: readonly {
  id: ConnectionsSection;
  label: string;
  icon: LucideIcon;
}[] = [
  { id: "apps", label: "Apps", icon: LayoutGrid },
  { id: "phone", label: "Phone", icon: Smartphone },
  { id: "ai", label: "AI", icon: Sparkles },
  { id: "computers", label: "Computers", icon: Monitor },
];

export function activeConnectionsSection(shell: BriefShellPort): ConnectionsSection {
  return shell.route.selection.section ?? "apps";
}

/** The second menu inside Connections: Apps, Phone, AI, and Computers in one list. */
export function ConnectionsNav({ shell, inert }: { shell: BriefShellPort; inert: boolean }) {
  const [width, setWidth] = usePanelWidth("connections", WIDTH);
  const active = activeConnectionsSection(shell);
  return <aside className="brief-side-nav" style={{ width }} inert={inert}>
    <nav aria-label="Connections pages">
      <div className="brief-side-nav-group">
        {CONNECTIONS_SECTIONS.map(({ id, label, icon: Icon }) => {
          const current = id === active;
          return <button type="button" key={id} aria-current={current ? "page" : undefined}
            onClick={() => {
              if (!current || shell.route.selection.open) {
                shell.navigate({
                  room: "connected-workspace",
                  selection: id === "apps" ? {} : { section: id },
                });
              }
            }}>
            <Icon size={16} strokeWidth={1.65} aria-hidden="true" /><span>{label}</span>
          </button>;
        })}
      </div>
    </nav>
    <PanelEdge label="Connections menu width" side="right" width={width} {...WIDTH} onResize={setWidth} />
  </aside>;
}
