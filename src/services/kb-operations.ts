import { App, Notice, TFile, TFolder, normalizePath } from "obsidian";
import {
  basename,
  dirname,
  generateUniqueName,
  isInvalidFileName,
  joinPath
} from "../core/path-utils";
import {
  applyRenameToOrderMap,
  cloneOrderMap,
  remapKeyPrefix,
  removeFromOrderMap
} from "../core/order-reconciler";
import { planMoveNode, planMoveToRoot, planShiftNodeOrder } from "../core/move-planner";
import { filterTopLevelSelectedKeys } from "../core/batch-utils";
import { KBUndoManager } from "../core/undo-manager";
import type { DropPosition, FileOp, KBNodeMeta, KBSnapshot } from "../types";
import { KBRegistryService } from "./kb-registry";
import { KBStateStore } from "./kb-store";

export class KBTreeOperations {
  readonly undoManager = new KBUndoManager(30);

  constructor(
    private readonly app: App,
    private readonly registry: KBRegistryService,
    private readonly store: KBStateStore
  ) {}

  private async ensureFolder(folderPath: string): Promise<void> {
    await this.registry.ensureFolder(folderPath);
  }

  private getSiblingNames(snapshot: KBSnapshot, parentKey: string | null): string[] {
    if (!parentKey) {
      return snapshot.roots.map((n) => n.name);
    }
    return snapshot.nodeByKey.get(parentKey)?.children.map((n) => n.name) ?? [];
  }

  private validateNodeName(snapshot: KBSnapshot, parentKey: string | null, rawName: string, excludeName?: string): string {
    const trimmed = rawName.trim();
    if (isInvalidFileName(trimmed, this.registry.settings.metaFileName)) {
      throw new Error("名称不能为空且不能包含 \\ / : * ? \" < > | 或保留字 _kb");
    }
    const siblings = this.getSiblingNames(snapshot, parentKey).filter(
      (n) => !excludeName || n.toLowerCase() !== excludeName.toLowerCase()
    );
    if (siblings.some((n) => n.toLowerCase() === trimmed.toLowerCase())) {
      throw new Error(`同级目录下已存在「${trimmed}」`);
    }
    return trimmed;
  }

  async openDocument(filePath: string, newTab = false): Promise<void> {
    const abstract = this.app.vault.getAbstractFileByPath(normalizePath(filePath));
    if (abstract instanceof TFile) {
      const leaf = this.app.workspace.getLeaf(newTab ? "tab" : false);
      await leaf.openFile(abstract);
    }
  }

  async createDocument(
    kbId: string,
    parentKey: string | null,
    rawTitle?: string,
    openAfter = true
  ): Promise<string> {
    const snapshot = this.store.getSnapshot(kbId);
    if (!snapshot) throw new Error("未找到对应知识库");

    const siblings = this.getSiblingNames(snapshot, parentKey);
    const title = rawTitle?.trim()
      ? this.validateNodeName(snapshot, parentKey, rawTitle)
      : generateUniqueName("未命名文档", siblings);

    const kbRoot = snapshot.registration.rootPath;
    let targetFilePath = "";

    await this.store.runInternalMutation([kbId], async () => {
      if (parentKey) {
        const parentNode = snapshot.nodeByKey.get(parentKey);
        if (!parentNode) throw new Error("父节点不存在");

        const parentFolderPath = joinPath(kbRoot, parentNode.key);
        await this.ensureFolder(parentFolderPath);

        // Promote leaf document into Inside-Folder parent doc if needed
        if (parentNode.kind === "document" && !parentNode.folderPath && parentNode.filePath) {
          const parentFile = this.app.vault.getAbstractFileByPath(normalizePath(parentNode.filePath));
          if (parentFile instanceof TFile) {
            const promotedPath = normalizePath(joinPath(parentFolderPath, `${parentNode.name}.md`));
            await this.app.fileManager.renameFile(parentFile, promotedPath);
          }
        }

        targetFilePath = normalizePath(joinPath(parentFolderPath, `${title}.md`));
      } else {
        targetFilePath = normalizePath(joinPath(kbRoot, `${title}.md`));
      }

      await this.app.vault.create(targetFilePath, `# ${title}\n\n`);

      const parentMapKey = parentKey ?? "";
      await this.registry.updateKBManifest(kbId, (prev) => {
        const nextOrderMap = cloneOrderMap(prev.orderMap);
        const list = (nextOrderMap[parentMapKey] ?? [...siblings]).filter((n) => n !== title);
        if (this.registry.settings.newFilePosition === "start") {
          list.unshift(title);
        } else {
          list.push(title);
        }
        nextOrderMap[parentMapKey] = list;
        return {
          ...prev,
          orderMap: nextOrderMap
        };
      });
    });

    if (parentKey) {
      this.store.setExpanded(kbId, parentKey, true);
    }

    if (openAfter && targetFilePath) {
      await this.openDocument(targetFilePath);
    }
    return targetFilePath;
  }

