import { Editor, MarkdownView, Notice, Plugin, TFile, TFolder, WorkspaceLeaf, normalizePath } from "obsidian";
import { normalizeSlashes } from "./core/path-utils";
import { getAdjacentDocs } from "./core/dfs-navigator";
import { KBRegistryService } from "./services/kb-registry";
import { KBStateStore } from "./services/kb-store";
import { KBTreeOperations } from "./services/kb-operations";
import { ImageLocalizerService } from "./services/image-localizer-service";
import { AssetManagerService } from "./services/asset-manager-service";
import { LakebookImporterService } from "./services/lakebook-importer";
import { KBSidebarView, VIEW_TYPE_KB_SIDEBAR } from "./views/kb-sidebar-view";
import { KBShelfView, VIEW_TYPE_KB_SHELF } from "./views/kb-shelf-view";
import { KBHomeView, VIEW_TYPE_KB_HOME } from "./views/kb-home-view";
import { ReadingNavInjector } from "./views/reading-nav-injector";
import { promptMoveNodeToParent } from "./views/node-context-menu";
import { registerTocCodeBlockProcessor } from "./processors/toc-codeblock";
import { YuqueKBSettingTab } from "./settings";
import {
  CreateKBModal,
  InputNameModal,
  OrphanAssetsModal,
  QuickSwitchKBModal
} from "./modals/kb-modals";
import { ImportLakebookModal } from "./modals/import-lakebook-modal";

export default class YuqueKBPlugin extends Plugin {
  registry!: KBRegistryService;
  store!: KBStateStore;
  operations!: KBTreeOperations;
  imageLocalizer!: ImageLocalizerService;
  assetManager!: AssetManagerService;
  importer!: LakebookImporterService;
  readingNav!: ReadingNavInjector;
  private readonly trackedDocs = new Set<Document>();

  async onload(): Promise<void> {
    this.registry = new KBRegistryService(this);
    await this.registry.loadSettings();

    this.store = new KBStateStore(this.app, this.registry);
    this.operations = new KBTreeOperations(this.app, this.registry, this.store);
    this.imageLocalizer = new ImageLocalizerService(this.app, this.registry, this.store);
    this.assetManager = new AssetManagerService(this.app, this.registry, this.store);
    this.importer = new LakebookImporterService(
      this.app,
      this.registry,
      this.store,
      this.imageLocalizer
    );
    this.readingNav = new ReadingNavInjector(this);

    this.trackedDocs.add(this.app.workspace.containerEl.doc);
    this.syncHideMetaBodyClass();
    this.syncHideAssetsBodyClass();

    this.registerEvent(
      this.app.workspace.on("window-open", (_win, windowObj) => {
        this.trackedDocs.add(windowObj.document);
        this.syncBodyClassesForDoc(windowObj.document);
      })
    );
    this.registerEvent(
      this.app.workspace.on("window-close", (_win, windowObj) => {
        this.clearBodyClassesForDoc(windowObj.document);
        this.trackedDocs.delete(windowObj.document);
      })
    );

    this.registerView(VIEW_TYPE_KB_SIDEBAR, (leaf) => new KBSidebarView(leaf, this));
    this.registerView(VIEW_TYPE_KB_SHELF, (leaf) => new KBShelfView(leaf, this));
    this.registerView(VIEW_TYPE_KB_HOME, (leaf) => new KBHomeView(leaf, this));

    registerTocCodeBlockProcessor(this);

    this.addRibbonIcon("book-open", "打开语雀知识库侧边栏", () => {
      void this.activateSidebarView();
    });
    this.addRibbonIcon("layout-grid", "打开知识库书架", () => {
      void this.openKBShelfView();
    });

    this.addSettingTab(new YuqueKBSettingTab(this.app, this));

    this.registerCommands();
    this.registerVaultAndWorkspaceEvents();

    this.app.workspace.onLayoutReady(() => {
      void this.initializeWorkspaceState();
    });
  }

  onunload(): void {
    this.readingNav?.destroy();
    this.store?.clearTimers();
    for (const doc of this.trackedDocs) {
      this.clearBodyClassesForDoc(doc);
    }
    this.trackedDocs.clear();
  }

  private syncBodyClassesForDoc(doc: Document): void {
    doc.body.toggleClass("ykb-hide-meta", this.registry.settings.hideMetaFileInExplorer);
    doc.body.toggleClass("ykb-hide-assets", this.registry.settings.hideAssetsInExplorer);
  }

