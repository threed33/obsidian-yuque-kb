import { ItemView, Notice, WorkspaceLeaf, setIcon } from "obsidian";
import type { KBSnapshot } from "../types";
import type YuqueKBPlugin from "../main";
import { CreateKBModal, EditKBModal } from "../modals/kb-modals";
import { applyCoverVisual, formatRelativeTime, renderIconOrEmoji } from "./view-helpers";

export const VIEW_TYPE_KB_SHELF = "yuque-kb-shelf";

export class KBShelfView extends ItemView {
  private unsubscribe: (() => void) | null = null;
  private summaryEl!: HTMLElement;
  private searchInputEl!: HTMLInputElement;
  private clearBtnEl!: HTMLButtonElement;
  private gridRootEl!: HTMLElement;
  private searchQuery = "";

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: YuqueKBPlugin
  ) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_KB_SHELF;
  }

  getDisplayText(): string {
    return "知识库书架";
  }

  getIcon(): string {
    return "layout-grid";
  }

  async onOpen(): Promise<void> {
    const root = this.containerEl.children[1] as HTMLElement;
    root.empty();
    root.addClass("ykb-shelf-root");

    const inner = root.createDiv({ cls: "ykb-shelf-inner" });

    // Persistent Top Header & Controls (never rebuilt on search input)
    const topBar = inner.createDiv({ cls: "ykb-shelf-topbar" });
    const titleWrap = topBar.createDiv({ cls: "ykb-shelf-title-wrap" });
    const titleRow = titleWrap.createDiv({ cls: "ykb-shelf-title-row" });
    const brandIcon = titleRow.createSpan({ cls: "ykb-shelf-brand-icon" });
    setIcon(brandIcon, "library");
    titleRow.createEl("h2", { text: "知识库书架" });
    this.summaryEl = titleWrap.createDiv({ cls: "ykb-shelf-summary" });

    const actions = topBar.createDiv({ cls: "ykb-shelf-actions" });
    const searchWrap = actions.createDiv({ cls: "ykb-shelf-search-box" });
    const sIcon = searchWrap.createSpan({ cls: "ykb-search-icon" });
    setIcon(sIcon, "search");
    this.searchInputEl = searchWrap.createEl("input", {
      type: "text",
      cls: "ykb-search-input",
      placeholder: "搜索知识库名称或简介..."
    });
    this.searchInputEl.value = this.searchQuery;

    this.clearBtnEl = searchWrap.createEl("button", {
      cls: "ykb-search-clear",
      attr: { "aria-label": "清空搜索" }
    });
    setIcon(this.clearBtnEl, "x");
    this.clearBtnEl.toggle(this.searchQuery.length > 0);

    this.searchInputEl.addEventListener("input", () => {
      this.searchQuery = this.searchInputEl.value;
      this.clearBtnEl.toggle(this.searchQuery.length > 0);
      this.renderGrid();
    });
    this.clearBtnEl.addEventListener("click", () => {
      this.searchQuery = "";
      this.searchInputEl.value = "";
      this.clearBtnEl.hide();
      this.renderGrid();
      this.searchInputEl.focus();
    });

    const newBtn = actions.createEl("button", {
      text: "+ 新建知识库",
      cls: "mod-cta"
    });
    newBtn.addEventListener("click", () => this.openCreateModal("new"));

    const registerBtn = actions.createEl("button", {
      text: "注册已有文件夹"
    });
    registerBtn.addEventListener("click", () => this.openCreateModal("existing"));

    const importBtn = actions.createEl("button", {
      text: "导入 .lakebook"
    });
    importBtn.addEventListener("click", () => this.plugin.openImportLakebookModal());

    this.gridRootEl = inner.createDiv({ cls: "ykb-shelf-content" });

    this.unsubscribe = this.plugin.store.subscribe(() => {
      this.renderGrid();
    });
    this.renderGrid();
  }

  async onClose(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private renderGrid(): void {
    const allSnapshots = this.plugin.store.getAllSnapshots();
    const totalDocs = allSnapshots.reduce((acc, s) => acc + s.stats.docCount, 0);
    this.summaryEl.setText(
      `共 ${allSnapshots.length} 个本地知识库 · ${totalDocs} 篇文档`
    );

    this.gridRootEl.empty();

    if (allSnapshots.length === 0) {
      const empty = this.gridRootEl.createDiv({ cls: "ykb-empty-state" });
      empty.createDiv({ cls: "ykb-empty-title", text: "书架空空如也" });
      empty.createEl("p", {
        cls: "ykb-empty-desc",
        text: "创建一个全新的语雀式知识库，或将 Vault 内已有的文件夹直接注册为知识库。"
      });
      const btns = empty.createDiv({ cls: "ykb-empty-actions" });
      btns
        .createEl("button", { text: "新建知识库", cls: "mod-cta" })
        .addEventListener("click", () => this.openCreateModal("new"));
      btns
        .createEl("button", { text: "注册已有文件夹" })
        .addEventListener("click", () => this.openCreateModal("existing"));
      return;
    }

    const q = this.searchQuery.trim().toLowerCase();
    const filtered = q
      ? allSnapshots.filter(
          (s) =>
            s.manifest.title.toLowerCase().includes(q) ||
            s.manifest.description.toLowerCase().includes(q) ||
            s.registration.rootPath.toLowerCase().includes(q)
        )
      : allSnapshots;

    if (filtered.length === 0) {
      const empty = this.gridRootEl.createDiv({ cls: "ykb-empty-state" });
      empty.createEl("p", {
        cls: "ykb-empty-desc",
        text: `未找到与「${this.searchQuery.trim()}」匹配的知识库`
      });
      return;
    }

    const pinned = filtered.filter((s) => Boolean(s.registration.pinned));
    const others = filtered.filter((s) => !s.registration.pinned);

    if (pinned.length > 0) {
      this.renderSection("置顶知识库", pinned);
      if (others.length > 0) {
        this.renderSection("全部知识库", others);
      }
    } else {
      this.renderSection("全部知识库", filtered);
    }
  }

  private renderSection(heading: string, snapshots: KBSnapshot[]): void {
    const section = this.gridRootEl.createDiv({ cls: "ykb-shelf-section" });
    section.createEl("h3", { cls: "ykb-shelf-section-title", text: heading });
    const grid = section.createDiv({ cls: "ykb-shelf-grid" });

    for (const snap of snapshots) {
      this.renderCard(grid, snap);
    }
  }

  private renderCard(grid: HTMLElement, snap: KBSnapshot): void {
    const activeId = this.plugin.store.getActiveKBId();
    const card = grid.createDiv({ cls: "ykb-kb-card" });
    if (snap.manifest.id === activeId) {
      card.addClass("is-current");
    }

    const cover = card.createDiv({ cls: "ykb-kb-card-cover" });
    applyCoverVisual(this.app, cover, snap.manifest.cover);

    // Quick hover action buttons on cover
    const coverActions = cover.createDiv({ cls: "ykb-kb-card-actions" });

    const pinBtn = coverActions.createEl("button", {
      cls: "clickable-icon ykb-card-action-btn",
      attr: {
        "aria-label": snap.registration.pinned ? "取消置顶" : "置顶知识库",
        title: snap.registration.pinned ? "取消置顶" : "置顶知识库"
      }
    });
    if (snap.registration.pinned) pinBtn.addClass("is-pinned");
    setIcon(pinBtn, "pin");
    pinBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      void (async () => {
        const reg = this.plugin.registry.getRegistration(snap.manifest.id);
        if (reg) {
          reg.pinned = !reg.pinned;
          await this.plugin.registry.saveSettings();
          await this.plugin.store.refreshKB(snap.manifest.id);
        }
      })();
    });

    const editBtn = coverActions.createEl("button", {
      cls: "clickable-icon ykb-card-action-btn",
      attr: { "aria-label": "设置", title: "知识库设置" }
    });
    setIcon(editBtn, "settings-2");
    editBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.openEditModal(snap);
    });

    const iconBadge = cover.createDiv({ cls: "ykb-kb-card-badge" });
    renderIconOrEmoji(iconBadge, snap.manifest.icon, "book-open");

    const body = card.createDiv({ cls: "ykb-kb-card-body" });
    const titleRow = body.createDiv({ cls: "ykb-kb-card-title-row" });
    titleRow.createDiv({ cls: "ykb-kb-card-title", text: snap.manifest.title });
    if (snap.registration.pinned) {
      titleRow.createSpan({ cls: "ykb-pill", text: "置顶" });
    }

    body.createDiv({
      cls: "ykb-kb-card-desc",
      text: snap.manifest.description || "暂无知识库简介"
    });

    const footer = body.createDiv({ cls: "ykb-kb-card-footer" });
    const statText =
      snap.stats.groupCount > 0
        ? `${snap.stats.docCount} 篇文档 · ${snap.stats.groupCount} 个分组`
        : `${snap.stats.docCount} 篇文档`;
    footer.createSpan({ text: statText });

    const updatedAt = snap.stats.latestMtime || snap.manifest.updatedAt;
    footer.createSpan({ text: formatRelativeTime(updatedAt) });

    body.createDiv({
      cls: "ykb-kb-card-path",
      text: snap.registration.rootPath
    });

    card.addEventListener("click", () => {
      void (async () => {
        await this.plugin.store.setActiveKB(snap.manifest.id);
        await this.plugin.activateSidebarView();
        await this.plugin.openKBHomeView(snap.manifest.id);
      })();
    });
  }

  private openCreateModal(mode: "new" | "existing"): void {
    new CreateKBModal(
      this.app,
      async (payload) => {
        const reg =
          payload.mode === "new"
            ? await this.plugin.registry.createNewKB(
                payload.folderPath,
                payload.title,
                payload.description,
                payload.icon,
                payload.cover
              )
            : await this.plugin.registry.registerExistingFolder(
                payload.folderPath,
                payload.title,
                payload.description,
                payload.icon,
                payload.cover
              );
        await this.plugin.store.refreshKB(reg.id);
        await this.plugin.store.setActiveKB(reg.id);
        new Notice(`已添加知识库「${payload.title || payload.folderPath}」`);
      },
      { mode }
    ).open();
  }

  private openEditModal(snap: KBSnapshot): void {
    new EditKBModal(
      this.app,
      snap,
      async (payload) => {
        const reg = this.plugin.registry.getRegistration(snap.manifest.id);
        if (reg) {
          reg.pinned = payload.pinned;
          await this.plugin.registry.saveSettings();
        }
        await this.plugin.registry.updateKBManifest(snap.manifest.id, (prev) => ({
          ...prev,
          title: payload.title,
          description: payload.description,
          icon: payload.icon,
          cover: payload.cover
        }));
        await this.plugin.store.refreshKB(snap.manifest.id);
      },
      async () => {
        await this.plugin.registry.unregisterKB(snap.manifest.id);
        await this.plugin.store.refreshAll();
      }
    ).open();
  }
}
