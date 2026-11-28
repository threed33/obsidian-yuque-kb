import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { buildKBTree } from "../tree-builder";
import { flattenReadableDocs } from "../dfs-navigator";
import type { KBManifest, KBRegistration, PluginSettings, VaultEntry } from "../../types";

function walkDir(vaultRoot: string, currentDir: string, entries: VaultEntry[]): void {
  for (const dirent of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const abs = path.join(currentDir, dirent.name);
    const rel = path.relative(vaultRoot, abs).replace(/\\/g, "/");
    if (dirent.isDirectory()) {
      entries.push({ path: rel, name: dirent.name, kind: "folder" });
      walkDir(vaultRoot, abs, entries);
    } else {
      const ext = path.extname(dirent.name).replace(/^\./, "");
      entries.push({ path: rel, name: dirent.name, kind: "file", extension: ext });
    }
  }
}

const localDataPath = [
  path.resolve(process.cwd(), "test-vault", ".obsidian", "plugins", "yuque-kb", "data.json"),
  path.resolve(process.cwd(), "test-vault", ".obsidian", "plugins", "obsidian-yuque-kb", "data.json")
].find((p) => fs.existsSync(p));
const hasTestVault = Boolean(localDataPath);

describe("test-vault integration", () => {
  it("builds Inside-Folder & pure-group trees cleanly without a local test-vault", () => {
    const reg: KBRegistration = {
      id: "kb-ci",
      rootPath: "KnowledgeBases/DemoKB"
    };
    const manifest: KBManifest = {
      schemaVersion: 1,
      id: "kb-ci",
      title: "Demo KB",
      description: "CI synthetic fixture",
      icon: "book-open",
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
      orderMap: {
        "": ["快速开始", "核心模块"],
        快速开始: ["安装指南"],
        核心模块: ["架构设计"]
      },
      nodeMeta: {}
    };
    const entries: VaultEntry[] = [
      { path: "KnowledgeBases/DemoKB", name: "DemoKB", kind: "folder" },
      { path: "KnowledgeBases/DemoKB/_kb.json", name: "_kb.json", kind: "file", extension: "json" },
      { path: "KnowledgeBases/DemoKB/assets", name: "assets", kind: "folder" },
      { path: "KnowledgeBases/DemoKB/assets/img.png", name: "img.png", kind: "file", extension: "png" },
      { path: "KnowledgeBases/DemoKB/快速开始", name: "快速开始", kind: "folder" },
      { path: "KnowledgeBases/DemoKB/快速开始/快速开始.md", name: "快速开始.md", kind: "file", extension: "md" },
      { path: "KnowledgeBases/DemoKB/快速开始/安装指南.md", name: "安装指南.md", kind: "file", extension: "md" },
      { path: "KnowledgeBases/DemoKB/核心模块", name: "核心模块", kind: "folder" },
      { path: "KnowledgeBases/DemoKB/核心模块/架构设计.md", name: "架构设计.md", kind: "file", extension: "md" }
    ];

    const snap = buildKBTree(reg, entries, manifest, {
      ignoredFolders: ["assets", "attachments", "_assets"],
      metaFileName: "_kb.json"
    });

    expect(snap.roots.map((n) => n.name)).toEqual(["快速开始", "核心模块"]);
    expect(snap.nodeByKey.get("快速开始")?.kind).toBe("document");
    expect(snap.nodeByKey.get("快速开始")?.children.map((c) => c.name)).toEqual(["安装指南"]);
    expect(snap.nodeByKey.get("核心模块")?.kind).toBe("group");
    expect(snap.nodeByKey.get("核心模块")?.children.map((c) => c.name)).toEqual(["架构设计"]);
    expect(snap.nodeByKey.has("assets")).toBe(false);
    expect(snap.nodeByKey.has("_kb.json")).toBe(false);
    expect(flattenReadableDocs(snap.roots).map((n) => n.name)).toEqual([
      "快速开始",
      "安装指南",
      "架构设计"
    ]);
  });

  it.skipIf(!hasTestVault)("parses test-vault KnowledgeBases and preserves custom ordering", () => {
    const vaultRoot = path.resolve(process.cwd(), "test-vault");
    const settings = JSON.parse(fs.readFileSync(localDataPath!, "utf8")) as PluginSettings;
    expect(settings.knowledgeBases.length).toBeGreaterThanOrEqual(2);

    const allEntries: VaultEntry[] = [];
    walkDir(vaultRoot, vaultRoot, allEntries);

    const feReg = settings.knowledgeBases.find((kb) => kb.id === "kb-frontend") as KBRegistration;
    expect(feReg).toBeDefined();
    const feManifest = JSON.parse(
      fs.readFileSync(path.join(vaultRoot, feReg.rootPath, "_kb.json"), "utf8")
    ) as KBManifest;

    const feSnap = buildKBTree(feReg, allEntries, feManifest, {
      ignoredFolders: settings.ignoredFolders,
      metaFileName: settings.metaFileName
    });

    const expectedRootOrder = feManifest.orderMap[""] ?? [];
    expect(feSnap.roots.slice(0, expectedRootOrder.length).map((n) => n.name)).toEqual(
      expectedRootOrder
    );
    expect(feSnap.nodeByKey.get("快速开始")?.kind).toBe("document");
    expect(feSnap.nodeByKey.get("快速开始")?.children.map((c) => c.name)).toEqual([
      "环境安装",
      "目录约定"
    ]);
    expect(feSnap.nodeByKey.get("核心架构")?.kind).toBe("group");
    expect(feSnap.nodeByKey.get("核心架构")?.children.map((c) => c.name)).toEqual([
      "状态管理",
      "构建优化"
    ]);
    expect(feSnap.nodeByKey.has("assets")).toBe(false);
    expect(feSnap.nodeByKey.has("_kb.json")).toBe(false);

    const readable = flattenReadableDocs(feSnap.roots);
    expect(readable.slice(0, 6).map((n) => n.name)).toEqual([
      "快速开始",
      "环境安装",
      "目录约定",
      "状态管理",
      "构建优化",
      "工程规范"
    ]);
  });
});
