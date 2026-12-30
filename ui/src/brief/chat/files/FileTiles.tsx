import React, { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import "./files.css";

/** What a file looks like in the chat, whether it is waiting in the message box or was sent. */
export interface ShownFile { attachmentId: string; name: string; mediaType: string; size: number; kind?: "document" | "image" | "screenshot"; expiresAt?: number }

const KINDS: Record<string, { label: string; short: string; tone: string }> = {
  "application/pdf": { label: "PDF", short: "PDF", tone: "red" },
  "text/csv": { label: "Table", short: "CSV", tone: "green" },
  "application/json": { label: "JSON", short: "JSON", tone: "amber" },
  "text/markdown": { label: "Notes", short: "MD", tone: "blue" },
  "text/plain": { label: "Text", short: "TXT", tone: "blue" },
};
/** The two pictures the notch sends when something on the screen is circled (src/notch/look.ts). Their file names say nothing to a person. */
const CIRCLED: Record<string, string> = { "circled-on-screen.png": "What you circled", "window-around-it.png": "The window around it" };
export const isPicture = (file: Pick<ShownFile, "kind" | "mediaType">) => file.kind ? file.kind !== "document" : file.mediaType.startsWith("image/");
export const fileTitle = (file: Pick<ShownFile, "name">) => CIRCLED[file.name] ?? file.name;
export function sizeLabel(bytes: number): string {
  if (!(bytes > 0)) return "";
  return bytes < 1000 ? `${bytes} bytes` : bytes < 1_000_000 ? `${Math.round(bytes / 1000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;
}
/** The picture itself, from the same signed-in address as the rest of the chat. */
export const pictureUrl = (conversationId: string, attachmentId: string) =>
  `/api/brief/conversations/${encodeURIComponent(conversationId)}/attachments/${encodeURIComponent(attachmentId)}/picture`;

/** A sheet of paper with a folded corner and what it is written on it. */
function Paper({ short, tone }: { short: string; tone: string }) {
  return <span className="brief-file-paper" data-tone={tone} aria-hidden="true">
    <svg viewBox="0 0 30 38" width={30} height={38}><path className="brief-file-sheet" d="M5 .75h14.5l9.75 9.75V33A4.25 4.25 0 0 1 25 37.25H5A4.25 4.25 0 0 1 .75 33V5A4.25 4.25 0 0 1 5 .75Z" />
      <path className="brief-file-fold" d="M19.5.75V7a3.5 3.5 0 0 0 3.5 3.5h6.25" /></svg>
    <b data-long={short.length > 3 || undefined}>{short}</b></span>;
}
/** A long name keeps its beginning and its end, because the end says what kind of file it is. */
function Name({ name }: { name: string }) {
  const cut = name.length > 14 ? name.length - 8 : name.length;
  return <span className="brief-file-name"><span>{name.slice(0, cut)}</span>{cut < name.length && <span>{name.slice(cut)}</span>}</span>;
}
function FileRow({ file, note }: { file: ShownFile; note?: ReactNode }) {
  const kind = KINDS[file.mediaType] ?? (isPicture(file) ? { label: "Picture", short: file.mediaType === "image/png" ? "PNG" : "JPG", tone: "violet" } : { label: "File", short: "", tone: "blue" });
  return <div className="brief-file-row" title={file.name}><Paper {...kind} />
    <span className="brief-file-words"><Name name={fileTitle(file)} />
      <span className="brief-file-kind">{note ?? [kind.label, sizeLabel(file.size)].filter(Boolean).join(" · ")}</span></span>
  </div>;
}
/** One picture at full size over the page. With several, the arrows go to the next one. */
function Large({ files, at, conversationId, go, dialog }: { files: readonly ShownFile[]; at: number; conversationId: string; go(index: number): void; dialog: React.RefObject<HTMLDialogElement | null> }) {
  const file = files[at] ?? files[0]!, several = files.length > 1, step = (by: number) => go((at + by + files.length) % files.length);
  const keys = (event: KeyboardEvent) => { if (!several) return; if (event.key === "ArrowRight") step(1); else if (event.key === "ArrowLeft") step(-1); };
  return <dialog ref={dialog} className="brief-file-large" aria-label={fileTitle(file)} onKeyDown={keys} onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
    <img src={pictureUrl(conversationId, file.attachmentId)} alt={fileTitle(file)} loading="lazy" />
    <p>{fileTitle(file)}{several && <span> {at + 1} of {files.length}</span>}</p>
    <button type="button" aria-label="Close" onClick={() => dialog.current?.close()}><X size={18} aria-hidden="true" /></button>
    {several && <><button type="button" data-go="back" aria-label="Previous picture" onClick={() => step(-1)}><ChevronLeft size={20} aria-hidden="true" /></button>
      <button type="button" data-go="on" aria-label="Next picture" onClick={() => step(1)}><ChevronRight size={20} aria-hidden="true" /></button></>}
  </dialog>;
}
/** The pictures of one message, side by side in one frame. A click opens one large. */
function Pictures({ files, conversationId, gone }: { files: readonly ShownFile[]; conversationId: string; gone(id: string): void }) {
  const dialog = useRef<HTMLDialogElement>(null), [at, setAt] = useState(0);
  return <div className="brief-file-pictures" data-count={files.length}>
    {files.map((file, index) => <button key={file.attachmentId} type="button" className="brief-file-open" aria-label={`Open ${fileTitle(file)}`} onClick={() => { setAt(index); dialog.current?.showModal(); }}>
      <img src={pictureUrl(conversationId, file.attachmentId)} alt={fileTitle(file)} draggable={false} onError={() => gone(file.attachmentId)} /></button>)}
    <Large files={files} at={at} conversationId={conversationId} go={setAt} dialog={dialog} />
  </div>;
}
/** A picture shows itself. When it can no longer be fetched it is a row like any other file. */
function usePictures(files: readonly ShownFile[]) {
  const [gone, setGone] = useState<readonly string[]>([]);
  const shows = (file: ShownFile) => isPicture(file) && !gone.includes(file.attachmentId) && !(file.expiresAt !== undefined && file.expiresAt <= Date.now());
  return { pictures: files.filter(shows), papers: files.filter(file => !shows(file)), gone: (id: string) => setGone(ids => [...ids, id]) };
}
/** One file that waits in the message box. */
export function FileTile({ file, conversationId, ready = true, note }: { file: ShownFile; conversationId: string; ready?: boolean; note?: ReactNode }) {
  const { pictures, gone } = usePictures([file]);
  return ready && pictures.length ? <Pictures files={pictures} conversationId={conversationId} gone={gone} /> : <div className="brief-file-card"><FileRow file={file} note={note} /></div>;
}
/** The files that went with a message, above its words: the pictures in one frame, the rest as rows of one card. */
export function SentFiles({ files, conversationId }: { files: readonly ShownFile[]; conversationId: string }) {
  const { pictures, papers, gone } = usePictures(files), circled = pictures.length > 0 && pictures.every(file => file.name in CIRCLED);
  if (!files.length) return null;
  return <div className="brief-files-sent" role="group" aria-label="Files you sent">
    {pictures.length > 0 && <figure><Pictures files={pictures} conversationId={conversationId} gone={gone} />{circled && <figcaption>You circled this on your screen</figcaption>}</figure>}
    {papers.length > 0 && <div className="brief-file-card">{papers.map(file => <FileRow key={file.attachmentId} file={file} />)}</div>}
  </div>;
}
