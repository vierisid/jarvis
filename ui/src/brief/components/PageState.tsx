import type { ReactNode } from "react";
import { CircleAlert, LoaderCircle } from "lucide-react";

/**
 * What a page shows in place of its content: still loading, nothing here, or could not load.
 * Every page uses this one block, so they all look and read the same.
 */
export function PageState({ kind = "empty", title, children, action, icon }: {
  kind?: "loading" | "empty" | "error";
  /** One short line: what is going on. */
  title: ReactNode;
  /** An optional second line: what the person can do about it. */
  children?: ReactNode;
  /** At most one button, a `brief-act`. */
  action?: ReactNode;
  /** An icon for the empty state. Loading and error bring their own. */
  icon?: ReactNode;
}) {
  return (
    <div className="brief-page-empty" data-kind={kind} role={kind === "error" ? "alert" : "status"} aria-busy={kind === "loading" || undefined}>
      {kind === "error" ? <CircleAlert aria-hidden="true" /> : kind === "loading" ? <LoaderCircle aria-hidden="true" /> : icon}
      <strong>{title}</strong>
      {children ? <span>{children}</span> : null}
      {action}
    </div>
  );
}
