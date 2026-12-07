import { describe, expect, it } from "vitest";
import { inline, parseChangelog } from "./changelog";
import source from "../../CHANGELOG.md?raw";

describe("changelog", () => {
  it("reads bold, code and links inline", () => {
    expect(inline("a **b** `c` [d](https://e)")).toEqual([
      { kind: "text", text: "a " },
      { kind: "bold", text: "b" },
      { kind: "text", text: " " },
      { kind: "code", text: "c" },
      { kind: "text", text: " " },
      { kind: "link", text: "d", href: "https://e" },
    ]);
  });

  it("joins wrapped paragraphs and bullet lines", () => {
    expect(parseChangelog("## 1.0.0\n\nOne\ntwo.\n\n- a\n  b\n- c\n")).toEqual([
      { kind: "heading", level: 2, text: [{ kind: "text", text: "1.0.0" }] },
      { kind: "para", text: [{ kind: "text", text: "One two." }] },
      {
        kind: "list",
        items: [[{ kind: "text", text: "a b" }], [{ kind: "text", text: "c" }]],
      },
    ]);
  });

  it("parses CHANGELOG.md with a version heading per release, newest first", () => {
    const versions = parseChangelog(source)
      .filter((b) => b.kind === "heading" && b.level === 2)
      .map((b) =>
        b.kind === "heading" ? b.text.map((t) => t.text).join("") : "",
      );
    expect(versions[0]).toMatch(/^0\.2\.0/);
    expect(versions).toContain("0.1.0 — 2026-12-06");
  });
});
