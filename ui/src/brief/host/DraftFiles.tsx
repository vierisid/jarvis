import React from 'react';
import { FileText, Image, RotateCw, X } from 'lucide-react';
import type { ChatAttachment } from '../chat/store';

/** The files that will go with the message: what each is, how it is doing, and the way to take it out again. */
export function DraftFiles({ files, retry, remove }: { files: readonly ChatAttachment[]; retry(id: string): void; remove(id: string): void }) {
  if (!files.length) return null;
  return <ul className="brief-draft-files" aria-label="Attached files">{files.map(file => {
    const Icon = file.kind === 'document' ? FileText : Image, busy = file.state === 'uploading' || file.state === 'removing';
    return <li key={file.attachmentId} data-state={file.state} title={file.error ?? file.name}>
      <Icon size={16} strokeWidth={1.65} aria-hidden="true" />
      <span className="brief-draft-file-name">{file.name}</span>
      {busy && <span className="brief-draft-file-busy" role="status" aria-label={file.state === 'uploading' ? 'Uploading' : 'Removing'} />}
      {file.state === 'failed' && <button type="button" aria-label={`Try ${file.name} again`} onClick={() => retry(file.attachmentId)}><RotateCw size={14} strokeWidth={1.65} aria-hidden="true" /></button>}
      <button type="button" aria-label={`Remove ${file.name}`} onClick={() => remove(file.attachmentId)}><X size={14} strokeWidth={1.65} aria-hidden="true" /></button>
    </li>;
  })}</ul>;
}