  async createSiblingDocument(kbId: string, siblingKey: string, rawTitle?: string): Promise<string> {
    const snapshot = this.store.getSnapshot(kbId);
    if (!snapshot) throw new Error("未找到对应知识库");
    const sibling = snapshot.nodeByKey.get(siblingKey);
    return this.createDocument(kbId, sibling?.parentKey ?? null, rawTitle, true);
  }

  async createGroup(kbId: string, parentKey: string | null, rawName?: string): Promise<string> {
    const snapshot = this.store.getSnapshot(kbId);
    if (!snapshot) throw new Error("未找到对应知识库");

    const siblings = this.getSiblingNames(snapshot, parentKey);
    const name = rawName?.trim()
      ? this.validateNodeName(snapshot, parentKey, rawName)
      : generateUniqueName("新建分组", siblings);

    const kbRoot = snapshot.registration.rootPath;
    const newKey = parentKey ? `${parentKey}/${name}` : name;
    const folderPath = normalizePath(joinPath(kbRoot, newKey));

    await this.store.runInternalMutation([kbId], async () => {
      if (parentKey) {
        const parentNode = snapshot.nodeByKey.get(parentKey);
        if (parentNode && parentNode.kind === "document" && !parentNode.folderPath && parentNode.filePath) {
          const parentFolder = joinPath(kbRoot, parentNode.key);
          await this.ensureFolder(parentFolder);
          const parentFile = this.app.vault.getAbstractFileByPath(normalizePath(parentNode.filePath));
          if (parentFile instanceof TFile) {
            await this.app.fileManager.renameFile(
              parentFile,
              normalizePath(joinPath(parentFolder, `${parentNode.name}.md`))
            );
          }
        }
      }

      await this.ensureFolder(folderPath);

      const parentMapKey = parentKey ?? "";
      await this.registry.updateKBManifest(kbId, (prev) => {
        const nextOrderMap = cloneOrderMap(prev.orderMap);
        const list = (nextOrderMap[parentMapKey] ?? [...siblings]).filter((n) => n !== name);
        if (this.registry.settings.newFilePosition === "start") {
          list.unshift(name);
        } else {
          list.push(name);
        }
        nextOrderMap[parentMapKey] = list;
        return {
          ...prev,
          orderMap: nextOrderMap,
          nodeMeta: {
            ...prev.nodeMeta,
            [newKey]: { ...prev.nodeMeta[newKey], isGroup: true }
          }
        };
      });
    });

    if (parentKey) {
      this.store.setExpanded(kbId, parentKey, true);
    }
    this.store.setExpanded(kbId, newKey, true);
    return newKey;
  }

  async convertGroupToDocument(kbId: string, nodeKey: string): Promise<void> {
    const snapshot = this.store.getSnapshot(kbId);
    const node = snapshot?.nodeByKey.get(nodeKey);
    if (!snapshot || !node || node.kind !== "group" || !node.folderPath) return;

    const docPath = normalizePath(joinPath(node.folderPath, `${node.name}.md`));
    await this.store.runInternalMutation([kbId], async () => {
      if (!this.app.vault.getAbstractFileByPath(docPath)) {
        await this.app.vault.create(docPath, `# ${node.name}\n\n`);
      }
      await this.registry.updateKBManifest(kbId, (prev) => {
        const nextMeta: Record<string, KBNodeMeta> = { ...prev.nodeMeta };
        const current = nextMeta[node.key];
        if (current) {
          const { isGroup: _ignored, ...rest } = current;
          if (Object.keys(rest).length === 0) {
            delete nextMeta[node.key];
          } else {
            nextMeta[node.key] = rest;
          }
        }
        return { ...prev, nodeMeta: nextMeta };
      });
    });
    await this.openDocument(docPath);
  }

