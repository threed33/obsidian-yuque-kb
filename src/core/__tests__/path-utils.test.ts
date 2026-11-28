import { describe, expect, it } from "vitest";
import {
  basename,
  dirname,
  generateUniqueName,
  getRelativePath,
  isInvalidFileName,
  isOverlappingPath,
  joinPath,
  normalizeSlashes,
  sanitizeFileName,
  stripMdExt
} from "../path-utils";

describe("path-utils", () => {
  it("normalizes slashes and joins paths cleanly", () => {
    expect(normalizeSlashes("\\KBs\\\\前端\\入门/")).toBe("KBs/前端/入门");
    expect(joinPath("KBs/", "/前端", "入门.md")).toBe("KBs/前端/入门.md");
    expect(dirname("KBs/前端/入门.md")).toBe("KBs/前端");
    expect(dirname("入门.md")).toBe("");
    expect(basename("KBs/前端/入门.md")).toBe("入门.md");
    expect(stripMdExt("入门.MD")).toBe("入门");
  });

  it("checks relative paths with strict segment boundaries", () => {
    expect(getRelativePath("KBs/A", "KBs/A/doc.md")).toBe("doc.md");
    expect(getRelativePath("KBs/A", "KBs/A")).toBe("");
    expect(getRelativePath("KBs/A", "KBs/AB/doc.md")).toBeNull();
    expect(getRelativePath("", "KBs/A/doc.md")).toBe("KBs/A/doc.md");
  });

  it("detects overlapping KB root paths", () => {
    expect(isOverlappingPath("KBs/Frontend", "KBs/Frontend")).toBe(true);
    expect(isOverlappingPath("KBs/Frontend", "KBs/Frontend/Sub")).toBe(true);
    expect(isOverlappingPath("KBs/Frontend/Sub", "KBs/Frontend")).toBe(true);
    expect(isOverlappingPath("KBs/Frontend", "KBs/Frontend-2")).toBe(false);
    expect(isOverlappingPath("", "KBs/Frontend")).toBe(true);
  });

  it("validates and sanitizes filenames", () => {
    expect(isInvalidFileName("")).toBe(true);
    expect(isInvalidFileName("..")).toBe(true);
    expect(isInvalidFileName("foo/bar")).toBe(true);
    expect(isInvalidFileName("_kb.json")).toBe(true);
    expect(isInvalidFileName("_kb")).toBe(true);
    expect(isInvalidFileName("正常标题 01")).toBe(false);
    expect(sanitizeFileName("A/B:C*D?")).toBe("A-B-C-D-");
  });

  it("generates unique sibling names case-insensitively", () => {
    expect(generateUniqueName("新文档", ["快速开始", "工程规范"])).toBe("新文档");
    expect(generateUniqueName("新文档", ["新文档", "新文档 2"])).toBe("新文档 3");
    expect(generateUniqueName("Readme", ["readme"])).toBe("Readme 2");
  });
});
