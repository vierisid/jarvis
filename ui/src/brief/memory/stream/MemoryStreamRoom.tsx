import React, {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Brain,
  ChevronRight,
  CircleAlert,
  ListFilter,
  Search,
} from "lucide-react";
import { isBriefCapabilityEnabled } from "../../../../../src/brief/capabilities";
import type { BriefRoomModule, BriefShellPort } from "../../contracts";
import { BriefSelect } from "../../components/controls";
import { MemoryController } from "./controller";
import {
  dateGroup,
  usedWords,
  validityWords,
  sourceWords,
  basisWords,
  type MemoryFilters,
  type MemoryItem,
} from "./model";
import { FilterField } from "./FilterField";
import "./stream.css";

export interface MemoryBinding {
  source: "live" | "fixture";
  scopeId: string;
  capabilities?: unknown;
  controller: MemoryController;
  /** Authorized host catalogs, never inferred collection-wide facets from a fetched page. */
  sourceOptions?: readonly string[];
  useOptions?: readonly { value: string; label: string }[];
  /** D26 owns detail; this seam passes canonical identity without implementing that room. */
  onOpen?: (factId: string) => void;
}
export function memoryAvailable(
  shell: BriefShellPort,
  binding?: MemoryBinding,
) {
  return (
    !!binding &&
    !!binding.scopeId &&
    binding.source === (shell.mode === "preview" ? "fixture" : "live") &&
    binding.controller.scopeId === binding.scopeId &&
    binding.controller.source === binding.source &&
    (shell.mode === "preview" ||
      (isBriefCapabilityEnabled(binding.capabilities, "memoryStream") &&
        isBriefCapabilityEnabled(binding.capabilities, "memoryUsage")))
  );
}
export function MemoryStreamRoom({
  shell,
  binding,
}: {
  shell: BriefShellPort;
  binding?: MemoryBinding;
}) {
  const available = memoryAvailable(shell, binding);
  useLayoutEffect(() => {
    binding?.controller.setAccess(available);
  }, [available, binding?.controller]);
  if (!available || !binding)
    return (
      <section className="brief-page brief-memory-room">
        <header className="brief-page-head">
          <h1>Memory</h1>
        </header>
        <div className="brief-page-empty" role="status">
          <Brain aria-hidden="true" />
          <strong>Memory is not available</strong>
          <span>Memory search is unavailable here.</span>
        </div>
      </section>
    );
  return (
    <ConnectedMemory
      key={`${binding.source}:${binding.scopeId}`}
      binding={binding}
    />
  );
}
function ConnectedMemory({ binding }: { binding: MemoryBinding }) {
  const controller = binding.controller;
  const { filters, read, loadingMore } = useSyncExternalStore(
    controller.subscribe,
    controller.snapshot,
    controller.snapshot,
  );
  const resultsId = useId();
  const page = "data" in read ? read.data : null;
  const groups = new Map<string, MemoryItem[]>();
  for (const row of page?.items ?? []) {
    const group = dateGroup(
      row.updatedAt,
      "asOf" in read ? read.asOf : Date.now(),
    );
    groups.set(group, [...(groups.get(group) ?? []), row]);
  }
  const activeFilters = [
    filters.source,
    filters.usedIn,
    filters.updated !== "any",
  ].filter(Boolean).length;
  const changed = Boolean(filters.search || activeFilters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();
  const searchField = useRef<HTMLInputElement>(null),
    filterButton = useRef<HTMLButtonElement>(null);
  return (
    <section
      className="brief-page brief-memory-room"
      aria-labelledby="brief-memory-title"
    >
      <header className="brief-page-head">
        <h1 id="brief-memory-title">Memory</h1>
      </header>
      <form
        role="search"
        aria-label="Search memory"
        onSubmit={(event) => {
          event.preventDefault();
          void controller.refresh();
        }}
      >
        <div className="brief-page-bar">
          <label className="brief-page-search">
            <Search size={16} strokeWidth={1.65} aria-hidden="true" />
            <span className="brief-sr-only">Search</span>
            <input
              ref={searchField}
              type="search"
              placeholder="Search memory"
              maxLength={256}
              value={filters.search}
              onChange={(event) =>
                controller.setFilters({ search: event.target.value })
              }
              aria-controls={resultsId}
            />
          </label>
          <button
            type="button"
            ref={filterButton}
            className="brief-act"
            data-kind={filtersOpen || activeFilters ? undefined : "plain"}
            aria-expanded={filtersOpen}
            aria-controls={filtersId}
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            <ListFilter aria-hidden="true" />
            Filter
            {activeFilters > 0 && (
              <span className="brief-memory-filter-count">
                {activeFilters}
                <span className="brief-sr-only"> active</span>
              </span>
            )}
          </button>
        </div>
        <div
          id={filtersId}
          className="brief-memory-filters"
          hidden={!filtersOpen}
          onKeyDown={(event) => {
            if (
              event.key !== "Escape" ||
              event.nativeEvent.isComposing ||
              event.nativeEvent.keyCode === 229
            )
              return;
            setFiltersOpen(false);
            filterButton.current?.focus();
          }}
        >
          <FilterField
            label="Source"
            anyLabel="Any source"
            placeholder="Exact source label"
            maxLength={4000}
            multiline
            value={filters.source}
            options={(binding.sourceOptions ?? []).map((value) => ({
              value,
              label: sourceWords(JSON.stringify(value).slice(1, -1)),
            }))}
            onChange={(source) => controller.setFilters({ source }, 0)}
          />
          <FilterField
            label="Used in"
            anyLabel="Any conversation or run"
            placeholder="conversation:<id> or run:<id>"
            maxLength={220}
            value={filters.usedIn}
            options={binding.useOptions ?? []}
            onChange={(usedIn) => controller.setFilters({ usedIn }, 0)}
          />
          <BriefSelect
            label="Updated"
            value={filters.updated}
            onChange={(event) =>
              controller.setFilters(
                { updated: event.target.value as MemoryFilters["updated"] },
                0,
              )
            }
          >
            <option value="any">Any time</option>
            <option value="day">Past 24 hours</option>
            <option value="week">Past 7 days</option>
            <option value="month">Past 30 days</option>
          </BriefSelect>
          <p className="brief-memory-filters-note">
            {page?.usedIn.state === "unavailable"
              ? "The Used in filter is not available right now."
              : "Used in shows where a memory was sent to the AI. Older use may be missing, and it does not mean the AI relied on it."}
          </p>
        </div>
      </form>
      <div className="brief-memory-results-line">
        <span className={changed ? undefined : "brief-sr-only"} role="status" aria-live="polite" aria-atomic="true">
          {page &&
            `${
              page.count.matched === page.count.total
                ? page.count.total.toLocaleString()
                : `${page.count.matched.toLocaleString()} of ${page.count.total.toLocaleString()}`
            } ${page.count.total === 1 ? "memory" : "memories"}`}
        </span>
        {changed && (
          <button
            type="button"
            className="brief-act"
            data-kind="plain"
            onClick={() => {
              controller.clear();
              searchField.current?.focus();
            }}
          >
            Clear
          </button>
        )}
      </div>
      <div
        id={resultsId}
        className="brief-memory-results"
        aria-busy={read.state === "loading" || loadingMore}
      >
        {read.state === "loading" && (
          <div className="brief-page-empty" role="status">
            Searching memory…
          </div>
        )}
        {read.state === "empty" && (
          <div className="brief-page-empty">
            <Brain aria-hidden="true" />
            <strong>
              {read.data.count.total
                ? "No matching memories"
                : "No memories yet"}
            </strong>
            <span>
              {read.data.count.total
                ? "Try another search or clear your filters."
                : "Facts Pillow learns about you will appear here."}
            </span>
          </div>
        )}
        {"reason" in read && (
          <div
            className="brief-page-empty"
            role={read.state === "error" ? "alert" : "status"}
          >
            <CircleAlert aria-hidden="true" />
            <strong>
              {read.state === "stale"
                ? "Memory has changed"
                : read.state === "error"
                  ? "Could not load memory"
                  : "Memory is unavailable"}
            </strong>
            <span>{read.reason}</span>
            <button
              type="button"
              className="brief-act"
              onClick={() => void controller.refresh()}
            >
              Refresh memory
            </button>
          </div>
        )}
        {[...groups].map(([label, rows]) => (
          <section
            className="brief-group brief-memory-group"
            key={label}
            aria-label={label}
          >
            <h2 className="brief-group-label">{label}</h2>
            <ul className="brief-list">
              {rows.map((row) => {
                const meta = [
                  row.sourceSummary.labels.map(sourceWords).join(", "),
                  usedWords(row),
                  row.scope && `For ${row.scope}`,
                  row.basis === "inferred" && basisWords(row.basis),
                  validityWords(row.validity),
                  row.private && "Private",
                  label === "Earlier" &&
                    new Date(row.updatedAt).toLocaleDateString(undefined, {
                      day: "numeric",
                      month: "short",
                    }),
                ].filter(Boolean);
                return (
                  <li key={row.factId}>
                    <button
                      type="button"
                      className="brief-row brief-memory-row"
                      data-fact-id={row.factId}
                      aria-disabled={!binding.onOpen}
                      title={
                        binding.onOpen
                          ? undefined
                          : "Memory detail is not connected yet"
                      }
                      onClick={() => binding.onOpen?.(row.factId)}
                    >
                      <span className="brief-row-title brief-memory-sentence">
                        {row.sentence}
                      </span>
                      {row.status === "contested" && (
                        <span className="brief-state" data-tone="wait">
                          Contested
                        </span>
                      )}
                      <span className="brief-row-meta brief-memory-meta">
                        {meta.join(" · ")}
                      </span>
                      <ChevronRight aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {page?.nextCursor && (
          <div className="brief-memory-more">
            <button
              type="button"
              className="brief-act"
              aria-disabled={loadingMore}
              aria-busy={loadingMore}
              onClick={() => {
                if (!loadingMore) void controller.loadMore();
              }}
            >
              Load more memories
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
/** Optional registration; the production registry and default capability flags stay unchanged. */
export function memoryRegistrations(
  useBinding: () => MemoryBinding | undefined,
): readonly BriefRoomModule[] {
  return [
    {
      id: "memory",
      title: "Memory",
      legacyRoom: "memory",
      Body: ({ shell }) => (
        <MemoryStreamRoom shell={shell} binding={useBinding()} />
      ),
    },
  ];
}