  private clearBodyClassesForDoc(doc: Document): void {
    doc.body.removeClass("ykb-hide-meta");
    doc.body.removeClass("ykb-hide-assets");
  }

  syncHideMetaBodyClass(): void {
    for (const doc of this.trackedDocs) {
      doc.body.toggleClass("ykb-hide-meta", this.registry.settings.hideMetaFileInExplorer);
    }
  }

  syncHideAssetsBodyClass(): void {
    for (const doc of this.trackedDocs) {
      doc.body.toggleClass("ykb-hide-assets", this.registry.settings.hideAssetsInExplorer);
    }
  }

  private async initializeWorkspaceState(): Promise<void> {
    await this.store.refreshAll();
    this.readingNav.start();
    const activeFile = this.app.workspace.getActiveFile();
    if (activeFile) {
      await this.handleFileFocused(activeFile, false);
    }
  }

  private openCreateOrRegisterModal(mode: "new" | "existing", folderPath?: string): void {
    new CreateKBModal(
      this.app,
      async (payload) => {
        const reg =
          payload.mode === "new"
            ? await this.registry.createNewKB(
                payload.folderPath,
                payload.title,
                payload.description,
                payload.icon,
                payload.cover
              )
            : await this.registry.registerExistingFolder(
                payload.folderPath,
                payload.title,
                payload.description,
                payload.icon,
                payload.cover
              );
        await this.store.refreshKB(reg.id);
        await this.store.setActiveKB(reg.id);
        await this.activateSidebarView();
      },
      { mode, folderPath }
    ).open();
  }

