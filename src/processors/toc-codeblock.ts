import { MarkdownRenderChild, setIcon } from "obsidian";
import type { KBTreeNode } from "../types";
import { parseTocBlockConfig, resolveTocNodes } from "../core/toc-parser";
import type YuqueKBPlugin from "../main";
import { InputNameModal } from "../modals/kb-modals";
import { renderIconOrEmoji } from "../views/view-helpers";

export class TocBlockRenderChild extends MarkdownRenderChild {
  constructor(
    containerEl: HTMLElement,
    private readonly source: string,
    private readonly sourcePath: string,
    private readonly plugin: YuqueKBPlugin
  ) {
    super(containerEl);
  }

  onload(): void {
    this.render();
    const unsub = this.plugin.store.subscribe(() => {
      this.render();
    });
    this.register(unsub);
  }

  private render(): void {
    const el = this.containerEl;
    el.empty();

    const wrapper = el.createDiv({ cls: "ykb-toc-block" });
    const kbReg = this.plugin.store.findKBContainingPath(this.sourcePath);
    const snapshot = kbReg ? this.plugin.store.getSnapshot(kbReg.id) : undefined;

    if (!snapshot) {
      const empty = wrapper.createDiv({ cls: "ykb-toc-empty" });
      empty.setText("当前文档尚未归属任何语雀知识库，将所在文件夹注册为知识库后即可自动生成目录。");
      return;
    }

    const config = parseTocBlockConfig(this.source);
    const resolved = resolveTocNodes(snapshot, this.sourcePath, config);

    // Header
    const header = wrapper.createDiv({ cls: "ykb-toc-header" });
    const titleLeft = header.createDiv({ cls: "ykb-toc-title-wrap" });
    const hIcon = titleLeft.createSpan({ cls: "ykb-toc-header-icon" });
    setIcon(hIcon, config.view === "cards" ? "layout-grid" : "list-tree");
    titleLeft.createSpan({ cls: "ykb-toc-title", text: resolved.scopeTitle });
    titleLeft.createSpan({
      cls: "ykb-pill",
      text: `${resolved.nodes.length} 项`
    });

    if (resolved.isRootScope || resolved.parentNodeKey !== null) {
      const addBtn = header.createEl("button", {
        cls: "ykb-toc-add-btn"
      });
      const plusIcon = addBtn.createSpan();
      setIcon(plusIcon, "plus");
      addBtn.createSpan({ text: "新建子文档" });
      addBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        new InputNameModal(this.plugin.app, {
          title: `在「${resolved.scopeTitle}」下新建文档`,
          placeholder: "输入文档标题...",
          confirmText: "创建",
          onSubmit: async (title) => {
            await this.plugin.operations.createDocument(
              snapshot.manifest.id,
              resolved.parentNodeKey,
              title,
              true
            );
          }
        }).open();
      });
    }

    if (resolved.nodes.length === 0) {
      const empty = wrapper.createDiv({ cls: "ykb-toc-empty" });
      empty.setText("当前节点下暂无子文档，点击右上角「新建子文档」即可添加。");
      return;
    }

    if (config.view === "cards") {
      this.renderCards(wrapper, snapshot.manifest.id, resolved.nodes);
    } else {
      const listEl = wrapper.createDiv({ cls: "ykb-toc-list" });
      for (const node of resolved.nodes) {
        this.renderListNode(listEl, snapshot.manifest.id, node, 0);
      }
    }
  }

  private renderListNode(
    container: HTMLElement,
    kbId: string,
    node: KBTreeNode,
    depth: number
  ): void {
    const item = container.createDiv({ cls: "ykb-toc-list-item" });
    item.style.paddingLeft = `${8 + depth * 18}px`;

    const iconSpan = item.createSpan({ cls: "ykb-row-icon" });
    if (node.color) {
      iconSpan.addClass(`ykb-color-${node.color}`);
    }
    renderIconOrEmoji(
      iconSpan,
      node.icon,
      node.kind === "group" ? "folder" : node.children.length > 0 ? "file-stack" : "file-text"
    );

    const label = item.createSpan({ cls: "ykb-toc-list-name", text: node.name });
    if (node.kind === "group") {
      item.addClass("is-group");
      item.createSpan({ cls: "ykb-pill", text: "分组" });
    }

    if (node.filePath) {
      label.addClass("is-link");
      item.addEventListener("click", (e) => {
        e.preventDefault();
        if (node.filePath) {
          void this.plugin.operations.openDocument(node.filePath);
        }
      });
    } else {
      item.addEventListener("click", () => {
        void (async () => {
          await this.plugin.store.setActiveKB(kbId);
          this.plugin.store.setExpanded(kbId, node.key, true);
          await this.plugin.activateSidebarView();
        })();
      });
    }

    for (const child of node.children) {
      this.renderListNode(container, kbId, child, depth + 1);
    }
  }

  private renderCards(container: HTMLElement, kbId: string, nodes: KBTreeNode[]): void {
    const grid = container.createDiv({ cls: "ykb-toc-cards" });

    for (const node of nodes) {
      const card = grid.createDiv({ cls: "ykb-toc-card" });
      const head = card.createDiv({ cls: "ykb-toc-card-head" });
      const iconSpan = head.createSpan({ cls: "ykb-row-icon" });
      if (node.color) {
        iconSpan.addClass(`ykb-color-${node.color}`);
      }
      renderIconOrEmoji(
        iconSpan,
        node.icon,
        node.kind === "group" ? "folder" : node.children.length > 0 ? "file-stack" : "file-text"
      );
      head.createSpan({ cls: "ykb-toc-card-title", text: node.name });

      if (node.children.length > 0) {
        const subWrap = card.createDiv({ cls: "ykb-toc-card-subs" });
        const preview = node.children.slice(0, 4);
        for (const sub of preview) {
          const subTag = subWrap.createSpan({
            cls: "ykb-toc-sub-chip",
            text: sub.name
          });
          if (sub.filePath) {
            subTag.addEventListener("click", (e) => {
              e.stopPropagation();
              if (sub.filePath) {
                void this.plugin.operations.openDocument(sub.filePath);
              }
            });
          }
        }
        if (node.children.length > 4) {
          subWrap.createSpan({
            cls: "ykb-toc-sub-more",
            text: `+${node.children.length - 4}`
          });
        }
      } else {
        card.createDiv({
          cls: "ykb-toc-card-meta",
          text: node.kind === "group" ? "分组目录" : "点击打开文档"
        });
      }

      card.addEventListener("click", () => {
        void (async () => {
          if (node.filePath) {
            await this.plugin.operations.openDocument(node.filePath);
          } else {
            await this.plugin.store.setActiveKB(kbId);
            this.plugin.store.setExpanded(kbId, node.key, true);
            await this.plugin.activateSidebarView();
          }
        })();
      });
    }
  }
}

export function registerTocCodeBlockProcessor(plugin: YuqueKBPlugin): void {
  const handler = (
    source: string,
    el: HTMLElement,
    ctx: { sourcePath: string; addChild: (child: MarkdownRenderChild) => void }
  ) => {
    const child = new TocBlockRenderChild(el, source, ctx.sourcePath, plugin);
    ctx.addChild(child);
  };

  plugin.registerMarkdownCodeBlockProcessor("kb-toc", handler);
  plugin.registerMarkdownCodeBlockProcessor("yuque-toc", handler);
}
