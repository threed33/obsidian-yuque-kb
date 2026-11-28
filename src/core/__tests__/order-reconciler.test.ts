import { describe, expect, it } from "vitest";
import {
  applyRenameToOrderMap,
  reconcileSiblingOrder,
  remapKeyPrefix,
  removeFromOrderMap
} from "../order-reconciler";

describe("order-reconciler", () => {
  it("preserves manual order, removes deleted items, and appends new items", () => {
    const saved = ["工程规范", "已删除文档", "快速开始"];
    const actual = ["快速开始", "新增文档B", "工程规范", "新增文档A"];
    expect(reconcileSiblingOrder(saved, actual, "end")).toEqual([
      "工程规范",
      "快速开始",
      "新增文档A",
      "新增文档B"
    ]);
    expect(reconcileSiblingOrder(saved, actual, "start")).toEqual([
      "新增文档A",
      "新增文档B",
      "工程规范",
      "快速开始"
    ]);
  });

  it("remaps key prefixes when a parent node renames or moves", () => {
    const record = {
      "": ["A", "B"],
      A: ["A1", "A2"],
      "A/A1": ["Leaf"],
      B: ["B1"]
    };
    expect(remapKeyPrefix(record, "A", "C/A")).toEqual({
      "": ["A", "B"],
      "C/A": ["A1", "A2"],
      "C/A/A1": ["Leaf"],
      B: ["B1"]
    });
  });

  it("updates orderMap in-place on rename and across parent moves", () => {
    const initial = {
      "": ["快速开始", "工程规范"],
      快速开始: ["环境安装", "目录约定"]
    };
    const renamed = applyRenameToOrderMap(initial, "", "快速开始", "", "入门指南");
    expect(renamed).toEqual({
      "": ["入门指南", "工程规范"],
      入门指南: ["环境安装", "目录约定"]
    });

    const moved = applyRenameToOrderMap(renamed, "入门指南", "环境安装", "", "环境安装", 1);
    expect(moved).toEqual({
      "": ["入门指南", "环境安装", "工程规范"],
      入门指南: ["目录约定"]
    });
  });

  it("removes node and its subtree entries cleanly", () => {
    const initial = {
      "": ["A", "B"],
      A: ["A1"],
      "A/A1": ["Deep"]
    };
    expect(removeFromOrderMap(initial, "", "A")).toEqual({
      "": ["B"]
    });
  });
});
