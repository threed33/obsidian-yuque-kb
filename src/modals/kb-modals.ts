import { App, FuzzySuggestModal, Modal, Notice, Setting, TFolder } from "obsidian";
import { COVER_PRESETS, NODE_COLORS, type KBSnapshot } from "../types";
import type { MoveDestinationOption } from "../core/move-planner";
import type { OrphanScanResult } from "../services/asset-manager-service";
import { normalizeSlashes } from "../core/path-utils";

const ICON_PRESETS = ["book-open", "code-2", "layers", "sparkles", "folder-kanban", "library"];
const NODE_EMOJI_PRESETS = ["📘", "📄", "🚀", "💡", "⚙️", "🧩", "📌", "🔥", "✅", "📁", "🔒", "📝"];

function renderCoverSetting(
  containerEl: HTMLElement,
  currentCover: string,
  onChange: (nextCover: string) => void
): void {
  const setting = new Setting(containerEl)
    .setName("封面预设或图片路径")
    .setDesc("点击色块选择预设封面，或输入 Vault 内图片相对路径");

  let inputRef: HTMLInputElement | null = null;
  setting.addText((text) => {
    inputRef = text.inputEl;
    text
      .setPlaceholder("gradient-emerald 或 assets/cover.png")
      .setValue(currentCover)
      .onChange((v) => {
        onChange(v);
      });
  });

  const swatches = containerEl.createDiv({ cls: "ykb-cover-swatches" });
  const swatchBtns: HTMLButtonElement[] = [];
  for (const preset of COVER_PRESETS) {
    const btn = swatches.createEl("button", {
      cls: `ykb-cover-swatch ykb-cover-${preset.key}`,
      attr: { title: preset.label, "aria-label": preset.label }
    });
    if (currentCover === preset.key) {
      btn.addClass("is-selected");
    }
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      onChange(preset.key);
      if (inputRef) inputRef.value = preset.key;
      for (const b of swatchBtns) b.removeClass("is-selected");
      btn.addClass("is-selected");
    });
    swatchBtns.push(btn);
  }
}

export class FolderSuggestModal extends FuzzySuggestModal<string> {
  private readonly folders: string[];

  constructor(app: App, private readonly onChoose: (folderPath: string) => void) {
    super(app);
    this.setPlaceholder("搜索并选择 Vault 中的文件夹...");
    const list: string[] = [""];
    for (const item of app.vault.getAllLoadedFiles()) {
      if (item instanceof TFolder && item.path !== "/" && !item.name.startsWith(".")) {
        list.push(normalizeSlashes(item.path));
      }
    }
    this.folders = list.sort((a, b) => a.localeCompare(b));
  }

  getItems(): string[] {
    return this.folders;
  }

  getItemText(item: string): string {
    return item === "" ? "/ (Vault 根目录)" : item;
  }

  onChooseItem(item: string): void {
    this.onChoose(item);
  }
}

export class QuickSwitchKBModal extends FuzzySuggestModal<KBSnapshot> {
  constructor(
    app: App,
    private readonly snapshots: KBSnapshot[],
    private readonly onChoose: (kbId: string) => void
  ) {
    super(app);
    this.setPlaceholder("输入名称或路径快速切换知识库...");
  }

  getItems(): KBSnapshot[] {
    return this.snapshots;
  }

  getItemText(item: KBSnapshot): string {
    return `${item.manifest.title} — ${item.registration.rootPath} (${item.stats.docCount} 篇)`;
  }

  onChooseItem(item: KBSnapshot): void {
    this.onChoose(item.manifest.id);
  }
}

export class TargetKBSuggestModal extends FuzzySuggestModal<KBSnapshot> {
  constructor(
    app: App,
    private readonly snapshots: KBSnapshot[],
    private readonly onChoose: (kbId: string) => void
  ) {
    super(app);
    this.setPlaceholder("选择要移入的目标知识库...");
  }

  getItems(): KBSnapshot[] {
    return this.snapshots;
  }

  getItemText(item: KBSnapshot): string {
    return `${item.manifest.title} (${item.registration.rootPath})`;
  }

  onChooseItem(item: KBSnapshot): void {
    this.onChoose(item.manifest.id);
  }
}

export interface InputNameModalOptions {
  title: string;
  placeholder?: string;
  initialValue?: string;
  confirmText?: string;
  onSubmit: (value: string) => Promise<void> | void;
}

export class InputNameModal extends Modal {
  private value: string;

