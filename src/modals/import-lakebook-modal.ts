import { App, Modal, Notice, Setting } from "obsidian";
import type { LakebookImportPlan } from "../core/lakebook-parser";
import type YuqueKBPlugin from "../main";
import { FolderSuggestModal } from "./kb-modals";
import { COVER_PRESETS } from "../types";

export class ImportLakebookModal extends Modal {
  private plan: LakebookImportPlan | null = null;
  private fileName = "";
  private parseError = "";
  private isParsing = false;
  private isImporting = false;

  private parentFolderPath = "KnowledgeBases";
  private kbTitle = "";
  private kbDescription = "";
  private cover = "gradient-emerald";
  private downloadImages = true;

  private bodyWrapEl!: HTMLElement;

  constructor(
    app: App,
    private readonly plugin: YuqueKBPlugin
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("ykb-modal");

    contentEl.createEl("h3", { text: "导入语雀 .lakebook 离线包" });
    contentEl.createEl("p", {
      cls: "ykb-modal-desc",
      text: "选择从语雀知识库导出的 .lakebook 文件，将自动按原目录树、文档正文与分组结构还原为本地知识库。"
    });

    const dropzone = contentEl.createDiv({ cls: "ykb-import-dropzone" });
    const fileInput = dropzone.createEl("input", {
      type: "file",
      attr: { accept: ".lakebook,.tar,.gz,.tgz" }
    });
    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      if (file) {
        void this.handleFileSelected(file);
      }
    });

    this.bodyWrapEl = contentEl.createDiv({ cls: "ykb-import-body" });
    this.renderBody();
  }

  private async handleFileSelected(file: File): Promise<void> {
    this.fileName = file.name;
    this.isParsing = true;
    this.parseError = "";
    this.plan = null;
    this.renderBody();

    try {
      const buffer = await file.arrayBuffer();
      const parsed = await this.plugin.importer.previewLakebook(buffer, file.name);
      this.plan = parsed;
      this.kbTitle = parsed.title;
      this.kbDescription = parsed.description;
    } catch (err) {
      this.parseError = err instanceof Error ? err.message : String(err);
    } finally {
      this.isParsing = false;
      this.renderBody();
    }
  }

  private renderBody(): void {
    const el = this.bodyWrapEl;
    el.empty();

    if (this.isParsing) {
      el.createEl("p", { cls: "ykb-modal-desc", text: `正在解析「${this.fileName}」...` });
      return;
    }

    if (this.parseError) {
      const errBox = el.createDiv({ cls: "ykb-modal-error" });
      errBox.setText(this.parseError);
      return;
    }

    if (!this.plan) {
      const footer = el.createDiv({ cls: "ykb-modal-footer" });
      footer.createEl("button", { text: "关闭" }).addEventListener("click", () => this.close());
      return;
    }

    const preview = el.createDiv({ cls: "ykb-import-preview" });
    preview.createDiv({
      cls: "ykb-import-preview-title",
      text: `解析成功：${this.plan.title}`
    });
    preview.createDiv({
      cls: "ykb-import-preview-stats",
      text: `包含 ${this.plan.docCount} 篇文档 · ${this.plan.groupCount} 个分组`
    });
    if (this.plan.warnings.length > 0) {
      preview.createDiv({
        cls: "ykb-import-preview-warn",
        text: `提示：${this.plan.warnings.length} 条兼容性警告（例如空白或缺失正文，将自动创建空文档）`
      });
    }

    new Setting(el)
      .setName("导入目标父目录")
      .setDesc("将在该目录下新建独立知识库文件夹（留空则放在 Vault 根目录）")
      .addText((text) => {
        text
          .setPlaceholder("KnowledgeBases")
          .setValue(this.parentFolderPath)
          .onChange((val) => {
            this.parentFolderPath = val;
          });
      })
      .addButton((btn) =>
        btn.setButtonText("选择...").onClick(() => {
          new FolderSuggestModal(this.app, (selected) => {
            this.parentFolderPath = selected;
            this.renderBody();
          }).open();
        })
      );

    new Setting(el).setName("知识库名称").addText((text) => {
      text.setValue(this.kbTitle).onChange((val) => {
        this.kbTitle = val;
      });
    });

    new Setting(el).setName("封面预设").addDropdown((dd) => {
      for (const preset of COVER_PRESETS) {
        dd.addOption(preset.key, preset.label);
      }
      dd.setValue(this.cover).onChange((val) => {
        this.cover = val;
      });
    });

    new Setting(el)
      .setName("自动下载远程图片到本地 assets/ 目录")
      .setDesc("拉取语雀外链图片并改写为本地相对引用，断网也能正常查看（建议开启）")
      .addToggle((toggle) => {
        toggle.setValue(this.downloadImages).onChange((val) => {
          this.downloadImages = val;
        });
      });

    const progressEl = el.createDiv({ cls: "ykb-modal-desc" });
    progressEl.hide();

    const errorEl = el.createDiv({ cls: "ykb-modal-error" });
    errorEl.hide();

    const footer = el.createDiv({ cls: "ykb-modal-footer" });
    footer.createEl("button", { text: "取消" }).addEventListener("click", () => this.close());
    const importBtn = footer.createEl("button", {
      text: this.isImporting ? "正在导入..." : "开始导入",
      cls: "mod-cta"
    });
    importBtn.disabled = this.isImporting;

    importBtn.addEventListener("click", () => {
      void (async () => {
        if (!this.plan || this.isImporting) return;
        this.isImporting = true;
        importBtn.disabled = true;
        importBtn.setText("正在导入...");
        errorEl.hide();
        progressEl.show();
        progressEl.setText("正在创建知识库目录...");

        try {
          const res = await this.plugin.importer.executeImport(this.plan, {
            parentFolderPath: this.parentFolderPath,
            title: this.kbTitle,
            description: this.kbDescription,
            cover: this.cover,
            downloadImages: this.downloadImages,
            onImageProgress: (p) => {
              progressEl.setText(
                `正在下载远程图片 (${p.completed}/${p.total}) · 成功 ${p.downloaded}，失败 ${p.failed}`
              );
            }
          });

          const imgSummary =
            res.imageStats.downloaded > 0 || res.imageStats.failed > 0
              ? `，本地化 ${res.imageStats.downloaded} 张图片${
                  res.imageStats.failed > 0 ? `（${res.imageStats.failed} 张失败保留原链接）` : ""
                }`
              : "";
          new Notice(`导入完成：${res.docCount} 篇文档，${res.groupCount} 个分组${imgSummary}`);
          this.close();
          await this.plugin.activateSidebarView();
          await this.plugin.openKBHomeView(res.kbId);
        } catch (err) {
          errorEl.setText(err instanceof Error ? err.message : String(err));
          errorEl.show();
          progressEl.hide();
          this.isImporting = false;
          importBtn.disabled = false;
          importBtn.setText("开始导入");
        }
      })();
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
