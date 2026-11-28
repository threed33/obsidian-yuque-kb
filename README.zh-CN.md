# Yuque Knowledge Base（语雀风格知识库）

[English](README.md) | [简体中文](README.zh-CN.md)

将 Obsidian Vault 中的普通文件夹升级为**本地优先（Local-First）的语雀风格结构化知识库**——提供独立隔离的单库侧边栏、文档即目录的无限层级嵌套、纯分组管理、手动拖拽排序以及语雀 `.lakebook` 离线包导入。

所有笔记均以 100% 标准 Markdown 文件保存在本地，即使卸载插件也能无损阅读与跨设备同步。

## 核心特性

- **独立隔离的知识库空间**：专属侧边栏一次仅聚焦一个知识库，支持顶部快速切换、单击打开文档并自动展开下级子文档、实时筛选与完整右键菜单。
- **同名内聚（Inside-Folder）与纯分组**：
  - 采用 `父文档/父文档.md` + `父文档/子文档.md` 结构，任意文档均可无限挂载子文档，目录清爽无碎片。
  - 不含同名 Markdown 文件的文件夹自动识别为「纯分组」，并支持文档与纯分组双向互转。
- **拖拽排序、大库快速移动与撤销**：
  - 支持上方 / 内部 / 下方三区拖拽排序，叶子文档拖入子节点时自动升级，空父目录可自动降级为单文件。
  - 内置「移动到指定父节点」模糊搜索弹窗、同级上移/下移、多选批量操作与 30 步可逆撤销栈。
- **知识库书架与知识库首页**：
  - **书架视图**：统一管理多个知识库，支持封面预设/自定义图片、图标、置顶与统计信息。
  - **首页视图**：集展示与架构管理于一体，支持「目录树 / 章节卡片」双视图切换、最近更新、悬停快捷操作、拖拽排序与右键菜单。
- **语雀 `.lakebook` 导入与图片本地化**：
  - 跨平台原生解析 `.lakebook` 离线包，还原多级目录树与排序顺序。
  - 支持导入时或对已有知识库一键下载文档中的远程图片至本库 `assets/` 目录并自动重写相对路径，实现断网离线可用。
- **单库附件管理**：
  - 在知识库文档中粘贴或拖入图片时自动归入当前知识库专属的 `assets/` 目录。
  - 内置孤立附件扫描与清理工具，并可在原生文件列表中按需隐藏 `_kb.json` 与 `assets/`。
- **动态子目录块（`kb-toc`）与可选阅读导航**：
  - 支持在正文嵌入 `kb-toc` 代码块，以列表或卡片形式动态展示子文档。
  - 可在设置中按需开启顶部面包屑与底部「上一篇 / 下一篇」翻页导航（默认关闭）。

## 目录存储约定

每个知识库本质上是 Vault 内的一个普通文件夹，仅在根目录额外保存一份非隐藏元数据文件 `_kb.json`（兼容 Obsidian Sync 与 Git 同步）：

```text
KnowledgeBases/
└── 前端工程手册/
    ├── _kb.json          # 标题、图标、封面与手动排序
    ├── assets/           # 当前知识库专属图片附件
    ├── 快速开始/
    │   ├── 快速开始.md    # 父文档（同名内聚）
    │   └── 环境安装.md    # 子文档
    └── 核心架构/          # 纯分组（无同名 .md）
        └── 状态管理.md
```

## `kb-toc` 动态目录块

在知识库内任意文档中插入 `kb-toc`（或 `yuque-toc`）代码块即可实时渲染子文档导航：

````markdown
```kb-toc
view: cards        # list | cards
depth: 2           # 最大展示深度
showGroups: true   # 是否包含纯分组
target: 核心架构    # 可选：指定本库内相对路径，留空默认当前文档子节点
title: 本章导航     # 可选：自定义标题
```
````

## 安装方式

### 方式一：Obsidian 社区插件市场（上架后）

1. 打开 **设置 → 第三方插件 → 浏览**。
2. 搜索 **Yuque Knowledge Base**。
3. 点击 **安装** 并 **启用**。

### 方式二：通过 BRAT 安装

1. 安装 [BRAT](https://github.com/TfTHacker/obsidian42-brat) 插件。
2. 添加仓库地址：`https://github.com/threed33/obsidian-yuque-kb`。
3. 在 **设置 → 第三方插件** 中启用 **Yuque Knowledge Base**。

### 方式三：手动安装

1. 从 [最新 GitHub Release](https://github.com/threed33/obsidian-yuque-kb/releases/latest) 下载 `main.js`、`manifest.json`、`styles.css`（或 `yuque-kb-<version>.zip`）。
2. 将上述 3 个文件放入 `<你的Vault>/.obsidian/plugins/yuque-kb/` 目录。
3. 重载 Obsidian 并在 **设置 → 第三方插件** 中启用 **Yuque Knowledge Base**。

## 网络访问与隐私说明

- **默认完全本地离线**：知识库索引、目录操作、`.lakebook` 解包与孤立附件扫描均在本地完成，无任何数据采集/遥测，无需登录账号，无付费功能。
- **按需图片下载**：仅当你主动勾选 `.lakebook` 导入图片本地化，或手动触发「将当前知识库远程图片下载到本地」时，插件才会通过 Obsidian `requestUrl` 下载你文档内已有的远程图片链接并保存到当前知识库的 `assets/` 目录。
- **全平台兼容**：零 Node.js 运行时依赖（`isDesktopOnly: false`），桌面端与移动端均可运行。

## 开发与构建

```bash
npm install
npm run typecheck
npm run test
npm run build
```

## License

[MIT](LICENSE) © 2026 [threed33](https://github.com/threed33)