  constructor(app: App, private readonly options: InputNameModalOptions) {
    super(app);
    this.value = options.initialValue ?? "";
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("ykb-modal");

    contentEl.createEl("h3", { text: this.options.title });

    const errorEl = contentEl.createDiv({ cls: "ykb-modal-error" });
    errorEl.hide();

    let inputEl: HTMLInputElement | null = null;
    new Setting(contentEl)
      .setName("名称")
      .addText((text) => {
        inputEl = text.inputEl;
        text
          .setPlaceholder(this.options.placeholder ?? "请输入名称")
          .setValue(this.value)
          .onChange((val) => {
            this.value = val;
            errorEl.hide();
          });
        text.inputEl.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void this.handleSubmit(errorEl);
          }
        });
      });

    const footer = contentEl.createDiv({ cls: "ykb-modal-footer" });
    const cancelBtn = footer.createEl("button", { text: "取消" });
    cancelBtn.addEventListener("click", () => this.close());

    const submitBtn = footer.createEl("button", {
      text: this.options.confirmText ?? "确定",
      cls: "mod-cta"
    });
    submitBtn.addEventListener("click", () => {
      void this.handleSubmit(errorEl);
    });

    window.setTimeout(() => {
      inputEl?.focus();
      inputEl?.select();
    }, 20);
  }

  private async handleSubmit(errorEl: HTMLElement): Promise<void> {
    try {
      await this.options.onSubmit(this.value);
      this.close();
    } catch (err) {
      errorEl.setText(err instanceof Error ? err.message : String(err));
      errorEl.show();
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class ConfirmModal extends Modal {
  constructor(
    app: App,
    private readonly titleText: string,
    private readonly messageText: string,
    private readonly confirmText: string,
    private readonly onConfirm: () => Promise<void> | void
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("ykb-modal");

    contentEl.createEl("h3", { text: this.titleText });
    contentEl.createEl("p", { text: this.messageText, cls: "ykb-modal-desc" });

    const footer = contentEl.createDiv({ cls: "ykb-modal-footer" });
    const cancelBtn = footer.createEl("button", { text: "取消" });
    cancelBtn.addEventListener("click", () => this.close());

    const confirmBtn = footer.createEl("button", {
      text: this.confirmText,
      cls: "mod-warning"
    });
    confirmBtn.addEventListener("click", () => {
      void (async () => {
        await this.onConfirm();
        this.close();
      })();
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export interface CreateKBPayload {
  mode: "new" | "existing";
  folderPath: string;
  title: string;
  description: string;
  icon: string;
  cover: string;
}

export class CreateKBModal extends Modal {
  private mode: "new" | "existing";
  private folderPath: string;
  private title = "";
  private description = "";
  private icon = "book-open";
  private cover = "gradient-emerald";

  constructor(
    app: App,
    private readonly onSubmit: (payload: CreateKBPayload) => Promise<void>,
    initial?: { mode?: "new" | "existing"; folderPath?: string }
  ) {
    super(app);
    this.mode = initial?.mode ?? "new";
    this.folderPath = initial?.folderPath ?? (this.mode === "new" ? "KnowledgeBases" : "");
  }

  onOpen(): void {
    this.renderForm();
  }

  private renderForm(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("ykb-modal");

    contentEl.createEl("h3", { text: "添加语雀风格知识库" });

    const modeTabs = contentEl.createDiv({ cls: "ykb-mode-tabs" });
    const newBtn = modeTabs.createEl("button", {
      text: "新建空知识库",
      cls: this.mode === "new" ? "is-active" : ""
    });
    newBtn.addEventListener("click", () => {
      if (this.mode !== "new") {
        this.mode = "new";
        if (!this.folderPath) this.folderPath = "KnowledgeBases";
        this.renderForm();
      }
    });

    const existingBtn = modeTabs.createEl("button", {
      text: "注册已有文件夹",
      cls: this.mode === "existing" ? "is-active" : ""
    });
    existingBtn.addEventListener("click", () => {
      if (this.mode !== "existing") {
        this.mode = "existing";
        if (this.folderPath === "KnowledgeBases") this.folderPath = "";
        this.renderForm();
      }
    });

    const errorEl = contentEl.createDiv({ cls: "ykb-modal-error" });
    errorEl.hide();

    new Setting(contentEl)
      .setName(this.mode === "new" ? "父级目录" : "目标文件夹")
      .setDesc(
        this.mode === "new"
          ? "新知识库文件夹将创建在此路径下（留空则建在 Vault 根目录）"
          : "将该文件夹及其内部文档纳入独立知识库管理"
      )
      .addText((text) => {
        text
          .setPlaceholder(this.mode === "new" ? "KnowledgeBases" : "选择或输入文件夹路径")
          .setValue(this.folderPath)
          .onChange((val) => {
            this.folderPath = val;
            errorEl.hide();
          });
      })
      .addButton((btn) => {
        btn.setButtonText("选择...").onClick(() => {
          new FolderSuggestModal(this.app, (selected) => {
            this.folderPath = selected;
            if (this.mode === "existing" && !this.title && selected) {
              this.title = selected.split("/").pop() ?? "";
            }
            this.renderForm();
          }).open();
        });
      });

    new Setting(contentEl)
      .setName("知识库名称")
      .setDesc(
        this.mode === "new"
          ? "将作为文件夹名与知识库展示标题"
          : "留空则默认使用文件夹名称"
      )
      .addText((text) => {
        text
          .setPlaceholder("例如：前端工程手册")
          .setValue(this.title)
          .onChange((val) => {
            this.title = val;
            errorEl.hide();
          });
      });

    new Setting(contentEl)
      .setName("简介")
      .addTextArea((area) => {
        area
          .setPlaceholder("可选：简要描述这个知识库的定位与内容范围")
          .setValue(this.description)
          .onChange((val) => {
            this.description = val;
          });
      });

    new Setting(contentEl)
      .setName("图标（Lucide 名称或 Emoji）")
      .addText((text) => {
        text
          .setPlaceholder("book-open 或 📘")
          .setValue(this.icon)
          .onChange((val) => {
            this.icon = val;
          });
      });

    const presetRow = contentEl.createDiv({ cls: "ykb-icon-presets" });
    for (const preset of ICON_PRESETS) {
      const chip = presetRow.createEl("button", { text: preset, cls: "ykb-preset-chip" });
      chip.addEventListener("click", () => {
        this.icon = preset;
        this.renderForm();
      });
    }

    renderCoverSetting(contentEl, this.cover, (next) => {
      this.cover = next;
    });

    const footer = contentEl.createDiv({ cls: "ykb-modal-footer" });
    footer.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    const createBtn = footer.createEl("button", {
      text: this.mode === "new" ? "创建知识库" : "注册知识库",
      cls: "mod-cta"
    });
    createBtn.addEventListener("click", () => {
      void (async () => {
        try {
          if (this.mode === "new" && !this.title.trim()) {
            throw new Error("请输入知识库名称");
          }
          if (this.mode === "existing" && !this.folderPath.trim()) {
            throw new Error("请选择要注册的文件夹路径");
          }
          await this.onSubmit({
            mode: this.mode,
            folderPath: this.folderPath,
            title: this.title,
            description: this.description,
            icon: this.icon || "book-open",
            cover: this.cover.trim() || "gradient-emerald"
          });
          this.close();
        } catch (err) {
          errorEl.setText(err instanceof Error ? err.message : String(err));
          errorEl.show();
        }
      })();
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export interface EditKBPayload {
  title: string;
  description: string;
  icon: string;
  cover: string;
  pinned: boolean;
}

export class EditKBModal extends Modal {
  private title: string;
  private description: string;
  private icon: string;
  private cover: string;
  private pinned: boolean;

  constructor(
    app: App,
    private readonly snapshot: KBSnapshot,
    private readonly onSave: (payload: EditKBPayload) => Promise<void>,
    private readonly onUnregister: () => Promise<void>
  ) {
    super(app);
    this.title = snapshot.manifest.title;
    this.description = snapshot.manifest.description;
    this.icon = snapshot.manifest.icon ?? "book-open";
    this.cover = snapshot.manifest.cover ?? "gradient-emerald";
    this.pinned = Boolean(snapshot.registration.pinned);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("ykb-modal");

    contentEl.createEl("h3", { text: "知识库设置" });
    contentEl.createEl("p", {
      text: `本地路径：${this.snapshot.registration.rootPath}`,
      cls: "ykb-modal-desc"
    });

    new Setting(contentEl).setName("知识库标题").addText((text) => {
      text.setValue(this.title).onChange((v) => {
        this.title = v;
      });
    });

    new Setting(contentEl).setName("简介").addTextArea((area) => {
      area.setValue(this.description).onChange((v) => {
        this.description = v;
      });
    });

    new Setting(contentEl).setName("图标（Lucide 或 Emoji）").addText((text) => {
      text.setValue(this.icon).onChange((v) => {
        this.icon = v;
      });
    });

    renderCoverSetting(contentEl, this.cover, (next) => {
      this.cover = next;
    });

    new Setting(contentEl).setName("置顶知识库").addToggle((toggle) => {
      toggle.setValue(this.pinned).onChange((v) => {
        this.pinned = v;
      });
    });

    const footer = contentEl.createDiv({ cls: "ykb-modal-footer ykb-modal-footer-split" });
    const unregisterBtn = footer.createEl("button", {
      text: "移除知识库关联",
      cls: "mod-warning"
    });
    unregisterBtn.addEventListener("click", () => {
      new ConfirmModal(
        this.app,
        "移除知识库关联",
        `确定要将「${this.snapshot.manifest.title}」从知识库列表移除吗？（不会删除硬盘上的 Markdown 文件和文件夹）`,
        "移除关联",
        async () => {
          await this.onUnregister();
          new Notice("已移除知识库关联");
          this.close();
        }
      ).open();
    });

    const rightGroup = footer.createDiv({ cls: "ykb-modal-footer-right" });
    rightGroup.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    rightGroup
      .createEl("button", { text: "保存", cls: "mod-cta" })
      .addEventListener("click", () => {
        void (async () => {
          await this.onSave({
            title: this.title.trim() || this.snapshot.manifest.title,
            description: this.description.trim(),
            icon: this.icon.trim() || "book-open",
            cover: this.cover.trim() || "gradient-emerald",
            pinned: this.pinned
          });
          this.close();
        })();
      });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class NodeAppearanceModal extends Modal {
  private icon: string;
  private color: string;

  constructor(
    app: App,
    private readonly nodeName: string,
    initialIcon: string | undefined,
    initialColor: string | undefined,
    private readonly onSave: (appearance: { icon?: string; color?: string }) => Promise<void>
  ) {
    super(app);
    this.icon = initialIcon ?? "";
    this.color = initialColor ?? "";
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("ykb-modal");

    contentEl.createEl("h3", { text: `自定义图标与颜色 — ${this.nodeName}` });

    let inputRef: HTMLInputElement | null = null;
    new Setting(contentEl)
      .setName("节点图标（Emoji 或 Lucide 图标名）")
      .setDesc("留空则恢复为默认的文档/分组图标")
      .addText((text) => {
        inputRef = text.inputEl;
        text
          .setPlaceholder("例如 🚀 或 shield-check")
          .setValue(this.icon)
          .onChange((val) => {
            this.icon = val;
          });
      });

    const emojiGrid = contentEl.createDiv({ cls: "ykb-emoji-grid" });
    for (const emoji of NODE_EMOJI_PRESETS) {
      const chip = emojiGrid.createEl("button", { text: emoji, cls: "ykb-emoji-chip" });
      chip.addEventListener("click", () => {
        this.icon = emoji;
        if (inputRef) inputRef.value = emoji;
      });
    }

    const lucideRow = contentEl.createDiv({ cls: "ykb-icon-presets" });
    for (const name of ["file-text", "folder", "star", "bookmark", "shield-check", "cpu", "terminal"]) {
      const chip = lucideRow.createEl("button", { text: name, cls: "ykb-preset-chip" });
      chip.addEventListener("click", () => {
        this.icon = name;
        if (inputRef) inputRef.value = name;
      });
    }

    contentEl.createDiv({ cls: "ykb-modal-desc", text: "图标颜色（对 Lucide 图标生效）" });
    const colorRow = contentEl.createDiv({ cls: "ykb-color-swatches" });
    const colorBtns: HTMLButtonElement[] = [];
    for (const preset of NODE_COLORS) {
      const btn = colorRow.createEl("button", {
        cls: `ykb-color-swatch ${preset.key ? `ykb-swatch-${preset.key}` : "ykb-swatch-default"}`,
        attr: { title: preset.label, "aria-label": preset.label }
      });
      if (this.color === preset.key) {
        btn.addClass("is-selected");
      }
      btn.addEventListener("click", () => {
        this.color = preset.key;
        for (const b of colorBtns) b.removeClass("is-selected");
        btn.addClass("is-selected");
      });
      colorBtns.push(btn);
    }

    const footer = contentEl.createDiv({ cls: "ykb-modal-footer ykb-modal-footer-split" });
    footer
      .createEl("button", { text: "恢复默认" })
      .addEventListener("click", () => {
        void (async () => {
          await this.onSave({ icon: undefined, color: undefined });
          this.close();
        })();
      });

    const right = footer.createDiv({ cls: "ykb-modal-footer-right" });
    right.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    right
      .createEl("button", { text: "保存", cls: "mod-cta" })
      .addEventListener("click", () => {
        void (async () => {
          await this.onSave({
            icon: this.icon.trim() || undefined,
            color: this.color.trim() || undefined
          });
          this.close();
        })();
      });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class MoveNodeParentModal extends FuzzySuggestModal<MoveDestinationOption> {
  constructor(
    app: App,
    nodeName: string,
    private readonly destinations: MoveDestinationOption[],
    private readonly onChoose: (destKey: string | null) => Promise<void> | void
  ) {
    super(app);
    this.setPlaceholder(`将「${nodeName}」移动到目标文档或分组内...`);
  }

  getItems(): MoveDestinationOption[] {
    return this.destinations;
  }

  getItemText(item: MoveDestinationOption): string {
    const icon = item.kind === "root" ? "🏠" : item.kind === "group" ? "📂" : "📄";
    return `${icon} ${item.label}`;
  }

  onChooseItem(item: MoveDestinationOption): void {
    void this.onChoose(item.key);
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export class OrphanAssetsModal extends Modal {
  private selectedPaths = new Set<string>();

  constructor(
    app: App,
    private readonly scan: OrphanScanResult,
    private readonly onTrash: (fullPaths: string[]) => Promise<number>
  ) {
    super(app);
    for (const item of scan.orphans) {
      this.selectedPaths.add(item.fullPath);
    }
  }

  onOpen(): void {
    this.renderModal();
  }

  private renderModal(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("ykb-modal");

    contentEl.createEl("h3", { text: `孤立附件清理 — ${this.scan.kbTitle}` });

    const totalOrphanBytes = this.scan.orphans.reduce((acc, o) => acc + o.size, 0);
    contentEl.createDiv({
      cls: "ykb-modal-desc",
      text: `assets/ 共 ${this.scan.totalAssets} 个文件 · 已引用 ${this.scan.referencedCount} 个 · 发现 ${this.scan.orphans.length} 个未引用附件（约 ${formatBytes(totalOrphanBytes)}）`
    });

    if (this.scan.orphans.length === 0) {
      contentEl.createDiv({
        cls: "ykb-orphan-empty",
        text: "太棒了！当前知识库的 assets/ 目录非常干净，没有发现未被任何笔记引用的孤立附件。"
      });
      const footer = contentEl.createDiv({ cls: "ykb-modal-footer" });
      footer
        .createEl("button", { text: "关闭", cls: "mod-cta" })
        .addEventListener("click", () => this.close());
      return;
    }

    const toolbar = contentEl.createDiv({ cls: "ykb-orphan-toolbar" });
    const toggleAllBtn = toolbar.createEl("button", {
      text: this.selectedPaths.size === this.scan.orphans.length ? "取消全选" : "全选"
    });
    toggleAllBtn.addEventListener("click", () => {
      if (this.selectedPaths.size === this.scan.orphans.length) {
        this.selectedPaths.clear();
      } else {
        for (const item of this.scan.orphans) {
          this.selectedPaths.add(item.fullPath);
        }
      }
      this.renderModal();
    });

    toolbar.createSpan({
      cls: "ykb-modal-desc",
      text: `已勾选 ${this.selectedPaths.size} / ${this.scan.orphans.length} 项`
    });

    const listEl = contentEl.createDiv({ cls: "ykb-orphan-list" });
    for (const item of this.scan.orphans) {
      const row = listEl.createDiv({ cls: "ykb-orphan-item" });
      const cb = row.createEl("input", { type: "checkbox" });
      cb.checked = this.selectedPaths.has(item.fullPath);
      cb.addEventListener("change", () => {
        if (cb.checked) {
          this.selectedPaths.add(item.fullPath);
        } else {
          this.selectedPaths.delete(item.fullPath);
        }
        this.renderModal();
      });

      if (item.isImage) {
        const thumb = row.createEl("img", {
          cls: "ykb-orphan-thumb",
          attr: {
            src: this.app.vault.adapter.getResourcePath(item.fullPath),
            alt: item.name
          }
        });
        thumb.addEventListener("click", () => {
          cb.checked = !cb.checked;
          cb.dispatchEvent(new Event("change"));
        });
      }

      const meta = row.createDiv({ cls: "ykb-orphan-meta" });
      meta.createDiv({ cls: "ykb-orphan-name", text: item.name });
      meta.createDiv({
        cls: "ykb-orphan-path",
        text: `${item.relativePath} · ${formatBytes(item.size)}`
      });
    }

    const footer = contentEl.createDiv({ cls: "ykb-modal-footer" });
    footer.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    const trashBtn = footer.createEl("button", {
      text: `移至回收站 (${this.selectedPaths.size})`,
      cls: "mod-warning"
    });
    trashBtn.disabled = this.selectedPaths.size === 0;
    trashBtn.addEventListener("click", () => {
      void (async () => {
        if (this.selectedPaths.size === 0) return;
        trashBtn.disabled = true;
        const count = await this.onTrash(Array.from(this.selectedPaths));
        new Notice(`已将 ${count} 个孤立附件移至回收站`);
        this.close();
      })();
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
