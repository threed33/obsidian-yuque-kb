import type { KBTreeNode } from "../types";

export interface FilteredTreeResult {
  nodes: KBTreeNode[];
  matchedKeys: Set<string>;
  expandedKeys: Set<string>;
}

/**
 * Filter a KB tree by query string, keeping matched nodes and their ancestor chain.
 */
export function filterKBTree(
  roots: readonly KBTreeNode[],
  query: string
): FilteredTreeResult {
  const trimmed = query.trim().toLowerCase();
  const matchedKeys = new Set<string>();
  const expandedKeys = new Set<string>();

  if (!trimmed) {
    return {
      nodes: [...roots],
      matchedKeys,
      expandedKeys
    };
  }

  function visit(node: KBTreeNode): KBTreeNode | null {
    const selfMatched = node.name.toLowerCase().includes(trimmed);
    const keptChildren: KBTreeNode[] = [];
    for (const child of node.children) {
      const filteredChild = visit(child);
      if (filteredChild) {
        keptChildren.push(filteredChild);
      }
    }

    if (selfMatched) {
      matchedKeys.add(node.key);
    }
    if (keptChildren.length > 0) {
      expandedKeys.add(node.key);
    }

    if (selfMatched || keptChildren.length > 0) {
      return {
        ...node,
        children: keptChildren
      };
    }
    return null;
  }

  const nodes: KBTreeNode[] = [];
  for (const root of roots) {
    const kept = visit(root);
    if (kept) {
      nodes.push(kept);
    }
  }

  return { nodes, matchedKeys, expandedKeys };
}
