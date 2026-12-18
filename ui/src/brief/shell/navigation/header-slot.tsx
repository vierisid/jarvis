import React, { createContext, useContext } from "react";
import { createPortal } from "react-dom";
import type { BriefShellPort } from "../../contracts";

/** The bar on the window frame, above the page: back, forward and the page's name. On the landing view the
 *  conversation adds its own button here. Null anywhere else, where the conversation keeps to its own panel. */
export const ConversationHeaderSlot = createContext<HTMLElement | null>(null);
export const useConversationHeaderSlot = () => useContext(ConversationHeaderSlot);

/** Far-right control on the window frame, after the theme button (e.g. the agent side-panel toggle). */
export const ConversationTrailingSlot = createContext<HTMLElement | null>(null);
export const useConversationTrailingSlot = () => useContext(ConversationTrailingSlot);

/** The shell around the conversation, for the pages that open inside its settings panel. Null in previews without one. */
export const ConversationShell = createContext<BriefShellPort | null>(null);
export const useConversationShell = () => useContext(ConversationShell);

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
