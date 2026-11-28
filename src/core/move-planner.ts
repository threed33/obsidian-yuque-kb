import type { DropPosition, FileOp, KBNodeMeta, KBSnapshot, KBTreeNode, MoveActionPlan } from "../types";
import { basename, joinPath } from "./path-utils";
import { applyRenameToOrderMap, cloneOrderMap, remapKeyPrefix } from "./order-reconciler";

export interface PlanMoveOptions {
  autoDemoteEmptyParent?: boolean;
}

/**
 * Return true if candidateKey is the same as ancestorKey or nested inside it.
 */
export function isDescendantOrSelf(ancestorKey: string, candidateKey: string): boolean {
  if (ancestorKey === candidateKey) return true;
  return candidateKey.startsWith(`${ancestorKey}/`);
}

function getSiblingsOrder(snapshot: KBSnapshot, parentKey: string): string[] {
  if (parentKey === "") {
    return snapshot.roots.map((n) => n.name);
  }
  const parent = snapshot.nodeByKey.get(parentKey);
  if (!parent) return [];
  return parent.children.map((n) => n.name);
}

function invalidPlan(snapshot: KBSnapshot, reason: string): MoveActionPlan {
  return {
    valid: false,
    reason,
    fileOps: [],
    nextOrderMap: cloneOrderMap(snapshot.normalizedOrderMap),
    nextNodeMeta: { ...snapshot.manifest.nodeMeta },
    movedNodeNewKey: "",
    targetParentKey: ""
  };
}

/**
 * Plan a drag-and-drop move (before / inside / after) cleanly without executing disk I/O.
 */
