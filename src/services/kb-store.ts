import { App, TAbstractFile, TFile, TFolder, normalizePath } from "obsidian";
import type { KBRegistration, KBSnapshot, KBTreeNode, VaultEntry } from "../types";
import { buildKBTree } from "../core/tree-builder";
import {
  basename,
  dirname,
  getRelativePath,
  normalizeSlashes,
  stripMdExt
} from "../core/path-utils";
import { applyRenameToOrderMap, remapKeyPrefix } from "../core/order-reconciler";
import { KBRegistryService } from "./kb-registry";

export type StoreListener = () => void;

export class KBStateStore {
  private snapshots = new Map<string, KBSnapshot>();
  private expandedByKB = new Map<string, Set<string>>();
  private listeners = new Set<StoreListener>();
  private activeFilePath: string | null = null;
  private suppressDepth = 0;
  private refreshTimers = new Map<string, number>();

  constructor(
    private readonly app: App,
    private readonly registry: KBRegistryService
  ) {}

  subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (err) {
        console.error("[yuque-kb] Listener error:", err);
      }
    }
  }

  getActiveKBId(): string | null {
    return this.registry.settings.activeKBId;
  }

  getActiveSnapshot(): KBSnapshot | null {
    const id = this.getActiveKBId();
    if (!id) return null;
    return this.snapshots.get(id) ?? null;
  }

  getSnapshot(kbId: string): KBSnapshot | undefined {
    return this.snapshots.get(kbId);
  }

  getAllSnapshots(): KBSnapshot[] {
    return this.registry.settings.knowledgeBases
      .map((reg) => this.snapshots.get(reg.id))
      .filter((s): s is KBSnapshot => Boolean(s));
  }

  getActiveFilePath(): string | null {
    return this.activeFilePath;
  }

  async setActiveKB(kbId: string | null): Promise<void> {
    this.registry.settings.activeKBId = kbId;
    await this.registry.saveSettings();
    this.emit();
  }

  setActiveFile(filePath: string | null): void {
    const normalized = filePath ? normalizeSlashes(filePath) : null;
    if (this.activeFilePath === normalized) return;
    this.activeFilePath = normalized;
    this.emit();
  }

  getExpandedSet(kbId: string): Set<string> {
    let set = this.expandedByKB.get(kbId);
    if (!set) {
      set = new Set<string>();
      this.expandedByKB.set(kbId, set);
    }
    return set;
  }

  isExpanded(kbId: string, nodeKey: string): boolean {
    return this.getExpandedSet(kbId).has(nodeKey);
  }

  setExpanded(kbId: string, nodeKey: string, expanded: boolean): void {
    const set = this.getExpandedSet(kbId);
    if (expanded) {
      set.add(nodeKey);
    } else {
      set.delete(nodeKey);
    }
    this.emit();
  }

  toggleExpanded(kbId: string, nodeKey: string): void {
    const set = this.getExpandedSet(kbId);
    if (set.has(nodeKey)) {
      set.delete(nodeKey);
    } else {
      set.add(nodeKey);
    }
    this.emit();
  }

  expandAncestors(kbId: string, nodeKey: string): void {
    const snapshot = this.snapshots.get(kbId);
    if (!snapshot) return;
    const set = this.getExpandedSet(kbId);
    let current = snapshot.nodeByKey.get(nodeKey);
    let changed = false;
    while (current?.parentKey) {
      if (!set.has(current.parentKey)) {
        set.add(current.parentKey);
        changed = true;
      }
      current = snapshot.nodeByKey.get(current.parentKey);
    }
    if (changed) {
      this.emit();
    }
  }

  expandAll(kbId: string): void {
    const snapshot = this.snapshots.get(kbId);
    if (!snapshot) return;
    const set = this.getExpandedSet(kbId);
    for (const node of snapshot.nodeByKey.values()) {
      if (node.children.length > 0 || node.kind === "group") {
        set.add(node.key);
      }
    }
    this.emit();
  }

  collapseAll(kbId: string): void {
    this.getExpandedSet(kbId).clear();
    this.emit();
  }

  hasAnyExpanded(kbId: string): boolean {
    return this.getExpandedSet(kbId).size > 0;
  }

  findKBByFilePath(filePath: string): { snapshot: KBSnapshot; node: KBTreeNode } | null {
    const norm = normalizeSlashes(filePath);
    for (const snapshot of this.getAllSnapshots()) {
      const node = snapshot.nodeByFilePath.get(norm);
      if (node) {
        return { snapshot, node };
      }
    }
    return null;
  }

  findKBContainingPath(path: string): KBRegistration | undefined {
    const norm = normalizeSlashes(path);
    return this.registry.settings.knowledgeBases.find(
      (kb) => getRelativePath(kb.rootPath, norm) !== null
    );
  }

  private collectVaultEntries(rootPath: string): VaultEntry[] {
    const rootAbstract = this.app.vault.getAbstractFileByPath(normalizePath(rootPath));
    if (!(rootAbstract instanceof TFolder)) {
      return [];
    }

    const ignored = new Set(
      [...this.registry.settings.ignoredFolders, this.app.vault.configDir].map((s) =>
        s.toLowerCase()
      )
    );
    const metaLower = this.registry.settings.metaFileName.toLowerCase();
    const entries: VaultEntry[] = [];

    const visitFolder = (folder: TFolder) => {
      for (const child of folder.children) {
        if (child instanceof TFolder) {
          if (child.name.startsWith(".") || ignored.has(child.name.toLowerCase())) {
            continue;
          }
          entries.push({
            path: normalizeSlashes(child.path),
            name: child.name,
            kind: "folder"
          });
          visitFolder(child);
        } else if (child instanceof TFile) {
          if (child.name.startsWith(".")) continue;
          if (child.name.toLowerCase() === metaLower) continue;
          if (child.extension.toLowerCase() !== "md") continue;
          entries.push({
            path: normalizeSlashes(child.path),
            name: child.name,
            kind: "file",
            extension: child.extension,
            mtime: child.stat.mtime
          });
        }
      }
    };

    visitFolder(rootAbstract);
    return entries;
  }

  async refreshKB(kbId: string): Promise<KBSnapshot | null> {
    const reg = this.registry.getRegistration(kbId);
    if (!reg) {
      this.snapshots.delete(kbId);
      this.emit();
      return null;
    }

    const manifest = await this.registry.readManifest(reg);
    const entries = this.collectVaultEntries(reg.rootPath);
    const snapshot = buildKBTree(reg, entries, manifest, {
      ignoredFolders: [...this.registry.settings.ignoredFolders, this.app.vault.configDir],
      metaFileName: this.registry.settings.metaFileName,
      newFilePosition: this.registry.settings.newFilePosition
    });
    this.snapshots.set(kbId, snapshot);
    this.emit();
    return snapshot;
  }

  async refreshAll(): Promise<void> {
    const validIds = new Set(this.registry.settings.knowledgeBases.map((kb) => kb.id));
    for (const existingId of Array.from(this.snapshots.keys())) {
      if (!validIds.has(existingId)) {
        this.snapshots.delete(existingId);
      }
    }

    for (const reg of this.registry.settings.knowledgeBases) {
      const manifest = await this.registry.readManifest(reg);
      const entries = this.collectVaultEntries(reg.rootPath);
      const snapshot = buildKBTree(reg, entries, manifest, {
        ignoredFolders: [...this.registry.settings.ignoredFolders, this.app.vault.configDir],
        metaFileName: this.registry.settings.metaFileName,
        newFilePosition: this.registry.settings.newFilePosition
      });
      this.snapshots.set(reg.id, snapshot);
    }

    if (
      this.registry.settings.activeKBId &&
      !validIds.has(this.registry.settings.activeKBId)
    ) {
      this.registry.settings.activeKBId =
        this.registry.settings.knowledgeBases[0]?.id ?? null;
      await this.registry.saveSettings();
    } else if (!this.registry.settings.activeKBId && this.registry.settings.knowledgeBases[0]) {
      this.registry.settings.activeKBId = this.registry.settings.knowledgeBases[0].id;
      await this.registry.saveSettings();
    }

    this.emit();
  }

  async runInternalMutation<T>(kbIds: string[], fn: () => Promise<T>): Promise<T> {
    this.suppressDepth++;
    try {
      const result = await fn();
      for (const id of kbIds) {
        await this.refreshKB(id);
      }
      return result;
    } finally {
      this.suppressDepth--;
    }
  }

  scheduleRefresh(kbId: string, delayMs = 120): void {
    const prevTimer = this.refreshTimers.get(kbId);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
    }
    const timer = window.setTimeout(() => {
      this.refreshTimers.delete(kbId);
      void this.refreshKB(kbId);
    }, delayMs);
    this.refreshTimers.set(kbId, timer);
  }

  clearTimers(): void {
    for (const timer of this.refreshTimers.values()) {
      window.clearTimeout(timer);
    }
    this.refreshTimers.clear();
  }

  handleVaultCreate(file: TAbstractFile): void {
    if (this.suppressDepth > 0) return;
    const kb = this.findKBContainingPath(file.path);
    if (!kb) return;
    this.scheduleRefresh(kb.id);
  }

  handleVaultDelete(file: TAbstractFile): void {
    if (this.suppressDepth > 0) return;
    const kb = this.findKBContainingPath(file.path);
    if (!kb) return;
    this.scheduleRefresh(kb.id);
  }

  handleVaultModify(file: TAbstractFile): void {
    if (this.suppressDepth > 0) return;
    if (basename(file.path).toLowerCase() === this.registry.settings.metaFileName.toLowerCase()) {
      const kb = this.findKBContainingPath(file.path);
      if (kb) {
        this.scheduleRefresh(kb.id);
      }
    }
  }

  async handleVaultRename(file: TAbstractFile, oldPath: string): Promise<void> {
    const normOld = normalizeSlashes(oldPath);
    const normNew = normalizeSlashes(file.path);

    const renamedRootId = await this.registry.handleRootFolderRenamed(normOld, normNew);
    if (renamedRootId) {
      await this.refreshKB(renamedRootId);
      return;
    }

    if (this.suppressDepth > 0) return;

    const oldKB = this.findKBContainingPath(normOld);
    const newKB = this.findKBContainingPath(normNew);

    if (oldKB && newKB && oldKB.id === newKB.id) {
      const oldRel = getRelativePath(oldKB.rootPath, normOld);
      const newRel = getRelativePath(newKB.rootPath, normNew);
      if (oldRel && newRel) {
        const oldName = file instanceof TFolder ? basename(oldRel) : stripMdExt(basename(oldRel));
        const newName = file instanceof TFolder ? basename(newRel) : stripMdExt(basename(newRel));
        const oldParent = dirname(oldRel);
        const newParent = dirname(newRel);

        const isSelfFileRename =
          !(file instanceof TFolder) &&
          oldParent !== "" &&
          basename(oldParent).toLowerCase() === oldName.toLowerCase();

        if (!isSelfFileRename) {
          await this.runInternalMutation([oldKB.id], async () => {
            await this.registry.updateKBManifest(oldKB.id, (prev) => ({
              ...prev,
              orderMap: applyRenameToOrderMap(
                prev.orderMap,
                oldParent,
                oldName,
                newParent,
                newName
              ),
              nodeMeta: remapKeyPrefix(
                prev.nodeMeta,
                oldParent ? `${oldParent}/${oldName}` : oldName,
                newParent ? `${newParent}/${newName}` : newName
              )
            }));
          });
          return;
        }
      }
      this.scheduleRefresh(oldKB.id);
      return;
    }

    if (oldKB) this.scheduleRefresh(oldKB.id);
    if (newKB) this.scheduleRefresh(newKB.id);
  }
}
