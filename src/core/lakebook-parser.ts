import type { KBNodeMeta } from "../types";
import { generateUniqueName, joinPath, normalizeSlashes, sanitizeFileName } from "./path-utils";

const textDecoder = new TextDecoder("utf-8");

export interface LakebookConverters {
  parseYaml?: (yaml: string) => unknown;
  htmlToMarkdown?: (html: string) => string;
  fallbackTitle?: string;
}

export interface LakebookImportPlan {
  title: string;
  description: string;
  docCount: number;
  groupCount: number;
  foldersToCreate: string[];
  filesToWrite: Array<{ relativePath: string; content: string }>;
  orderMap: Record<string, string[]>;
  nodeMeta: Record<string, KBNodeMeta>;
  warnings: string[];
}

interface RawLakeTocItem {
  type?: string;
  title?: string;
  uuid?: string;
  url?: string;
  doc_id?: string | number;
  id?: string | number;
  parent_uuid?: string;
  child_uuid?: string;
  sibling_uuid?: string;
  prev_uuid?: string;
}

interface LakeDocRecord {
  title?: string;
  slug?: string;
  format?: string;
  body?: string;
  body_asl?: string;
  body_draft?: string;
  body_html?: string;
}

/**
 * Fallback YAML list-of-maps parser for Yuque `tocYml` when running in pure non-Obsidian unit tests.
 */
export function parseTocYamlFallback(yamlText: string): RawLakeTocItem[] {
  const items: RawLakeTocItem[] = [];
  let current: RawLakeTocItem | null = null;

  for (const rawLine of yamlText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    if (trimmed.startsWith("- ")) {
      current = {};
      items.push(current);
      const rest = trimmed.slice(2).trim();
      assignYamlKV(current, rest);
    } else if (current) {
      assignYamlKV(current, trimmed);
    }
  }
  return items;
}

function assignYamlKV(target: RawLakeTocItem, line: string): void {
  const colonIdx = line.indexOf(":");
  if (colonIdx === -1) return;
  const key = line.slice(0, colonIdx).trim();
  const rawVal = line.slice(colonIdx + 1).trim();
  const val = rawVal.replace(/^['"]|['"]$/g, "");
  if (!val || val === "null" || val === "~") return;
  (target as Record<string, string>)[key] = val;
}

function decodeLakeCardValue(rawAttr: string): Record<string, unknown> | null {
  try {
    let clean = rawAttr.trim();
    if (clean.startsWith("data:")) {
      clean = clean.slice(5);
    }
    const decoded = decodeURIComponent(clean);
    const parsed = JSON.parse(decoded) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Convert Yuque Lake `<card>` tags (codeblock, image, bookmarklink, hr) into standard semantic HTML.
 */
export function preprocessLakeHtml(html: string): string {
  if (!html) return "";

  return html.replace(/<card\b([^>]*?)(?:\/>|>[\s\S]*?<\/card>)/gi, (_full, attrs: string) => {
    const nameMatch = attrs.match(/\bname=["']([^"']+)["']/i);
    const valueMatch = attrs.match(/\bvalue=["']([^"']*)["']/i);
    const cardName = (nameMatch?.[1] ?? "").toLowerCase();
    const cardData = valueMatch?.[1] ? decodeLakeCardValue(valueMatch[1]) : null;

    if (cardName === "codeblock" && cardData) {
      const mode = typeof cardData.mode === "string" ? cardData.mode : "";
      const code = typeof cardData.code === "string" ? cardData.code : "";
      const langCls = mode ? ` class="language-${escapeHtml(mode)}"` : "";
      return `<pre><code${langCls}>${escapeHtml(code)}</code></pre>`;
    }

    if (cardName === "image" && cardData) {
      const src = typeof cardData.src === "string" ? cardData.src : "";
      const alt = typeof cardData.name === "string" ? cardData.name : "image";
      return src ? `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" />` : "";
    }

    if (cardName === "hr") {
      return "<hr />";
    }

    if (cardName === "bookmarklink" && cardData) {
      const url = typeof cardData.url === "string" ? cardData.url : "";
      const text = typeof cardData.text === "string" ? cardData.text : url;
      return url ? `<p><a href="${escapeHtml(url)}">${escapeHtml(text)}</a></p>` : "";
    }

    return "";
  });
}

function fallbackHtmlToMarkdown(html: string): string {
  let out = html
    .replace(/<pre><code(?:\s+class="language-([^"]*)")?>([\s\S]*?)<\/code><\/pre>/gi, (_m, lang, code) => {
      const unescaped = String(code)
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, "&");
      return `\n\`\`\`${lang || ""}\n${unescaped}\n\`\`\`\n`;
    })
    .replace(/<img[^>]*src="([^"]+)"[^>]*alt="([^"]*)"[^>]*\/?>/gi, "![$2]($1)")
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, lvl, text) => `${"#".repeat(Number(lvl))} ${text}\n\n`)
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, "- $1\n")
    .replace(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, "[$2]($1)")
    .replace(/<hr\s*\/?>/gi, "\n---\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "");

  out = out
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return out;
}

