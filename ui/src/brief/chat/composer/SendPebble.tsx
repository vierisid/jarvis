import React, { useState } from "react";
import { ArrowUp, LoaderCircle, Square } from "lucide-react";
import { BriefTooltip } from "../../components/controls";
import { useBriefMotion } from "../../motion";

export function SendPebble({ disabled, stopping, working, sending = false, reducedMotion, onClick }: {
  disabled: boolean; stopping: boolean; working: boolean; sending?: boolean; reducedMotion?: boolean; onClick: () => void;
}) {
  const [hovered, setHovered] = useState(false), [focused, setFocused] = useState(false);
  const active = !disabled && !working && (hovered || focused);
  const ref = useBriefMotion<HTMLSpanElement>({ transform: `translateY(${active ? -1 : 0}px)` },
    { kind: "settle", active, reduced: reducedMotion, immediate: disabled || working });
  // A dispatched stop can be retried until the owner confirms the turn ended.
  const label = stopping ? (disabled ? "Stopping response" : "Retry stop") : working ? "Stop response" : "Send";
  return <BriefTooltip label={label} delay={350}>
    <button type="button" className="brief-composer-send" aria-label={label} aria-disabled={disabled}
      aria-busy={stopping || sending || undefined} data-working={working} data-intent={active}
      onPointerEnter={event => { if (event.pointerType !== "touch") setHovered(true); }} onPointerLeave={() => setHovered(false)}
      onFocus={event => setFocused(event.currentTarget.matches(":focus-visible"))} onBlur={() => setFocused(false)}
      onKeyDown={() => setFocused(true)} onClick={() => { if (!disabled) onClick(); }}>
      <span ref={ref} className="brief-composer-send-mark" aria-hidden="true" hidden={working || sending}><ArrowUp size={16} strokeWidth={1.65} /></span>
      {sending && !working && <LoaderCircle className="brief-composer-sending" size={16} strokeWidth={1.65} aria-hidden="true" />}
      {working && <Square className="brief-composer-stop" size={10} fill="currentColor" aria-hidden="true" />}
    </button>
  </BriefTooltip>;
}
