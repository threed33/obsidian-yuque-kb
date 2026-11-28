import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type YuqueKBPlugin from "./main";
import { ConfirmModal, CreateKBModal, EditKBModal } from "./modals/kb-modals";

export class YuqueKBSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: YuqueKBPlugin
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Yuque Knowledge Base 设置" });

    new Setting(containerEl)
      .setName("知识库管理")
      .setDesc("将 Vault 内的文件夹组织成独立隔离的语雀式知识库")
      .addButton((btn) =>
        btn
          .setButtonText("新建知识库")
          .setCta()
          .onClick(() => {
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
                this.display();
              },
              { mode: "new" }
            ).open();
          })
      )
      .addButton((btn) =>
        btn.setButtonText("注册已有文件夹").onClick(() => {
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
              this.display();
            },
            { mode: "existing" }
          ).open();
        })
      );

    const snapshots = this.plugin.store.getAllSnapshots();
    if (snapshots.length === 0) {
      containerEl.createEl("p", {
        text: "当前暂无已注册的知识库。",
        cls: "setting-item-description"
      });
    } else {
      for (const snap of snapshots) {
        const setting = new Setting(containerEl)
          .setName(snap.manifest.title)
          .setDesc(`路径：${snap.registration.rootPath} · ${snap.stats.docCount} 篇文档`);

        setting.addButton((btn) =>
          btn.setButtonText("编辑").onClick(() => {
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
                this.display();
              },
              async () => {
                await this.plugin.registry.unregisterKB(snap.manifest.id);
                await this.plugin.store.refreshAll();
                this.display();
              }
            ).open();
          })
        );

        setting.addButton((btn) =>
          btn
            .setButtonText("移除")
            .setWarning()
            .onClick(() => {
              new ConfirmModal(
                this.app,
                "移除知识库关联",
                `确定移除「${snap.manifest.title}」吗？（不会删除硬盘上的文件）`,
                "移除",
                async () => {
                  await this.plugin.registry.unregisterKB(snap.manifest.id);
                  await this.plugin.store.refreshAll();
                  new Notice("已移除知识库关联");
                  this.display();
                }
              ).open();
            })
        );
      }
    }

    containerEl.createEl("h3", { text: "目录树与同步行为" });

    new Setting(containerEl)
      .setName("自动定位当前打开的文档")
      .setDesc("在主编辑区切换属于某个知识库的文档时，侧边栏自动切到对应知识库并展开高亮")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.registry.settings.autoRevealActiveFile)
          .onChange(async (val) => {
            this.plugin.registry.settings.autoRevealActiveFile = val;
            await this.plugin.registry.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("空父文档自动降级为单文件")
      .setDesc("当父文档的最后一个子文档被移出或删除时，自动将 `A/A.md` 还原为 `A.md` 并清理空文件夹")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.registry.settings.autoDemoteEmptyParent)
          .onChange(async (val) => {
            this.plugin.registry.settings.autoDemoteEmptyParent = val;
            await this.plugin.registry.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("新建/外部新增文档插入位置")
      .addDropdown((dd) =>
        dd
          .addOption("end", "放在同级末尾")
          .addOption("start", "放在同级开头")
          .setValue(this.plugin.registry.settings.newFilePosition)
          .onChange(async (val) => {
            this.plugin.registry.settings.newFilePosition = val === "start" ? "start" : "end";
            await this.plugin.registry.saveSettings();
            await this.plugin.store.refreshAll();
          })
      );

    new Setting(containerEl)
      .setName("在原生文件列表中隐藏 _kb.json")
      .setDesc("通过 CSS 隐藏原生文件浏览器中的元数据索引文件，保持视图整洁")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.registry.settings.hideMetaFileInExplorer)
          .onChange(async (val) => {
            this.plugin.registry.settings.hideMetaFileInExplorer = val;
            await this.plugin.registry.saveSettings();
            this.plugin.syncHideMetaBodyClass();
          })
      );

    new Setting(containerEl)
      .setName("在原生文件列表中隐藏 assets 附件目录")
      .setDesc("通过 CSS 在 Obsidian 原生文件列表中隐藏 assets / attachments / _assets 文件夹")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.registry.settings.hideAssetsInExplorer)
          .onChange(async (val) => {
            this.plugin.registry.settings.hideAssetsInExplorer = val;
            await this.plugin.registry.saveSettings();
            this.plugin.syncHideAssetsBodyClass();
          })
      );

    new Setting(containerEl)
      .setName("粘贴/拖入图片自动归入当前知识库 assets/")
      .setDesc("在属于知识库的文档中粘贴或拖入图片时，自动保存到该知识库专属的 assets/ 目录（便于单库独立迁移与清理）")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.registry.settings.autoArchivePastedImages)
          .onChange(async (val) => {
            this.plugin.registry.settings.autoArchivePastedImages = val;
            await this.plugin.registry.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "阅读体验与导航" });

    new Setting(containerEl)
      .setName("显示文档顶部面包屑导航")
      .setDesc("在属于知识库的文档顶部展示「知识库 / 父级 / 当前文档」路径与快捷按钮")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.registry.settings.showBreadcrumbBar)
          .onChange(async (val) => {
            this.plugin.registry.settings.showBreadcrumbBar = val;
            await this.plugin.registry.saveSettings();
            this.plugin.readingNav.refreshAllMarkdownViews();
          })
      );

    new Setting(containerEl)
      .setName("显示底部「上一篇 / 下一篇」翻页导航")
      .setDesc("按知识库逻辑目录顺序自动生成上下篇跳转卡片，不修改 Markdown 源码")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.registry.settings.showPrevNextFooter)
          .onChange(async (val) => {
            this.plugin.registry.settings.showPrevNextFooter = val;
            await this.plugin.registry.saveSettings();
            this.plugin.readingNav.refreshAllMarkdownViews();
          })
      );

    new Setting(containerEl)
      .setName("忽略的文件夹名称")
      .setDesc("逗号分隔，命中这些名称的文件夹（如附件目录）不会出现在知识库目录树中")
      .addText((text) =>
        text
          .setValue(this.plugin.registry.settings.ignoredFolders.join(", "))
          .onChange(async (val) => {
            this.plugin.registry.settings.ignoredFolders = val
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
            await this.plugin.registry.saveSettings();
            await this.plugin.store.refreshAll();
          })
      );
  }
}
