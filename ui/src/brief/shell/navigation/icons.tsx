import React from "react";
import type { NavRoom } from "./model";

/**
 * The page icons of the left menu, drawn for Pillow on a 20px grid. `body` is an outline that turns solid on the
 * open page; `detail` is then cut out of it in the menu's own colour. See `.brief-rail-icon` in navigation.css.
 */
const SHAPES: Record<NavRoom, { body: string[]; detail?: string[]; line?: string[] }> = {
  // Pillow's own drop, as in components/face.
  today: { body: ["M8.7 4.25h6.45A1.85 1.85 0 0 1 17 6.1v4.05a5.6 5.6 0 0 1-5.6 5.6H8.7a5.75 5.75 0 0 1 0-11.5Z"],
    detail: ["M8.75 8.9v2.2", "M11.45 8.9v2.2"] },
  "needs-you": { body: ["M6.75 3.25h6.5A3.75 3.75 0 0 1 17 7v6a3.75 3.75 0 0 1-3.75 3.75h-6.5A3.75 3.75 0 0 1 3 13V7a3.75 3.75 0 0 1 3.75-3.75Z"],
    detail: ["M3.4 10.75h2.85c.6 0 1.1.35 1.4.9.45.85 1.3 1.35 2.35 1.35s1.9-.5 2.35-1.35c.3-.55.8-.9 1.4-.9h2.85"] },
  workflows: { body: ["M5.25 3a2.25 2.25 0 1 1 0 4.5 2.25 2.25 0 0 1 0-4.5Z", "M14.75 12.5a2.25 2.25 0 1 1 0 4.5 2.25 2.25 0 0 1 0-4.5Z"],
    line: ["M7.5 5.25h4.6a2.38 2.38 0 0 1 0 4.75H7.9a2.38 2.38 0 0 0 0 4.75h4.6"] },
  opportunities: { body: ["M10 2.75a5.4 5.4 0 0 0-3.3 9.67c.5.4.8.98.8 1.62v.21h5v-.21c0-.64.3-1.22.8-1.62A5.4 5.4 0 0 0 10 2.75Z"], line: ["M8.4 17.25h3.2"] },
  goals: { body: ["M10 3a7 7 0 1 1 0 14 7 7 0 0 1 0-14Z"], detail: ["M10 7.1a2.9 2.9 0 1 1 0 5.8 2.9 2.9 0 0 1 0-5.8Z"] },
  memory: { body: ["M6.75 3h6.5A2.75 2.75 0 0 1 16 5.75v8.5A2.75 2.75 0 0 1 13.25 17h-6.5A2.75 2.75 0 0 1 4 14.25v-8.5A2.75 2.75 0 0 1 6.75 3Z"],
    detail: ["M7.6 3.4v13.2", "M10.75 7.1h2.1"] },
  "connected-workspace": { body: ["M4.9 3h2.7a1.9 1.9 0 0 1 1.9 1.9v2.7a1.9 1.9 0 0 1-1.9 1.9H4.9A1.9 1.9 0 0 1 3 7.6V4.9A1.9 1.9 0 0 1 4.9 3Z", "M14.25 3a3.25 3.25 0 1 1 0 6.5 3.25 3.25 0 0 1 0-6.5Z",
    "M4.9 11h2.7a1.9 1.9 0 0 1 1.9 1.9v2.2A1.9 1.9 0 0 1 7.6 17H4.9A1.9 1.9 0 0 1 3 15.1v-2.2A1.9 1.9 0 0 1 4.9 11Z", "M12.9 11h2.2a1.9 1.9 0 0 1 1.9 1.9v2.2a1.9 1.9 0 0 1-1.9 1.9h-2.2a1.9 1.9 0 0 1-1.9-1.9v-2.2a1.9 1.9 0 0 1 1.9-1.9Z"] },
  authority: { body: ["M9.3 2.98 5 4.6c-.6.22-1 .8-1 1.44v3.5c0 3.6 2.3 6 5.35 7.3.42.18.88.18 1.3 0C13.7 15.54 16 13.14 16 9.54v-3.5c0-.64-.4-1.22-1-1.44l-4.3-1.62a2 2 0 0 0-1.4 0Z"],
    detail: ["m7.4 9.9 1.8 1.8 3.4-3.5"] },
};

export function RailIcon({ room }: { room: NavRoom }) {
  const { body, detail = [], line = [] } = SHAPES[room];
  return <svg className="brief-rail-icon" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {line.map(d => <path key={d} d={d} />)}
    {body.map(d => <path key={d} className="brief-rail-icon-body" d={d} />)}
    {detail.map(d => <path key={d} className="brief-rail-icon-detail" d={d} />)}
  </svg>;
}
