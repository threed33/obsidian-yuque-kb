import { App, TFile, normalizePath, requestUrl } from "obsidian";
import {
  buildAssetFileName,
  extractRemoteImageUrls,
  rewriteMarkdownImageUrls,
  stripUrlFragment
} from "../core/image-localizer";
import { getRelativePath, joinPath } from "../core/path-utils";
import { KBRegistryService } from "./kb-registry";
import { KBStateStore } from "./kb-store";

export interface LocalizeProgress {
  completed: number;
  total: number;
  downloaded: number;
  reused: number;
  failed: number;
}

export interface LocalizeResult {
  downloaded: number;
  reused: number;
  failed: number;
  updatedDocs: number;
  failedUrls: string[];
}

export class ImageLocalizerService {
  constructor(
    private readonly app: App,
    private readonly registry: KBRegistryService,
    private readonly store: KBStateStore
  ) {}

  private async downloadSingleImage(
    rawUrl: string
  ): Promise<{ buffer: ArrayBuffer; contentType?: string } | null> {
    const fetchUrl = stripUrlFragment(rawUrl);
    const isYuqueCdn = /nlark\.com|yuque\.com/i.test(fetchUrl);

    const attempt = async (withReferer: boolean) => {
      const headers: Record<string, string> = {};
      if (withReferer) {
        headers["Referer"] = "https://www.yuque.com/";
      }
      const res = await requestUrl({
        url: fetchUrl,
        method: "GET",
        headers,
        throw: false
      });
      if (res.status >= 200 && res.status < 300 && res.arrayBuffer.byteLength > 0) {
        const contentType =
          res.headers["content-type"] ?? res.headers["Content-Type"] ?? undefined;
        return { buffer: res.arrayBuffer, contentType };
      }
      return null;
    };

    try {
      const first = await attempt(isYuqueCdn);
      if (first) return first;
      if (isYuqueCdn) {
        return await attempt(false);
      }
      return null;
    } catch {
      return null;
    }
  }

  async localizeFilesContent(
    kbRootPath: string,
    files: ReadonlyArray<{ relativePath: string; content: string }>,
    options: {
      assetsFolder?: string;
      concurrency?: number;
      onProgress?: (progress: LocalizeProgress) => void;
    } = {}
  ): Promise<{
    files: Array<{ relativePath: string; content: string }>;
    result: LocalizeResult;
  }> {
    const assetsFolder = options.assetsFolder ?? "assets";
    const concurrency = Math.max(1, options.concurrency ?? 4);

    const uniqueUrls: string[] = [];
    const seen = new Set<string>();
    for (const file of files) {
      for (const url of extractRemoteImageUrls(file.content)) {
        if (!seen.has(url)) {
          seen.add(url);
          uniqueUrls.push(url);
        }
      }
    }

    if (uniqueUrls.length === 0) {
      return {
        files: files.map((f) => ({ ...f })),
        result: { downloaded: 0, reused: 0, failed: 0, updatedDocs: 0, failedUrls: [] }
      };
    }

    await this.registry.ensureFolder(joinPath(kbRootPath, assetsFolder));

    const urlToAssetRelPath = new Map<string, string>();
    const fetchUrlCache = new Map<string, string | null>();
    const failedUrls: string[] = [];
    let completed = 0;
    let downloaded = 0;
    let reused = 0;
    let failed = 0;

    const notify = () => {
      options.onProgress?.({
        completed,
        total: uniqueUrls.length,
        downloaded,
        reused,
        failed
      });
    };

    notify();

    let cursor = 0;
    const worker = async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= uniqueUrls.length) break;
        const rawUrl = uniqueUrls[idx];
        if (!rawUrl) continue;

        const cleanFetchUrl = stripUrlFragment(rawUrl);

        if (fetchUrlCache.has(cleanFetchUrl)) {
          const cachedRel = fetchUrlCache.get(cleanFetchUrl);
          if (cachedRel) {
            urlToAssetRelPath.set(rawUrl, cachedRel);
            reused++;
          } else {
            failed++;
            failedUrls.push(rawUrl);
          }
          completed++;
          notify();
          continue;
        }

        // Check if deterministic filename already exists on disk
        const guessName = buildAssetFileName(rawUrl);
        const guessRel = joinPath(assetsFolder, guessName);
        const guessFull = normalizePath(joinPath(kbRootPath, guessRel));
        if (await this.app.vault.adapter.exists(guessFull)) {
          fetchUrlCache.set(cleanFetchUrl, guessRel);
          urlToAssetRelPath.set(rawUrl, guessRel);
          reused++;
          completed++;
          notify();
          continue;
        }

        const fetched = await this.downloadSingleImage(rawUrl);
        if (!fetched) {
          fetchUrlCache.set(cleanFetchUrl, null);
          failed++;
          failedUrls.push(rawUrl);
          completed++;
          notify();
          continue;
        }

        const finalName = buildAssetFileName(rawUrl, fetched.contentType);
        const assetRel = joinPath(assetsFolder, finalName);
        const assetFull = normalizePath(joinPath(kbRootPath, assetRel));

        if (!(await this.app.vault.adapter.exists(assetFull))) {
          await this.app.vault.adapter.writeBinary(assetFull, fetched.buffer);
        }

        fetchUrlCache.set(cleanFetchUrl, assetRel);
        urlToAssetRelPath.set(rawUrl, assetRel);
        downloaded++;
        completed++;
        notify();
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, uniqueUrls.length) }, () =>
      worker()
    );
    await Promise.all(workers);

    let updatedDocs = 0;
    const updatedFiles = files.map((file) => {
      const rewritten = rewriteMarkdownImageUrls(
        file.content,
        file.relativePath,
        urlToAssetRelPath
      );
      if (rewritten.replacedCount > 0) {
        updatedDocs++;
      }
      return {
        relativePath: file.relativePath,
        content: rewritten.content
      };
    });

    return {
      files: updatedFiles,
      result: { downloaded, reused, failed, updatedDocs, failedUrls }
    };
  }

  async localizeExistingKB(
    kbId: string,
    onProgress?: (progress: LocalizeProgress) => void
  ): Promise<LocalizeResult> {
    const snapshot = this.store.getSnapshot(kbId);
    if (!snapshot) {
      throw new Error("未找到对应知识库");
    }

    const kbRoot = snapshot.registration.rootPath;
    const docs: Array<{ file: TFile; relativePath: string; content: string }> = [];

    for (const fullPath of snapshot.nodeByFilePath.keys()) {
      const abstract = this.app.vault.getAbstractFileByPath(normalizePath(fullPath));
      if (!(abstract instanceof TFile)) continue;
      const rel = getRelativePath(kbRoot, fullPath);
      if (!rel) continue;
      const content = await this.app.vault.read(abstract);
      docs.push({ file: abstract, relativePath: rel, content });
    }

    const { files: localized, result } = await this.localizeFilesContent(
      kbRoot,
      docs.map((d) => ({ relativePath: d.relativePath, content: d.content })),
      { onProgress }
    );

    if (result.updatedDocs > 0) {
      await this.store.runInternalMutation([kbId], async () => {
        for (let i = 0; i < docs.length; i++) {
          const orig = docs[i];
          const next = localized[i];
          if (orig && next && next.content !== orig.content) {
            await this.app.vault.modify(orig.file, next.content);
          }
        }
      });
    }

    return result;
  }
}
