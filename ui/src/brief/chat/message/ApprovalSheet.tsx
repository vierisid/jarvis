import React, { useLayoutEffect, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import type { ApprovalCardDetails } from "./model";
import "./approval-sheet.css";

const plain = (text: string) => text.replace(/\b[a-z]+(?:_[a-z]+)+\b/g, word => word.replaceAll("_", " "));
/** The answer on the button is the one that goes through, so what cannot be undone is said in its colour. */
export function ApprovalSheet({ card, note, decide }: { card: ApprovalCardDetails; note?: string; decide?: (decision: "approve" | "deny") => Promise<void> }) {
  const [busy, setBusy] = useState<"approve" | "deny" | null>(null), [whole, setWhole] = useState(false), [long, setLong] = useState(false), text = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { const node = text.current; if (node && !whole) setLong(node.scrollHeight > node.clientHeight + 1); }, [card.intent, whole]);
  const answer = (decision: "approve" | "deny") => { if (!decide || busy) return; setBusy(decision); void decide(decision).finally(() => setBusy(null)); };
  // Inline and not a dialog: it takes no focus and blocks nothing, so it is a named region (#1092).
  return <section className="brief-sheet" role="region" aria-label={`Approval required: ${card.intent}`} data-impact={card.impact}>
    <p className="brief-sheet-head"><i aria-hidden="true" />Needs your OK</p>
    <h3 ref={text} data-folded={!whole || undefined}>{card.intent}</h3>
    {long && <button type="button" className="brief-sheet-more" aria-expanded={whole} onClick={() => setWhole(!whole)}>{whole ? "Show less" : "Show all"}</button>}
    {/* Why it asks stays an element of its own, so words inside a command can never pass for Pillow's reason (#792). */}
    {card.intentReason && <p className="brief-sheet-why" data-approval-reason=""><span>Why Pillow asks</span> {plain(card.intentReason)}</p>}
    {note && <p className="brief-sheet-note" role="status">{note}</p>}
    <div className="brief-sheet-answer">
      <button type="button" className="brief-act" disabled={!!busy} onClick={() => answer("deny")}>{busy === "deny" ? "Rejecting" : "Reject"}</button>
      <button type="button" className="brief-act" data-kind={card.impact === "destructive" ? "stop" : "primary"} disabled={!!busy} onClick={() => answer("approve")}>{busy === "approve" ? "Approving" : "Approve"}</button>
    </div>
  </section>;
}
/** What became of it, once answered. */
export function ApprovalLine({ approved, intent }: { approved: boolean; intent?: string }) {
  const Icon = approved ? Check : X;
  return <p className="brief-line" data-line={approved ? "done" : "no"}><Icon size={16} strokeWidth={1.65} aria-hidden="true" /><span>{approved ? "Approved" : "Rejected"}{intent && `: ${intent}`}</span></p>;
}
