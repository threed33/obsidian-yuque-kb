import type { KBTreeNode } from "../types";

/**
 * Flatten readable documents (skipping pure group nodes) in DFS logical tree order.
 */
export function flattenReadableDocs(roots: readonly KBTreeNode[]): KBTreeNode[] {
  const result: KBTreeNode[] = [];
  function walk(nodes: readonly KBTreeNode[]) {
    for (const node of nodes) {
      if (node.kind === "document" && node.filePath) {
        result.push(node);
      }
      if (node.children.length > 0) {
        walk(node.children);
      }
    }
  }
  walk(roots);
  return result;
}

/**
 * Return ancestor chain from top-level node down to the given node key.
 */
export function getBreadcrumbs(
  nodeByKey: ReadonlyMap<string, KBTreeNode>,
  key: string
): KBTreeNode[] {
  const chain: KBTreeNode[] = [];
  let cursor: KBTreeNode | undefined = nodeByKey.get(key);
  while (cursor) {
    chain.unshift(cursor);
    cursor = cursor.parentKey ? nodeByKey.get(cursor.parentKey) : undefined;
  }
  return chain;
}

/**
 * Return previous and next readable documents around `filePath` in DFS order.
 */
export function getAdjacentDocs(
  roots: readonly KBTreeNode[],
  filePath: string
): { prev: KBTreeNode | null; next: KBTreeNode | null } {
  const docs = flattenReadableDocs(roots);
  const idx = docs.findIndex((n) => n.filePath === filePath);
  if (idx === -1) {
    return { prev: null, next: null };
  }
  return {
    prev: idx > 0 ? docs[idx - 1] ?? null : null,
    next: idx < docs.length - 1 ? docs[idx + 1] ?? null : null
  };
}

/**
 * Return up to `limit` most recently modified readable documents.
 */
export function getRecentDocs(roots: readonly KBTreeNode[], limit = 5): KBTreeNode[] {
  const docs = flattenReadableDocs(roots);
  return docs
    .filter((d) => typeof d.mtime === "number" && d.mtime > 0)
    .sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0))
    .slice(0, Math.max(0, limit));
}
