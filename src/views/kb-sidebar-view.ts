import { ItemView, Menu, Notice, WorkspaceLeaf, setIcon } from "obsidian";
import type { DropPosition, KBSnapshot, KBTreeNode } from "../types";
import { filterKBTree } from "../core/tree-filter";
import { getRangeKeys } from "../core/batch-utils";
import { isDescendantOrSelf } from "../core/move-planner";
import type YuqueKBPlugin from "../main";
import {
  ConfirmModal,
  CreateKBModal,
  EditKBModal,
  InputNameModal,
  QuickSwitchKBModal,
  TargetKBSuggestModal
} from "../modals/kb-modals";
import { openKBNodeContextMenu } from "./node-context-menu";

export const VIEW_TYPE_KB_SIDEBAR = "yuque-kb-sidebar";

export class KBSidebarView extends ItemView {
  private unsubscribe: (() => void) | null = null;
  private headerEl!: HTMLElement;
  private searchWrapEl!: HTMLElement;
  private searchInputEl!: HTMLInputElement;
  private clearSearchBtn!: HTMLElement;
  private treeContainerEl!: HTMLElement;
  private batchBarEl!: HTMLElement;
  private rootDropZoneEl!: HTMLElement;

  private filterQuery = "";
  private batchMode = false;
  private selectedKeys = new Set<string>();
  private lastSelectedKey: string | null = null;
  private visibleNodeKeys: string[] = [];
  private draggedKey: string | null = null;
  private activeDropTarget: { el: HTMLElement; key: string; position: DropPosition } | null = null;
  private autoExpandTimer: number | null = null;
  private autoExpandTargetKey: string | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: YuqueKBPlugin
  ) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_KB_SIDEBAR;
  }

  getDisplayText(): string {
    return "语雀知识库";
  }

  getIcon(): string {
    return "book-open";
  }

  async onOpen(): Promise<void> {
    const root = this.containerEl.children[1] as HTMLElement;
    root.empty();
    root.addClass("ykb-sidebar-root");

    this.headerEl = root.createDiv({ cls: "ykb-header" });
    this.searchWrapEl = root.createDiv({ cls: "ykb-search-wrap" });
    this.buildSearchBar();
    this.treeContainerEl = root.createDiv({ cls: "ykb-tree-container" });
    this.treeContainerEl.addEventListener("contextmenu", (e) => {
      if (e.defaultPrevented) return;
      e.preventDefault();
      this.openTreeBlankContextMenu(e);
    });
    this.batchBarEl = root.createDiv({ cls: "ykb-batch-bar" });
    this.batchBarEl.hide();
    this.rootDropZoneEl = root.createDiv({
      cls: "ykb-root-drop-zone",
      text: "拖放至此处移回知识库根目录"
    });
    this.bindRootDropZone();

    this.unsubscribe = this.plugin.store.subscribe(() => {
      this.render();
    });
    this.render();
  }

  async onClose(): Promise<void> {
    this.clearAutoExpandTimer();
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private buildSearchBar(): void {
    this.searchWrapEl.empty();
    const box = this.searchWrapEl.createDiv({ cls: "ykb-search-box" });
    const iconSpan = box.createSpan({ cls: "ykb-search-icon" });
    setIcon(iconSpan, "search");

    this.searchInputEl = box.createEl("input", {
      type: "text",
      cls: "ykb-search-input",
      placeholder: "筛选当前知识库文档..."
    });
    this.searchInputEl.value = this.filterQuery;

    this.clearSearchBtn = box.createEl("button", {
      cls: "ykb-search-clear",
      attr: { "aria-label": "清空筛选" }
    });
    setIcon(this.clearSearchBtn, "x");
    this.clearSearchBtn.toggle(this.filterQuery.length > 0);

    this.searchInputEl.addEventListener("input", () => {
      this.filterQuery = this.searchInputEl.value;
      this.clearSearchBtn.toggle(this.filterQuery.length > 0);
      this.renderTree();
    });

    this.clearSearchBtn.addEventListener("click", () => {
      this.filterQuery = "";
      this.searchInputEl.value = "";
      this.clearSearchBtn.hide();
      this.renderTree();
      this.searchInputEl.focus();
    });
  }

  private bindRootDropZone(): void {
    this.rootDropZoneEl.hide();

    this.rootDropZoneEl.addEventListener("dragover", (e) => {
      if (!this.draggedKey || this.filterQuery.trim()) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      this.rootDropZoneEl.addClass("is-drag-over");
    });

    this.rootDropZoneEl.addEventListener("dragleave", () => {
      this.rootDropZoneEl.removeClass("is-drag-over");
    });

    this.rootDropZoneEl.addEventListener("drop", (e) => {
      e.preventDefault();
      this.rootDropZoneEl.removeClass("is-drag-over");
      const snapshot = this.plugin.store.getActiveSnapshot();
      const sourceKey = this.draggedKey;
      this.endDragState();
      if (snapshot && sourceKey) {
        void this.plugin.operations.moveNodeToRoot(snapshot.manifest.id, sourceKey);
      }
    });
  }

  render(): void {
    this.renderHeader();
    this.renderTree();
    this.renderBatchBar();
  }

  private renderHeader(): void {
    this.headerEl.empty();
    const activeSnap = this.plugin.store.getActiveSnapshot();
    const allSnaps = this.plugin.store.getAllSnapshots();

    const switcherBtn = this.headerEl.createEl("button", {
      cls: "ykb-switcher-btn",
      attr: { "aria-label": "切换知识库" }
    });

    const iconEl = switcherBtn.createSpan({ cls: "ykb-switcher-icon" });
    this.renderNodeIcon(iconEl, activeSnap?.manifest.icon || "book-open");

    switcherBtn.createSpan({
      cls: "ykb-switcher-title",
      text: activeSnap ? activeSnap.manifest.title : "选择或创建知识库"
    });

    const chevronEl = switcherBtn.createSpan({ cls: "ykb-switcher-chevron" });
    setIcon(chevronEl, "chevrons-up-down");

    switcherBtn.addEventListener("click", (e) => {
      this.openKBSwitcherMenu(e, allSnaps, activeSnap);
    });

    const actions = this.headerEl.createDiv({ cls: "ykb-header-actions" });

    this.createToolbarBtn(actions, "layout-grid", "知识库书架", () => {
      void this.plugin.openKBShelfView();
    });

    if (activeSnap) {
      this.createToolbarBtn(actions, "file-plus", "新建文档", () => {
        this.promptNewDocument(activeSnap.manifest.id, null);
      });
      this.createToolbarBtn(actions, "folder-plus", "新建分组", () => {
        this.promptNewGroup(activeSnap.manifest.id, null);
      });

      const undoPeek = this.plugin.operations.undoManager.peek(activeSnap.manifest.id);
      const undoBtn = this.createToolbarBtn(
        actions,
        "undo-2",
        undoPeek ? `撤销：${undoPeek.label}` : "暂无可撤销操作",
        () => {
          void this.plugin.operations.undoLastAction(activeSnap.manifest.id);
        }
      );
      undoBtn.disabled = !undoPeek;

      const batchBtn = this.createToolbarBtn(
        actions,
        "check-square",
        this.batchMode ? "退出批量选择" : "批量选择操作",
        () => {
          this.batchMode = !this.batchMode;
          if (!this.batchMode) {
            this.selectedKeys.clear();
            this.lastSelectedKey = null;
          }
          this.render();
        }
      );
      if (this.batchMode) batchBtn.addClass("is-active");

      const anyExpanded = this.plugin.store.hasAnyExpanded(activeSnap.manifest.id);
      this.createToolbarBtn(
        actions,
        anyExpanded ? "chevrons-down-up" : "chevrons-up-down",
        anyExpanded ? "全部折叠" : "全部展开",
        () => {
          if (anyExpanded) {
            this.plugin.store.collapseAll(activeSnap.manifest.id);
          } else {
            this.plugin.store.expandAll(activeSnap.manifest.id);
          }
        }
      );
      this.createToolbarBtn(actions, "settings-2", "知识库设置", () => {
        this.openEditKBModal(activeSnap);
      });
    } else {
      this.createToolbarBtn(actions, "plus", "新建知识库", () => {
        this.openCreateKBModal("new");
      });
    }
  }

  private createToolbarBtn(
    parent: HTMLElement,
    icon: string,
    label: string,
    onClick: () => void
  ): HTMLButtonElement {
    const btn = parent.createEl("button", {
      cls: "clickable-icon ykb-toolbar-btn",
      attr: { "aria-label": label, title: label }
    });
    setIcon(btn, icon);
    btn.addEventListener("click", onClick);
    return btn;
  }

  private openKBSwitcherMenu(
    e: MouseEvent,
    allSnaps: KBSnapshot[],
    activeSnap: KBSnapshot | null
  ): void {
    const menu = new Menu();

    if (allSnaps.length > 0) {
      const sorted = [...allSnaps].sort((a, b) => {
        if (Boolean(a.registration.pinned) !== Boolean(b.registration.pinned)) {
          return a.registration.pinned ? -1 : 1;
        }
        return 0;
      });

      for (const snap of sorted) {
        menu.addItem((item) => {
          const prefix = snap.registration.pinned ? "📌 " : "";
          item
            .setTitle(`${prefix}${snap.manifest.title} (${snap.stats.docCount})`)
            .setIcon("book-open")
            .setChecked(activeSnap?.manifest.id === snap.manifest.id)
            .onClick(async () => {
              await this.plugin.store.setActiveKB(snap.manifest.id);
            });
        });
      }
      menu.addSeparator();
    }

    if (allSnaps.length > 1) {
      menu.addItem((item) => {
        item
          .setTitle("快速切换知识库...")
          .setIcon("search")
          .onClick(() => {
            new QuickSwitchKBModal(this.app, allSnaps, (id) => {
              void this.plugin.store.setActiveKB(id);
            }).open();
          });
      });
    }

    menu.addItem((item) => {
      item
        .setTitle("打开知识库书架")
        .setIcon("layout-grid")
        .onClick(() => void this.plugin.openKBShelfView());
    });

    if (activeSnap) {
      menu.addItem((item) => {
        item
          .setTitle("打开当前知识库首页")
          .setIcon("home")
          .onClick(() => void this.plugin.openKBHomeView(activeSnap.manifest.id));
      });
      menu.addItem((item) => {
        item
          .setTitle("将本库远程图片下载到本地")
          .setIcon("image-down")
          .onClick(() => void this.plugin.runLocalizeKBImages(activeSnap.manifest.id));
      });
      menu.addItem((item) => {
        item
          .setTitle("清理孤立图片附件...")
          .setIcon("eraser")
          .onClick(() => void this.plugin.openOrphanAssetsCleaner(activeSnap.manifest.id));
      });
    }

    menu.addSeparator();

    menu.addItem((item) => {
      item
        .setTitle("新建知识库...")
        .setIcon("plus-circle")
        .onClick(() => this.openCreateKBModal("new"));
    });

    menu.addItem((item) => {
      item
        .setTitle("注册已有文件夹为知识库...")
        .setIcon("folder-input")
        .onClick(() => this.openCreateKBModal("existing"));
    });

    menu.addItem((item) => {
      item
        .setTitle("导入语雀 .lakebook 离线包...")
        .setIcon("upload")
        .onClick(() => this.plugin.openImportLakebookModal());
    });

    menu.showAtMouseEvent(e);
  }

  private renderTree(): void {
    this.treeContainerEl.empty();
    const snapshot = this.plugin.store.getActiveSnapshot();

    if (!snapshot) {
      this.searchWrapEl.hide();
      const empty = this.treeContainerEl.createDiv({ cls: "ykb-empty-state" });
      empty.createDiv({
        cls: "ykb-empty-title",
        text: "还没有语雀风格知识库"
      });
      empty.createEl("p", {
        cls: "ykb-empty-desc",
        text: "把任意文件夹变成独立隔离的知识库，享受文档即目录与自由拖拽排序。"
      });
      const btns = empty.createDiv({ cls: "ykb-empty-actions" });
      btns
        .createEl("button", { text: "新建知识库", cls: "mod-cta" })
        .addEventListener("click", () => this.openCreateKBModal("new"));
      btns
        .createEl("button", { text: "注册已有文件夹" })
        .addEventListener("click", () => this.openCreateKBModal("existing"));
      return;
    }

    this.searchWrapEl.show();

    const isFiltering = this.filterQuery.trim().length > 0;
    if (!isFiltering) {
      const homeRow = this.treeContainerEl.createDiv({ cls: "ykb-sidebar-home-row" });
      const homeIcon = homeRow.createSpan({ cls: "ykb-row-icon" });
      setIcon(homeIcon, "home");
      homeRow.createSpan({ cls: "ykb-row-title", text: "知识库首页" });
      homeRow.createSpan({
        cls: "ykb-row-count",
        text: `${snapshot.stats.docCount} 篇`
      });
      homeRow.addEventListener("click", () => {
        void this.plugin.openKBHomeView(snapshot.manifest.id);
      });
    }

    if (snapshot.roots.length === 0) {
      const empty = this.treeContainerEl.createDiv({ cls: "ykb-empty-state" });
      empty.createDiv({
        cls: "ykb-empty-title",
        text: `「${snapshot.manifest.title}」还是空的`
      });
      empty.createEl("p", {
        cls: "ykb-empty-desc",
        text: snapshot.manifest.description || "创建第一篇文档或分组来组织你的知识树。"
      });
      const btns = empty.createDiv({ cls: "ykb-empty-actions" });
      btns
        .createEl("button", { text: "新建文档", cls: "mod-cta" })
        .addEventListener("click", () => this.promptNewDocument(snapshot.manifest.id, null));
      btns
        .createEl("button", { text: "新建分组" })
        .addEventListener("click", () => this.promptNewGroup(snapshot.manifest.id, null));
      return;
    }

    const filtered = filterKBTree(snapshot.roots, this.filterQuery);
    if (filtered.nodes.length === 0) {
      const empty = this.treeContainerEl.createDiv({ cls: "ykb-empty-state" });
      empty.createEl("p", {
        cls: "ykb-empty-desc",
        text: `未找到包含「${this.filterQuery.trim()}」的文档`
      });
      return;
    }

    const listEl = this.treeContainerEl.createDiv({ cls: "ykb-tree-list" });
    const activeFile = this.plugin.store.getActiveFilePath();
    this.visibleNodeKeys = [];

    // Drop stale selection keys if nodes were deleted/renamed
    for (const key of Array.from(this.selectedKeys)) {
      if (!snapshot.nodeByKey.has(key)) {
        this.selectedKeys.delete(key);
      }
    }

    for (const node of filtered.nodes) {
      this.renderNode(listEl, snapshot, node, activeFile, isFiltering, filtered.expandedKeys, filtered.matchedKeys);
    }
  }

  private renderNode(
    container: HTMLElement,
    snapshot: KBSnapshot,
    node: KBTreeNode,
    activeFile: string | null,
    isFiltering: boolean,
    filterExpanded: Set<string>,
    matchedKeys: Set<string>
  ): void {
    const kbId = snapshot.manifest.id;
    const hasChildren = node.children.length > 0;
    const isExpandable = hasChildren || node.kind === "group";
    const isExpanded = isFiltering
      ? filterExpanded.has(node.key)
      : this.plugin.store.isExpanded(kbId, node.key);

    this.visibleNodeKeys.push(node.key);

    const row = container.createDiv({ cls: "ykb-tree-row" });
    row.style.paddingLeft = `${8 + node.depth * 16}px`;
    row.dataset.nodeKey = node.key;

    if (node.filePath && node.filePath === activeFile) {
      row.addClass("is-active");
    }
    if (node.kind === "group") {
      row.addClass("is-group");
    }
    if (isFiltering && matchedKeys.has(node.key)) {
      row.addClass("is-search-match");
    }
    if (this.selectedKeys.has(node.key)) {
      row.addClass("is-selected");
    }

    if (this.batchMode) {
      const cb = row.createEl("input", {
        type: "checkbox",
        cls: "ykb-row-checkbox"
      });
      cb.checked = this.selectedKeys.has(node.key);
      cb.addEventListener("click", (e) => {
        e.stopPropagation();
        this.handleSelectionToggle(node.key, e.shiftKey);
      });
    }

    // Chevron toggle
    const chevron = row.createSpan({ cls: "ykb-row-chevron" });
    if (isExpandable) {
      setIcon(chevron, isExpanded ? "chevron-down" : "chevron-right");
      chevron.addEventListener("click", (e) => {
        e.stopPropagation();
        this.plugin.store.toggleExpanded(kbId, node.key);
      });
    } else {
      chevron.addClass("is-leaf-spacer");
    }

    // Node icon
    const iconSpan = row.createSpan({ cls: "ykb-row-icon" });
    if (node.color) {
      iconSpan.addClass(`ykb-color-${node.color}`);
    }
    if (node.icon) {
      this.renderNodeIcon(iconSpan, node.icon);
    } else if (node.kind === "group") {
      setIcon(iconSpan, isExpanded ? "folder-open" : "folder");
    } else if (hasChildren) {
      setIcon(iconSpan, "file-stack");
    } else {
      setIcon(iconSpan, "file-text");
    }

    // Title
    row.createSpan({ cls: "ykb-row-title", text: node.name });

    if (hasChildren) {
      row.createSpan({ cls: "ykb-row-count", text: String(node.children.length) });
    }

    // Hover quick actions
    const actions = row.createDiv({ cls: "ykb-row-actions" });
    const addBtn = actions.createEl("button", {
      cls: "clickable-icon ykb-row-action-btn",
      attr: { "aria-label": "新建子文档", title: "新建子文档" }
    });
    setIcon(addBtn, "plus");
    addBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.promptNewDocument(kbId, node.key);
    });

    const moreBtn = actions.createEl("button", {
      cls: "clickable-icon ykb-row-action-btn",
      attr: { "aria-label": "更多操作", title: "更多操作" }
    });
    setIcon(moreBtn, "more-horizontal");
    moreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.openNodeContextMenu(e, snapshot, node);
    });

    // Click row (in batchMode: select; otherwise single-click opens doc + expands children)
    row.addEventListener("click", (e) => {
      if (this.batchMode) {
        this.handleSelectionToggle(node.key, e.shiftKey);
        return;
      }
      if (node.kind === "document" && node.filePath) {
        if (hasChildren && !(e.ctrlKey || e.metaKey)) {
          if (!this.plugin.store.isExpanded(kbId, node.key)) {
            this.plugin.store.setExpanded(kbId, node.key, true);
          } else if (activeFile === node.filePath) {
            this.plugin.store.setExpanded(kbId, node.key, false);
          }
        }
        void this.plugin.operations.openDocument(node.filePath, e.ctrlKey || e.metaKey);
      } else if (isExpandable) {
        this.plugin.store.toggleExpanded(kbId, node.key);
      }
    });

    // Middle click opens document in new tab
    row.addEventListener("auxclick", (e) => {
      if (e.button === 1 && node.kind === "document" && node.filePath) {
        e.preventDefault();
        void this.plugin.operations.openDocument(node.filePath, true);
      }
    });

    // Context menu
    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.openNodeContextMenu(e, snapshot, node);
    });

    // Drag & Drop (disabled while filtering or batch selecting)
    const allowDrag = !isFiltering && !this.batchMode;
    row.setAttr("draggable", allowDrag ? "true" : "false");
    if (allowDrag) {
      this.bindDragAndDrop(row, kbId, node);
    }

    // Children
    if (isExpandable && isExpanded && hasChildren) {
      const childWrap = container.createDiv({ cls: "ykb-tree-children" });
      for (const child of node.children) {
        this.renderNode(
          childWrap,
          snapshot,
          child,
          activeFile,
          isFiltering,
          filterExpanded,
          matchedKeys
        );
      }
    }
  }

  private bindDragAndDrop(row: HTMLElement, kbId: string, node: KBTreeNode): void {
    row.addEventListener("dragstart", (e) => {
      this.draggedKey = node.key;
      row.addClass("is-dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", node.key);
      }
      if (node.parentKey !== null) {
        this.rootDropZoneEl.show();
      }
    });

    row.addEventListener("dragend", () => {
      row.removeClass("is-dragging");
      this.endDragState();
    });

    row.addEventListener("dragover", (e) => {
      if (!this.draggedKey || this.draggedKey === node.key) return;
      if (isDescendantOrSelf(this.draggedKey, node.key)) return;

      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";

      const rect = row.getBoundingClientRect();
      const ratio = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
      let position: DropPosition = "inside";
      if (ratio < 0.25) {
        position = "before";
      } else if (ratio > 0.75) {
        position = "after";
      }

      this.setDropIndicator(row, node.key, position);

      if (position === "inside" && !this.plugin.store.isExpanded(kbId, node.key)) {
        if (this.autoExpandTargetKey !== node.key) {
          this.clearAutoExpandTimer();
          this.autoExpandTargetKey = node.key;
          this.autoExpandTimer = window.setTimeout(() => {
            this.plugin.store.setExpanded(kbId, node.key, true);
          }, 600);
        }
      } else {
        this.clearAutoExpandTimer();
      }
    });

    row.addEventListener("dragleave", (e) => {
      const related = e.relatedTarget as Node | null;
      if (related && row.contains(related)) return;
      if (this.activeDropTarget?.el === row) {
        this.clearDropIndicator();
      }
      if (this.autoExpandTargetKey === node.key) {
        this.clearAutoExpandTimer();
      }
    });

    row.addEventListener("drop", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const sourceKey = this.draggedKey;
      const dropPos = this.activeDropTarget?.key === node.key ? this.activeDropTarget.position : "inside";
      this.endDragState();
      if (!sourceKey || sourceKey === node.key) return;
      void this.plugin.operations.moveNode(kbId, sourceKey, node.key, dropPos);
    });
  }

  private setDropIndicator(el: HTMLElement, key: string, position: DropPosition): void {
    if (
      this.activeDropTarget &&
      this.activeDropTarget.el === el &&
      this.activeDropTarget.position === position
    ) {
      return;
    }
    this.clearDropIndicator();
    el.addClass(`ykb-drop-${position}`);
    this.activeDropTarget = { el, key, position };
  }

  private clearDropIndicator(): void {
    if (this.activeDropTarget) {
      this.activeDropTarget.el.removeClass("ykb-drop-before", "ykb-drop-inside", "ykb-drop-after");
      this.activeDropTarget = null;
    }
  }

  private clearAutoExpandTimer(): void {
    if (this.autoExpandTimer !== null) {
      window.clearTimeout(this.autoExpandTimer);
      this.autoExpandTimer = null;
    }
    this.autoExpandTargetKey = null;
  }

  private endDragState(): void {
    this.draggedKey = null;
    this.clearDropIndicator();
    this.clearAutoExpandTimer();
    this.rootDropZoneEl.hide();
  }

  private openTreeBlankContextMenu(e: MouseEvent): void {
    const activeSnap = this.plugin.store.getActiveSnapshot();
    const menu = new Menu();

    if (activeSnap) {
      const kbId = activeSnap.manifest.id;
      menu.addItem((item) =>
        item
          .setTitle("新建文档（文件）")
          .setIcon("file-plus")
          .onClick(() => this.promptNewDocument(kbId, null))
      );
      menu.addItem((item) =>
        item
          .setTitle("新建分组（文件夹）")
          .setIcon("folder-plus")
          .onClick(() => this.promptNewGroup(kbId, null))
      );
      menu.addSeparator();
      menu.addItem((item) =>
        item
          .setTitle("打开知识库首页")
          .setIcon("home")
          .onClick(() => void this.plugin.openKBHomeView(kbId))
      );
      menu.addItem((item) =>
        item
          .setTitle("打开知识库书架")
          .setIcon("layout-grid")
          .onClick(() => void this.plugin.openKBShelfView())
      );
      menu.addSeparator();
      menu.addItem((item) =>
        item
          .setTitle("全部展开")
          .setIcon("chevrons-up-down")
          .onClick(() => this.plugin.store.expandAll(kbId))
      );
      menu.addItem((item) =>
        item
          .setTitle("全部折叠")
          .setIcon("chevrons-down-up")
          .onClick(() => this.plugin.store.collapseAll(kbId))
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
      menu.addItem((item) =>
        item
          .setTitle("知识库设置")
          .setIcon("settings-2")
          .onClick(() => this.openEditKBModal(activeSnap))
      );
    } else {
      menu.addItem((item) =>
        item
          .setTitle("新建知识库...")
          .setIcon("plus-circle")
          .onClick(() => this.openCreateKBModal("new"))
      );
      menu.addItem((item) =>
        item
          .setTitle("注册已有文件夹为知识库...")
          .setIcon("folder-input")
          .onClick(() => this.openCreateKBModal("existing"))
      );
    }

    menu.showAtMouseEvent(e);
  }

  private openNodeContextMenu(e: MouseEvent, snapshot: KBSnapshot, node: KBTreeNode): void {
    openKBNodeContextMenu(this.plugin, e, snapshot, node);
  }

  private promptNewDocument(kbId: string, parentKey: string | null): void {
    new InputNameModal(this.app, {
      title: parentKey ? "新建子文档" : "新建文档",
      placeholder: "输入文档标题...",
      confirmText: "创建",
      onSubmit: async (title) => {
        await this.plugin.operations.createDocument(kbId, parentKey, title, true);
      }
    }).open();
  }

  private promptNewGroup(kbId: string, parentKey: string | null): void {
    new InputNameModal(this.app, {
      title: parentKey ? "新建子分组" : "新建分组",
      placeholder: "输入分组名称...",
      confirmText: "创建",
      onSubmit: async (name) => {
        await this.plugin.operations.createGroup(kbId, parentKey, name);
      }
    }).open();
  }

  private openCreateKBModal(mode: "new" | "existing"): void {
    new CreateKBModal(
      this.app,
      async (payload) => {
        if (payload.mode === "new") {
          const reg = await this.plugin.registry.createNewKB(
            payload.folderPath,
            payload.title,
            payload.description,
            payload.icon,
            payload.cover
          );
          await this.plugin.store.refreshKB(reg.id);
          await this.plugin.store.setActiveKB(reg.id);
          new Notice(`已创建知识库「${payload.title}」`);
        } else {
          const reg = await this.plugin.registry.registerExistingFolder(
            payload.folderPath,
            payload.title,
            payload.description,
            payload.icon,
            payload.cover
          );
          await this.plugin.store.refreshKB(reg.id);
          await this.plugin.store.setActiveKB(reg.id);
          new Notice(`已注册知识库「${payload.title || payload.folderPath}」`);
        }
      },
      { mode }
    ).open();
  }

  private openEditKBModal(snapshot: KBSnapshot): void {
    new EditKBModal(
      this.app,
      snapshot,
      async (payload) => {
        const reg = this.plugin.registry.getRegistration(snapshot.manifest.id);
        if (reg) {
          reg.pinned = payload.pinned;
          await this.plugin.registry.saveSettings();
        }
        await this.plugin.registry.updateKBManifest(snapshot.manifest.id, (prev) => ({
          ...prev,
          title: payload.title,
          description: payload.description,
          icon: payload.icon,
          cover: payload.cover
        }));
        await this.plugin.store.refreshKB(snapshot.manifest.id);
      },
      async () => {
        await this.plugin.registry.unregisterKB(snapshot.manifest.id);
        await this.plugin.store.refreshAll();
      }
    ).open();
  }

  private renderNodeIcon(container: HTMLElement, icon: string): void {
    container.empty();
    if (/^[a-z0-9-]+$/i.test(icon)) {
      setIcon(container, icon);
    } else {
      container.setText(icon);
    }
  }

  scrollActiveIntoView(): void {
    window.setTimeout(() => {
      const active = this.treeContainerEl?.querySelector(".ykb-tree-row.is-active");
      if (active?.instanceOf(HTMLElement)) {
        active.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    }, 30);
  }

  private handleSelectionToggle(key: string, shiftKey: boolean): void {
    if (shiftKey && this.lastSelectedKey) {
      const range = getRangeKeys(this.visibleNodeKeys, this.lastSelectedKey, key);
      for (const k of range) {
        this.selectedKeys.add(k);
      }
    } else if (this.selectedKeys.has(key)) {
      this.selectedKeys.delete(key);
    } else {
      this.selectedKeys.add(key);
    }
    this.lastSelectedKey = key;
    this.renderTree();
    this.renderBatchBar();
  }

  private renderBatchBar(): void {
    const activeSnap = this.plugin.store.getActiveSnapshot();
    if (!this.batchMode || !activeSnap) {
      this.batchBarEl.hide();
      return;
    }

    this.batchBarEl.show();
    this.batchBarEl.empty();
    const kbId = activeSnap.manifest.id;

    const info = this.batchBarEl.createDiv({ cls: "ykb-batch-info" });
    info.setText(`已选 ${this.selectedKeys.size} 项`);

    const btns = this.batchBarEl.createDiv({ cls: "ykb-batch-actions" });

    const selectAllBtn = btns.createEl("button", { text: "全选" });
    selectAllBtn.addEventListener("click", () => {
      if (this.selectedKeys.size === this.visibleNodeKeys.length) {
        this.selectedKeys.clear();
      } else {
        for (const k of this.visibleNodeKeys) this.selectedKeys.add(k);
      }
      this.renderTree();
      this.renderBatchBar();
    });

    const toRootBtn = btns.createEl("button", { text: "移至根目录" });
    toRootBtn.disabled = this.selectedKeys.size === 0;
    toRootBtn.addEventListener("click", () => {
      void (async () => {
        await this.plugin.operations.batchMoveToRoot(kbId, this.selectedKeys);
        this.selectedKeys.clear();
        this.render();
      })();
    });

    const otherKBs = this.plugin.store
      .getAllSnapshots()
      .filter((s) => s.manifest.id !== kbId);
    if (otherKBs.length > 0) {
      const moveKbBtn = btns.createEl("button", { text: "移至他库" });
      moveKbBtn.disabled = this.selectedKeys.size === 0;
      moveKbBtn.addEventListener("click", () => {
        new TargetKBSuggestModal(this.app, otherKBs, (targetKbId) => {
          void (async () => {
            await this.plugin.operations.batchMoveToAnotherKB(kbId, this.selectedKeys, targetKbId);
            this.selectedKeys.clear();
            this.render();
          })();
        }).open();
      });
    }

    const delBtn = btns.createEl("button", { text: "删除", cls: "mod-warning" });
    delBtn.disabled = this.selectedKeys.size === 0;
    delBtn.addEventListener("click", () => {
      new ConfirmModal(
        this.app,
        "批量删除确认",
        `确定将选中的 ${this.selectedKeys.size} 个项目及其子内容移至回收站吗？`,
        "批量删除",
        async () => {
          await this.plugin.operations.batchDeleteNodes(kbId, this.selectedKeys);
          this.selectedKeys.clear();
          this.render();
        }
      ).open();
    });
  }
}
