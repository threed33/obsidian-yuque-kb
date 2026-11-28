# Yuque Knowledge Base (`obsidian-yuque-kb`)

面向 Obsidian 的语雀风格 **Local-First（本地优先）** 结构化知识库插件：把 Vault 内的普通文件夹变成独立隔离、可无限嵌套、支持手动排序与离线导入的知识库空间，同时保持 100% 标准 Markdown 文件，即使卸载插件也能无损阅读与同步。

## 核心设计理念

- **同类合并存储（Inside-Folder）**：父文档与其子文档按 `父文档/父文档.md` + `父文档/子文档.md` 组织；没有同名的文件夹自动识别为「纯分组」。目录结构清晰、零碎片文件、支持无限嵌套。
- **可同步元数据（`_kb.json`）**：每个知识库根目录保存一份非隐藏文件 `_kb.json`，用于记录知识库标题、图标、封面和同级手动排序；避免点文件（`.kb.json`）被 Obsidian Sync 默认忽略的问题。
- **跨平台零 Node 依赖（`isDesktopOnly: false`）**：纯 TypeScript + Obsidian 原生 API + Web Streams，不含任何 Node.js 内置运行时依赖（`fs`/`path`/`zlib`），桌面端与移动端均可运行。
- **独立附件体系**：支持将粘贴/拖入或语雀导出的图片自动收拢到当前知识库专属的 `assets/` 目录，并在原生文件浏览器中按需隐藏 `_kb.json` 与附件目录，让左侧树始终保持清爽。

## 主要功能

1. **知识库隔离空间与单库侧边栏**
   - 左侧知识库侧边栏一次仅聚焦一个知识库（支持顶部下拉快速切换），告别大 Vault 文件树混杂。
   - **单击打开 & 自动展开**：单击叶子文档或父文档即可打开正文，父文档同时自动展开/收起下级子文档；支持完整的右键菜单（新建子文档/子分组、重命名、移动、删除、打开知识库首页等）。
2. **知识库书架（Shelf）与知识库首页（Home）**
   - **书架视图**：统一管理多个知识库（卡片封面、图标、统计信息、新建、注册已有文件夹、编辑、跳转首页）。
   - **首页架构管理视图**：集展示与大库结构整理于一体，支持「目录树」与「章节卡片」双视图切换、最近更新卡片、悬停快捷操作（上移 / 下移 / 移动到指定父节点 / 新建子节点 / 更多菜单）以及右键菜单。
3. **直观排序、快速移动与撤销**
   - **三区拖拽排序**：支持拖至目标节点上方（同级排序）、内部（归为子节点，叶子文档自动升级为 `Parent/Parent.md`）或下方。
   - **大库快速移动**：右键或快捷键打开模糊搜索弹窗「移动到指定父节点...」，一键跨深层目录迁移。
   - **批量选择与操作撤销栈**：侧边栏多选批量移动/删除；内置最近 30 步可逆操作栈，支持撤销文档移动、升/降级与重排。
4. **语雀 `.lakebook` 离线包导入与图片本地化**
   - 原生解析 `.lakebook`（基于 Web `DecompressionStream` + USTAR/PAX tar 读取器与 Obsidian `htmlToMarkdown`），完整还原多级目录与 `orderMap`。
   - **离线图片本地化**：导入时可选（或对任意已有知识库一键触发）并发下载远程图片至本库 `assets/`，自动重写为相对路径，断网亦可离线查看。
   - **孤立图片清理**：扫描当前知识库 `assets/` 中未被任何文档或封面引用的冗余图片并移入系统回收站。
5. **动态子目录块 (`kb-toc`) 与可选阅读导航**
   - 在文档中插入 ```` ```kb-toc ```` 代码块，实时渲染当前文档或指定路径下的子文档列表/卡片视图。
   - 可选顶部面包屑导航与底部「上一篇 / 下一篇」翻页导航（默认关闭，以兼容顶部编辑增强栏插件，可在插件设置中随时开启）。

### `kb-toc` 代码块参数示例

````markdown
```kb-toc
view: cards        # list | cards
depth: 2           # 展示层级深度
showGroups: true   # 是否包含纯分组
target: 核心架构    # 可选：指定相对路径；留空默认为当前文档子节点
title: 本章导航     # 可选：自定义标题
```
````

## 安装与部署

### 方式一：一键部署到本地 Obsidian Vault（推荐本地开发/自用）

```bash
npm install
npm run build
npm run deploy -- "D:\你的Vault路径"
```

该命令只会复制 `main.js`、`manifest.json`、`styles.css` 到 `<Vault>/.obsidian/plugins/obsidian-yuque-kb/`，不会覆盖你已有的 `data.json` 配置。之后在 Obsidian **设置 → 第三方插件** 中重新加载并启用 **Yuque Knowledge Base** 即可。

### 方式二：使用离线打包产物手动安装

运行完整校验与打包命令：

```bash
npm run package
```

生成的 ZIP 包位于 `dist/obsidian-yuque-kb-1.0.0.zip`，解压后将 `obsidian-yuque-kb` 文件夹放入 `<Vault>/.obsidian/plugins/` 目录即可。

### 方式三：通过 GitHub Releases / BRAT 安装

1. 从本仓库 GitHub Releases 下载 `main.js`、`manifest.json`、`styles.css`，放入 `<Vault>/.obsidian/plugins/obsidian-yuque-kb/`（或直接下载 `obsidian-yuque-kb-<version>.zip` 解压）。
2. 如使用 [BRAT](https://github.com/TfTHacker/obsidian42-brat)，添加本仓库地址即可自动跟踪发布版本。

## 本地开发与发布规范

### 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 监听源码变动并自动构建同步到 `test-vault`（或环境变量 `OBSIDIAN_PLUGIN_DIR`） |
| `npm run typecheck` | 运行 TypeScript 严格类型检查 (`tsc -noEmit`) |
| `npm run test` | 运行全部 Vitest 单元测试与集成测试 |
| `npm run build` | 类型检查 + 生产压缩构建 (`main.js` + `styles.css`) |
| `npm run package` | 全量检查、测试、构建，验证零 Node 内置依赖并产出 `dist/` 发布包 |
| `npm run deploy -- "<VaultPath>"` | 部署构建产物到指定本地 Obsidian Vault |

### 版本发布规范（GitHub Releases）

- 仓库内置 [release.yml](.github/workflows/release.yml)：推送不带 `v` 前缀的语义化标签（例如 `1.0.0`，与 `manifest.json` 的 `version` 完全一致）时，会自动完成校验、测试、构建并上传 `main.js`、`manifest.json`、`styles.css` 与离线 zip 包到 GitHub Release。
- 版本号递增可使用标准 npm 命令同步更新 `package.json`、`manifest.json` 与 `versions.json`：
  ```bash
  npm version 1.0.1
  ```
- 注：若后续计划正式提交至 **Obsidian 官方社区插件市场**，请按官方审核规范将 `manifest.json` 中的 `id` 调整为不带 `obsidian-` 前缀的唯一标识（例如 `yuque-knowledge-base`）。

## License

[MIT](LICENSE) © 2026 Endur
