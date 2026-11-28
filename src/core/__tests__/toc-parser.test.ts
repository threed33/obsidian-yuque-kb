import { describe, expect, it } from "vitest";
import { buildKBTree } from "../tree-builder";
import { getRecentDocs } from "../dfs-navigator";
import { parseTocBlockConfig, pruneNodesToDepth, resolveTocNodes } from "../toc-parser";
import type { KBManifest, KBRegistration, VaultEntry } from "../../types";

const reg: KBRegistration = {
  id: "kb-fe",
  rootPath: "KBs/Frontend"
};

function makeSnapshot() {
  const entries: VaultEntry[] = [
    { path: "KBs/Frontend/快速开始", name: "快速开始", kind: "folder" },
    {
      path: "KBs/Frontend/快速开始/快速开始.md",
      name: "快速开始.md",
      kind: "file",
      extension: "md",
      mtime: 100
    },
    {
      path: "KBs/Frontend/快速开始/环境安装.md",
      name: "环境安装.md",
      kind: "file",
      extension: "md",
      mtime: 300
    },
    {
      path: "KBs/Frontend/快速开始/目录约定",
      name: "目录约定",
      kind: "folder"
    },
    {
      path: "KBs/Frontend/快速开始/目录约定/目录约定.md",
      name: "目录约定.md",
      kind: "file",
      extension: "md",
      mtime: 150
    },
    {
      path: "KBs/Frontend/快速开始/目录约定/进阶约定.md",
      name: "进阶约定.md",
      kind: "file",
      extension: "md",
      mtime: 400
    },
    { path: "KBs/Frontend/核心架构", name: "核心架构", kind: "folder" },
    {
      path: "KBs/Frontend/核心架构/状态管理.md",
      name: "状态管理.md",
      kind: "file",
      extension: "md",
      mtime: 250
    },
    {
      path: "KBs/Frontend/工程规范.md",
      name: "工程规范.md",
      kind: "file",
      extension: "md",
      mtime: 50
    }
  ];
  const manifest: KBManifest = {
    schemaVersion: 1,
    id: "kb-fe",
    title: "前端工程手册",
    description: "",
    createdAt: 1,
    updatedAt: 1,
    orderMap: {
      "": ["快速开始", "核心架构", "工程规范"],
      快速开始: ["环境安装", "目录约定"],
      "快速开始/目录约定": ["进阶约定"],
      核心架构: ["状态管理"]
    },
    nodeMeta: {}
  };
  return buildKBTree(reg, entries, manifest);
}

describe("toc-parser and recent docs", () => {
  it("parses kb-toc configuration options cleanly", () => {
    expect(parseTocBlockConfig("")).toEqual({
      view: "list",
      depth: 99,
      showGroups: true
    });

    expect(
      parseTocBlockConfig(`
        # comment
        view: cards
        depth: 2
        showGroups: false
        target: root
        title: "章节概览"
      `)
    ).toEqual({
      view: "cards",
      depth: 2,
      showGroups: false,
      target: "root",
      title: "章节概览"
    });

    expect(parseTocBlockConfig("depth: all").depth).toBe(99);
  });

  it("resolves children for current doc, root target, depth limit, and showGroups=false", () => {
    const snap = makeSnapshot();

    const parentScope = resolveTocNodes(
      snap,
      "KBs/Frontend/快速开始/快速开始.md",
      parseTocBlockConfig("depth: 1")
    );
    expect(parentScope.parentNodeKey).toBe("快速开始");
    expect(parentScope.nodes.map((n) => n.name)).toEqual(["环境安装", "目录约定"]);
    expect(parentScope.nodes[1]?.children).toEqual([]);

    const rootNoGroups = resolveTocNodes(
      snap,
      "KBs/Frontend/工程规范.md",
      parseTocBlockConfig("target: root\nshowGroups: false")
    );
    expect(rootNoGroups.isRootScope).toBe(true);
    expect(rootNoGroups.nodes.map((n) => n.name)).toEqual(["快速开始", "状态管理", "工程规范"]);

    const pruned = pruneNodesToDepth(snap.roots, 1);
    expect(pruned.every((n) => n.children.length === 0)).toBe(true);
  });

  it("returns most recently modified docs sorted descending", () => {
    const snap = makeSnapshot();
    const recent = getRecentDocs(snap.roots, 3);
    expect(recent.map((d) => d.name)).toEqual(["进阶约定", "环境安装", "状态管理"]);
  });
});
