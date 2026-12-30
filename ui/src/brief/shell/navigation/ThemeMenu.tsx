import React from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { BriefMenu, BriefTooltip } from "../../components/controls";
import { useTheme, useThemeChoice, type ThemeChoice } from "../../../v2/shell/useTheme";

const CHOICES: readonly { id: ThemeChoice; label: string; Icon: typeof Sun }[] = [
  { id: "light", label: "Light", Icon: Sun }, { id: "dark", label: "Dark", Icon: Moon }, { id: "system", label: "System", Icon: Monitor },
];
/** On the frame of every page: a moon while the page is light, a sun while it is dark. */
export function ThemeMenu() {
  const [theme] = useTheme(), [choice, choose] = useThemeChoice();
  const Icon = theme === "dark" ? Sun : Moon;
  return <BriefMenu label="Appearance" className="brief-theme-menu"
    items={CHOICES.map(({ id, label, Icon: Glyph }) => ({ id, label, icon: <Glyph size={16} strokeWidth={1.65} />, checked: choice === id, onSelect: () => choose(id) }))}
    trigger={props => <BriefTooltip label="Appearance" disabled={props["aria-expanded"]}>
      <button type="button" className="brief-strip-button" aria-label="Appearance" {...props}><Icon size={16} strokeWidth={1.65} aria-hidden="true" /></button>
    </BriefTooltip>} />;
}