  async convertDocumentToGroup(kbId: string, nodeKey: string): Promise<void> {
    const snapshot = this.store.getSnapshot(kbId);
    const node = snapshot?.nodeByKey.get(nodeKey);
    if (!snapshot || !node || node.kind !== "document" || !node.filePath) return;
    if (!node.folderPath || node.children.length === 0) {
      new Notice("仅包含子文档的父文档可以转换为纯分组");
      return;
    }

    const file = this.app.vault.getAbstractFileByPath(normalizePath(node.filePath));
    await this.store.runInternalMutation([kbId], async () => {
      if (file) {
        await this.app.fileManager.trashFile(file);
      }
      await this.registry.updateKBManifest(kbId, (prev) => ({
        ...prev,
        nodeMeta: {
          ...prev.nodeMeta,
          [node.key]: { ...prev.nodeMeta[node.key], isGroup: true }
        }
      }));
    });
  }

  async updateNodeAppearance(
    kbId: string,
    nodeKey: string,
    appearance: { icon?: string; color?: string }
  ): Promise<void> {
    await this.store.runInternalMutation([kbId], async () => {
      await this.registry.updateKBManifest(kbId, (prev) => {
        const nextMeta: Record<string, KBNodeMeta> = { ...prev.nodeMeta };
        const existing: KBNodeMeta = { ...(nextMeta[nodeKey] ?? {}) };

        const cleanIcon = appearance.icon?.trim();
        if (cleanIcon) {
          existing.icon = cleanIcon;
        } else {
          delete existing.icon;
        }

        const cleanColor = appearance.color?.trim();
        if (cleanColor) {
          existing.color = cleanColor;
        } else {
          delete existing.color;
        }

        if (Object.keys(existing).length === 0) {
          delete nextMeta[nodeKey];
        } else {
          nextMeta[nodeKey] = existing;
        }

        return {
          ...prev,
          nodeMeta: nextMeta
        };
      });
    });
  }

  async renameNode(kbId: string, nodeKey: string, rawNewName: string): Promise<string> {
    const snapshot = this.store.getSnapshot(kbId);
    const node = snapshot?.nodeByKey.get(nodeKey);
    if (!snapshot || !node) throw new Error("节点不存在");

    const newName = this.validateNodeName(snapshot, node.parentKey, rawNewName, node.name);
    if (newName === node.name) return node.key;

    const parentKey = node.parentKey ?? "";
    const newKey = parentKey ? `${parentKey}/${newName}` : newName;
    const kbRoot = snapshot.registration.rootPath;
    const parentFolder = parentKey ? joinPath(kbRoot, parentKey) : kbRoot;
    const executedRenames: Array<{ from: string; to: string }> = [];

    await this.store.runInternalMutation([kbId], async () => {
      const doRename = async (item: TFile | TFolder, toRaw: string) => {
        const fromPath = item.path;
        const toPath = normalizePath(toRaw);
        await this.app.fileManager.renameFile(item, toPath);
        executedRenames.push({ from: fromPath, to: toPath });
      };

      if (node.folderPath && node.filePath) {
        const expectedInside = joinPath(node.folderPath, `${node.name}.md`);
        if (node.filePath === expectedInside) {
          // Rename inner file first, then rename folder!
          const innerFile = this.app.vault.getAbstractFileByPath(normalizePath(node.filePath));
          if (innerFile instanceof TFile) {
            await doRename(innerFile, joinPath(node.folderPath, `${newName}.md`));
          }
          const folder = this.app.vault.getAbstractFileByPath(normalizePath(node.folderPath));
          if (folder instanceof TFolder) {
            await doRename(folder, joinPath(parentFolder, newName));
          }
        } else {
          const file = this.app.vault.getAbstractFileByPath(normalizePath(node.filePath));
          if (file instanceof TFile) {
            await doRename(file, joinPath(parentFolder, `${newName}.md`));
          }
          const folder = this.app.vault.getAbstractFileByPath(normalizePath(node.folderPath));
          if (folder instanceof TFolder) {
            await doRename(folder, joinPath(parentFolder, newName));
          }
        }
      } else if (node.folderPath) {
        const folder = this.app.vault.getAbstractFileByPath(normalizePath(node.folderPath));
        if (folder instanceof TFolder) {
          await doRename(folder, joinPath(parentFolder, newName));
        }
      } else if (node.filePath) {
        const file = this.app.vault.getAbstractFileByPath(normalizePath(node.filePath));
        if (file instanceof TFile) {
          await doRename(file, joinPath(parentFolder, `${newName}.md`));
        }
      }

      await this.registry.updateKBManifest(kbId, (prev) => ({
        ...prev,
        orderMap: applyRenameToOrderMap(
          snapshot.normalizedOrderMap,
          parentKey,
          node.name,
          parentKey,
          newName
        ),
        nodeMeta: remapKeyPrefix(prev.nodeMeta, node.key, newKey)
      }));
    });

    this.undoManager.push({
      kbId,
      kind: "rename",
      label: `重命名「${node.name}」→「${newName}」`,
      prevOrderMap: snapshot.normalizedOrderMap,
      prevNodeMeta: snapshot.manifest.nodeMeta,
      reverseFileOps: executedRenames
        .slice()
        .reverse()
        .map((r) => ({ type: "rename" as const, from: r.to, to: r.from })),
      cleanupEmptyFolders: []
    });

    if (this.store.isExpanded(kbId, node.key)) {
      this.store.setExpanded(kbId, node.key, false);
      this.store.setExpanded(kbId, newKey, true);
    }

    return newKey;
  }

