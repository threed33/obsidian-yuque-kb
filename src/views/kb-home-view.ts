import { ItemView, Menu, ViewStateResult, WorkspaceLeaf, setIcon } from "obsidian";
import type { DropPosition, KBSnapshot, KBTreeNode } from "../types";
import { getRecentDocs } from "../core/dfs-navigator";
import { filterKBTree } from "../core/tree-filter";
import { isDescendantOrSelf } from "../core/move-planner";
import type YuqueKBPlugin from "../main";
import { EditKBModal, InputNameModal } from "../modals/kb-modals";
import { openKBNodeContextMenu, promptMoveNodeToParent } from "./node-context-menu";
import { applyCoverVisual, formatRelativeTime, renderIconOrEmoji } from "./view-helpers";

export const VIEW_TYPE_KB_HOME = "yuque-kb-home";

export interface KBHomeViewState extends Record<string, unknown> {
  kbId?: string | null;
}

export class KBHomeView extends ItemView {
  private kbId: string | null = null;
  private tocMode: "tree" | "cards" = "tree";
  private searchQuery = "";
  private collapsedKeys = new Set<string>();
  private unsubscribe: (() => void) | null = null;

  private headerNavEl!: HTMLElement;
  private heroEl!: HTMLElement;
  private recentEl!: HTMLElement;
  private tocControlsEl!: HTMLElement;
  private tocSearchInputEl!: HTMLInputElement;
  private tocClearBtnEl!: HTMLButtonElement;
  private collapseToggleBtnEl!: HTMLButtonElement;
  private tocBodyEl!: HTMLElement;

