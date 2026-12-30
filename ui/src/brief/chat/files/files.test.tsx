import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { addFiles, type AttachmentOwner } from "../attachment-fan/model";
import type { ShownFile } from "./FileTiles";
let React: typeof import("react"), createRoot: typeof import("react-dom/client").createRoot, tiles: typeof import("./FileTiles"), useDroppedFiles: typeof import("./useDroppedFiles").useDroppedFiles;
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeAll(async () => { GlobalRegistrator.register({ url: "http://localhost:4399/" }); (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react"); ({ createRoot } = await import("react-dom/client")); tiles = await import("./FileTiles"); ({ useDroppedFiles } = await import("./useDroppedFiles")); });
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await React.act(async () => root.unmount()); host.remove(); });
afterAll(() => GlobalRegistrator.unregister());
const photo: ShownFile = { attachmentId: "p/1", name: "desk.png", mediaType: "image/png", size: 340_000, kind: "image", expiresAt: Date.now() + 60_000 };

test("a sent picture shows itself, a document is a card, and a picture that is gone becomes a card", async () => {
  const show = (files: ShownFile[]) => React.act(async () => root.render(<tiles.SentFiles files={files} conversationId="chat a" />));
  await show([photo, { attachmentId: "d", name: "invoices.csv", mediaType: "text/csv", size: 1_250_000, kind: "document" }]);
  expect(host.querySelector("img")!.getAttribute("src")).toBe("/api/brief/conversations/chat%20a/attachments/p%2F1/picture");
  expect(host.querySelector(".brief-file-card")!.textContent).toBe("CSVinvoices.csvTable · 1.3 MB");
  await React.act(async () => { host.querySelector("img")!.dispatchEvent(new Event("error")); });
  expect(host.querySelector("img")).toBeNull(); expect(host.textContent).toContain("desk.pngPicture · 340 KB");
  await show([{ ...photo, attachmentId: "old", expiresAt: 1 }]); expect(host.querySelector("img")).toBeNull();
  await show([]); expect(host.innerHTML).toBe("");
});

test("files held over the window are announced and dropped into the chat; other drags and pastes are left alone", async () => {
  const got: string[][] = []; let active = true;
  const Page = () => <p>{useDroppedFiles(active, files => got.push(files.map(file => file.name))) ? "over" : "idle"}</p>;
  const render = () => React.act(async () => root.render(<Page />)); await render();
  const send = async (type: string, key: string, data: object) => { const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { [key]: data }); await React.act(async () => { window.dispatchEvent(event); }); return event.defaultPrevented; };
  const file = new File(["a"], "a.txt"), files = { types: ["Files"], files: [file] };
  await send("dragenter", "dataTransfer", files); await send("dragenter", "dataTransfer", files); await send("dragleave", "dataTransfer", files); expect(host.textContent).toBe("over");
  expect(await send("dragover", "dataTransfer", files)).toBe(true); expect(await send("drop", "dataTransfer", files)).toBe(true); expect(host.textContent).toBe("idle");
  expect(await send("drop", "dataTransfer", { types: ["text/plain"], files: [] })).toBe(false);
  expect(await send("paste", "clipboardData", { types: ["text/plain", "Files"], files: [file] })).toBe(false);
  expect(await send("paste", "clipboardData", files)).toBe(true); expect(got).toEqual([["a.txt"], ["a.txt"]]);
  active = false; await render(); await send("drop", "dataTransfer", files); expect(got).toHaveLength(2);
});

test("several files are added in order; what cannot be read is named and does not stop the rest", async () => {
  const sent: string[] = [], owner: AttachmentOwner = { getSnapshot: () => ({ mode: "scoped", connected: true, attachmentsEnabled: true, pending: 0 }),
    store: { getSnapshot: () => ({ workspaceId: "w", activeId: "c", order: ["c"] }) },
    attachments: { capture: async () => null, upload: async (conversationId, kind, file) => { sent.push(`${kind}:${file.name}`); if (file.name === "big.pdf") throw Error("Too large."); return { state: "ready", conversationId }; } } };
  const signal = new AbortController().signal, named = (...names: string[]) => names.map(name => new File(["x"], name));
  expect(await addFiles(owner, named("a.md", "b.PNG"), signal)).toBe("attached"); expect(sent).toEqual(["document:a.md", "image:b.PNG"]);
  await expect(addFiles(owner, named("deck.key", "c.csv"), signal)).rejects.toThrow("Pillow cannot read deck.key yet."); expect(sent.at(-1)).toBe("document:c.csv");
  await expect(addFiles(owner, named("big.pdf", "d.txt"), signal)).rejects.toThrow("Too large."); expect(sent.at(-1)).toBe("document:d.txt");
  expect(await addFiles(owner, [], signal)).toBe("cancelled");
});