  private async tryDemoteEmptyParentFolder(
    kbRoot: string,
    parentKey: string
  ): Promise<{ demotedFrom: string; demotedTo: string; removedFolder: string } | null> {
    if (!this.registry.settings.autoDemoteEmptyParent || !parentKey) return null;
    const folderPath = normalizePath(joinPath(kbRoot, parentKey));
    const folder = this.app.vault.getAbstractFileByPath(folderPath);
    if (!(folder instanceof TFolder)) return null;

    const parentName = basename(parentKey);
    if (folder.children.length !== 1) return null;
    const onlyChild = folder.children[0];
    if (!(onlyChild instanceof TFile)) return null;
    if (onlyChild.extension.toLowerCase() !== "md") return null;
    if (onlyChild.basename.toLowerCase() !== parentName.toLowerCase()) return null;

    const grandParentRel = dirname(parentKey);
    const destFilePath = normalizePath(
      joinPath(kbRoot, grandParentRel, `${parentName}.md`)
    );
    if (this.app.vault.getAbstractFileByPath(destFilePath)) return null;

    const fromPath = onlyChild.path;
    await this.app.fileManager.renameFile(onlyChild, destFilePath);
    // Re-fetch folder after rename and remove if empty
    const refreshed = this.app.vault.getAbstractFileByPath(folderPath);
    if (refreshed instanceof TFolder && refreshed.children.length === 0) {
      await this.app.fileManager.trashFile(refreshed);
    }
    return {
      demotedFrom: fromPath,
      demotedTo: destFilePath,
      removedFolder: folderPath
    };
  }

  async moveNode(
    kbId: string,
    sourceKey: string,
    targetKey: string,
    position: DropPosition
  ): Promise<boolean> {
    const snapshot = this.store.getSnapshot(kbId);
    if (!snapshot) return false;

    const plan = planMoveNode(snapshot, sourceKey, targetKey, position, {
      autoDemoteEmptyParent: this.registry.settings.autoDemoteEmptyParent
    });
    if (!plan.valid) {
      if (plan.reason) new Notice(plan.reason);
      return false;
    }

    const sourceName = snapshot.nodeByKey.get(sourceKey)?.name ?? sourceKey;
    const label =
      plan.fileOps.length === 0 ? `调整「${sourceName}」排序` : `移动「${sourceName}」`;
    await this.executeMovePlan(kbId, snapshot, plan, label);
    if (position === "inside") {
      this.store.setExpanded(kbId, targetKey, true);
    }
    return true;
  }

