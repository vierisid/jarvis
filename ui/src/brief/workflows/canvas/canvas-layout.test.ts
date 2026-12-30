import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const css = readFileSync(join(import.meta.dir, "canvas.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const rule = (selector: string) => {
  const found = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(m => m[1]!.replace(/\s+/g, " ").trim() === selector).map(m => m[2]!).join(" ");
  expect(found).not.toBe("");
  return found;
};

test("the Flow permissions panel is tall enough to show the Add a host row, and scrolls inside itself", () => {
  const body = rule(".brief-root .brief-canvas-setup");
  expect(body).toContain("overflow: auto");
  expect(body).not.toContain("max-height: 200px");
  expect(body).toMatch(/max-height: min\(60vh, 420px\)/);
});

test("card text wraps instead of being cut mid-word, and stops at the four lines the spacing allows for", () => {
  expect(rule(".brief-root .brief-workflow-canvas .wf-step .wf-node__body")).toContain("overflow-wrap: anywhere");
  expect(rule(".brief-root .brief-workflow-canvas .wf-step__field")).toContain("line-height: 18px");
  expect(rule(".brief-root .brief-workflow-canvas .wf-step .wf-node__body p")).toContain("-webkit-line-clamp: 4");
});

test("nothing paints over the dotted background", () => {
  expect(rule(".brief-root .brief-workflow-canvas .wf-editor__canvas .react-flow__renderer")).toContain("background: none");
});
