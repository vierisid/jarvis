import React, { createContext, useContext } from "react";
import { createPortal } from "react-dom";

/** A page that knows a better name than its route, such as the open workflow, puts its path on the frame here. */
export const PageNameSlot = createContext<HTMLElement | null>(null);
export function PageName({ children }: { children: React.ReactNode }) {
  const slot = useContext(PageNameSlot);
  return slot ? createPortal(children, slot) : <>{children}</>;
}

/** A page's own buttons. They share the row of its tabs when it has tabs, and sit at the top of the page when it has none. */
export const PageActionsSlot = createContext<HTMLElement | null>(null);
export function PageActions({ children }: { children: React.ReactNode }) {
  const slot = useContext(PageActionsSlot), row = <div className="brief-page-actions">{children}</div>;
  return slot ? createPortal(row, slot) : row;
}
