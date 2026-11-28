import { App, Plugin, TFolder, normalizePath } from "obsidian";
import {
  DEFAULT_SETTINGS,
  type KBManifest,
  type KBRegistration,
  type PluginSettings
} from "../types";
import { basename, isOverlappingPath, joinPath, normalizeSlashes } from "../core/path-utils";

export function createManifestId(prefix = "kb"): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export class KBRegistryService {
  settings: PluginSettings = { ...DEFAULT_SETTINGS };

  constructor(private readonly plugin: Plugin) {}

  get app(): App {
    return this.plugin.app;
  }

  async loadSettings(): Promise<PluginSettings> {
    const raw = (await this.plugin.loadData()) as Partial<PluginSettings> | null;
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...(raw ?? {}),
      knowledgeBases: Array.isArray(raw?.knowledgeBases)
        ? raw.knowledgeBases.map((kb) => ({
            ...kb,
            rootPath: normalizeSlashes(kb.rootPath)
          }))
        : [],
      ignoredFolders: Array.isArray(raw?.ignoredFolders)
        ? raw.ignoredFolders
        : [...DEFAULT_SETTINGS.ignoredFolders]
    };
    return this.settings;
  }

  async saveSettings(): Promise<void> {
    await this.plugin.saveData(this.settings);
  }

  getMetaFilePath(rootPath: string): string {
    return normalizePath(joinPath(rootPath, this.settings.metaFileName || "_kb.json"));
  }

  getRegistration(kbId: string): KBRegistration | undefined {
    return this.settings.knowledgeBases.find((kb) => kb.id === kbId);
  }

  createDefaultManifest(
    id: string,
    rootPath: string,
    title?: string,
    description = "",
    icon?: string,
    cover?: string
  ): KBManifest {
    const now = Date.now();
    return {
      schemaVersion: 1,
      id,
      title: title?.trim() || basename(rootPath) || "未命名知识库",
      description: description.trim(),
      icon: icon?.trim() || "book-open",
      cover: cover?.trim() || "gradient-emerald",
      createdAt: now,
      updatedAt: now,
      orderMap: { "": [] },
      nodeMeta: {}
    };
  }

  async readManifest(reg: KBRegistration): Promise<KBManifest> {
    const metaPath = this.getMetaFilePath(reg.rootPath);
    try {
      const exists = await this.app.vault.adapter.exists(metaPath);
      if (exists) {
        const raw = await this.app.vault.adapter.read(metaPath);
        const parsed = JSON.parse(raw) as Partial<KBManifest>;
        if (parsed && typeof parsed === "object") {
          return {
            schemaVersion: 1,
            id: typeof parsed.id === "string" && parsed.id ? parsed.id : reg.id,
            title:
              typeof parsed.title === "string" && parsed.title.trim()
                ? parsed.title.trim()
                : basename(reg.rootPath) || "未命名知识库",
            description: typeof parsed.description === "string" ? parsed.description : "",
            icon: typeof parsed.icon === "string" && parsed.icon ? parsed.icon : "book-open",
            cover: typeof parsed.cover === "string" ? parsed.cover : undefined,
            createdAt: typeof parsed.createdAt === "number" ? parsed.createdAt : Date.now(),
            updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
            orderMap:
              parsed.orderMap && typeof parsed.orderMap === "object" ? parsed.orderMap : { "": [] },
            nodeMeta:
              parsed.nodeMeta && typeof parsed.nodeMeta === "object" ? parsed.nodeMeta : {}
          };
        }
      }
    } catch (err) {
      console.warn(`[obsidian-yuque-kb] Failed to parse manifest at ${metaPath}:`, err);
    }
    return this.createDefaultManifest(reg.id, reg.rootPath);
  }

  async writeManifest(reg: KBRegistration, manifest: KBManifest): Promise<void> {
    const folderPath = normalizePath(reg.rootPath);
    if (folderPath && !this.app.vault.getAbstractFileByPath(folderPath)) {
      await this.ensureFolder(folderPath);
    }
    const metaPath = this.getMetaFilePath(reg.rootPath);
    const payload: KBManifest = {
      ...manifest,
      schemaVersion: 1,
      id: reg.id,
      updatedAt: Date.now()
    };
    await this.app.vault.adapter.write(metaPath, JSON.stringify(payload, null, 2));
  }

  async ensureFolder(folderPath: string): Promise<void> {
    const normalized = normalizePath(normalizeSlashes(folderPath));
    if (!normalized) return;
    const segments = normalized.split("/");
    let current = "";
    for (const seg of segments) {
      current = current ? `${current}/${seg}` : seg;
      const existing = this.app.vault.getAbstractFileByPath(current);
      if (!existing) {
        await this.app.vault.createFolder(current);
      }
    }
  }

  findOverlappingKB(folderPath: string): KBRegistration | undefined {
    const norm = normalizeSlashes(folderPath);
    return this.settings.knowledgeBases.find((kb) => isOverlappingPath(kb.rootPath, norm));
  }

  async createNewKB(
    parentFolderPath: string,
    title: string,
    description = "",
    icon = "book-open",
    cover = "gradient-emerald"
  ): Promise<KBRegistration> {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      throw new Error("知识库名称不能为空");
    }
    const rootPath = normalizeSlashes(joinPath(parentFolderPath, cleanTitle));
    const overlap = this.findOverlappingKB(rootPath);
    if (overlap) {
      throw new Error(`路径「${rootPath}」与已有知识库「${overlap.rootPath}」存在包含或重复关系`);
    }

    await this.ensureFolder(rootPath);

    const id = createManifestId();
    const registration: KBRegistration = {
      id,
      rootPath,
      shelfOrder: this.settings.knowledgeBases.length
    };
    const manifest = this.createDefaultManifest(
      id,
      rootPath,
      cleanTitle,
      description,
      icon,
      cover
    );
    await this.writeManifest(registration, manifest);

    this.settings.knowledgeBases.push(registration);
    this.settings.activeKBId = id;
    await this.saveSettings();
    return registration;
  }

  async registerExistingFolder(
    folderPath: string,
    title?: string,
    description = "",
    icon = "book-open",
    cover?: string
  ): Promise<KBRegistration> {
    const normPath = normalizeSlashes(folderPath);
    if (!normPath) {
      throw new Error("不支持将整个 Vault 根目录注册为单个知识库，请选择子文件夹");
    }

    const folder = this.app.vault.getAbstractFileByPath(normalizePath(normPath));
    if (!(folder instanceof TFolder)) {
      throw new Error(`找不到文件夹「${normPath}」`);
    }

    const overlap = this.findOverlappingKB(normPath);
    if (overlap) {
      throw new Error(`文件夹「${normPath}」与已有知识库「${overlap.rootPath}」存在嵌套或重复冲突`);
    }

    const tempReg: KBRegistration = {
      id: createManifestId(),
      rootPath: normPath,
      shelfOrder: this.settings.knowledgeBases.length
    };

    const existingManifest = await this.readManifest(tempReg);
    const finalManifest: KBManifest = {
      ...existingManifest,
      id: tempReg.id,
      title: title?.trim() || existingManifest.title,
      description: description.trim() || existingManifest.description,
      icon: icon?.trim() || existingManifest.icon || "book-open",
      cover: cover?.trim() || existingManifest.cover || "gradient-emerald"
    };

    await this.writeManifest(tempReg, finalManifest);
    this.settings.knowledgeBases.push(tempReg);
    this.settings.activeKBId = tempReg.id;
    await this.saveSettings();
    return tempReg;
  }

  async unregisterKB(kbId: string): Promise<void> {
    this.settings.knowledgeBases = this.settings.knowledgeBases.filter((kb) => kb.id !== kbId);
    if (this.settings.activeKBId === kbId) {
      this.settings.activeKBId = this.settings.knowledgeBases[0]?.id ?? null;
    }
    await this.saveSettings();
  }

  async updateKBManifest(
    kbId: string,
    updater: (prev: KBManifest) => KBManifest
  ): Promise<KBManifest | null> {
    const reg = this.getRegistration(kbId);
    if (!reg) return null;
    const prev = await this.readManifest(reg);
    const next = updater(prev);
    await this.writeManifest(reg, next);
    return next;
  }

  async handleRootFolderRenamed(oldPath: string, newPath: string): Promise<string | null> {
    const normOld = normalizeSlashes(oldPath);
    const normNew = normalizeSlashes(newPath);
    const target = this.settings.knowledgeBases.find((kb) => kb.rootPath === normOld);
    if (!target) return null;
    target.rootPath = normNew;
    await this.saveSettings();
    return target.id;
  }
}