export function planMoveNode(
  snapshot: KBSnapshot,
  sourceKey: string,
  targetKey: string,
  position: DropPosition,
  options: PlanMoveOptions = {}
): MoveActionPlan {
  const source = snapshot.nodeByKey.get(sourceKey);
  const target = snapshot.nodeByKey.get(targetKey);
  if (!source || !target) {
    return invalidPlan(snapshot, "Source or target node does not exist.");
  }

  if (sourceKey === targetKey) {
    return invalidPlan(snapshot, "Cannot drop a node onto itself.");
  }

  if (isDescendantOrSelf(sourceKey, targetKey)) {
    return invalidPlan(snapshot, "Cannot move a node into its own descendant.");
  }

  const sourceParentKey = source.parentKey ?? "";
  const targetParentKey = position === "inside" ? target.key : target.parentKey ?? "";

  if (sourceParentKey === targetParentKey && position === "inside") {
    return invalidPlan(snapshot, "Node is already inside the target parent.");
  }

  // Compute target destination folder path
  const kbRoot = snapshot.registration.rootPath;
  const targetParentFolderPath =
    targetParentKey === "" ? kbRoot : joinPath(kbRoot, targetParentKey);

  // Check sibling name collision when moving into a different parent
  if (sourceParentKey !== targetParentKey) {
    const destSiblings = getSiblingsOrder(snapshot, targetParentKey);
    const conflict = destSiblings.some(
      (sib) => sib.toLowerCase() === source.name.toLowerCase()
    );
    if (conflict) {
      return invalidPlan(snapshot, `目标位置已存在同名节点「${source.name}」`);
    }
  }

  const fileOps: FileOp[] = [];

  // Same-parent reordering: zero file operations!
  if (sourceParentKey === targetParentKey) {
    const nextOrderMap = cloneOrderMap(snapshot.normalizedOrderMap);
    const currentList = getSiblingsOrder(snapshot, targetParentKey).filter(
      (n) => n !== source.name
    );
    const targetIdx = currentList.indexOf(target.name);
    if (targetIdx === -1) {
      currentList.push(source.name);
    } else {
      const insertAt = position === "before" ? targetIdx : targetIdx + 1;
      currentList.splice(insertAt, 0, source.name);
    }
    nextOrderMap[targetParentKey] = currentList;

    return {
      valid: true,
      fileOps: [],
      nextOrderMap,
      nextNodeMeta: { ...snapshot.manifest.nodeMeta },
      movedNodeNewKey: source.key,
      targetParentKey
    };
  }

  // Step 1: If dropping `inside` a leaf document (folderPath === null), promote it to Inside-Folder first.
  if (position === "inside" && target.kind === "document" && !target.folderPath && target.filePath) {
    const promotedFolder = joinPath(kbRoot, target.key);
    const promotedFile = joinPath(promotedFolder, `${target.name}.md`);
    fileOps.push({ type: "createFolder", path: promotedFolder });
    fileOps.push({ type: "rename", from: target.filePath, to: promotedFile });
  }

  // Step 2: Move the source node (folder and/or file) into targetParentFolderPath
  if (source.folderPath && source.filePath) {
    const expectedInsidePath = joinPath(source.folderPath, `${source.name}.md`);
    if (source.filePath === expectedInsidePath) {
      // Standard Inside-Folder document: moving the folder moves both parent doc and children atomically
      fileOps.push({
        type: "rename",
        from: source.folderPath,
        to: joinPath(targetParentFolderPath, basename(source.folderPath))
      });
    } else {
      // Edge case where sibling file + folder were merged
      const destFolder = joinPath(targetParentFolderPath, basename(source.folderPath));
      fileOps.push({ type: "rename", from: source.folderPath, to: destFolder });
      fileOps.push({
        type: "rename",
        from: source.filePath,
        to: joinPath(targetParentFolderPath, basename(source.filePath))
      });
    }
  } else if (source.folderPath) {
    fileOps.push({
      type: "rename",
      from: source.folderPath,
      to: joinPath(targetParentFolderPath, basename(source.folderPath))
    });
  } else if (source.filePath) {
    fileOps.push({
      type: "rename",
      from: source.filePath,
      to: joinPath(targetParentFolderPath, basename(source.filePath))
    });
  }

  // Compute updated orderMap & nodeMeta
  const destListWithoutSource = getSiblingsOrder(snapshot, targetParentKey).filter(
    (n) => n !== source.name
  );
  let insertIndex = destListWithoutSource.length;
  if (position !== "inside") {
    const idx = destListWithoutSource.indexOf(target.name);
    if (idx !== -1) {
      insertIndex = position === "before" ? idx : idx + 1;
    }
  }

  const nextOrderMap = applyRenameToOrderMap(
    snapshot.normalizedOrderMap,
    sourceParentKey,
    source.name,
    targetParentKey,
    source.name,
    insertIndex
  );

  const movedNodeNewKey = targetParentKey ? `${targetParentKey}/${source.name}` : source.name;
  const nextNodeMeta: Record<string, KBNodeMeta> = remapKeyPrefix(
    snapshot.manifest.nodeMeta,
    source.key,
    movedNodeNewKey
  );

  // Check if source's old parent is an Inside-Folder doc whose last child was just moved out
  let demoteCandidateKey: string | undefined;
  if (options.autoDemoteEmptyParent !== false && sourceParentKey) {
    const oldParent = snapshot.nodeByKey.get(sourceParentKey);
    if (
      oldParent &&
      oldParent.kind === "document" &&
      oldParent.folderPath &&
      oldParent.children.length === 1
    ) {
      demoteCandidateKey = oldParent.key;
    }
  }

  return {
    valid: true,
    fileOps,
    nextOrderMap,
    nextNodeMeta,
    movedNodeNewKey,
    targetParentKey,
    demoteCandidateKey
  };
}

/**
 * Plan moving any nested node back to the root level of the KB (at the end).
 */
