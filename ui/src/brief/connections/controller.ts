import { readWorkspace, type ConnectionsPort, type WorkspaceRead } from "./model";

export interface ConnectionsState {
  read: WorkspaceRead | { state: "loading" };
  search: string;
  busy: boolean;
}
const empty = (): ConnectionsState => ({ read: { state: "loading" }, search: "", busy: false });

/** The list behind Connections, and what is typed in its search. Which page is open is in the address. */
export class ConnectionsController {
  readonly source;
  readonly scopeId;
  readonly scrollPositions = new Map<string, number>();
  private state = empty();
  private listeners = new Set<() => void>();
  private access = false;
  private alive = true;
  private abort?: AbortController;
  constructor(private port: ConnectionsPort) {
    this.source = port.source;
    this.scopeId = port.scopeId;
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private publish(patch: Partial<ConnectionsState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  setAccess(value: boolean) {
    if (!this.alive || value === this.access) return;
    this.access = value;
    if (value) { void this.refresh(); return; }
    this.abort?.abort();
    this.scrollPositions.clear();
    this.publish({ ...empty(), read: { state: "unavailable" } });
  }
  /** `changed` is true right after a save: a read that started before it would miss it, so that one is dropped. */
  async refresh(changed = false) {
    if (!this.access || (this.state.busy && !changed)) return;
    this.abort?.abort();
    const abort = this.abort = new AbortController();
    this.publish({ busy: true });
    const read = await this.read(abort.signal);
    if (abort.signal.aborted) return;
    this.publish({ read, busy: false });
  }
  private async read(signal: AbortSignal): Promise<ConnectionsState["read"]> {
    const read = await this.port.read(signal).catch((): WorkspaceRead => ({ state: "error" }));
    if (read.state === "unavailable" || read.state === "unsupported") return { state: read.state };
    const data = "data" in read ? readWorkspace(read.data) : null;
    if (data) return { state: read.state === "stale" ? "stale" : "ready", data };
    // One failed read does not take away the list, or a form someone is filling in.
    const last = this.state.read;
    return "data" in last ? { state: "stale", data: last.data } : { state: "error" };
  }
  setSearch(search: string) {
    if (this.access) this.publish({ search: search.slice(0, 320) });
  }
  retire() {
    this.setAccess(false);
    this.alive = false;
    this.abort?.abort();
    this.listeners.clear();
  }
}