  private draggedKey: string | null = null;
  private activeDropTarget: { el: HTMLElement; key: string; position: DropPosition } | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: YuqueKBPlugin
  ) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_KB_HOME;
  }

  getIcon(): string {
    return "book-open";
  }

  getDisplayText(): string {
    const snap = this.resolveSnapshot();
    return snap ? `${snap.manifest.title} · 首页` : "知识库首页";
  }

  getState(): KBHomeViewState {
    return { kbId: this.kbId };
  }

  async setState(state: KBHomeViewState, result: ViewStateResult): Promise<void> {
    if (state && typeof state.kbId === "string") {
      this.kbId = state.kbId;
    } else if (!this.kbId) {
      this.kbId = this.plugin.store.getActiveKBId();
    }
    this.render();
    await super.setState(state, result);
  }

  async onOpen(): Promise<void> {
    const root = this.containerEl.children[1] as HTMLElement;
    root.empty();
    root.addClass("ykb-home-root");

    const inner = root.createDiv({ cls: "ykb-home-inner" });
    this.headerNavEl = inner.createDiv({ cls: "ykb-home-topbar" });
    this.heroEl = inner.createDiv({ cls: "ykb-home-hero" });
    this.recentEl = inner.createDiv({ cls: "ykb-home-recent" });

    const tocSection = inner.createDiv({ cls: "ykb-home-toc-section" });
    this.tocControlsEl = tocSection.createDiv({ cls: "ykb-home-toc-controls" });
    this.buildTocControls();
    this.tocBodyEl = tocSection.createDiv({ cls: "ykb-home-toc-body" });
    this.tocBodyEl.addEventListener("contextmenu", (e) => {
      if (e.defaultPrevented) return;
      const snap = this.resolveSnapshot();
      if (!snap) return;
      e.preventDefault();
      this.openTocBlankMenu(e, snap);
    });

    this.unsubscribe = this.plugin.store.subscribe(() => {
      this.render();
    });
    this.render();
  }

  async onClose(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private resolveSnapshot(): KBSnapshot | null {
    if (this.kbId) {
      const exact = this.plugin.store.getSnapshot(this.kbId);
      if (exact) return exact;
    }
    return this.plugin.store.getActiveSnapshot();
  }

  private buildTocControls(): void {
    this.tocControlsEl.empty();
    const left = this.tocControlsEl.createDiv({ cls: "ykb-home-toc-title-wrap" });
    left.createEl("h3", { text: "知识库目录" });
    left.createSpan({
      cls: "ykb-home-toc-hint",
      text: "支持右键菜单、拖拽编排与快速移动"
    });

    const right = this.tocControlsEl.createDiv({ cls: "ykb-home-toc-tools" });

    const searchBox = right.createDiv({ cls: "ykb-search-box ykb-home-search-box" });
    const sIcon = searchBox.createSpan({ cls: "ykb-search-icon" });
    setIcon(sIcon, "search");
    this.tocSearchInputEl = searchBox.createEl("input", {
      type: "text",
      cls: "ykb-search-input",
      placeholder: "筛选目录..."
    });
    this.tocSearchInputEl.value = this.searchQuery;

    this.tocClearBtnEl = searchBox.createEl("button", {
      cls: "ykb-search-clear",
      attr: { "aria-label": "清空筛选" }
    });
    setIcon(this.tocClearBtnEl, "x");
    this.tocClearBtnEl.toggle(this.searchQuery.length > 0);

    this.tocSearchInputEl.addEventListener("input", () => {
      this.searchQuery = this.tocSearchInputEl.value;
      this.tocClearBtnEl.toggle(this.searchQuery.length > 0);
      this.renderTocBody();
    });

    this.tocClearBtnEl.addEventListener("click", () => {
      this.searchQuery = "";
      this.tocSearchInputEl.value = "";
      this.tocClearBtnEl.hide();
      this.renderTocBody();
      this.tocSearchInputEl.focus();
    });

    this.collapseToggleBtnEl = right.createEl("button", {
      cls: "clickable-icon",
      attr: { "aria-label": "全部折叠/展开", title: "全部折叠/展开" }
    });
    setIcon(this.collapseToggleBtnEl, "chevrons-down-up");
    this.collapseToggleBtnEl.addEventListener("click", () => {
      const snap = this.resolveSnapshot();
      if (!snap) return;
      if (this.collapsedKeys.size > 0) {
        this.collapsedKeys.clear();
      } else {
        for (const n of snap.nodeByKey.values()) {
          if (n.children.length > 0 || n.kind === "group") {
            this.collapsedKeys.add(n.key);
          }
        }
      }
      this.updateCollapseToggleIcon();
      this.renderTocBody();
    });

    const modeGroup = right.createDiv({ cls: "ykb-segmented" });
    const treeBtn = modeGroup.createEl("button", {
      text: "目录树",
      cls: this.tocMode === "tree" ? "is-active" : ""
    });
    const cardsBtn = modeGroup.createEl("button", {
      text: "章节卡片",
      cls: this.tocMode === "cards" ? "is-active" : ""
    });

    treeBtn.addEventListener("click", () => {
      if (this.tocMode !== "tree") {
        this.tocMode = "tree";
        treeBtn.addClass("is-active");
        cardsBtn.removeClass("is-active");
        this.collapseToggleBtnEl.show();
        this.renderTocBody();
      }
    });
    cardsBtn.addEventListener("click", () => {
      if (this.tocMode !== "cards") {
        this.tocMode = "cards";
        cardsBtn.addClass("is-active");
        treeBtn.removeClass("is-active");
        this.collapseToggleBtnEl.hide();
        this.renderTocBody();
      }
    });
  }

  private updateCollapseToggleIcon(): void {
    if (!this.collapseToggleBtnEl) return;
    const anyCollapsed = this.collapsedKeys.size > 0;
    setIcon(this.collapseToggleBtnEl, anyCollapsed ? "chevrons-up-down" : "chevrons-down-up");
    this.collapseToggleBtnEl.setAttr("title", anyCollapsed ? "全部展开" : "全部折叠");
  }

  render(): void {
    const snap = this.resolveSnapshot();
    this.renderTopBar(snap);
    this.renderHero(snap);
    this.renderRecent(snap);
    this.updateCollapseToggleIcon();
    this.renderTocBody();
    const leafWithHeader = this.leaf as unknown as { updateHeader?: () => void };
    leafWithHeader.updateHeader?.();
  }

  private renderTopBar(snap: KBSnapshot | null): void {
    this.headerNavEl.empty();

    const backBtn = this.headerNavEl.createEl("button", {
      cls: "ykb-home-back-btn"
    });
    const backIcon = backBtn.createSpan();
    setIcon(backIcon, "arrow-left");
    backBtn.createSpan({ text: "知识库书架" });
    backBtn.addEventListener("click", () => {
      void this.plugin.openKBShelfView();
    });

    if (!snap) return;

    const actions = this.headerNavEl.createDiv({ cls: "ykb-home-actions" });

    const newDocBtn = actions.createEl("button", { text: "+ 新建文档", cls: "mod-cta" });
    newDocBtn.addEventListener("click", () => {
      new InputNameModal(this.app, {
        title: `在「${snap.manifest.title}」新建文档`,
        placeholder: "输入文档标题...",
        confirmText: "创建",
        onSubmit: async (title) => {
          await this.plugin.operations.createDocument(snap.manifest.id, null, title, true);
        }
      }).open();
    });

    const newGroupBtn = actions.createEl("button", { text: "+ 新建分组" });
    newGroupBtn.addEventListener("click", () => {
      new InputNameModal(this.app, {
        title: `在「${snap.manifest.title}」新建分组`,
        placeholder: "输入分组名称...",
        confirmText: "创建",
        onSubmit: async (name) => {
          await this.plugin.operations.createGroup(snap.manifest.id, null, name);
        }
      }).open();
    });

    const undoPeek = this.plugin.operations.undoManager.peek(snap.manifest.id);
    const undoBtn = actions.createEl("button", {
      cls: "clickable-icon ykb-toolbar-btn",
      attr: {
        "aria-label": undoPeek ? `撤销：${undoPeek.label}` : "暂无可撤销操作",
        title: undoPeek ? `撤销：${undoPeek.label}` : "暂无可撤销操作"
      }
    });
    setIcon(undoBtn, "undo-2");
    undoBtn.disabled = !undoPeek;
    undoBtn.addEventListener("click", () => {
      void this.plugin.operations.undoLastAction(snap.manifest.id);
    });

    const sidebarBtn = actions.createEl("button", {
      cls: "clickable-icon",
      attr: { "aria-label": "在侧边栏打开", title: "在侧边栏打开" }
    });
    setIcon(sidebarBtn, "panel-left");
    sidebarBtn.addEventListener("click", () => {
      void (async () => {
        await this.plugin.store.setActiveKB(snap.manifest.id);
        await this.plugin.activateSidebarView();
      })();
    });

    const localizeBtn = actions.createEl("button", {
      cls: "clickable-icon",
      attr: { "aria-label": "将本库远程图片下载到本地", title: "将本库远程图片下载到本地" }
    });
    setIcon(localizeBtn, "image-down");
    localizeBtn.addEventListener("click", () => {
      void this.plugin.runLocalizeKBImages(snap.manifest.id);
    });

    const cleanBtn = actions.createEl("button", {
      cls: "clickable-icon",
      attr: { "aria-label": "清理孤立图片附件", title: "扫描并清理孤立图片附件" }
    });
    setIcon(cleanBtn, "eraser");
    cleanBtn.addEventListener("click", () => {
      void this.plugin.openOrphanAssetsCleaner(snap.manifest.id);
    });

    const editBtn = actions.createEl("button", {
      cls: "clickable-icon",
      attr: { "aria-label": "知识库设置", title: "知识库设置" }
    });
    setIcon(editBtn, "settings-2");
    editBtn.addEventListener("click", () => {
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
          await this.plugin.openKBShelfView();
        }
      ).open();
    });
  }

  private renderHero(snap: KBSnapshot | null): void {
    this.heroEl.empty();
    if (!snap) {
      const empty = this.heroEl.createDiv({ cls: "ykb-empty-state" });
      empty.createDiv({ cls: "ykb-empty-title", text: "知识库不存在或已被移除" });
      empty
        .createEl("button", { text: "返回知识库书架", cls: "mod-cta" })
        .addEventListener("click", () => void this.plugin.openKBShelfView());
      return;
    }

    const banner = this.heroEl.createDiv({ cls: "ykb-home-banner" });
    applyCoverVisual(this.app, banner, snap.manifest.cover);

    const info = this.heroEl.createDiv({ cls: "ykb-home-hero-body" });
    const iconBox = info.createDiv({ cls: "ykb-home-hero-icon" });
    renderIconOrEmoji(iconBox, snap.manifest.icon, "book-open");

    const textCol = info.createDiv({ cls: "ykb-home-hero-text" });
    textCol.createEl("h1", { cls: "ykb-home-title", text: snap.manifest.title });
    textCol.createDiv({
      cls: "ykb-home-desc",
      text: snap.manifest.description || "点击右上角设置可编辑知识库简介、图标与封面。"
    });

    const pills = textCol.createDiv({ cls: "ykb-home-stats" });
    pills.createSpan({ cls: "ykb-pill", text: `${snap.stats.docCount} 篇文档` });
    if (snap.stats.groupCount > 0) {
      pills.createSpan({ cls: "ykb-pill", text: `${snap.stats.groupCount} 个分组` });
    }
    pills.createSpan({
      cls: "ykb-pill",
      text: `更新于 ${formatRelativeTime(snap.stats.latestMtime || snap.manifest.updatedAt)}`
    });
    pills.createSpan({ cls: "ykb-pill ykb-pill-mono", text: snap.registration.rootPath });
  }

  private renderRecent(snap: KBSnapshot | null): void {
    this.recentEl.empty();
    if (!snap) return;
    const recentDocs = getRecentDocs(snap.roots, 4);
    if (recentDocs.length === 0) return;

    this.recentEl.createDiv({ cls: "ykb-home-subhead", text: "最近更新" });
    const list = this.recentEl.createDiv({ cls: "ykb-home-recent-grid" });

    for (const doc of recentDocs) {
      const chip = list.createDiv({ cls: "ykb-recent-chip" });
      const iconSpan = chip.createSpan({ cls: "ykb-recent-icon" });
      if (doc.color) iconSpan.addClass(`ykb-color-${doc.color}`);
      renderIconOrEmoji(iconSpan, doc.icon, "file-text");
      chip.createSpan({ cls: "ykb-recent-name", text: doc.name });
      if (doc.mtime) {
        chip.createSpan({ cls: "ykb-recent-time", text: formatRelativeTime(doc.mtime) });
      }
      chip.addEventListener("click", () => {
        if (doc.filePath) {
          void this.plugin.operations.openDocument(doc.filePath);
        }
      });
    }
  }

  private renderTocBody(): void {
    this.tocBodyEl.empty();
    const snap = this.resolveSnapshot();
    if (!snap) return;

    if (snap.roots.length === 0) {
      const empty = this.tocBodyEl.createDiv({ cls: "ykb-empty-state" });
      empty.createEl("p", {
        cls: "ykb-empty-desc",
        text: "该知识库暂无文档，点击上方「+ 新建文档」开始构建知识目录。"
      });
      return;
    }

    const filtered = filterKBTree(snap.roots, this.searchQuery);
    if (filtered.nodes.length === 0) {
      const empty = this.tocBodyEl.createDiv({ cls: "ykb-empty-state" });
      empty.createEl("p", {
        cls: "ykb-empty-desc",
        text: `未找到包含「${this.searchQuery.trim()}」的文档`
      });
      return;
    }

    if (this.tocMode === "cards") {
      this.renderTocCards(snap, filtered.nodes);
    } else {
      const treeWrap = this.tocBodyEl.createDiv({ cls: "ykb-home-tree" });
      const isFiltering = this.searchQuery.trim().length > 0;
      for (let i = 0; i < filtered.nodes.length; i++) {
        const node = filtered.nodes[i];
        if (!node) continue;
        this.renderTocTreeNode(
          treeWrap,
          snap,
          node,
          i,
          filtered.nodes.length,
          isFiltering,
          filtered.matchedKeys
        );
      }
    }
  }

  private renderTocTreeNode(
    container: HTMLElement,
    snap: KBSnapshot,
    node: KBTreeNode,
    siblingIndex: number,
    siblingTotal: number,
    isFiltering: boolean,
    matchedKeys: Set<string>
  ): void {
    const kbId = snap.manifest.id;
    const hasChildren = node.children.length > 0;
    const isExpandable = hasChildren || node.kind === "group";
    const isExpanded = isFiltering ? true : !this.collapsedKeys.has(node.key);

    const row = container.createDiv({ cls: "ykb-home-tree-row" });
    row.style.paddingLeft = `${10 + node.depth * 20}px`;
    if (node.kind === "group") row.addClass("is-group");
    if (isFiltering && matchedKeys.has(node.key)) row.addClass("is-search-match");

    const chevron = row.createSpan({ cls: "ykb-row-chevron" });
    if (isExpandable) {
      setIcon(chevron, isExpanded ? "chevron-down" : "chevron-right");
      chevron.addEventListener("click", (e) => {
        e.stopPropagation();
        if (this.collapsedKeys.has(node.key)) {
          this.collapsedKeys.delete(node.key);
        } else {
          this.collapsedKeys.add(node.key);
        }
        this.updateCollapseToggleIcon();
        this.renderTocBody();
      });
    } else {
      chevron.addClass("is-leaf-spacer");
    }

    const iconEl = row.createSpan({ cls: "ykb-row-icon" });
    if (node.color) {
      iconEl.addClass(`ykb-color-${node.color}`);
    }
    if (node.icon) {
      renderIconOrEmoji(iconEl, node.icon, "file-text");
    } else if (node.kind === "group") {
      setIcon(iconEl, isExpanded ? "folder-open" : "folder");
    } else if (hasChildren) {
      setIcon(iconEl, "file-stack");
    } else {
      setIcon(iconEl, "file-text");
    }

    row.createSpan({ cls: "ykb-home-row-title", text: node.name });

    if (hasChildren) {
      row.createSpan({ cls: "ykb-row-count", text: `${node.children.length} 项` });
    }

    // Hover architecture quick-action bar
    const actions = row.createDiv({ cls: "ykb-home-row-actions" });

    if (!isFiltering && siblingIndex > 0) {
      const upBtn = actions.createEl("button", {
        cls: "clickable-icon ykb-row-action-btn",
        attr: { "aria-label": "上移", title: "上移一位" }
      });
      setIcon(upBtn, "arrow-up");
      upBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void this.plugin.operations.shiftNodeOrder(kbId, node.key, "up");
      });
    }

    if (!isFiltering && siblingIndex < siblingTotal - 1) {
      const downBtn = actions.createEl("button", {
        cls: "clickable-icon ykb-row-action-btn",
        attr: { "aria-label": "下移", title: "下移一位" }
      });
      setIcon(downBtn, "arrow-down");
      downBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void this.plugin.operations.shiftNodeOrder(kbId, node.key, "down");
      });
    }

    const moveBtn = actions.createEl("button", {
      cls: "clickable-icon ykb-row-action-btn",
      attr: { "aria-label": "移动到...", title: "移动到指定父节点..." }
    });
    setIcon(moveBtn, "folder-symlink");
    moveBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      promptMoveNodeToParent(this.plugin, snap, node);
    });

    const addBtn = actions.createEl("button", {
      cls: "clickable-icon ykb-row-action-btn",
      attr: { "aria-label": "新建子文档", title: "新建子文档" }
    });
    setIcon(addBtn, "plus");
    addBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      new InputNameModal(this.app, {
        title: `在「${node.name}」下新建子文档`,
        placeholder: "输入子文档标题...",
        confirmText: "创建",
        onSubmit: async (title) => {
          await this.plugin.operations.createDocument(kbId, node.key, title, true);
        }
      }).open();
    });

    const moreBtn = actions.createEl("button", {
      cls: "clickable-icon ykb-row-action-btn",
      attr: { "aria-label": "更多操作", title: "更多操作" }
    });
    setIcon(moreBtn, "more-horizontal");
    moreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openKBNodeContextMenu(this.plugin, e, snap, node);
    });

    row.addEventListener("click", (e) => {
      if (node.filePath) {
        void this.plugin.operations.openDocument(node.filePath, e.ctrlKey || e.metaKey);
      } else if (isExpandable) {
        if (this.collapsedKeys.has(node.key)) {
          this.collapsedKeys.delete(node.key);
        } else {
          this.collapsedKeys.add(node.key);
        }
        this.updateCollapseToggleIcon();
        this.renderTocBody();
      }
    });

    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openKBNodeContextMenu(this.plugin, e, snap, node);
    });

    row.setAttr("draggable", isFiltering ? "false" : "true");
    if (!isFiltering) {
      this.bindRowDragDrop(row, kbId, node);
    }

    if (isExpandable && isExpanded && hasChildren) {
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (!child) continue;
        this.renderTocTreeNode(
          container,
          snap,
          child,
          i,
          node.children.length,
          isFiltering,
          matchedKeys
        );
      }
    }
  }

  private bindRowDragDrop(row: HTMLElement, kbId: string, node: KBTreeNode): void {
    row.addEventListener("dragstart", (e) => {
      this.draggedKey = node.key;
      row.addClass("is-dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", node.key);
      }
    });

    row.addEventListener("dragend", () => {
      row.removeClass("is-dragging");
      this.draggedKey = null;
      this.clearDropIndicator();
    });

    row.addEventListener("dragover", (e) => {
      if (!this.draggedKey || this.draggedKey === node.key) return;
      if (isDescendantOrSelf(this.draggedKey, node.key)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";

      const rect = row.getBoundingClientRect();
      const ratio = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
      let pos: DropPosition = "inside";
      if (ratio < 0.25) pos = "before";
      else if (ratio > 0.75) pos = "after";

      if (
        !this.activeDropTarget ||
        this.activeDropTarget.el !== row ||
        this.activeDropTarget.position !== pos
      ) {
        this.clearDropIndicator();
        row.addClass(`ykb-drop-${pos}`);
        this.activeDropTarget = { el: row, key: node.key, position: pos };
      }
    });

    row.addEventListener("dragleave", (e) => {
      const related = e.relatedTarget as Node | null;
      if (related && row.contains(related)) return;
      if (this.activeDropTarget?.el === row) {
        this.clearDropIndicator();
      }
    });

    row.addEventListener("drop", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const sourceKey = this.draggedKey;
      const dropPos = this.activeDropTarget?.key === node.key ? this.activeDropTarget.position : "inside";
      this.draggedKey = null;
      this.clearDropIndicator();
      if (sourceKey && sourceKey !== node.key) {
        void this.plugin.operations.moveNode(kbId, sourceKey, node.key, dropPos);
      }
    });
  }

  private clearDropIndicator(): void {
    if (this.activeDropTarget) {
      this.activeDropTarget.el.removeClass("ykb-drop-before", "ykb-drop-inside", "ykb-drop-after");
      this.activeDropTarget = null;
    }
  }

  private renderTocCards(snap: KBSnapshot, nodes: KBTreeNode[]): void {
    const grid = this.tocBodyEl.createDiv({ cls: "ykb-home-cards-grid" });

    for (const chapter of nodes) {
      const card = grid.createDiv({ cls: "ykb-chapter-card" });
      card.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openKBNodeContextMenu(this.plugin, e, snap, chapter);
      });

      const header = card.createDiv({ cls: "ykb-chapter-card-head" });

      const iconEl = header.createSpan({ cls: "ykb-row-icon" });
      if (chapter.color) {
        iconEl.addClass(`ykb-color-${chapter.color}`);
      }
      renderIconOrEmoji(
        iconEl,
        chapter.icon,
        chapter.kind === "group" ? "folder" : chapter.children.length > 0 ? "file-stack" : "file-text"
      );

      const titleEl = header.createDiv({ cls: "ykb-chapter-card-title", text: chapter.name });
      if (chapter.filePath) {
        titleEl.addClass("is-clickable");
        header.addEventListener("click", () => {
          if (chapter.filePath) {
            void this.plugin.operations.openDocument(chapter.filePath);
          }
        });
      }

      const addBtn = header.createEl("button", {
        cls: "clickable-icon ykb-chapter-add",
        attr: { "aria-label": "新建子文档", title: "新建子文档" }
      });
      setIcon(addBtn, "plus");
      addBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        new InputNameModal(this.app, {
          title: `在「${chapter.name}」下新建子文档`,
          placeholder: "输入子文档标题...",
          confirmText: "创建",
          onSubmit: async (title) => {
            await this.plugin.operations.createDocument(snap.manifest.id, chapter.key, title, true);
          }
        }).open();
      });

      const listEl = card.createDiv({ cls: "ykb-chapter-card-list" });
      if (chapter.children.length === 0) {
        listEl.createDiv({
          cls: "ykb-chapter-empty",
          text: chapter.filePath ? "独立文档，暂无子页面" : "空分组"
        });
      } else {
        for (const child of chapter.children) {
          const item = listEl.createDiv({ cls: "ykb-chapter-child-item" });
          item.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            e.stopPropagation();
            openKBNodeContextMenu(this.plugin, e, snap, child);
          });
          const cIcon = item.createSpan({ cls: "ykb-row-icon" });
          if (child.color) {
            cIcon.addClass(`ykb-color-${child.color}`);
          }
          renderIconOrEmoji(
            cIcon,
            child.icon,
            child.kind === "group" ? "folder" : "file-text"
          );
          item.createSpan({ cls: "ykb-chapter-child-name", text: child.name });
          if (child.children.length > 0) {
            item.createSpan({
              cls: "ykb-row-count",
              text: `${child.children.length}`
            });
          }
          if (child.filePath) {
            item.addClass("is-clickable");
            item.addEventListener("click", () => {
              if (child.filePath) {
                void this.plugin.operations.openDocument(child.filePath);
              }
            });
          }
        }
      }
    }
  }

  private openTocBlankMenu(e: MouseEvent, snap: KBSnapshot): void {
    const kbId = snap.manifest.id;
    const menu = new Menu();
    menu.addItem((item) =>
      item
        .setTitle("新建文档（文件）")
        .setIcon("file-plus")
        .onClick(() => {
          new InputNameModal(this.app, {
            title: "新建文档",
            placeholder: "输入文档标题...",
            confirmText: "创建",
            onSubmit: async (title) => {
              await this.plugin.operations.createDocument(kbId, null, title, true);
            }
          }).open();
        })
    );
    menu.addItem((item) =>
      item
        .setTitle("新建分组（文件夹）")
        .setIcon("folder-plus")
        .onClick(() => {
          new InputNameModal(this.app, {
            title: "新建分组",
            placeholder: "输入分组名称...",
            confirmText: "创建",
            onSubmit: async (name) => {
              await this.plugin.operations.createGroup(kbId, null, name);
            }
          }).open();
        })
    );
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle("将本库远程图片下载到本地")
        .setIcon("image-down")
        .onClick(() => void this.plugin.runLocalizeKBImages(kbId))
    );
    menu.addItem((item) =>
      item
        .setTitle("清理孤立图片附件...")
        .setIcon("eraser")
        .onClick(() => void this.plugin.openOrphanAssetsCleaner(kbId))
    );
    menu.showAtMouseEvent(e);
  }
}
