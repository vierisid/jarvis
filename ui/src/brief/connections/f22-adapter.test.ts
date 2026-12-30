import { expect, test } from "bun:test";
import { createF22ConnectionsPort, projectF22 } from "./f22-adapter";
import { connectionStatus } from "./model";
import type { ConnectedWorkspaceSnapshot } from "../../../../src/brief/connected-workspace-contracts";

function snapshot(): ConnectedWorkspaceSnapshot {
  return {
    contractVersion: 1,
    scopeId: "fixture",
    asOf: 100,
    sources: {
      devices: "ready",
      google: "unavailable",
      channels: "ready",
      pieces: "ready",
      accounts: "ready",
    },
    rows: [
      {
        sourceId: "piece:notes",
        kind: "library_piece",
        serviceId: "notes",
        label: "Notes",
        status: "installed",
        evidence: "loaded_piece",
        pieceVersion: "1.0.0",
        setupActionId: "setup:notes",
        accountId: null,
        authenticated: null,
        availability: "ready",
        permissions: { canInspect: true, canConnect: true, canRevoke: false },
      },
      {
        sourceId: "account:one",
        kind: "workflow_connection",
        serviceId: "notes",
        label: "Northwind workspace",
        status: "configured",
        evidence: "saved_credentials",
        pieceVersion: "1.0.0",
        setupActionId: "setup:notes",
        accountId: "one",
        authenticated: null,
        availability: "unknown",
        permissions: { canInspect: true, canConnect: true, canRevoke: true },
      },
      {
        sourceId: "device:one",
        kind: "device",
        serviceId: "sidecar",
        label: "Northwind laptop",
        status: "disconnected",
        evidence: "none",
        pieceVersion: null,
        setupActionId: null,
        accountId: "one",
        authenticated: false,
        availability: "unavailable",
        permissions: { canInspect: true, canConnect: false, canRevoke: true },
      },
    ],
    setup: [
      {
        id: "setup:notes",
        label: "Notes",
        target: {
          kind: "piece_credentials",
          pieceName: "notes",
          pieceVersion: "1.0.0",
          authType: "OAUTH2",
        },
        verifies: { kind: "workflow_connection", serviceId: "notes" },
      },
    ],
  };
}
test("F22 projection preserves configured, installed, offline and partial sources separately", () => {
  const data = projectF22(snapshot(), "fixture")!;
  expect(data.unavailableSources).toEqual(["google"]);
  expect(data.catalog[0]!.target).toEqual({ kind: "piece_credentials", pieceName: "notes", pieceVersion: "1.0.0", authType: "OAUTH2" });
  expect(data.addComputer).toBeNull();
  expect(data.connections.map((r) => connectionStatus(r).text)).toEqual([
    "Not set up",
    "Saved, not checked yet",
    "Offline",
  ]);
  expect(data.connections[1]!.name).toBe("Notes");
  expect(data.connections[1]!.accountLabel).toBe("Northwind workspace");
  expect(data.connections[2]!.device).toEqual({ updateLabel: null });
});
test("F22 rejects foreign, invalid, and duplicate snapshots instead of treating them as empty", () => {
  expect(projectF22(snapshot(), "other")).toBeNull();
  const s = snapshot();
  s.rows.push(s.rows[0]!);
  expect(projectF22(s, "fixture")).toBeNull();
  expect(
    projectF22({ ...snapshot(), sources: {} } as any, "fixture"),
  ).toBeNull();
  expect(
    projectF22({ ...snapshot(), contractVersion: 2 } as any, "fixture"),
  ).toBeNull();
});
test("F22 projection only retains public presentation fields", () => {
  const s = snapshot();
  (s.rows[1] as any).value = "secret-must-not-render";
  expect(JSON.stringify(projectF22(s, "fixture"))).not.toContain(
    "secret-must-not-render",
  );
});
test("adding a computer follows how this Pillow runs, and never shows as an app", () => {
  for (const flow of ["enrollment", "hosted_sign_in"] as const) {
    const s = snapshot();
    s.setup.push({ id: "setup:device", label: "Add a device", target: { kind: "device", flow }, verifies: { kind: "device", serviceId: "sidecar" } });
    const data = projectF22(s, "fixture")!;
    expect(data.addComputer).toBe(flow);
    expect(data.catalog.map((item) => item.id)).toEqual(["setup:notes"]);
  }
});
test("a setup this page has no form for is refused rather than shown as a dead button", () => {
  const s = snapshot();
  (s.setup[0] as any).target = { kind: "something_new" };
  expect(projectF22(s, "fixture")).toBeNull();
});
test("the reader passes on why there is no list, and never shows another workspace's", async () => {
  const signal = new AbortController().signal;
  const port = (answer: any, scope = "fixture") => createF22ConnectionsPort(scope, async () => answer).read(signal);
  expect(await port({ status: "unsupported", code: "x" })).toEqual({ state: "unsupported" });
  expect(await port({ status: "unavailable", code: "x" })).toEqual({ state: "unavailable" });
  expect(await port({ status: "ready", data: snapshot() }, "other")).toEqual({ state: "error" });
  expect((await port({ status: "ready", data: snapshot() })).state).toBe("ready");
});

test('hosted OAuth actions are accepted and manual repair stays out of the new-app catalog', () => {
  const s = snapshot();
  s.setup.push({ id: 'setup:dropbox', label: 'Dropbox', target: { kind: 'hosted_integration', provider: 'dropbox' }, verifies: { kind: 'native_service', serviceId: 'dropbox' } });
  s.setup[0]!.existingOnly = true;
  const projected = projectF22(s, 'fixture')!;
  expect(projected).not.toBeNull(); expect(projected.catalog.filter(a => !a.existingOnly).map(a => a.id)).toEqual(['setup:dropbox']);
  expect(projected.catalog.find(a => a.id === 'setup:notes')?.existingOnly).toBe(true);
  expect(projected.connections.some(r => r.identity.sourceId === 'account:one')).toBe(true);
});
