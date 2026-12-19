import { describe, expect, test } from "bun:test";
import { enlargeSvg, iconFileName, isSvg, renderIconsFile } from "./piece-icons";

describe("piece icons", () => {
  test("a tiny SVG is drawn large, and keeps its own coordinates", () => {
    expect(enlargeSvg('<svg height="1em" viewBox="0 0 24 24" width="1em"><path/></svg>', 384))
      .toBe('<svg width="384" height="384" viewBox="0 0 24 24"><path/></svg>');
    expect(enlargeSvg("<svg width='29px' height='26'><rect width=\"5\"/></svg>", 384))
      .toBe('<svg width="384" height="384" viewBox="0 0 29 26"><rect width="5"/></svg>');
  });

  test("a line width is not mistaken for the size", () => {
    expect(enlargeSvg('<svg stroke-width="2" viewBox="0 0 9 9"></svg>', 384)).toContain('stroke-width="2"');
  });

  test("SVG is told from pictures by content, whatever the address says", () => {
    expect(isSvg(Buffer.from('<?xml version="1.0"?>\n<svg xmlns="x"></svg>'))).toBe(true);
    expect(isSvg(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
    expect(isSvg(Buffer.from("<html></html>"))).toBe(false);
  });

  test("the file name follows the picture and refuses an id that could leave the folder", () => {
    const a = iconFileName("notion", Buffer.from("a"));
    expect(a).toMatch(/^notion-[0-9a-f]{8}\.webp$/);
    expect(iconFileName("notion", Buffer.from("b"))).not.toBe(a);
    expect(() => iconFileName("../x", Buffer.from("a"))).toThrow("unsafe");
  });

  test("the index lists ids in order", () => {
    expect(renderIconsFile({ b: "b.webp", a: "a.webp" })).toContain('  "a": "a.webp",\n  "b": "b.webp",\n');
  });
});
