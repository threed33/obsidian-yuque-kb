import { describe, expect, it } from "vitest";
import { KBUndoManager } from "../undo-manager";

describe("undo-manager", () => {
  it("pushes, peeks, pops per KB, and enforces max capacity", () => {
    const manager = new KBUndoManager(3);
    expect(manager.canUndo("kb-1")).toBe(false);

    manager.push({
      kbId: "kb-1",
      label: "移动 A",
      kind: "move",
      prevOrderMap: { "": ["A", "B"] },
      prevNodeMeta: {},
      reverseFileOps: [],
      cleanupEmptyFolders: []
    });
    manager.push({
      kbId: "kb-2",
      label: "重命名 X",
      kind: "rename",
      prevOrderMap: { "": ["X"] },
      prevNodeMeta: {},
      reverseFileOps: [],
      cleanupEmptyFolders: []
    });
    manager.push({
      kbId: "kb-1",
      label: "排序 B",
      kind: "reorder",
      prevOrderMap: { "": ["B", "A"] },
      prevNodeMeta: {},
      reverseFileOps: [],
      cleanupEmptyFolders: []
    });
    manager.push({
      kbId: "kb-1",
      label: "排序 C",
      kind: "reorder",
      prevOrderMap: { "": ["C", "B", "A"] },
      prevNodeMeta: {},
      reverseFileOps: [],
      cleanupEmptyFolders: []
    });

    // Max capacity = 3 -> earliest entry ("移动 A") was evicted
    expect(manager.size()).toBe(3);
    expect(manager.peek("kb-1")?.label).toBe("排序 C");
    expect(manager.pop("kb-1")?.label).toBe("排序 C");
    expect(manager.pop("kb-1")?.label).toBe("排序 B");
    expect(manager.canUndo("kb-1")).toBe(false);
    expect(manager.canUndo("kb-2")).toBe(true);

    manager.clear("kb-2");
    expect(manager.size()).toBe(0);
  });
});
