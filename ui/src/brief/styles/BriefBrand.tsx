import React from "react";
import light from "./assets/pillow-light.svg";
import dark from "./assets/pillow-dark.svg";

/** The Pillow lockup from the brand system: the drop and the word with plain l.
 *  The picture keeps the box of the lockup it replaced, so every crop of it
 *  (sidebar, opener, send button) still lands on the mark. Do not redraw it. */
export function BriefBrand() {
  return <span className="brief-brand" role="img" aria-label="Pillow">
    <img className="brief-brand__light" src={light} alt="" width="532" height="143.9" />
    <img className="brief-brand__dark" src={dark} alt="" width="532" height="143.9" />
  </span>;
}