  private registerCommands(): void {
    this.addCommand({
      id: "open-kb-sidebar",
      name: "打开知识库侧边栏",
      callback: () => void this.activateSidebarView()
    });

    this.addCommand({
      id: "open-kb-shelf",
      name: "打开知识库书架",
      callback: () => void this.openKBShelfView()
    });

    this.addCommand({
      id: "open-kb-home",
      name: "打开当前知识库首页",
      callback: () => {
        const active = this.store.getActiveKBId();
        if (!active) {
          void this.openKBShelfView();
          return;
        }
        void this.openKBHomeView(active);
      }
    });

    this.addCommand({
      id: "switch-kb",
      name: "切换知识库",
      callback: () => {
        const snapshots = this.store.getAllSnapshots();
        if (snapshots.length === 0) {
          new Notice("请先创建或注册一个知识库");
          return;
        }
        new QuickSwitchKBModal(this.app, snapshots, (id) => {
          void (async () => {
            await this.store.setActiveKB(id);
            await this.activateSidebarView();
          })();
        }).open();
      }
    });

    this.addCommand({
      id: "create-kb",
      name: "新建知识库",
      callback: () => this.openCreateOrRegisterModal("new")
    });

    this.addCommand({
      id: "register-folder-kb",
      name: "将已有文件夹注册为知识库",
      callback: () => this.openCreateOrRegisterModal("existing")
    });

    this.addCommand({
      id: "import-yuque-lakebook",
      name: "导入语雀 .lakebook 离线包",
      callback: () => this.openImportLakebookModal()
    });

    this.addCommand({
      id: "localize-kb-images",
      name: "将当前知识库远程图片下载到本地（离线可用）",
      checkCallback: (checking) => {
        const activeId = this.store.getActiveKBId();
        if (!activeId) return false;
        if (!checking) {
          void this.runLocalizeKBImages(activeId);
        }
        return true;
      }
    });

    this.addCommand({
      id: "clean-kb-orphan-assets",
      name: "扫描并清理当前知识库孤立图片附件",
      checkCallback: (checking) => {
        const activeId = this.store.getActiveKBId();
        if (!activeId) return false;
        if (!checking) {
          void this.openOrphanAssetsCleaner(activeId);
        }
        return true;
      }
    });

    this.addCommand({
      id: "move-active-doc-parent",
      name: "移动当前文档到指定父节点...",
      checkCallback: (checking) => {
        const activeFile = this.app.workspace.getActiveFile();
        if (!activeFile) return false;
        const match = this.store.findKBByFilePath(activeFile.path);
        if (!match) return false;
        if (!checking) {
          promptMoveNodeToParent(this, match.snapshot, match.node);
        }
        return true;
      }
    });

    this.addCommand({
      id: "undo-kb-tree-action",
      name: "撤销上一次目录树操作",
      checkCallback: (checking) => {
        const activeId = this.store.getActiveKBId() ?? undefined;
        if (!this.operations.undoManager.canUndo(activeId)) return false;
        if (!checking) {
          void this.operations.undoLastAction(activeId);
        }
        return true;
      }
    });

    this.addCommand({
      id: "new-doc-in-active-kb",
      name: "在当前知识库新建根文档",
      callback: () => {
        const activeSnap = this.store.getActiveSnapshot();
        if (!activeSnap) {
          new Notice("请先选择或创建一个知识库");
          return;
        }
        new InputNameModal(this.app, {
          title: `在「${activeSnap.manifest.title}」新建文档`,
          placeholder: "输入文档标题...",
          confirmText: "创建",
          onSubmit: async (title) => {
            await this.operations.createDocument(activeSnap.manifest.id, null, title, true);
          }
        }).open();
      }
    });

    this.addCommand({
      id: "new-child-doc-for-active-file",
      name: "为当前文档新建子文档",
      checkCallback: (checking) => {
        const activeFile = this.app.workspace.getActiveFile();
        if (!activeFile) return false;
        const match = this.store.findKBByFilePath(activeFile.path);
        if (!match) return false;
        if (!checking) {
          new InputNameModal(this.app, {
            title: `为「${match.node.name}」新建子文档`,
            placeholder: "输入子文档标题...",
            confirmText: "创建",
            onSubmit: async (title) => {
              await this.operations.createDocument(
                match.snapshot.manifest.id,
                match.node.key,
                title,
                true
              );
            }
          }).open();
        }
        return true;
      }
    });

    this.addCommand({
      id: "insert-kb-toc-block",
      name: "在当前文档插入子文档目录块 (kb-toc)",
      editorCheckCallback: (checking, editor, view) => {
        if (!view.file) return false;
        const match = this.store.findKBByFilePath(view.file.path);
        if (!match) return false;
        if (!checking) {
          editor.replaceSelection("```kb-toc\nview: cards\ndepth: 2\n```\n");
        }
        return true;
      }
    });

    this.addCommand({
      id: "open-prev-kb-doc",
      name: "打开知识库上一篇文档",
      checkCallback: (checking) => this.navigateAdjacent(checking, "prev")
    });

    this.addCommand({
      id: "open-next-kb-doc",
      name: "打开知识库下一篇文档",
      checkCallback: (checking) => this.navigateAdjacent(checking, "next")
    });

    this.addCommand({
      id: "reveal-active-file-in-kb",
      name: "在语雀知识库侧边栏定位当前文档",
      checkCallback: (checking) => {
        const activeFile = this.app.workspace.getActiveFile();
        if (!activeFile) return false;
        const match = this.store.findKBByFilePath(activeFile.path);
        if (!match) return false;
        if (!checking) {
          void this.revealFileInKB(activeFile);
        }
        return true;
      }
    });
  }

  private navigateAdjacent(checking: boolean, dir: "prev" | "next"): boolean {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const file = view?.file;
    if (!view || !file) return false;
    const match = this.store.findKBByFilePath(file.path);
    if (!match) return false;

    const adj = getAdjacentDocs(match.snapshot.roots, file.path);
    const target = dir === "prev" ? adj.prev : adj.next;
    if (!target?.filePath) return false;

    if (!checking) {
      const targetFile = this.app.vault.getAbstractFileByPath(normalizePath(target.filePath));
      if (targetFile instanceof TFile) {
        void view.leaf.openFile(targetFile);
      }
    }
    return true;
  }