function findMetaEntry(entries: Map<string, Uint8Array>): { prefix: string; data: Uint8Array } {
  for (const [entryPath, data] of entries.entries()) {
    if (entryPath === "$meta.json" || entryPath.endsWith("/$meta.json")) {
      const idx = entryPath.lastIndexOf("$meta.json");
      const prefix = idx > 0 ? normalizeSlashes(entryPath.slice(0, idx)) : "";
      return { prefix, data };
    }
  }
  throw new Error("未在归档中找到 $meta.json，请确认上传的是有效的语雀 .lakebook 导出文件");
}

function extractBookMeta(
  metaBytes: Uint8Array,
  fallbackTitle?: string
): {
  name: string;
  description: string;
  tocYml: string;
} {
  const parsed = JSON.parse(textDecoder.decode(metaBytes)) as Record<string, unknown>;
  let inner: Record<string, unknown> = parsed;

  if (typeof parsed.meta === "string") {
    inner = JSON.parse(parsed.meta) as Record<string, unknown>;
  } else if (parsed.meta && typeof parsed.meta === "object") {
    inner = parsed.meta as Record<string, unknown>;
  }

  const book = (inner.book && typeof inner.book === "object"
    ? inner.book
    : inner) as Record<string, unknown>;

  const candidateTitle =
    (typeof book.name === "string" && book.name.trim()) ||
    (typeof book.title === "string" && book.title.trim()) ||
    (typeof inner.name === "string" && inner.name.trim()) ||
    (typeof inner.title === "string" && inner.title.trim()) ||
    (fallbackTitle?.trim() || "") ||
    "导入的语雀知识库";

  const description = typeof book.description === "string" ? book.description.trim() : "";
  const tocYml = typeof book.tocYml === "string" ? book.tocYml : "";

  return { name: candidateTitle, description, tocYml };
}

function orderChildren(
  items: RawLakeTocItem[],
  parentChildUuid?: string
): RawLakeTocItem[] {
  if (items.length <= 1) return items;

  const byUuid = new Map<string, RawLakeTocItem>();
  for (const item of items) {
    if (item.uuid) byUuid.set(item.uuid, item);
  }

  const ordered: RawLakeTocItem[] = [];
  const visited = new Set<string>();

  // Follow linked list if head UUID is known
  let cursorUuid: string | undefined = parentChildUuid;
  if (!cursorUuid) {
    const head = items.find((i) => !i.prev_uuid);
    cursorUuid = head?.uuid;
  }

  while (cursorUuid && !visited.has(cursorUuid)) {
    const node = byUuid.get(cursorUuid);
    if (!node) break;
    visited.add(cursorUuid);
    ordered.push(node);
    cursorUuid = node.sibling_uuid;
  }

  // Append any remaining nodes in original array order
  for (const item of items) {
    if (!item.uuid || !visited.has(item.uuid)) {
      ordered.push(item);
    }
  }
  return ordered;
}

function readDocContent(
  entries: Map<string, Uint8Array>,
  prefix: string,
  tocItem: RawLakeTocItem,
  converters?: LakebookConverters
): { markdown: string; warning?: string } {
  const candidates: string[] = [];
  const slug = tocItem.url ? String(tocItem.url) : "";
  const docId = tocItem.doc_id !== undefined ? String(tocItem.doc_id) : tocItem.id !== undefined ? String(tocItem.id) : "";

  for (const stem of [slug, docId].filter(Boolean)) {
    candidates.push(joinPath(prefix, `${stem}.json`));
    candidates.push(joinPath(prefix, "docs", `${stem}.json`));
    candidates.push(`${stem}.json`);
  }

  let docBytes: Uint8Array | undefined;
  for (const cand of candidates) {
    const found = entries.get(normalizeSlashes(cand));
    if (found) {
      docBytes = found;
      break;
    }
  }

  if (!docBytes) {
    return {
      markdown: "",
      warning: `未找到文档「${tocItem.title ?? slug}」的正文 JSON，已创建空白文档`
    };
  }

  try {
    const rawJson = JSON.parse(textDecoder.decode(docBytes)) as { doc?: LakeDocRecord } & LakeDocRecord;
    const doc = rawJson.doc && typeof rawJson.doc === "object" ? rawJson.doc : rawJson;
    const rawBody = doc.body ?? doc.body_html ?? doc.body_draft ?? doc.body_asl ?? "";
    const format = (doc.format ?? "").toLowerCase();

    if (!rawBody.trim()) {
      return { markdown: "" };
    }

    if (format === "markdown") {
      return { markdown: rawBody.trim() };
    }

    const cleanHtml = preprocessLakeHtml(rawBody);
    const md = converters?.htmlToMarkdown
      ? converters.htmlToMarkdown(cleanHtml)
      : fallbackHtmlToMarkdown(cleanHtml);
    return { markdown: md.trim() };
  } catch {
    return {
      markdown: "",
      warning: `解析文档「${tocItem.title ?? slug}」正文失败`
    };
  }
}

