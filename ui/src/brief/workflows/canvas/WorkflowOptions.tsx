import React, { useEffect, useId, useRef } from "react";
import { SlidersHorizontal } from "lucide-react";
import { BriefIconButton } from "../../components/controls";

/** One button for what is looked at rarely: what the workflow does, the time it saves, what it may do. */
export function WorkflowOptions({ open, onOpenChange, children }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = () => { onOpenChange(false); box.current?.querySelector<HTMLButtonElement>("button")?.focus(); };
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Element | null;
      // A confirmation asked from this panel opens elsewhere on the page; answering it must not close the panel.
      if (!target || box.current?.contains(target) || target.closest?.('[role="dialog"], [role="alertdialog"]')) return;
      onOpenChange(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, onOpenChange]);
  return (
    <div ref={box} className="brief-workflow-options" onKeyDown={(event) => {
      if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); close(); }
    }}>
      <BriefIconButton size="sm" label="Workflow options" tooltip={!open} icon={<SlidersHorizontal size={16} />}
        aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => onOpenChange(!open)} />
      {open ? <section id={id} className="brief-workflow-options__panel" aria-label="Workflow options">{children}</section> : null}
    </div>
  );
}
