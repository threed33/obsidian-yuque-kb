import { App, htmlToMarkdown, normalizePath, parseYaml } from "obsidian";
import { joinPath, normalizeSlashes } from "../core/path-utils";
import { decompressGzip, extractTarEntries, isGzipBuffer } from "../core/tar-reader";
import { parseLakebookArchive, type LakebookImportPlan } from "../core/lakebook-parser";
import { KBRegistryService } from "./kb-registry";
import { KBStateStore } from "./kb-store";
import {
  ImageLocalizerService,
  type LocalizeProgress,
  type LocalizeResult
} from "./image-localizer-service";

export interface ExecuteLakebookOptions {
  parentFolderPath: string;
  title: string;
  description?: string;
  icon?: string;
  cover?: string;
  downloadImages?: boolean;
  onImageProgress?: (progress: LocalizeProgress) => void;
}

function deriveTitleFromFileName(fileName?: string): string | undefined {
  if (!fileName) return undefined;
  const cleaned = fileName
    .replace(/\.(lakebook|tar\.gz|tgz|tar|gz)$/i, "")
    .trim();
  return cleaned || undefined;
}

export class LakebookImporterService {
  constructor(
    private readonly app: App,
    private readonly registry: KBRegistryService,
    private readonly store: KBStateStore,
    private readonly imageLocalizer: ImageLocalizerService
  ) {}

  async previewLakebook(buffer: ArrayBuffer, fileName?: string): Promise<LakebookImportPlan> {
    const rawBytes = new Uint8Array(buffer);
    const tarBytes = isGzipBuffer(rawBytes) ? await decompressGzip(rawBytes) : rawBytes;
    const entries = extractTarEntries(tarBytes);
    return parseLakebookArchive(entries, {
      parseYaml: (yaml): unknown => parseYaml(yaml),
      htmlToMarkdown: (html) => htmlToMarkdown(html),
      fallbackTitle: deriveTitleFromFileName(fileName)
    });
  }

  async executeImport(
    plan: LakebookImportPlan,
    options: ExecuteLakebookOptions
  ): Promise<{
    kbId: string;
    rootPath: string;
    docCount: number;
    groupCount: number;
    imageStats: LocalizeResult;
  }> {
    const cleanTitle = options.title.trim() || plan.title;
    const rootPath = normalizeSlashes(joinPath(options.parentFolderPath, cleanTitle));
    const overlap = this.registry.findOverlappingKB(rootPath);
    if (overlap) {
      throw new Error(`路径「${rootPath}」与已有知识库「${overlap.rootPath}」存在冲突`);
    }

    const existingRoot = this.app.vault.getAbstractFileByPath(normalizePath(rootPath));
    if (existingRoot) {
      throw new Error(`目标文件夹「${rootPath}」已存在，请更换名称或父目录`);
    }

    const reg = await this.registry.createNewKB(
      options.parentFolderPath,
      cleanTitle,
      options.description ?? plan.description,
      options.icon || "book-open",
      options.cover || "gradient-emerald"
    );

    let filesToCreate = plan.filesToWrite;
    let imageStats: LocalizeResult = {
      downloaded: 0,
      reused: 0,
      failed: 0,
      updatedDocs: 0,
      failedUrls: []
    };

    await this.store.runInternalMutation([reg.id], async () => {
      for (const relFolder of plan.foldersToCreate) {
        await this.registry.ensureFolder(joinPath(rootPath, relFolder));
      }

      if (options.downloadImages !== false) {
        const localized = await this.imageLocalizer.localizeFilesContent(rootPath, filesToCreate, {
          onProgress: options.onImageProgress
        });
        filesToCreate = localized.files;
        imageStats = localized.result;
      }

      for (const file of filesToCreate) {
        const fullPath = normalizePath(joinPath(rootPath, file.relativePath));
        const existing = this.app.vault.getAbstractFileByPath(fullPath);
        if (!existing) {
          await this.app.vault.create(fullPath, file.content);
        }
      }

      await this.registry.updateKBManifest(reg.id, (prev) => ({
        ...prev,
        title: cleanTitle,
        description: (options.description ?? plan.description).trim(),
        orderMap: plan.orderMap,
        nodeMeta: plan.nodeMeta
      }));
    });

    await this.store.setActiveKB(reg.id);

    return {
      kbId: reg.id,
      rootPath,
      docCount: plan.docCount,
      groupCount: plan.groupCount,
      imageStats
    };
  }
}
