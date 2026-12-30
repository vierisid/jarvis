import React from 'react';
import { RotateCw, X } from 'lucide-react';
import type { ChatAttachment } from '../chat/store';
import { FileTile } from '../chat/files/FileTiles';

/** The files that will go with the message: each as it will look once sent, how it is doing, and the way to take it out again. */
export function DraftFiles({ files, conversationId, retry, remove }: { files: readonly ChatAttachment[]; conversationId: string; retry(id: string): void; remove(id: string): void }) {
  if (!files.length) return null;
  return <ul className="brief-files brief-draft-files" aria-label="Attached files">{files.map(file => {
    const busy = file.state === 'uploading' || file.state === 'removing', failed = file.state === 'failed';
    return <li key={file.attachmentId} data-state={file.state}>
      <FileTile file={file} conversationId={conversationId} ready={file.state === 'ready'} note={failed ? file.error ?? 'Not added' : undefined} />
      {busy && <span className="brief-draft-busy" role="status" aria-label={file.state === 'uploading' ? 'Uploading' : 'Removing'} />}
      {failed && <button type="button" className="brief-draft-retry" aria-label={`Try ${file.name} again`} onClick={() => retry(file.attachmentId)}><RotateCw size={14} strokeWidth={1.65} aria-hidden="true" /></button>}
      <button type="button" className="brief-draft-remove" aria-label={`Remove ${file.name}`} onClick={() => remove(file.attachmentId)}><X size={12} strokeWidth={2} aria-hidden="true" /></button>
    </li>;
  })}</ul>;
}
