import React, { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { BriefTooltip } from "../../components/controls";
import type { AttachmentPicker } from "./model";

/** Opens the computer's file window at once. Progress and failures of the file itself show on its chip; only what never became a chip is said here. */
export function AttachButton({ picker, onFeedback }: { picker: AttachmentPicker; onFeedback: (message: string) => void }) {
  const request = useRef<AbortController | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => () => { request.current?.abort(); request.current = null; }, []);
  async function attach() {
    if (!picker.enabled || request.current) return;
    const mine = new AbortController(); request.current = mine; setBusy(true); onFeedback("");
    try { await picker.attach(mine.signal); }
    catch (error) { if (request.current === mine) onFeedback(error instanceof Error && error.message ? error.message : "The file could not be added. Try again."); }
    finally { if (request.current === mine) { request.current = null; setBusy(false); } }
  }
  return <BriefTooltip label={picker.enabled ? "Attach a file" : picker.reason ?? "Attachments unavailable"}>
    <button type="button" aria-label="Attach a file" aria-disabled={!picker.enabled || busy} onClick={() => void attach()}>
      <Plus size={18} aria-hidden="true" /></button>
  </BriefTooltip>;
}
