export type KBNodeKind = "document" | "group";

export type DropPosition = "before" | "inside" | "after";

export type NewFilePosition = "start" | "end";

export interface KBRegistration {
  id: string;
  /** Vault-relative path to the knowledge base root folder */
  rootPath: string;
  pinned?: boolean;
  shelfOrder?: number;
}

export type CoverPresetKey =
  | "gradient-blue"
  | "gradient-emerald"
  | "gradient-violet"
  | "gradient-amber"
  | "gradient-rose"
  | "gradient-slate";

export interface CoverPresetMeta {
  key: CoverPresetKey;
  label: string;
}

export const COVER_PRESETS: readonly CoverPresetMeta[] = [
  { key: "gradient-blue", label: "晴空蓝" },
  { key: "gradient-emerald", label: "语雀绿" },
  { key: "gradient-violet", label: "星云紫" },
  { key: "gradient-amber", label: "暖阳橙" },
  { key: "gradient-rose", label: "绯霞粉" },
  { key: "gradient-slate", label: "极简灰" }
];

export interface PluginSettings {
  knowledgeBases: KBRegistration[];
  activeKBId: string | null;
  ignoredFolders: string[];
  autoDemoteEmptyParent: boolean;
  autoRevealActiveFile: boolean;
  hideMetaFileInExplorer: boolean;
  hideAssetsInExplorer: boolean;
  autoArchivePastedImages: boolean;
  showBreadcrumbBar: boolean;
  showPrevNextFooter: boolean;
  metaFileName: string;
  newFilePosition: NewFilePosition;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  knowledgeBases: [],
  activeKBId: null,
  ignoredFolders: ["assets", "attachments", "_assets", ".obsidian", ".trash"],
  autoDemoteEmptyParent: true,
  autoRevealActiveFile: true,
  hideMetaFileInExplorer: true,
  hideAssetsInExplorer: true,
  autoArchivePastedImages: true,
  showBreadcrumbBar: false,
  showPrevNextFooter: false,
  metaFileName: "_kb.json",
  newFilePosition: "end"
};

export type NodeColorKey =
  | ""
  | "blue"
  | "emerald"
  | "violet"
  | "amber"
  | "rose"
  | "slate";

export interface NodeColorPreset {
  key: NodeColorKey;
  label: string;
}

export const NODE_COLORS: readonly NodeColorPreset[] = [
  { key: "", label: "默认" },
  { key: "blue", label: "蓝色" },
  { key: "emerald", label: "翠绿" },
  { key: "violet", label: "紫色" },
  { key: "amber", label: "琥珀" },
  { key: "rose", label: "玫红" },
  { key: "slate", label: "冷灰" }
];

export interface KBNodeMeta {
  icon?: string;
  color?: string;
  isGroup?: boolean;
}

export interface KBManifest {
  schemaVersion: 1;
  id: string;
  title: string;
  description: string;
  icon?: string;
  cover?: string;
  createdAt: number;
  updatedAt: number;
  /**
   * Custom ordering per logical parent relative key.
   * "" denotes root level of the KB.
   * Values are child node names (without .md extension).
   */
  orderMap: Record<string, string[]>;
  nodeMeta: Record<string, KBNodeMeta>;
}

export interface VaultEntry {
  path: string;
  name: string;
  kind: "file" | "folder";
  extension?: string;
  mtime?: number;
}

export interface KBTreeNode {
  /** Stable key relative to KB root, e.g. "chapter-1/install" */
  key: string;
  /** Display name (without .md extension) */
  name: string;
  kind: KBNodeKind;
  /** Vault-relative path to the markdown file, or null for pure groups */
  filePath: string | null;
  /** Vault-relative path to the folder, or null for leaf documents */
  folderPath: string | null;
  /** Parent node key, or null for root nodes */
  parentKey: string | null;
  depth: number;
  icon?: string;
  color?: string;
  children: KBTreeNode[];
  mtime?: number;
}

export interface KBTotals {
  docCount: number;
  groupCount: number;
  latestMtime: number;
}

export interface KBSnapshot {
  registration: KBRegistration;
  manifest: KBManifest;
  roots: KBTreeNode[];
  nodeByKey: Map<string, KBTreeNode>;
  nodeByFilePath: Map<string, KBTreeNode>;
  stats: KBTotals;
  normalizedOrderMap: Record<string, string[]>;
}

export type FileOp =
  | { type: "createFolder"; path: string }
  | { type: "rename"; from: string; to: string };

export interface MoveActionPlan {
  valid: boolean;
  reason?: string;
  fileOps: FileOp[];
  nextOrderMap: Record<string, string[]>;
  nextNodeMeta: Record<string, KBNodeMeta>;
  movedNodeNewKey: string;
  targetParentKey: string;
  demoteCandidateKey?: string;
}