  async moveNodeToRoot(kbId: string, sourceKey: string): Promise<boolean> {
    const snapshot = this.store.getSnapshot(kbId);
    if (!snapshot) return false;

    const plan = planMoveToRoot(snapshot, sourceKey, {
      autoDemoteEmptyParent: this.registry.settings.autoDemoteEmptyParent
    });
    if (!plan.valid) {
      if (plan.reason) new Notice(plan.reason);
      return false;
    }

    const sourceName = snapshot.nodeByKey.get(sourceKey)?.name ?? sourceKey;
    await this.executeMovePlan(kbId, snapshot, plan, `移回根目录「${sourceName}」`);
    return true;
  }

  async shiftNodeOrder(
    kbId: string,
    nodeKey: string,
    direction: "up" | "down"
  ): Promise<boolean> {
    const snapshot = this.store.getSnapshot(kbId);
    if (!snapshot) return false;

    const plan = planShiftNodeOrder(snapshot, nodeKey, direction);
    if (!plan.valid) {
      if (plan.reason) new Notice(plan.reason);
      return false;
    }

    const nodeName = snapshot.nodeByKey.get(nodeKey)?.name ?? nodeKey;
    const label = direction === "up" ? `上移「${nodeName}」` : `下移「${nodeName}」`;
    await this.executeMovePlan(kbId, snapshot, plan, label);
    return true;
  }

  private async executeMovePlan(
    kbId: string,
    snapshot: KBSnapshot,
    plan: ReturnType<typeof planMoveNode>,
    undoLabel = "移动节点"
  ): Promise<void> {
    const createdFolders: string[] = [];
    const executedRenames: Array<{ from: string; to: string }> = [];
    let demotedInfo: { demotedFrom: string; demotedTo: string; removedFolder: string } | null = null;

    await this.store.runInternalMutation([kbId], async () => {
      for (const op of plan.fileOps) {
        if (op.type === "createFolder") {
          const norm = normalizePath(op.path);
          if (!this.app.vault.getAbstractFileByPath(norm)) {
            createdFolders.push(norm);
          }
          await this.ensureFolder(op.path);
        } else {
          const item = this.app.vault.getAbstractFileByPath(normalizePath(op.from));
          if (item) {
            const fromPath = item.path;
            const toPath = normalizePath(op.to);
            await this.app.fileManager.renameFile(item, toPath);
            executedRenames.push({ from: fromPath, to: toPath });
          }
        }
      }

      if (plan.demoteCandidateKey) {
        demotedInfo = await this.tryDemoteEmptyParentFolder(
          snapshot.registration.rootPath,
          plan.demoteCandidateKey
        );
      }

      await this.registry.updateKBManifest(kbId, (prev) => ({
        ...prev,
        orderMap: plan.nextOrderMap,
        nodeMeta: plan.nextNodeMeta
      }));
    });

    const reverseFileOps: FileOp[] = [];
    if (demotedInfo) {
      const d: { demotedFrom: string; demotedTo: string; removedFolder: string } = demotedInfo;
      reverseFileOps.push({ type: "createFolder", path: d.removedFolder });
      reverseFileOps.push({ type: "rename", from: d.demotedTo, to: d.demotedFrom });
    }
    for (let i = executedRenames.length - 1; i >= 0; i--) {
      const r = executedRenames[i];
      if (r) {
        reverseFileOps.push({ type: "rename", from: r.to, to: r.from });
      }
    }

    this.undoManager.push({
      kbId,
      kind: plan.fileOps.length === 0 ? "reorder" : "move",
      label: undoLabel,
      prevOrderMap: snapshot.normalizedOrderMap,
      prevNodeMeta: snapshot.manifest.nodeMeta,
      reverseFileOps,
      cleanupEmptyFolders: createdFolders.reverse()
    });
  }

