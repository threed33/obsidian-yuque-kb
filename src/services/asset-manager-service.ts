import { App, TFile, TFolder, normalizePath } from "obsidian";
import { findOrphanAssets } from "../core/asset-auditor";
import { computeRelativeAssetPath, inferImageExtension } from "../core/image-localizer";
import { basename, getRelativePath, joinPath, normalizeSlashes } from "../core/path-utils";
import { KBRegistryService } from "./kb-registry";
import { KBStateStore } from "./kb-store";

export interface OrphanAssetEntry {
  relativePath: string;
  fullPath: string;
  name: string;
  size: number;
  isImage: boolean;
}

export interface OrphanScanResult {
  kbId: string;
  kbTitle: string;
  totalAssets: number;
  referencedCount: number;
  orphans: OrphanAssetEntry[];
}

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif", "ico"]);

function formatTimestampCompact(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${yyyy}${mm}${dd}${hh}${mi}${ss}`;
}

export class AssetManagerService {
  constructor(
    private readonly app: App,
    private readonly registry: KBRegistryService,
    private readonly store: KBStateStore
  ) {}

  async savePastedImageToKB(
    kbId: string,
    docFilePath: string,
    imageFile: File
  ): Promise<{ assetFullPath: string; markdownLink: string }> {
    const snapshot = this.store.getSnapshot(kbId);
    if (!snapshot) {
      throw new Error("未找到对应知识库");
    }

    const kbRoot = snapshot.registration.rootPath;
    const docRel = getRelativePath(kbRoot, normalizeSlashes(docFilePath));
    if (!docRel) {
      throw new Error("当前文档不在对应知识库目录内");
    }

    const assetsDir = joinPath(kbRoot, "assets");
    await this.registry.ensureFolder(assetsDir);

    const ext = inferImageExtension(imageFile.name || "image.png", imageFile.type);
    const rawStem = (imageFile.name || "").replace(/\.[^.]+$/, "");
    const safeStem = rawStem
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 28);
    const useStem = safeStem && !/^image$/i.test(safeStem) ? safeStem : "pasted";

    const stamp = formatTimestampCompact();
    const rand = Math.random().toString(16).slice(2, 6);
    let candidateName = `${useStem}-${stamp}-${rand}.${ext}`;
    let counter = 2;
    while (
      await this.app.vault.adapter.exists(normalizePath(joinPath(assetsDir, candidateName)))
    ) {
      candidateName = `${useStem}-${stamp}-${rand}-${counter}.${ext}`;
      counter++;
    }

    const assetRelPath = joinPath("assets", candidateName);
    const assetFullPath = normalizePath(joinPath(kbRoot, assetRelPath));
    const buffer = await imageFile.arrayBuffer();
    await this.app.vault.adapter.writeBinary(assetFullPath, buffer);

    const relLink = computeRelativeAssetPath(docRel, assetRelPath);
    return {
      assetFullPath,
      markdownLink: `![](${relLink})`
    };
  }

  async scanOrphanAssets(kbId: string): Promise<OrphanScanResult> {
    const snapshot = this.store.getSnapshot(kbId);
    if (!snapshot) {
      throw new Error("未找到对应知识库");
    }

    const kbRoot = snapshot.registration.rootPath;
    const assetsDirPath = normalizePath(joinPath(kbRoot, "assets"));
    const assetsFolder = this.app.vault.getAbstractFileByPath(assetsDirPath);

    const assetFileMap = new Map<string, TFile>();
    const assetRelPaths: string[] = [];

    if (assetsFolder instanceof TFolder) {
      const walkAssets = (folder: TFolder) => {
        for (const child of folder.children) {
          if (child instanceof TFolder) {
            if (!child.name.startsWith(".")) {
              walkAssets(child);
            }
          } else if (child instanceof TFile) {
            if (child.name.startsWith(".")) continue;
            const rel = getRelativePath(kbRoot, child.path);
            if (rel) {
              assetRelPaths.push(rel);
              assetFileMap.set(rel, child);
            }
          }
        }
      };
      walkAssets(assetsFolder);
    }

    if (assetRelPaths.length === 0) {
      return {
        kbId,
        kbTitle: snapshot.manifest.title,
        totalAssets: 0,
        referencedCount: 0,
        orphans: []
      };
    }

    const docs: Array<{ relativePath: string; content: string }> = [];
    for (const fullPath of snapshot.nodeByFilePath.keys()) {
      const abstract = this.app.vault.getAbstractFileByPath(normalizePath(fullPath));
      if (!(abstract instanceof TFile)) continue;
      const rel = getRelativePath(kbRoot, fullPath);
      if (!rel) continue;
      const content = await this.app.vault.read(abstract);
      docs.push({ relativePath: rel, content });
    }

    const audit = findOrphanAssets({
      kbRootPath: kbRoot,
      assetRelPaths,
      docs,
      manifestCover: snapshot.manifest.cover
    });

    const orphans: OrphanAssetEntry[] = [];
    for (const rel of audit.orphans) {
      const file = assetFileMap.get(rel);
      if (!file) continue;
      orphans.push({
        relativePath: rel,
        fullPath: file.path,
        name: basename(rel),
        size: file.stat.size,
        isImage: IMAGE_EXTS.has(file.extension.toLowerCase())
      });
    }

    return {
      kbId,
      kbTitle: snapshot.manifest.title,
      totalAssets: audit.totalAssets,
      referencedCount: audit.referencedCount,
      orphans
    };
  }

  async trashOrphanAssets(kbId: string, fullPaths: readonly string[]): Promise<number> {
    let trashed = 0;
    await this.store.runInternalMutation([kbId], async () => {
      for (const fullPath of fullPaths) {
        const abstract = this.app.vault.getAbstractFileByPath(normalizePath(fullPath));
        if (abstract instanceof TFile) {
          await this.app.fileManager.trashFile(abstract);
          trashed++;
        }
      }
    });
    return trashed;
  }
}