  private registerVaultAndWorkspaceEvents(): void {
    this.registerEvent(
      this.app.vault.on("create", (file) => this.store.handleVaultCreate(file))
    );
    this.registerEvent(
      this.app.vault.on("delete", (file) => this.store.handleVaultDelete(file))
    );
    this.registerEvent(
      this.app.vault.on("modify", (file) => this.store.handleVaultModify(file))
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        void this.store.handleVaultRename(file, oldPath);
      })
    );

    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        void this.handleFileFocused(file, true);
        this.readingNav.scheduleRefresh(30);
      })
    );

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        if (!leaf) return;
        // Never wipe/re-render active file state when focusing sidedock panels (e.g., clicking our sidebar)
        if (leaf.view.getViewType() === VIEW_TYPE_KB_SIDEBAR) return;
        if (leaf.getRoot() !== this.app.workspace.rootSplit) return;

        const file = leaf.view instanceof MarkdownView ? leaf.view.file : null;
        void this.handleFileFocused(file, false);
        this.readingNav.scheduleRefresh(30);
      })
    );

    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        this.readingNav.scheduleRefresh(60);
      })
    );

    const extractImages = (
      filesList: FileList | null | undefined,
      items?: DataTransferItemList | null
    ): File[] => {
      const out: File[] = [];
      if (items) {
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (item && item.kind === "file" && item.type.startsWith("image/")) {
            const f = item.getAsFile();
            if (f) out.push(f);
          }
        }
      }
      if (out.length === 0 && filesList) {
        for (let i = 0; i < filesList.length; i++) {
          const f = filesList[i];
          if (f && f.type.startsWith("image/")) out.push(f);
        }
      }
      return out;
    };

    const archiveEditorImages = (
      editor: Editor,
      docFile: TFile | null | undefined,
      images: File[]
    ): boolean => {
      if (!docFile || images.length === 0) return false;
      const match = this.store.findKBByFilePath(docFile.path);
      if (!match) return false;

      void (async () => {
        const links: string[] = [];
        for (const img of images) {
          try {
            const saved = await this.assetManager.savePastedImageToKB(
              match.snapshot.manifest.id,
              docFile.path,
              img
            );
            links.push(saved.markdownLink);
          } catch (err) {
            new Notice(`图片保存失败：${err instanceof Error ? err.message : String(err)}`);
          }
        }
        if (links.length > 0) {
          editor.replaceSelection(`${links.join("\n")}\n`);
        }
      })();
      return true;
    };

    this.registerEvent(
      this.app.workspace.on("editor-paste", (evt, editor, info) => {
        if (evt.defaultPrevented || !this.registry.settings.autoArchivePastedImages) return;
        const imgs = extractImages(evt.clipboardData?.files, evt.clipboardData?.items);
        if (archiveEditorImages(editor, info.file, imgs)) {
          evt.preventDefault();
        }
      })
    );

    this.registerEvent(
      this.app.workspace.on("editor-drop", (evt, editor, info) => {
        if (evt.defaultPrevented || !this.registry.settings.autoArchivePastedImages) return;
        const imgs = extractImages(evt.dataTransfer?.files, evt.dataTransfer?.items);
        if (archiveEditorImages(editor, info.file, imgs)) {
          evt.preventDefault();
        }
      })
    );

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFolder) || file.path === "/") return;
        const folderPath = normalizeSlashes(file.path);
        const existingExact = this.registry.settings.knowledgeBases.find(
          (kb) => kb.rootPath === folderPath
        );
        if (existingExact) {
          menu.addItem((item) =>
            item
              .setTitle("在语雀知识库中打开")
              .setIcon("book-open")
              .onClick(async () => {
                await this.store.setActiveKB(existingExact.id);
                await this.activateSidebarView();
              })
          );
          return;
        }

        const overlapping = this.registry.findOverlappingKB(folderPath);
        if (!overlapping) {
          menu.addItem((item) =>
            item
              .setTitle("设为语雀知识库")
              .setIcon("book-open")
              .onClick(() => {
                this.openCreateOrRegisterModal("existing", folderPath);
              })
          );
        }
      })
    );
  }

  private async handleFileFocused(file: TFile | null, scrollIntoView: boolean): Promise<void> {
    if (!file) {
      this.store.setActiveFile(null);
      return;
    }

    this.store.setActiveFile(file.path);

    if (this.registry.settings.autoRevealActiveFile) {
      const match = this.store.findKBByFilePath(file.path);
      if (match) {
        if (this.store.getActiveKBId() !== match.snapshot.manifest.id) {
          await this.store.setActiveKB(match.snapshot.manifest.id);
        }
        this.store.expandAncestors(match.snapshot.manifest.id, match.node.key);
        if (scrollIntoView) {
          this.scrollSidebarToActive();
        }
      }
    }
  }

  private async revealFileInKB(file: TFile): Promise<void> {
    const match = this.store.findKBByFilePath(file.path);
    if (!match) {
      new Notice("当前文档不属于任何已注册的知识库");
      return;
    }
    this.store.setActiveFile(file.path);
    await this.store.setActiveKB(match.snapshot.manifest.id);
    this.store.expandAncestors(match.snapshot.manifest.id, match.node.key);
    await this.activateSidebarView();
    this.scrollSidebarToActive();
  }

  scrollSidebarToActive(): void {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_KB_SIDEBAR);
    for (const leaf of leaves) {
      if (leaf.view instanceof KBSidebarView) {
        leaf.view.scrollActiveIntoView();
      }
    }
  }

  async activateSidebarView(): Promise<WorkspaceLeaf | null> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE_KB_SIDEBAR)[0] ?? null;

    if (!leaf) {
      leaf = workspace.getLeftLeaf(false);
      if (leaf) {
        await leaf.setViewState({ type: VIEW_TYPE_KB_SIDEBAR, active: true });
      }
    }

    if (leaf) {
      await workspace.revealLeaf(leaf);
    }
    return leaf;
  }

  openImportLakebookModal(): void {
    new ImportLakebookModal(this.app, this).open();
  }

  async openOrphanAssetsCleaner(kbId?: string | null): Promise<void> {
    const targetId = kbId ?? this.store.getActiveKBId();
    if (!targetId) {
      new Notice("请先选择一个知识库");
      return;
    }
    try {
      const scan = await this.assetManager.scanOrphanAssets(targetId);
      new OrphanAssetsModal(this.app, scan, async (paths) => {
        return this.assetManager.trashOrphanAssets(targetId, paths);
      }).open();
    } catch (err) {
      new Notice(`扫描孤立附件失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async runLocalizeKBImages(kbId?: string | null): Promise<void> {
    const targetId = kbId ?? this.store.getActiveKBId();
    if (!targetId) {
      new Notice("请先选择一个知识库");
      return;
    }
    const snap = this.store.getSnapshot(targetId);
    if (!snap) return;

    const progressNotice = new Notice(`正在扫描「${snap.manifest.title}」内的远程图片...`, 0);
    try {
      const res = await this.imageLocalizer.localizeExistingKB(targetId, (p) => {
        progressNotice.setMessage(
          `正在下载图片 (${p.completed}/${p.total}) · 已下载 ${p.downloaded}，复用 ${p.reused}，失败 ${p.failed}`
        );
      });
      progressNotice.hide();

      if (res.downloaded === 0 && res.reused === 0 && res.failed === 0) {
        new Notice("当前知识库内没有需要本地化的远程图片");
        return;
      }

      const failPart = res.failed > 0 ? `，${res.failed} 张失败保留原链接` : "";
      new Notice(
        `图片本地化完成：新增下载 ${res.downloaded} 张，复用 ${res.reused} 张，更新 ${res.updatedDocs} 篇文档${failPart}`
      );
    } catch (err) {
      progressNotice.hide();
      new Notice(`图片本地化失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async openKBShelfView(): Promise<WorkspaceLeaf> {
    const { workspace } = this.app;
    const existing = workspace.getLeavesOfType(VIEW_TYPE_KB_SHELF)[0];
    if (existing) {
      await workspace.revealLeaf(existing);
      return existing;
    }
    const leaf = workspace.getLeaf("tab");
    await leaf.setViewState({ type: VIEW_TYPE_KB_SHELF, active: true });
    await workspace.revealLeaf(leaf);
    return leaf;
  }

  async openKBHomeView(kbId?: string | null): Promise<WorkspaceLeaf> {
    const { workspace } = this.app;
    const targetId = kbId ?? this.store.getActiveKBId();
    const existingLeaves = workspace.getLeavesOfType(VIEW_TYPE_KB_HOME);

    for (const leaf of existingLeaves) {
      const state = leaf.getViewState().state as { kbId?: string | null } | undefined;
      if (state?.kbId === targetId) {
        await workspace.revealLeaf(leaf);
        return leaf;
      }
    }

    const leaf = existingLeaves[0] ?? workspace.getLeaf("tab");
    await leaf.setViewState({
      type: VIEW_TYPE_KB_HOME,
      active: true,
      state: { kbId: targetId }
    });
    await workspace.revealLeaf(leaf);
    return leaf;
  }
}
