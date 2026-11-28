import type { NewFilePosition } from "../types";

/**
 * Reconcile persisted sibling order against the actual existing node names on disk.
 * - Preserves existing saved order for items that still exist.
 * - Drops deleted items automatically.
 * - Appends (or prepends) newly discovered items sorted naturally.
 */
export function reconcileSiblingOrder(
  savedOrder: readonly string[] | undefined,
  actualNames: readonly string[],
  newFilePosition: NewFilePosition = "end"
): string[] {
  const actualSet = new Set(actualNames);
  const seen = new Set<string>();
  const kept: string[] = [];

  if (savedOrder) {
    for (const name of savedOrder) {
      if (actualSet.has(name) && !seen.has(name)) {
        kept.push(name);
        seen.add(name);
      }
    }
  }

  const additions = actualNames
    .filter((name) => !seen.has(name))
    .sort((a, b) => a.localeCompare(b, "zh-Hans-CN", { numeric: true, sensitivity: "base" }));

  return newFilePosition === "start" ? [...additions, ...kept] : [...kept, ...additions];
}

/**
 * Deep-clone an orderMap record cleanly.
 */
export function cloneOrderMap(orderMap: Record<string, string[]>): Record<string, string[]> {
  const copy: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(orderMap)) {
    copy[k] = [...v];
  }
  return copy;
}

/**
 * Remap a record whose keys are relative node/folder keys when a subtree moves or renames.
 */
export function remapKeyPrefix<T>(
  record: Record<string, T>,
  oldKey: string,
  newKey: string
): Record<string, T> {
  if (oldKey === newKey) {
    return { ...record };
  }

  const next: Record<string, T> = {};
  const oldPrefix = oldKey ? `${oldKey}/` : "";

  for (const [key, value] of Object.entries(record)) {
    if (oldKey && key === oldKey) {
      next[newKey] = value;
    } else if (oldPrefix && key.startsWith(oldPrefix)) {
      const suffix = key.slice(oldPrefix.length);
      next[newKey ? `${newKey}/${suffix}` : suffix] = value;
    } else {
      next[key] = value;
    }
  }
  return next;
}

/**
 * Update orderMap in place (on a cloned copy) when a sibling is renamed or moved across parents.
 */
export function applyRenameToOrderMap(
  orderMap: Record<string, string[]>,
  oldParentKey: string,
  oldName: string,
  newParentKey: string,
  newName: string,
  insertIndex?: number
): Record<string, string[]> {
  const oldNodeKey = oldParentKey ? `${oldParentKey}/${oldName}` : oldName;
  const newNodeKey = newParentKey ? `${newParentKey}/${newName}` : newName;

  let next = cloneOrderMap(orderMap);

  if (oldParentKey === newParentKey) {
    const siblings = next[oldParentKey] ? [...next[oldParentKey]] : [];
    const idx = siblings.indexOf(oldName);
    if (idx !== -1) {
      siblings.splice(idx, 1, newName);
    } else if (!siblings.includes(newName)) {
      siblings.push(newName);
    }
    next[oldParentKey] = siblings;
  } else {
    const oldSiblings = (next[oldParentKey] ?? []).filter((item) => item !== oldName);
    if (oldSiblings.length > 0 || oldParentKey === "") {
      next[oldParentKey] = oldSiblings;
    } else {
      delete next[oldParentKey];
    }

    const targetSiblings = (next[newParentKey] ?? []).filter((item) => item !== newName);
    if (typeof insertIndex === "number" && insertIndex >= 0 && insertIndex <= targetSiblings.length) {
      targetSiblings.splice(insertIndex, 0, newName);
    } else {
      targetSiblings.push(newName);
    }
    next[newParentKey] = targetSiblings;
  }

  if (oldNodeKey !== newNodeKey) {
    next = remapKeyPrefix(next, oldNodeKey, newNodeKey);
  }

  return next;
}

/**
 * Remove a node and its subtree keys from orderMap.
 */
export function removeFromOrderMap(
  orderMap: Record<string, string[]>,
  parentKey: string,
  name: string
): Record<string, string[]> {
  const nodeKey = parentKey ? `${parentKey}/${name}` : name;
  const next: Record<string, string[]> = {};
  const prefix = `${nodeKey}/`;

  for (const [key, list] of Object.entries(orderMap)) {
    if (key === nodeKey || key.startsWith(prefix)) {
      continue;
    }
    if (key === parentKey) {
      const filtered = list.filter((item) => item !== name);
      if (filtered.length > 0 || key === "") {
        next[key] = filtered;
      }
    } else {
      next[key] = [...list];
    }
  }
  return next;
}
