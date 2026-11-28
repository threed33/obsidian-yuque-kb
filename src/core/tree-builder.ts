import type {
  KBManifest,
  KBSnapshot,
  KBRegistration,
  KBTreeNode,
  KBTotals,
  NewFilePosition,
  VaultEntry
} from "../types";
import {
  basename,
  dirname,
  getRelativePath,
  joinPath,
  normalizeSlashes,
  stripMdExt
} from "./path-utils";
import { reconcileSiblingOrder } from "./order-reconciler";

export interface BuildTreeOptions {
  ignoredFolders?: readonly string[];
  metaFileName?: string;
  newFilePosition?: NewFilePosition;
}

interface RawChildBucket {
  folders: Map<string, VaultEntry>;
  mdFiles: Map<string, VaultEntry>;
}

function isMarkdownEntry(entry: VaultEntry): boolean {
  if (entry.kind !== "file") return false;
  if (entry.extension) {
    return entry.extension.toLowerCase() === "md";
  }
  return entry.name.toLowerCase().endsWith(".md");
}

function shouldSkipRelativePath(
  relPath: string,
  ignoredSet: Set<string>,
  metaFileLower: string
): boolean {
  if (!relPath) return true;
  const segments = relPath.split("/");
  const lastIdx = segments.length - 1;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg) return true;
    if (seg.startsWith(".")) return true;
    if (i === lastIdx && seg.toLowerCase() === metaFileLower) return true;
    if (ignoredSet.has(seg.toLowerCase())) return true;
  }
  return false;
}

/**
 * Pure domain function that converts flat Vault entries + KBManifest into a structured
 * Yuque-style logical tree using the Inside-Folder (doc-as-folder) convention.
 */
