import { MarkdownView, TFile, WorkspaceLeaf, normalizePath, setIcon } from "obsidian";
import { getAdjacentDocs, getBreadcrumbs } from "../core/dfs-navigator";
import type { KBSnapshot, KBTreeNode } from "../types";
import type YuqueKBPlugin from "../main";
import { InputNameModal } from "../modals/kb-modals";
import { renderIconOrEmoji } from "./view-helpers";

const BREADCRUMB_CLS = "ykb-reading-breadcrumb";
const FOOTER_CLS = "ykb-reading-footer";

export class ReadingNavInjector {
  private unsubscribe: (() => void) | null = null;
  private pendingTimer: number | null = null;

  constructor(private readonly plugin: YuqueKBPlugin) {}

  start(): void {
    this.unsubscribe = this.plugin.store.subscribe(() => {
      this.scheduleRefresh();
    });
    this.refreshAllMarkdownViews();
  }

  destroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }

    this.plugin.app.workspace.iterateAllLeaves((leaf) => {
      if (leaf.view instanceof MarkdownView) {
        this.clearInjectedElements(leaf.view.contentEl);
      }
    });
  }

  scheduleRefresh(delayMs = 40): void {
    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer);
    }
    this.pendingTimer = window.setTimeout(() => {
      this.pendingTimer = null;
      this.refreshAllMarkdownViews();
    }, delayMs);
  }

  refreshAllMarkdownViews(): void {
    for (const leaf of this.plugin.app.workspace.getLeavesOfType("markdown")) {
      this.updateLeaf(leaf);
    }
  }

  private clearInjectedElements(contentEl: HTMLElement): void {
    contentEl.querySelectorAll(`.${BREADCRUMB_CLS}, .${FOOTER_CLS}`).forEach((el) => {
      el.remove();
    });
  }

  private updateLeaf(leaf: WorkspaceLeaf): void {
    if (!(leaf.view instanceof MarkdownView)) return;
    const view = leaf.view;
    const file = view.file;
    const contentEl = view.contentEl;

    if (!file) {
      this.clearInjectedElements(contentEl);
      return;
    }

    const match = this.plugin.store.findKBByFilePath(file.path);
    if (!match) {
      this.clearInjectedElements(contentEl);
      return;
    }

    this.syncBreadcrumb(contentEl, match.snapshot, match.node);
    this.syncFooter(leaf, contentEl, match.snapshot, file.path);
  }

  private syncBreadcrumb(
    contentEl: HTMLElement,
    snapshot: KBSnapshot,
    currentNode: KBTreeNode
  ): void {
    const existing = contentEl.querySelector<HTMLElement>(`:scope > .${BREADCRUMB_CLS}`);

    if (!this.plugin.registry.settings.showBreadcrumbBar) {
      existing?.remove();
      return;
    }

    const crumbs = getBreadcrumbs(snapshot.nodeByKey, currentNode.key);
    const sig = `${snapshot.manifest.id}|${snapshot.manifest.title}|${crumbs
      .map((c) => `${c.key}:${c.filePath ?? ""}`)
      .join(">")}`;

    if (existing && existing.dataset.ykbSig === sig) {
      return;
    }

    existing?.remove();

    const bar = createDiv({ cls: BREADCRUMB_CLS });
    bar.dataset.ykbSig = sig;

    const trail = bar.createDiv({ cls: "ykb-bc-trail" });

    const kbBtn = trail.createEl("button", {
      cls: "ykb-bc-item ykb-bc-kb",
      attr: { title: `打开「${snapshot.manifest.title}」首页` }
    });
    const kbIcon = kbBtn.createSpan({ cls: "ykb-bc-icon" });
    renderIconOrEmoji(kbIcon, snapshot.manifest.icon, "book-open");
    kbBtn.createSpan({ text: snapshot.manifest.title });
    kbBtn.addEventListener("click", () => {
      void this.plugin.openKBHomeView(snapshot.manifest.id);
    });

    for (let i = 0; i < crumbs.length; i++) {
      const crumb = crumbs[i];
      if (!crumb) continue;
      const isLast = i === crumbs.length - 1;

      const sep = trail.createSpan({ cls: "ykb-bc-sep" });
      setIcon(sep, "chevron-right");

      if (isLast) {
        trail.createSpan({ cls: "ykb-bc-current", text: crumb.name });
      } else {
        const btn = trail.createEl("button", {
          cls: "ykb-bc-item",
          text: crumb.name
        });
        btn.addEventListener("click", () => {
          void (async () => {
            if (crumb.filePath) {
              await this.plugin.operations.openDocument(crumb.filePath);
            } else {
              await this.plugin.store.setActiveKB(snapshot.manifest.id);
              this.plugin.store.setExpanded(snapshot.manifest.id, crumb.key, true);
              await this.plugin.activateSidebarView();
            }
          })();
        });
      }
    }

    const actions = bar.createDiv({ cls: "ykb-bc-actions" });

    const addChildBtn = actions.createEl("button", {
      cls: "clickable-icon ykb-bc-action-btn",
      attr: { "aria-label": "新建子文档", title: "为当前文档新建子文档" }
    });
    setIcon(addChildBtn, "file-plus");
    addChildBtn.addEventListener("click", () => {
      new InputNameModal(this.plugin.app, {
        title: `为「${currentNode.name}」新建子文档`,
        placeholder: "输入子文档标题...",
        confirmText: "创建",
        onSubmit: async (title) => {
          await this.plugin.operations.createDocument(
            snapshot.manifest.id,
            currentNode.key,
            title,
            true
          );
        }
      }).open();
    });

    const locateBtn = actions.createEl("button", {
      cls: "clickable-icon ykb-bc-action-btn",
      attr: { "aria-label": "在目录树中定位", title: "在目录树中定位" }
    });
    setIcon(locateBtn, "locate-fixed");
    locateBtn.addEventListener("click", () => {
      void (async () => {
        this.plugin.store.setActiveFile(currentNode.filePath);
        await this.plugin.store.setActiveKB(snapshot.manifest.id);
        this.plugin.store.expandAncestors(snapshot.manifest.id, currentNode.key);
        await this.plugin.activateSidebarView();
        this.plugin.scrollSidebarToActive();
      })();
    });

    contentEl.prepend(bar);
  }

  private syncFooter(
    leaf: WorkspaceLeaf,
    contentEl: HTMLElement,
    snapshot: KBSnapshot,
    filePath: string
  ): void {
    const sizers = [
      contentEl.querySelector(".cm-sizer"),
      contentEl.querySelector(".markdown-preview-sizer")
    ].filter((el): el is HTMLElement => Boolean(el?.instanceOf(HTMLElement)));

    if (!this.plugin.registry.settings.showPrevNextFooter) {
      contentEl.querySelectorAll(`.${FOOTER_CLS}`).forEach((el) => el.remove());
      return;
    }

    const { prev, next } = getAdjacentDocs(snapshot.roots, filePath);
    if (!prev && !next) {
      contentEl.querySelectorAll(`.${FOOTER_CLS}`).forEach((el) => el.remove());
      return;
    }

    const sig = `${snapshot.manifest.id}|${prev?.filePath ?? ""}|${next?.filePath ?? ""}`;

    for (const sizer of sizers) {
      const existing = sizer.querySelector<HTMLElement>(`:scope > .${FOOTER_CLS}`);
      if (existing && existing.dataset.ykbSig === sig) {
        continue;
      }
      existing?.remove();

      const footer = createDiv({ cls: FOOTER_CLS });
      footer.dataset.ykbSig = sig;
      footer.setAttr("contenteditable", "false");

      const prevSlot = footer.createDiv({ cls: "ykb-footer-slot" });
      if (prev && prev.filePath) {
        const card = this.buildNavCard(leaf, "上一篇", prev, "prev");
        prevSlot.appendChild(card);
      }

      const nextSlot = footer.createDiv({ cls: "ykb-footer-slot" });
      if (next && next.filePath) {
        const card = this.buildNavCard(leaf, "下一篇", next, "next");
        nextSlot.appendChild(card);
      }

      sizer.appendChild(footer);
    }
  }

  private buildNavCard(
    leaf: WorkspaceLeaf,
    label: string,
    targetNode: KBTreeNode,
    direction: "prev" | "next"
  ): HTMLElement {
    const btn = createEl("button", { cls: `ykb-nav-card is-${direction}` });

    const meta = btn.createDiv({ cls: "ykb-nav-card-label" });
    if (direction === "prev") {
      const arrow = meta.createSpan({ cls: "ykb-nav-arrow" });
      setIcon(arrow, "arrow-left");
      meta.createSpan({ text: label });
    } else {
      meta.createSpan({ text: label });
      const arrow = meta.createSpan({ cls: "ykb-nav-arrow" });
      setIcon(arrow, "arrow-right");
    }

    btn.createDiv({ cls: "ykb-nav-card-title", text: targetNode.name });

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!targetNode.filePath) return;
      const abstract = this.plugin.app.vault.getAbstractFileByPath(
        normalizePath(targetNode.filePath)
      );
      if (abstract instanceof TFile) {
        void leaf.openFile(abstract);
      }
    });

    return btn;
  }
}