export function planMoveToRoot(
  snapshot: KBSnapshot,
  sourceKey: string,
  options: PlanMoveOptions = {}
): MoveActionPlan {
  const source = snapshot.nodeByKey.get(sourceKey);
  if (!source) {
    return invalidPlan(snapshot, "Source node does not exist.");
  }
  const sourceParentKey = source.parentKey ?? "";
  if (sourceParentKey === "") {
    // Already at root: move to the end of root list
    const nextOrderMap = cloneOrderMap(snapshot.normalizedOrderMap);
    const rootOrder = getSiblingsOrder(snapshot, "").filter((n) => n !== source.name);
    rootOrder.push(source.name);
    nextOrderMap[""] = rootOrder;
    return {
      valid: true,
      fileOps: [],
      nextOrderMap,
      nextNodeMeta: { ...snapshot.manifest.nodeMeta },
      movedNodeNewKey: source.key,
      targetParentKey: ""
    };
  }

  const rootSiblings = getSiblingsOrder(snapshot, "");
  if (rootSiblings.some((n) => n.toLowerCase() === source.name.toLowerCase())) {
    return invalidPlan(snapshot, `根目录已存在同名节点「${source.name}」`);
  }

  const kbRoot = snapshot.registration.rootPath;
  const fileOps: FileOp[] = [];
  if (source.folderPath && source.filePath) {
    const expectedInsidePath = joinPath(source.folderPath, `${source.name}.md`);
    if (source.filePath === expectedInsidePath) {
      fileOps.push({
        type: "rename",
        from: source.folderPath,
        to: joinPath(kbRoot, basename(source.folderPath))
      });
    } else {
      fileOps.push({
        type: "rename",
        from: source.folderPath,
        to: joinPath(kbRoot, basename(source.folderPath))
      });
      fileOps.push({
        type: "rename",
        from: source.filePath,
        to: joinPath(kbRoot, basename(source.filePath))
      });
    }
  } else if (source.folderPath) {
    fileOps.push({
      type: "rename",
      from: source.folderPath,
      to: joinPath(kbRoot, basename(source.folderPath))
    });
  } else if (source.filePath) {
    fileOps.push({
      type: "rename",
      from: source.filePath,
      to: joinPath(kbRoot, basename(source.filePath))
    });
  }

  const nextOrderMap = applyRenameToOrderMap(
    snapshot.normalizedOrderMap,
    sourceParentKey,
    source.name,
    "",
    source.name,
    rootSiblings.length
  );
  const nextNodeMeta = remapKeyPrefix(snapshot.manifest.nodeMeta, source.key, source.name);

  let demoteCandidateKey: string | undefined;
  if (options.autoDemoteEmptyParent !== false) {
    const oldParent = snapshot.nodeByKey.get(sourceParentKey);
    if (
      oldParent &&
      oldParent.kind === "document" &&
      oldParent.folderPath &&
      oldParent.children.length === 1
    ) {
      demoteCandidateKey = oldParent.key;
    }
  }

  return {
    valid: true,
    fileOps,
    nextOrderMap,
    nextNodeMeta,
    movedNodeNewKey: source.name,
    targetParentKey: "",
    demoteCandidateKey
  };
}

export interface MoveDestinationOption {
  /** null means KB root directory */
  key: string | null;
  label: string;
  kind: "root" | "document" | "group";
  depth: number;
}

/**
 * Plan moving a node one slot up or down among its siblings (zero file operations).
 */
export function planShiftNodeOrder(
  snapshot: KBSnapshot,
  nodeKey: string,
  direction: "up" | "down"
): MoveActionPlan {
  const node = snapshot.nodeByKey.get(nodeKey);
  if (!node) {
    return invalidPlan(snapshot, "节点不存在");
  }

  const parentKey = node.parentKey ?? "";
  const siblings = getSiblingsOrder(snapshot, parentKey);
  const idx = siblings.indexOf(node.name);
  if (idx === -1) {
    return invalidPlan(snapshot, "未找到同级排序信息");
  }

  const swapIdx = direction === "up" ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= siblings.length) {
    return invalidPlan(
      snapshot,
      direction === "up" ? "已在同级最顶部" : "已在同级最底部"
    );
  }

  const nextOrderMap = cloneOrderMap(snapshot.normalizedOrderMap);
  const updated = [...siblings];
  const currentName = updated[idx];
  const targetName = updated[swapIdx];
  if (!currentName || !targetName) {
    return invalidPlan(snapshot, "排序交换失败");
  }
  updated[idx] = targetName;
  updated[swapIdx] = currentName;
  nextOrderMap[parentKey] = updated;

  return {
    valid: true,
    fileOps: [],
    nextOrderMap,
    nextNodeMeta: { ...snapshot.manifest.nodeMeta },
    movedNodeNewKey: node.key,
    targetParentKey: parentKey
  };
}

/**
 * Return all valid move destinations (root + non-descendant nodes, excluding current direct parent).
 */
export function getValidMoveDestinations(
  snapshot: KBSnapshot,
  sourceKey: string
): MoveDestinationOption[] {
  const source = snapshot.nodeByKey.get(sourceKey);
  if (!source) return [];

  const options: MoveDestinationOption[] = [];
  if (source.parentKey !== null) {
    options.push({
      key: null,
      label: "/ (知识库根目录)",
      kind: "root",
      depth: 0
    });
  }

  function walk(nodes: readonly KBTreeNode[], trail: string[]) {
    for (const node of nodes) {
      if (isDescendantOrSelf(sourceKey, node.key)) {
        continue;
      }
      const nextTrail = [...trail, node.name];
      if (node.key !== source?.parentKey) {
        options.push({
          key: node.key,
          label: nextTrail.join(" / "),
          kind: node.kind,
          depth: node.depth
        });
      }
      if (node.children.length > 0) {
        walk(node.children, nextTrail);
      }
    }
  }

  walk(snapshot.roots, []);
  return options;
}