export function buildKBTree(
  registration: KBRegistration,
  entries: readonly VaultEntry[],
  manifest: KBManifest,
  options: BuildTreeOptions = {}
): KBSnapshot {
  const normRoot = normalizeSlashes(registration.rootPath);
  const ignoredSet = new Set(
    (options.ignoredFolders ?? ["assets", "attachments", "_assets", ".obsidian", ".trash"]).map((s) =>
      s.toLowerCase()
    )
  );
  const metaFileLower = (options.metaFileName ?? "_kb.json").toLowerCase();
  const newFilePosition = options.newFilePosition ?? "end";

  const buckets = new Map<string, RawChildBucket>();
  const ensureBucket = (dirKey: string): RawChildBucket => {
    let bucket = buckets.get(dirKey);
    if (!bucket) {
      bucket = { folders: new Map(), mdFiles: new Map() };
      buckets.set(dirKey, bucket);
    }
    return bucket;
  };
  ensureBucket("");

  for (const entry of entries) {
    const normPath = normalizeSlashes(entry.path);
    const rel = getRelativePath(normRoot, normPath);
    if (rel === null || rel === "") continue;
    if (shouldSkipRelativePath(rel, ignoredSet, metaFileLower)) continue;

    const parentRel = dirname(rel);
    const bucket = ensureBucket(parentRel);

    if (entry.kind === "folder") {
      bucket.folders.set(basename(rel), { ...entry, path: normPath });
      ensureBucket(rel);
    } else if (isMarkdownEntry(entry)) {
      bucket.mdFiles.set(basename(rel), { ...entry, path: normPath });
    }
  }

  const nodeByKey = new Map<string, KBTreeNode>();
  const nodeByFilePath = new Map<string, KBTreeNode>();
  const normalizedOrderMap: Record<string, string[]> = {};
  const stats: KBTotals = {
    docCount: 0,
    groupCount: 0,
    latestMtime: 0
  };

  function buildChildren(parentKey: string, depth: number): KBTreeNode[] {
    const bucket = buckets.get(parentKey);
    if (!bucket) return [];

    // If parentKey is a non-root folder whose own Inside-Folder markdown file exists (e.g. Foo/Foo.md),
    // that markdown file represents the parent node itself and must NOT be listed as a child.
    const parentFolderName = parentKey ? basename(parentKey) : "";
    let selfFileKeyInBucket: string | null = null;
    if (parentKey !== "") {
      for (const fileName of bucket.mdFiles.keys()) {
        if (stripMdExt(fileName).toLowerCase() === parentFolderName.toLowerCase()) {
          selfFileKeyInBucket = fileName;
          break;
        }
      }
    }

    const candidateByName = new Map<
      string,
      {
        name: string;
        folderEntry?: VaultEntry;
        fileEntry?: VaultEntry;
      }
    >();

    for (const [folderName, folderEntry] of bucket.folders.entries()) {
      candidateByName.set(folderName, { name: folderName, folderEntry });
    }

    for (const [fileName, fileEntry] of bucket.mdFiles.entries()) {
      if (fileName === selfFileKeyInBucket) continue;
      const docName = stripMdExt(fileName);
      const existingFolderCandidate = candidateByName.get(docName);

      if (existingFolderCandidate?.folderEntry) {
        // Check whether the subfolder already has an Inside-Folder doc (Folder/Folder.md).
        const subBucket = buckets.get(joinPath(parentKey, docName));
        const hasInsideDoc = subBucket
          ? Array.from(subBucket.mdFiles.keys()).some(
              (subFile) => stripMdExt(subFile).toLowerCase() === docName.toLowerCase()
            )
          : false;

        if (!hasInsideDoc) {
          // Edge case: merge sibling Foo.md + Foo/ into one document node rather than duplicating keys.
          existingFolderCandidate.fileEntry = fileEntry;
        } else {
          // Inside-Folder doc takes precedence for node `docName`; preserve sibling under `fileName`.
          candidateByName.set(fileName, { name: fileName, fileEntry });
        }
      } else {
        candidateByName.set(docName, { name: docName, fileEntry });
      }
    }

    const actualNames = Array.from(candidateByName.keys());
    const orderedNames = reconcileSiblingOrder(
      manifest.orderMap[parentKey],
      actualNames,
      newFilePosition
    );
    if (orderedNames.length > 0 || parentKey === "") {
      normalizedOrderMap[parentKey] = orderedNames;
    }

    const result: KBTreeNode[] = [];

    for (const name of orderedNames) {
      const candidate = candidateByName.get(name);
      if (!candidate) continue;

      const nodeKey = parentKey ? `${parentKey}/${name}` : name;
      let resolvedFile: VaultEntry | undefined = candidate.fileEntry;
      const folderEntry = candidate.folderEntry;

      if (folderEntry) {
        const subBucket = buckets.get(nodeKey);
        if (subBucket) {
          for (const [subFileName, subFileEntry] of subBucket.mdFiles.entries()) {
            if (stripMdExt(subFileName).toLowerCase() === name.toLowerCase()) {
              resolvedFile = subFileEntry;
              break;
            }
          }
        }
      }

      const kind = resolvedFile ? "document" : "group";
      const filePath = resolvedFile ? resolvedFile.path : null;
      const folderPath = folderEntry ? folderEntry.path : null;
      const children = folderEntry ? buildChildren(nodeKey, depth + 1) : [];
      const icon = manifest.nodeMeta[nodeKey]?.icon;
      const color = manifest.nodeMeta[nodeKey]?.color;
      const mtime = resolvedFile?.mtime;

      if (kind === "document") {
        stats.docCount++;
        if (mtime && mtime > stats.latestMtime) {
          stats.latestMtime = mtime;
        }
      } else {
        stats.groupCount++;
      }

      const node: KBTreeNode = {
        key: nodeKey,
        name,
        kind,
        filePath,
        folderPath,
        parentKey: parentKey || null,
        depth,
        icon,
        color,
        children,
        mtime
      };

      nodeByKey.set(node.key, node);
      if (node.filePath) {
        nodeByFilePath.set(node.filePath, node);
      }
      result.push(node);
    }

    return result;
  }

  const roots = buildChildren("", 0);

  return {
    registration: { ...registration, rootPath: normRoot },
    manifest,
    roots,
    nodeByKey,
    nodeByFilePath,
    stats,
    normalizedOrderMap
  };
}
