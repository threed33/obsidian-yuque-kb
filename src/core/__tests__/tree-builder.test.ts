import { describe, expect, it } from "vitest";
import { buildKBTree } from "../tree-builder";
import type { KBManifest, KBRegistration, VaultEntry } from "../../types";

const reg: KBRegistration = {
  id: "kb-fe",
  rootPath: "KBs/Frontend"
};

const baseManifest: KBManifest = {
  schemaVersion: 1,
  id: "kb-fe",
  title: "前端工程手册",
  description: "",
  createdAt: 1,
  updatedAt: 1,
  orderMap: {
    "": ["快速开始", "核心架构", "工程规范"],
    快速开始: ["环境安装", "目录约定"]
  },
  nodeMeta: {
    工程规范: { icon: "shield" }
  }
};

describe("tree-builder", () => {
  it("merges Inside-Folder docs, recognizes pure groups, and ignores assets/_kb.json", () => {
    const entries: VaultEntry[] = [
      { path: "KBs/Frontend/_kb.json", name: "_kb.json", kind: "file", extension: "json" },
      { path: "KBs/Frontend/assets", name: "assets", kind: "folder" },
      { path: "KBs/Frontend/assets/diagram.png", name: "diagram.png", kind: "file", extension: "png" },
      { path: "KBs/Frontend/assets/notes.md", name: "notes.md", kind: "file", extension: "md" },
      { path: "KBs/Frontend/快速开始", name: "快速开始", kind: "folder" },
      { path: "KBs/Frontend/快速开始/快速开始.md", name: "快速开始.md", kind: "file", extension: "md", mtime: 100 },
      { path: "KBs/Frontend/快速开始/环境安装.md", name: "环境安装.md", kind: "file", extension: "md", mtime: 200 },
      { path: "KBs/Frontend/快速开始/目录约定.md", name: "目录约定.md", kind: "file", extension: "md", mtime: 150 },
      { path: "KBs/Frontend/核心架构", name: "核心架构", kind: "folder" },
      { path: "KBs/Frontend/核心架构/状态管理.md", name: "状态管理.md", kind: "file", extension: "md", mtime: 300 },
      { path: "KBs/Frontend/工程规范.md", name: "工程规范.md", kind: "file", extension: "md", mtime: 50 },
      { path: "KBs/Frontend-Other/outside.md", name: "outside.md", kind: "file", extension: "md", mtime: 999 }
    ];

    const snapshot = buildKBTree(reg, entries, baseManifest);
    expect(snapshot.roots.map((n) => n.name)).toEqual(["快速开始", "核心架构", "工程规范"]);

    const start = snapshot.nodeByKey.get("快速开始");
    expect(start?.kind).toBe("document");
    expect(start?.filePath).toBe("KBs/Frontend/快速开始/快速开始.md");
    expect(start?.folderPath).toBe("KBs/Frontend/快速开始");
    expect(start?.children.map((c) => c.name)).toEqual(["环境安装", "目录约定"]);

    const group = snapshot.nodeByKey.get("核心架构");
    expect(group?.kind).toBe("group");
    expect(group?.filePath).toBeNull();
    expect(group?.folderPath).toBe("KBs/Frontend/核心架构");
    expect(group?.children.map((c) => c.name)).toEqual(["状态管理"]);

    const spec = snapshot.nodeByKey.get("工程规范");
    expect(spec?.kind).toBe("document");
    expect(spec?.folderPath).toBeNull();
    expect(spec?.icon).toBe("shield");

    expect(snapshot.stats).toEqual({
      docCount: 5,
      groupCount: 1,
      latestMtime: 300
    });
    expect(snapshot.nodeByFilePath.has("KBs/Frontend-Other/outside.md")).toBe(false);
    expect(snapshot.nodeByKey.has("assets")).toBe(false);
  });

  it("merges sibling Foo.md and Foo/ when Foo/Foo.md does not exist", () => {
    const entries: VaultEntry[] = [
      { path: "KBs/Frontend/Guide.md", name: "Guide.md", kind: "file", extension: "md" },
      { path: "KBs/Frontend/Guide", name: "Guide", kind: "folder" },
      { path: "KBs/Frontend/Guide/Part1.md", name: "Part1.md", kind: "file", extension: "md" }
    ];
    const snapshot = buildKBTree(reg, entries, {
      ...baseManifest,
      orderMap: {}
    });
    expect(snapshot.roots).toHaveLength(1);
    expect(snapshot.roots[0]?.kind).toBe("document");
    expect(snapshot.roots[0]?.filePath).toBe("KBs/Frontend/Guide.md");
    expect(snapshot.roots[0]?.folderPath).toBe("KBs/Frontend/Guide");
    expect(snapshot.roots[0]?.children.map((c) => c.name)).toEqual(["Part1"]);
  });
});
