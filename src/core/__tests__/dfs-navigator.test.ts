import { describe, expect, it } from "vitest";
import { buildKBTree } from "../tree-builder";
import { flattenReadableDocs, getAdjacentDocs, getBreadcrumbs } from "../dfs-navigator";
import { filterKBTree } from "../tree-filter";
import type { KBManifest, KBRegistration, VaultEntry } from "../../types";

const reg: KBRegistration = {
  id: "kb-fe",
  rootPath: "KBs/Frontend"
};

function makeSnapshot() {
  const entries: VaultEntry[] = [
    { path: "KBs/Frontend/快速开始", name: "快速开始", kind: "folder" },
    { path: "KBs/Frontend/快速开始/快速开始.md", name: "快速开始.md", kind: "file", extension: "md" },
    { path: "KBs/Frontend/快速开始/环境安装.md", name: "环境安装.md", kind: "file", extension: "md" },
    { path: "KBs/Frontend/核心架构", name: "核心架构", kind: "folder" },
    { path: "KBs/Frontend/核心架构/状态管理.md", name: "状态管理.md", kind: "file", extension: "md" },
    { path: "KBs/Frontend/工程规范.md", name: "工程规范.md", kind: "file", extension: "md" }
  ];
  const manifest: KBManifest = {
    schemaVersion: 1,
    id: "kb-fe",
    title: "Frontend",
    description: "",
    createdAt: 1,
    updatedAt: 1,
    orderMap: {
      "": ["快速开始", "核心架构", "工程规范"],
      快速开始: ["环境安装"],
      核心架构: ["状态管理"]
    },
    nodeMeta: {}
  };
  return buildKBTree(reg, entries, manifest);
}

describe("dfs-navigator and tree-filter", () => {
  it("flattens readable docs skipping pure groups and computes adjacent docs", () => {
    const snap = makeSnapshot();
    const docs = flattenReadableDocs(snap.roots);
    expect(docs.map((d) => d.name)).toEqual(["快速开始", "环境安装", "状态管理", "工程规范"]);

    const adj = getAdjacentDocs(snap.roots, "KBs/Frontend/核心架构/状态管理.md");
    expect(adj.prev?.name).toBe("环境安装");
    expect(adj.next?.name).toBe("工程规范");

    const crumbs = getBreadcrumbs(snap.nodeByKey, "核心架构/状态管理");
    expect(crumbs.map((c) => c.name)).toEqual(["核心架构", "状态管理"]);
  });

  it("filters tree by query and preserves ancestor expansion keys", () => {
    const snap = makeSnapshot();
    const res = filterKBTree(snap.roots, "安装");
    expect(res.nodes.map((n) => n.name)).toEqual(["快速开始"]);
    expect(res.nodes[0]?.children.map((c) => c.name)).toEqual(["环境安装"]);
    expect(res.matchedKeys.has("快速开始/环境安装")).toBe(true);
    expect(res.expandedKeys.has("快速开始")).toBe(true);
  });
});
