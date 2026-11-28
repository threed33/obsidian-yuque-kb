import { describe, expect, it } from "vitest";
import { buildKBTree } from "../tree-builder";
import {
  getValidMoveDestinations,
  planMoveNode,
  planMoveToRoot,
  planShiftNodeOrder
} from "../move-planner";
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

describe("move-planner", () => {
  it("reorders siblings within same parent with zero file operations", () => {
    const snap = makeSnapshot();
    const plan = planMoveNode(snap, "工程规范", "快速开始", "before");
    expect(plan.valid).toBe(true);
    expect(plan.fileOps).toEqual([]);
    expect(plan.nextOrderMap[""]).toEqual(["工程规范", "快速开始", "核心架构"]);
  });

  it("promotes a leaf target document when dropping a node inside it", () => {
    const snap = makeSnapshot();
    const plan = planMoveNode(snap, "快速开始/环境安装", "工程规范", "inside");
    expect(plan.valid).toBe(true);
    expect(plan.fileOps).toEqual([
      { type: "createFolder", path: "KBs/Frontend/工程规范" },
      {
        type: "rename",
        from: "KBs/Frontend/工程规范.md",
        to: "KBs/Frontend/工程规范/工程规范.md"
      },
      {
        type: "rename",
        from: "KBs/Frontend/快速开始/环境安装.md",
        to: "KBs/Frontend/工程规范/环境安装.md"
      }
    ]);
    expect(plan.movedNodeNewKey).toBe("工程规范/环境安装");
    expect(plan.demoteCandidateKey).toBe("快速开始");
    expect(plan.nextOrderMap["工程规范"]).toEqual(["环境安装"]);
  });

  it("rejects dropping a parent into its own descendant or self", () => {
    const snap = makeSnapshot();
    expect(planMoveNode(snap, "快速开始", "快速开始/环境安装", "inside").valid).toBe(false);
    expect(planMoveNode(snap, "快速开始", "快速开始", "before").valid).toBe(false);
  });

  it("plans moving a nested node back to root", () => {
    const snap = makeSnapshot();
    const plan = planMoveToRoot(snap, "快速开始/环境安装");
    expect(plan.valid).toBe(true);
    expect(plan.fileOps).toEqual([
      {
        type: "rename",
        from: "KBs/Frontend/快速开始/环境安装.md",
        to: "KBs/Frontend/环境安装.md"
      }
    ]);
    expect(plan.nextOrderMap[""]).toEqual(["快速开始", "核心架构", "工程规范", "环境安装"]);
    expect(plan.demoteCandidateKey).toBe("快速开始");
  });

  it("shifts sibling order up and down with boundary checks", () => {
    const snap = makeSnapshot();
    const moveUp = planShiftNodeOrder(snap, "核心架构", "up");
    expect(moveUp.valid).toBe(true);
    expect(moveUp.fileOps).toEqual([]);
    expect(moveUp.nextOrderMap[""]).toEqual(["核心架构", "快速开始", "工程规范"]);

    const moveDown = planShiftNodeOrder(snap, "快速开始", "down");
    expect(moveDown.valid).toBe(true);
    expect(moveDown.nextOrderMap[""]).toEqual(["核心架构", "快速开始", "工程规范"]);

    expect(planShiftNodeOrder(snap, "快速开始", "up").valid).toBe(false);
    expect(planShiftNodeOrder(snap, "工程规范", "down").valid).toBe(false);
  });

  it("lists valid move destinations excluding self, descendants, and current parent", () => {
    const snap = makeSnapshot();
    const destForNested = getValidMoveDestinations(snap, "快速开始/环境安装");
    expect(destForNested.map((d) => d.key)).toEqual([null, "核心架构", "核心架构/状态管理", "工程规范"]);

    const destForRoot = getValidMoveDestinations(snap, "快速开始");
    expect(destForRoot.map((d) => d.key)).toEqual(["核心架构", "核心架构/状态管理", "工程规范"]);
  });
});
