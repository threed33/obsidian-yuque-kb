import type { KBSnapshot, KBTreeNode } from "../types";
import { normalizeSlashes } from "./path-utils";

export interface TocBlockConfig {
  view: "list" | "cards";
  depth: number;
  showGroups: boolean;
  target?: string;
  title?: string;
}

export interface ResolvedTocScope {
  scopeTitle: string;
  parentNodeKey: string | null;
  nodes: KBTreeNode[];
  isRootScope: boolean;
}

/**
 * Parse key-value configuration lines inside a `kb-toc` / `yuque-toc` code block.
 */
export function parseTocBlockConfig(source: string): TocBlockConfig {
  const config: TocBlockConfig = {
    view: "list",
    depth: 99,
    showGroups: true
  };

  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;

    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();
    const unquoted = val.replace(/^["'](.*)["']$/, "$1").trim();

    if (key === "view") {
      if (unquoted.toLowerCase() === "cards") {
        config.view = "cards";
      } else {
        config.view = "list";
      }
    } else if (key === "depth") {
      if (unquoted.toLowerCase() === "all") {
        config.depth = 99;
      } else {
        const parsed = Number.parseInt(unquoted, 10);
        if (Number.isFinite(parsed) && parsed >= 1) {
          config.depth = parsed;
        }
      }
    } else if (key === "showgroups" || key === "show-groups") {
      config.showGroups = unquoted.toLowerCase() !== "false";
    } else if (key === "target") {
      if (unquoted) {
        config.target = unquoted;
      }
    } else if (key === "title") {
      if (unquoted) {
        config.title = unquoted;
      }
    }
  }

  return config;
}

function flattenGroups(nodes: readonly KBTreeNode[]): KBTreeNode[] {
  const out: KBTreeNode[] = [];
  for (const node of nodes) {
    if (node.kind === "group") {
      out.push(...flattenGroups(node.children));
    } else {
      out.push({
        ...node,
        children: flattenGroups(node.children)
      });
    }
  }
  return out;
}

/**
 * Limit a tree to `maxDepth` visible levels (1 = direct children only).
 */
export function pruneNodesToDepth(
  nodes: readonly KBTreeNode[],
  maxDepth: number,
  currentDepth = 1
): KBTreeNode[] {
  if (currentDepth > maxDepth) return [];
  return nodes.map((node) => ({
    ...node,
    children:
      currentDepth < maxDepth
        ? pruneNodesToDepth(node.children, maxDepth, currentDepth + 1)
        : []
  }));
}

/**
 * Resolve which subtree a `kb-toc` block should render.
 */
export function resolveTocNodes(
  snapshot: KBSnapshot,
  sourceFilePath: string,
  config: TocBlockConfig
): ResolvedTocScope {
  let rawNodes: KBTreeNode[] = [];
  let parentNodeKey: string | null = null;
  let isRootScope = false;
  let defaultTitle = "子文档目录";

  if (config.target) {
    const cleanTarget = normalizeSlashes(config.target);
    if (cleanTarget === "" || cleanTarget.toLowerCase() === "root") {
      rawNodes = [...snapshot.roots];
      parentNodeKey = null;
      isRootScope = true;
      defaultTitle = snapshot.manifest.title;
    } else {
      const targetNode = snapshot.nodeByKey.get(cleanTarget);
      if (targetNode) {
        rawNodes = [...targetNode.children];
        parentNodeKey = targetNode.key;
        defaultTitle = targetNode.name;
      }
    }
  } else {
    const current = snapshot.nodeByFilePath.get(normalizeSlashes(sourceFilePath));
    if (current) {
      rawNodes = [...current.children];
      parentNodeKey = current.key;
      defaultTitle = `${current.name} · 子文档`;
    }
  }

  const groupHandled = config.showGroups ? rawNodes : flattenGroups(rawNodes);
  const pruned = pruneNodesToDepth(groupHandled, config.depth);

  return {
    scopeTitle: config.title || defaultTitle,
    parentNodeKey,
    nodes: pruned,
    isRootScope
  };
}