  async undoLastAction(kbId?: string): Promise<boolean> {
    const record = this.undoManager.pop(kbId);
    if (!record) {
      new Notice("当前没有可撤销的目录树操作");
      return false;
    }

    await this.store.runInternalMutation([record.kbId], async () => {
      for (const op of record.reverseFileOps) {
        if (op.type === "createFolder") {
          await this.ensureFolder(op.path);
        } else {
          const item = this.app.vault.getAbstractFileByPath(normalizePath(op.from));
          if (item) {
            await this.app.fileManager.renameFile(item, normalizePath(op.to));
          }
        }
      }

      for (const folderPath of record.cleanupEmptyFolders) {
        const folder = this.app.vault.getAbstractFileByPath(normalizePath(folderPath));
        if (folder instanceof TFolder && folder.children.length === 0) {
          await this.app.fileManager.trashFile(folder);
        }
      }

      await this.registry.updateKBManifest(record.kbId, (prev) => ({
        ...prev,
        orderMap: record.prevOrderMap,
        nodeMeta: record.prevNodeMeta
      }));
    });

    new Notice(`已撤销：${record.label}`);
    return true;
  }

  async batchMoveToRoot(kbId: string, selectedKeys: Iterable<string>): Promise<number> {
    const keys = filterTopLevelSelectedKeys(selectedKeys);
    let moved = 0;
    for (const key of keys) {
      const snap = this.store.getSnapshot(kbId);
      const node = snap?.nodeByKey.get(key);
      if (!node || node.parentKey === null) continue;
      if (await this.moveNodeToRoot(kbId, key)) {
        moved++;
      }
    }
    if (moved > 0) {
      new Notice(`已将 ${moved} 项移至知识库根目录`);
    }
    return moved;
  }

  async batchMoveToAnotherKB(
    sourceKbId: string,
    selectedKeys: Iterable<string>,
    targetKbId: string
  ): Promise<number> {
    const keys = filterTopLevelSelectedKeys(selectedKeys);
    let moved = 0;
    for (const key of keys) {
      if (await this.moveNodeToAnotherKB(sourceKbId, key, targetKbId)) {
        moved++;
      }
    }
    return moved;
  }

  async batchDeleteNodes(kbId: string, selectedKeys: Iterable<string>): Promise<number> {
    const keys = filterTopLevelSelectedKeys(selectedKeys);
    let deleted = 0;
    for (const key of keys) {
      const snap = this.store.getSnapshot(kbId);
      if (snap?.nodeByKey.has(key)) {
        await this.deleteNode(kbId, key);
        deleted++;
      }
    }
    if (deleted > 0) {
      new Notice(`已将 ${deleted} 项移至回收站`);
    }
    return deleted;
  }

