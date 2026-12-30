import React, { useState } from "react";
import { Check, Plus, Search } from "lucide-react";
import { CONNECTOR_CATALOG, CONNECTOR_CATEGORIES, type CatalogEntry, type ConnectorCategory } from "../../../../src/connectors/catalog";
import { ConnectionIcon } from "./AppIcon";
import type { ServiceIcon } from "./model";

/** One thing on the shelf, whatever it is behind the scenes: a service of the directory, Google, an app of a workflow, or an own connector. */
export interface Tile {
  /** The page it opens, as the address holds it. */
  page: string;
  name: string;
  line: string;
  icon: ServiceIcon; iconUrl?: string | null; serviceId?: string | null;
  /** Connected things come first and say so. `wait` marks one that needs the person. */
  state?: { tone: "good" | "wait"; text: string } | null;
  category?: ConnectorCategory;
  popular?: boolean;
}
export const logoOf = (entry: CatalogEntry) => `/app-icons/${entry.logo}`;
export const tileOf = (entry: CatalogEntry): Tile => ({ page: `connector:${entry.id}`, name: entry.name, line: entry.line, icon: "service", iconUrl: logoOf(entry),
  category: entry.category, popular: entry.popular });

function Card({ tile, open }: { tile: Tile; open: (page: string) => void }) {
  return <li><button type="button" className="brief-shelf-card" data-opens={tile.page} data-connected={!!tile.state || undefined} onClick={() => open(tile.page)}>
    <ConnectionIcon icon={tile.icon} iconUrl={tile.iconUrl} serviceId={tile.serviceId} size="lg" />
    <span className="brief-shelf-copy"><strong>{tile.name}</strong><span>{tile.state?.tone === "wait" ? <mark className="brief-marker">{tile.state.text}</mark> : tile.state?.text ?? tile.line}</span></span>
    <span className="brief-shelf-mark" aria-hidden="true">{tile.state ? tile.state.tone === "good" && <Check size={18} strokeWidth={2.2} /> : <Plus size={18} strokeWidth={2} />}</span>
  </button></li>;
}

/**
 * The shelf of apps. What is connected leads, then what most people use, then everything by kind. A search looks through all
 * of it at once, and also through `more`: the many apps only a workflow can use, which would drown the rest if they were listed.
 */
export function Directory({ connected, others, more, search, setSearch, open, addCustom, services }: {
  connected: readonly Tile[]; others: readonly Tile[]; more: readonly Tile[];
  search: string; setSearch: (value: string) => void; open: (page: string) => void; addCustom?: React.ReactNode;
  /** Whether this Pillow can connect the services of the directory. Without that they are not on the shelf. */
  services: boolean;
}) {
  const [kind, setKind] = useState<ConnectorCategory | null>(null);
  const query = search.trim().toLowerCase();
  const hit = (tile: Tile) => (!query || `${tile.name} ${tile.line} ${tile.category ?? ""}`.toLowerCase().includes(query)) && (!kind || !!query || tile.category === kind);
  const taken = new Set(connected.map((tile) => tile.page));
  const rest = [...others, ...(services ? CONNECTOR_CATALOG.map(tileOf) : [])].filter((tile) => !taken.has(tile.page));
  const shelf = (label: string, tiles: readonly Tile[]) => tiles.length > 0 && <section className="brief-shelf" aria-label={label} key={label}>
    <h2>{label}</h2><ul>{tiles.map((tile) => <Card key={tile.page} tile={tile} open={open} />)}</ul></section>;
  const mine = connected.filter((tile) => query ? hit(tile) : !kind || tile.category === kind), found = rest.filter(hit), extra = query ? more.filter(hit).slice(0, 12) : [];
  return <>
    <div className="brief-shelf-bar">
      <label className="brief-page-search"><Search size={18} strokeWidth={1.8} aria-hidden="true" />
        <input type="search" placeholder="Search apps" aria-label="Search apps" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      {addCustom}
    </div>
    {!query && services && <div className="brief-chips" role="group" aria-label="Kind of app">
      {[null, ...CONNECTOR_CATEGORIES].map((item) => <button type="button" key={item ?? "all"} aria-pressed={kind === item} onClick={() => setKind(item)}>{item ?? "All"}</button>)}
    </div>}
    {shelf("Connected", mine)}
    {query ? <>{shelf("Apps", found)}{shelf("For your workflows", extra)}</>
      : kind ? shelf(kind, found)
      : <>{shelf("Popular", found.filter((tile) => tile.popular))}{CONNECTOR_CATEGORIES.map((item) => shelf(item, found.filter((tile) => tile.category === item && !tile.popular)))}</>}
    {!!query && mine.length + found.length + extra.length === 0 && <p role="status" className="brief-shelf-none">No app is called "{search.trim()}". {addCustom ? "If it has an MCP address, add it as a custom connector." : ""}</p>}
  </>;
}