/**
 * Parse extracted `.lakebook` archive entries into an Inside-Folder import plan.
 */
export function parseLakebookArchive(
  entries: Map<string, Uint8Array>,
  converters?: LakebookConverters
): LakebookImportPlan {
  const { prefix, data: metaBytes } = findMetaEntry(entries);
  const { name: bookTitle, description, tocYml } = extractBookMeta(
    metaBytes,
    converters?.fallbackTitle
  );

  const rawToc = tocYml.trim()
    ? ((converters?.parseYaml ? converters.parseYaml(tocYml) : parseTocYamlFallback(tocYml)) as RawLakeTocItem[])
    : [];

  const validItems = Array.isArray(rawToc)
    ? rawToc.filter((item) => item && (item.type ?? "").toUpperCase() !== "META")
    : [];

  const childrenByParent = new Map<string, RawLakeTocItem[]>();
  const itemByUuid = new Map<string, RawLakeTocItem>();
  for (const item of validItems) {
    if (item.uuid) itemByUuid.set(item.uuid, item);
    const parentId = item.parent_uuid ?? "";
    const list = childrenByParent.get(parentId) ?? [];
    list.push(item);
    childrenByParent.set(parentId, list);
  }

  const foldersToCreate: string[] = [];
  const filesToWrite: Array<{ relativePath: string; content: string }> = [];
  const orderMap: Record<string, string[]> = { "": [] };
  const nodeMeta: Record<string, KBNodeMeta> = {};
  const warnings: string[] = [];
  let docCount = 0;
  let groupCount = 0;

  function processLevel(parentUuid: string, parentKey: string, parentChildUuid?: string): void {
    const rawChildren = childrenByParent.get(parentUuid) ?? [];
    const ordered = orderChildren(rawChildren, parentChildUuid);
    const usedNames = new Set<string>();
    const siblingOrder: string[] = [];

    for (const item of ordered) {
      const itemType = (item.type ?? "DOC").toUpperCase();
      const baseName = sanitizeFileName(item.title ?? "未命名文档");
      const uniqueName = generateUniqueName(baseName, usedNames);
      usedNames.add(uniqueName);
      siblingOrder.push(uniqueName);

      const nodeKey = parentKey ? `${parentKey}/${uniqueName}` : uniqueName;
      const grandChildren = item.uuid ? childrenByParent.get(item.uuid) ?? [] : [];
      const hasChildren = grandChildren.length > 0;

      if (itemType === "TITLE") {
        groupCount++;
        foldersToCreate.push(nodeKey);
        nodeMeta[nodeKey] = { isGroup: true };
        if (hasChildren && item.uuid) {
          processLevel(item.uuid, nodeKey, item.child_uuid);
        }
        continue;
      }

      if (itemType === "LINK") {
        docCount++;
        const url = item.url ?? "";
        const content = `# ${uniqueName}\n\n[${uniqueName}](${url})\n`;
        if (hasChildren && item.uuid) {
          foldersToCreate.push(nodeKey);
          filesToWrite.push({ relativePath: `${nodeKey}/${uniqueName}.md`, content });
          processLevel(item.uuid, nodeKey, item.child_uuid);
        } else {
          filesToWrite.push({ relativePath: `${nodeKey}.md`, content });
        }
        continue;
      }

      // DOC node
      docCount++;
      const { markdown, warning } = readDocContent(entries, prefix, item, converters);
      if (warning) warnings.push(warning);

      const startsWithH1 = markdown.startsWith(`# ${uniqueName}`);
      const fullContent = markdown
        ? startsWithH1
          ? `${markdown}\n`
          : `# ${uniqueName}\n\n${markdown}\n`
        : `# ${uniqueName}\n\n`;

      if (hasChildren && item.uuid) {
        foldersToCreate.push(nodeKey);
        filesToWrite.push({
          relativePath: `${nodeKey}/${uniqueName}.md`,
          content: fullContent
        });
        processLevel(item.uuid, nodeKey, item.child_uuid);
      } else {
        filesToWrite.push({
          relativePath: `${nodeKey}.md`,
          content: fullContent
        });
      }
    }

    if (siblingOrder.length > 0 || parentKey === "") {
      orderMap[parentKey] = siblingOrder;
    }
  }

  processLevel("", "");

  return {
    title: sanitizeFileName(bookTitle),
    description,
    docCount,
    groupCount,
    foldersToCreate,
    filesToWrite,
    orderMap,
    nodeMeta,
    warnings
  };
}