  async moveNodeToAnotherKB(
    sourceKbId: string,
    sourceKey: string,
    targetKbId: string
  ): Promise<boolean> {
    if (sourceKbId === targetKbId) return false;
    const sourceSnap = this.store.getSnapshot(sourceKbId);
    const targetSnap = this.store.getSnapshot(targetKbId);
    const sourceNode = sourceSnap?.nodeByKey.get(sourceKey);
    if (!sourceSnap || !targetSnap || !sourceNode) return false;

    const destSiblings = targetSnap.roots.map((n) => n.name);
    if (destSiblings.some((n) => n.toLowerCase() === sourceNode.name.toLowerCase())) {
      new Notice(`目标知识库根目录已存在同名节点「${sourceNode.name}」`);
      return false;
    }

    const targetRoot = targetSnap.registration.rootPath;

    await this.store.runInternalMutation([sourceKbId, targetKbId], async () => {
      if (sourceNode.folderPath && sourceNode.filePath) {
        const expectedInside = joinPath(sourceNode.folderPath, `${sourceNode.name}.md`);
        if (sourceNode.filePath === expectedInside) {
          const folder = this.app.vault.getAbstractFileByPath(normalizePath(sourceNode.folderPath));
          if (folder) {
            await this.app.fileManager.renameFile(
              folder,
              normalizePath(joinPath(targetRoot, basename(sourceNode.folderPath)))
            );
          }
        } else {
          const folder = this.app.vault.getAbstractFileByPath(normalizePath(sourceNode.folderPath));
          const file = this.app.vault.getAbstractFileByPath(normalizePath(sourceNode.filePath));
          if (folder) {
            await this.app.fileManager.renameFile(
              folder,
              normalizePath(joinPath(targetRoot, basename(sourceNode.folderPath)))
            );
          }
          if (file) {
            await this.app.fileManager.renameFile(
              file,
              normalizePath(joinPath(targetRoot, basename(sourceNode.filePath)))
            );
          }
        }
      } else if (sourceNode.folderPath) {
        const folder = this.app.vault.getAbstractFileByPath(normalizePath(sourceNode.folderPath));
        if (folder) {
          await this.app.fileManager.renameFile(
            folder,
            normalizePath(joinPath(targetRoot, basename(sourceNode.folderPath)))
          );
        }
      } else if (sourceNode.filePath) {
        const file = this.app.vault.getAbstractFileByPath(normalizePath(sourceNode.filePath));
        if (file) {
          await this.app.fileManager.renameFile(
            file,
            normalizePath(joinPath(targetRoot, basename(sourceNode.filePath)))
          );
        }
      }

      if (sourceNode.parentKey) {
        const oldParent = sourceSnap.nodeByKey.get(sourceNode.parentKey);
        if (
          oldParent &&
          oldParent.kind === "document" &&
          oldParent.folderPath &&
          oldParent.children.length === 1
        ) {
          await this.tryDemoteEmptyParentFolder(
            sourceSnap.registration.rootPath,
            oldParent.key
          );
        }
      }

      await this.registry.updateKBManifest(sourceKbId, (prev) => ({
        ...prev,
        orderMap: removeFromOrderMap(
          sourceSnap.normalizedOrderMap,
          sourceNode.parentKey ?? "",
          sourceNode.name
        ),
        nodeMeta: removeMetaPrefix(prev.nodeMeta, sourceNode.key)
      }));

      await this.registry.updateKBManifest(targetKbId, (prev) => {
        const nextOrder = cloneOrderMap(targetSnap.normalizedOrderMap);
        const list = [...(nextOrder[""] ?? []), sourceNode.name];
        nextOrder[""] = list;
        return {
          ...prev,
          orderMap: nextOrder
        };
      });
    });

    new Notice(`已移动到「${targetSnap.manifest.title}」`);
    return true;
  }

  async deleteNode(kbId: string, nodeKey: string): Promise<void> {
    const snapshot = this.store.getSnapshot(kbId);
    const node = snapshot?.nodeByKey.get(nodeKey);
    if (!snapshot || !node) return;

    await this.store.runInternalMutation([kbId], async () => {
      if (node.folderPath) {
        const folder = this.app.vault.getAbstractFileByPath(normalizePath(node.folderPath));
        if (folder) {
          await this.app.fileManager.trashFile(folder);
        }
        // In case of merged sibling file outside folderPath
        if (node.filePath && !node.filePath.startsWith(`${node.folderPath}/`)) {
          const file = this.app.vault.getAbstractFileByPath(normalizePath(node.filePath));
          if (file) {
            await this.app.fileManager.trashFile(file);
          }
        }
      } else if (node.filePath) {
        const file = this.app.vault.getAbstractFileByPath(normalizePath(node.filePath));
        if (file) {
          await this.app.fileManager.trashFile(file);
        }
      }

      if (node.parentKey) {
        const oldParent = snapshot.nodeByKey.get(node.parentKey);
        if (
          oldParent &&
          oldParent.kind === "document" &&
          oldParent.folderPath &&
          oldParent.children.length === 1
        ) {
          await this.tryDemoteEmptyParentFolder(snapshot.registration.rootPath, oldParent.key);
        }
      }

      await this.registry.updateKBManifest(kbId, (prev) => ({
        ...prev,
        orderMap: removeFromOrderMap(
          snapshot.normalizedOrderMap,
          node.parentKey ?? "",
          node.name
        ),
        nodeMeta: removeMetaPrefix(prev.nodeMeta, node.key)
      }));
    });
  }
}

function removeMetaPrefix(
  meta: Record<string, KBNodeMeta>,
  nodeKey: string
): Record<string, KBNodeMeta> {
  const next: Record<string, KBNodeMeta> = {};
  const prefix = `${nodeKey}/`;
  for (const [k, v] of Object.entries(meta)) {
    if (k === nodeKey || k.startsWith(prefix)) continue;
    next[k] = v;
  }
  return next;
}
