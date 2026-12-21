import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Glob } from "bun";
import { PILLOW_SOFT_FROM, PILLOW_WIDE_EYES_UNDER, PillowLockup, PillowSymbol, PillowWord } from "./Pillow";

/* The dashboard is Pillow. These pin the brand's rules for its mark, and that
   no screen goes back to the old name or the old logo. */

const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const DROP = "M38 0H87A13 13 0 0 1 100 13V38A38 38 0 0 1 62 76H38A38 38 0 0 1 0 38A38 38 0 0 1 38 0Z";

describe("the Pillow symbol", () => {
  test("is the brand's own drop, with two eyes", () => {
    const out = html(<PillowSymbol size={32} />);
    expect(out).toContain(`d="${DROP}"`);
    expect(out.match(/pillow-symbol__eye/g)).toHaveLength(2);
    expect(out).toContain('viewBox="0 0 100 76"');
  });

  test("keeps the drop's proportion: 76 high for 100 wide", () => {
    expect(html(<PillowSymbol size={50} soft={false} />)).toContain("width:50px;height:38px");
  });

  test("from 40 px it is the rendered cushion, one picture for each ground", () => {
    expect(PILLOW_SOFT_FROM).toBe(40);
    const big = html(<PillowSymbol size={40} />);
    expect(big).toContain("pillow-symbol--soft");
    expect(big).toContain("pillow-symbol__on-light");
    expect(big).toContain("pillow-symbol__on-dark");
    expect(html(<PillowSymbol size={39} />)).not.toContain("pillow-symbol--soft");
  });

  test("under 30 px the eyes are drawn wider so they still read", () => {
    expect(PILLOW_WIDE_EYES_UNDER).toBe(30);
    expect(html(<PillowSymbol size={30} />)).toContain('x="37" y="27" width="9" height="22"');
    const small = html(<PillowSymbol size={29} />);
    expect(small).not.toContain('width="9" height="22"');
    expect(small).toContain('width="12.6"');
  });

  test("a face that says something is always the flat drop, whose eyes can move", () => {
    for (const face of ["listen", "work", "rest"] as const) {
      const out = html(<PillowSymbol size={80} face={face} />);
      expect(out).not.toContain("pillow-symbol--soft");
      expect(out).toContain(`data-face="${face}"`);
    }
  });

  test("is decoration unless it is given a name", () => {
    expect(html(<PillowSymbol size={24} />)).toContain('aria-hidden="true"');
    const named = html(<PillowSymbol size={24} label="Pillow" />);
    expect(named).toContain('role="img"');
    expect(named).toContain('aria-label="Pillow"');
    expect(named).not.toContain("aria-hidden");
  });
});

describe("the Pillow word", () => {
  test("alone, its two l are the eyes", () => {
    const out = html(<PillowWord width={120} />);
    expect(out.match(/pillow-word__eye/g)).toHaveLength(2);
    expect(out).not.toContain("M123.5 24V122");
    expect(out).toContain('aria-label="Pillow"');
  });

  test("beside the symbol the l stay plain: the eyes live in the drop", () => {
    const out = html(<PillowLockup size={24} />);
    expect(out).toContain("M123.5 24V122");
    expect(out).toContain("M157.5 24V122");
    expect(out).not.toContain("pillow-word__eye");
    expect(out.match(/pillow-symbol__eye/g)).toHaveLength(2);
  });
});

describe("the dashboard is Pillow", () => {
  const read = (path: string) => Bun.file(path).text();
  const sources = async () => {
    const out: Array<[string, string]> = [];
    for await (const path of new Glob("ui/src/**/*.{ts,tsx,css}").scan(".")) {
      // The notch has its own face, and tests may quote the old name to refuse it.
      if (path.startsWith("ui/src/notch/") || /\.test\.tsx?$/.test(path)) continue;
      out.push([path, await read(path)]);
    }
    return out;
  };

  test("every page a browser opens is titled Pillow", async () => {
    for (const page of ["ui/index.html", "ui/local-integration.html", "ui/pebble.html"]) {
      expect(await read(page)).toContain("<title>Pillow</title>");
    }
  });

  test("the browser tab shows the Pillow drop on its black tile", async () => {
    const page = await read("ui/index.html");
    const icon = page.match(/<link rel="icon"[^>]*>/)?.[0] ?? "";
    expect(icon).toContain("%2314171B");
    expect(icon).toContain("%23D6FF5C");
    expect(icon).toContain(DROP);
  });

  test("no screen writes the old wordmark or reads the old logo", async () => {
    const hits: string[] = [];
    for (const [path, text] of await sources()) {
      if (/use<\/span>jarvis|usejarvis-(light|dark)\.svg|aria-label="usejarvis"/.test(text)) hits.push(path);
    }
    expect(hits).toEqual([]);
  });

  test("no screen draws the old glass teardrop", async () => {
    // The old mark was a square turned 45 degrees with one pointed corner.
    const old = /border-radius:\s*50% 50% 50% \d+px;[^}]*transform:\s*rotate\(-?45deg\)/;
    const hits: string[] = [];
    for (const [path, text] of await sources()) {
      // The pointer overlay is not part of the dashboard and keeps its own drop for now.
      if (path.startsWith("ui/src/ambient/")) continue;
      // Small dots that only borrow the corner (a list bullet, a status dot) are not the mark.
      const blocks = text.match(/[^{}]*\{[^{}]*\}/g) ?? [];
      for (const block of blocks) {
        if (!old.test(block)) continue;
        const size = Number(block.match(/width:\s*(\d+)px/)?.[1] ?? 99);
        if (size >= 20) hits.push(`${path}: ${block.trim().slice(0, 60)}`);
      }
    }
    expect(hits).toEqual([]);
  });

  test("the wake phrase stays as it is: it needs a new voice model before it can change", async () => {
    const said = (await sources()).filter(([, text]) => text.includes("Hey Jarvis")).map(([path]) => path);
    expect(said.length).toBeGreaterThan(0);
    expect((await sources()).some(([, text]) => text.includes("Hey Pillow"))).toBe(false);
  });
});
