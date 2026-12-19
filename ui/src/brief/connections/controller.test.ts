import { expect, test } from "bun:test";
import { ConnectionsController } from "./controller";
import { makeConnectionsFixture } from "./fixtures";
import { connectionKey, connectionStatus, readWorkspace, type WorkspaceRead } from "./model";

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
/** A controller whose reads are answered by hand, in any order. */
function manual() {
  const reads: ((read: WorkspaceRead) => void)[] = [];
  const f = makeConnectionsFixture();
  const controller = new ConnectionsController({ ...f.port, read: () => new Promise((resolve) => reads.push(resolve)) });
  return { controller, reads, ready: (): WorkspaceRead => ({ state: "ready", data: structuredClone(f.data) }), data: f.data };
}
test("identity includes namespace and account, while display text never decides connectivity", () => {
  const f = makeConnectionsFixture(),
    row = f.data.connections[2]!;
  expect(connectionKey(row.identity)).not.toBe(
    connectionKey({ ...row.identity, accountId: "another-account" }),
  );
  expect(connectionKey(row.identity)).not.toBe(
    connectionKey({ ...row.identity, kind: "workflow_connection" }),
  );
  expect(
    connectionStatus({
      ...row,
      identity: { ...row.identity, kind: "library_piece" },
    }).text,
  ).toBe("Not set up");
  expect(
    connectionStatus({
      ...row,
      identity: { ...row.identity, authenticated: null },
    }).text,
  ).toBe("Not verified");
  expect(connectionStatus(row, true).text).toBe("Status needs refresh");
  expect(connectionStatus(f.data.connections[1]!).text).toBe("Offline");
});
test("projection rejects malformed and duplicate identities and strips unmodeled secrets", () => {
  const f = makeConnectionsFixture();
  (f.data.connections[0] as any).token = "must-not-cross";
  (f.data.connections[0]!.identity as any).credentials = {
    token: "must-not-cross",
  };
  expect(JSON.stringify(readWorkspace(f.data))).not.toContain("must-not-cross");
  const duplicate = structuredClone(f.data);
  duplicate.connections.push(duplicate.connections[0]!);
  expect(readWorkspace(duplicate)).toBeNull();
  const malformed = structuredClone(f.data);
  (malformed.connections[0]!.identity.permissions as any).canConnect = "yes";
  expect(readWorkspace(malformed)).toBeNull();
});
test("an answer that names no list is shown as that, never as an empty list", async () => {
  for (const state of ["unsupported", "unavailable", "error"] as const) {
    const { controller, reads } = manual();
    controller.setAccess(true); reads[0]!({ state }); await settle();
    expect(controller.snapshot().read).toEqual({ state });
  }
});
test("a save drops the read that started before it, so the old list never wins", async () => {
  const { controller, reads, ready, data } = manual();
  controller.setAccess(true); reads[0]!(ready()); await settle();
  void controller.refresh();
  void controller.refresh(); expect(reads).toHaveLength(2);
  const before = ready();
  void controller.refresh(true); expect(reads).toHaveLength(3);
  data.connections = data.connections.slice(0, 1);
  reads[2]!(ready()); await settle();
  reads[1]!(before); await settle();
  const { read, busy } = controller.snapshot();
  expect("data" in read && read.data.connections).toHaveLength(1);
  expect(busy).toBe(false);
});
test("one failed refresh keeps the list and marks it as old; the next good one clears that", async () => {
  const { controller, reads, ready } = manual();
  controller.setAccess(true); reads[0]!(ready()); await settle();
  controller.setSearch("notion");
  void controller.refresh(); reads[1]!({ state: "error" }); await settle();
  expect(controller.snapshot().read.state).toBe("stale");
  expect("data" in controller.snapshot().read).toBe(true);
  expect(controller.snapshot().search).toBe("notion");
  void controller.refresh(); reads[2]!(ready()); await settle();
  expect(controller.snapshot().read.state).toBe("ready");
});
test("losing access clears the accounts and ignores a late answer", async () => {
  const { controller, reads, ready } = manual();
  controller.setAccess(true); reads[0]!(ready()); await settle();
  void controller.refresh(); controller.setAccess(false);
  expect(controller.snapshot()).toEqual({ read: { state: "unavailable" }, search: "", busy: false });
  reads[1]!(ready()); await settle();
  expect(controller.snapshot().read).toEqual({ state: "unavailable" });
  controller.retire(); controller.setAccess(true);
  expect(reads).toHaveLength(2);
});
