import { describe, expect, it } from "vitest";
import { filterTopLevelSelectedKeys, getRangeKeys } from "../batch-utils";

describe("batch-utils", () => {
  it("deduplicates descendants when an ancestor is already selected", () => {
    const selected = [
      "快速开始/环境安装",
      "快速开始",
      "快速开始/目录约定",
      "核心架构/状态管理",
      "工程规范"
    ];
    expect(filterTopLevelSelectedKeys(selected)).toEqual([
      "快速开始",
      "工程规范",
      "核心架构/状态管理"
    ]);
  });

  it("does not treat prefix-similar siblings as ancestors", () => {
    expect(filterTopLevelSelectedKeys(["章节", "章节进阶"])).toEqual(["章节", "章节进阶"]);
  });

  it("computes inclusive range keys in both forward and backward directions", () => {
    const visible = ["A", "A/1", "A/2", "B", "C"];
    expect(getRangeKeys(visible, "A/1", "B")).toEqual(["A/1", "A/2", "B"]);
    expect(getRangeKeys(visible, "B", "A/1")).toEqual(["A/1", "A/2", "B"]);
    expect(getRangeKeys(visible, "missing", "C")).toEqual(["C"]);
  });
});
