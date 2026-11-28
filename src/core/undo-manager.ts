import type { FileOp, KBNodeMeta } from "../types";
import { cloneOrderMap } from "./order-reconciler";

export type UndoActionKind = "reorder" | "move" | "rename";

export interface UndoRecord {
  id: string;
  kbId: string;
  label: string;
  kind: UndoActionKind;
  timestamp: number;
  prevOrderMap: Record<string, string[]>;
  prevNodeMeta: Record<string, KBNodeMeta>;
  reverseFileOps: FileOp[];
  cleanupEmptyFolders: string[];
}

export type UndoRecordInput = Omit<UndoRecord, "id" | "timestamp">;

/**
 * Bounded per-session undo stack for reversible knowledge base tree mutations.
 */
export class KBUndoManager {
  private stack: UndoRecord[] = [];
  private seq = 0;

  constructor(private readonly maxEntries = 30) {}

  push(input: UndoRecordInput): UndoRecord {
    const record: UndoRecord = {
      ...input,
      id: `undo-${++this.seq}`,
      timestamp: Date.now(),
      prevOrderMap: cloneOrderMap(input.prevOrderMap),
      prevNodeMeta: { ...input.prevNodeMeta },
      reverseFileOps: [...input.reverseFileOps],
      cleanupEmptyFolders: [...input.cleanupEmptyFolders]
    };
    this.stack.push(record);
    if (this.stack.length > this.maxEntries) {
      this.stack.splice(0, this.stack.length - this.maxEntries);
    }
    return record;
  }

  peek(kbId?: string): UndoRecord | undefined {
    for (let i = this.stack.length - 1; i >= 0; i--) {
      const item = this.stack[i];
      if (item && (!kbId || item.kbId === kbId)) {
        return item;
      }
    }
    return undefined;
  }

  pop(kbId?: string): UndoRecord | undefined {
    for (let i = this.stack.length - 1; i >= 0; i--) {
      const item = this.stack[i];
      if (item && (!kbId || item.kbId === kbId)) {
        this.stack.splice(i, 1);
        return item;
      }
    }
    return undefined;
  }

  canUndo(kbId?: string): boolean {
    return this.peek(kbId) !== undefined;
  }

  size(kbId?: string): number {
    if (!kbId) return this.stack.length;
    return this.stack.filter((r) => r.kbId === kbId).length;
  }

  clear(kbId?: string): void {
    if (!kbId) {
      this.stack = [];
      return;
    }
    this.stack = this.stack.filter((r) => r.kbId !== kbId);
  }
}
