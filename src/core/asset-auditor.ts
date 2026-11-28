import { basename, dirname, getRelativePath, normalizeSlashes } from "./path-utils";

const MD_LINK_OR_IMAGE_RE = /!?\[[^\]]*\]\((<?)([^)\s>]+)(>?)(?:\s+(?:"[^"]*"|'[^']*'))?\)/g;
const WIKILINK_RE = /!?\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;
const HTML_ATTR_RE = /\b(?:src|href)=["']([^"']+)["']/gi;

function safeDecodeUri(input: string): string {
  try {
    return decodeURIComponent(input);
  } catch {
    return input;
  }
}

/**
 * Resolve a relative Markdown/HTML link inside a KB document into a KB-relative normalized path.
 * Returns null for external URLs or paths escaping above KB root.
 */
export function resolveRelativeLinkPath(docRelPathInKB: string, rawTarget: string): string | null {
  const clean = rawTarget.trim().replace(/^<|>$/g, "");
  if (!clean) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(clean)) return null;
  if (clean.startsWith("#")) return null;

  const withoutQueryHash = clean.split("#")[0]?.split("?")[0] ?? clean;
  const decoded = safeDecodeUri(withoutQueryHash);
  const slashNorm = decoded.replace(/\\/g, "/");
  if (!slashNorm) return null;

  // If link starts from root "/" treat as KB-relative fallback
  const baseSegments = slashNorm.startsWith("/")
    ? []
    : dirname(normalizeSlashes(docRelPathInKB)).split("/").filter(Boolean);

  const stack = [...baseSegments];
  for (const seg of slashNorm.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (stack.length === 0) {
        return null;
      }
      stack.pop();
    } else {
      stack.push(seg);
    }
  }

  return stack.join("/");
}

export interface AuditOrphanInput {
  kbRootPath: string;
  assetRelPaths: readonly string[];
  docs: ReadonlyArray<{ relativePath: string; content: string }>;
  manifestCover?: string;
}

export interface AuditOrphanResult {
  totalAssets: number;
  referencedCount: number;
  orphans: string[];
}

/**
 * Pure domain auditor that identifies unreferenced files inside `<KBRoot>/assets/`
 * across Markdown links, Obsidian wikilinks, HTML img/anchor tags, and manifest cover.
 */
export function findOrphanAssets(input: AuditOrphanInput): AuditOrphanResult {
  const normRoot = normalizeSlashes(input.kbRootPath);
  const byRelLower = new Map<string, string>();
  const byFullLower = new Map<string, string>();
  const byNameLower = new Map<string, string[]>();

  for (const rawAssetRel of input.assetRelPaths) {
    const assetRel = normalizeSlashes(rawAssetRel);
    if (!assetRel) continue;
    const relLower = assetRel.toLowerCase();
    byRelLower.set(relLower, assetRel);

    const fullLower = (normRoot ? `${normRoot}/${assetRel}` : assetRel).toLowerCase();
    byFullLower.set(fullLower, assetRel);

    const nameLower = basename(assetRel).toLowerCase();
    const list = byNameLower.get(nameLower) ?? [];
    list.push(assetRel);
    byNameLower.set(nameLower, list);
  }

  const referenced = new Set<string>();

  const markTarget = (docRelPath: string, rawTarget: string) => {
    const trimmed = rawTarget.trim();
    if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return;

    const cleanNoFrag = safeDecodeUri((trimmed.split("#")[0]?.split("?")[0] ?? trimmed).replace(/\\/g, "/"));
    const cleanLower = normalizeSlashes(cleanNoFrag).toLowerCase();

    // 1. Direct relative resolution from doc
    const resolved = resolveRelativeLinkPath(docRelPath, trimmed);
    if (resolved) {
      const hit = byRelLower.get(resolved.toLowerCase());
      if (hit) referenced.add(hit);
    }

    // 2. Direct KB-relative or Vault-full match
    const kbHit = byRelLower.get(cleanLower);
    if (kbHit) referenced.add(kbHit);

    const fullHit = byFullLower.get(cleanLower);
    if (fullHit) referenced.add(fullHit);

    // 3. Vault-relative path stripped against KB root
    const relFromRoot = getRelativePath(normRoot, cleanNoFrag);
    if (relFromRoot) {
      const rootHit = byRelLower.get(relFromRoot.toLowerCase());
      if (rootHit) referenced.add(rootHit);
    }
  };

  const markWikilink = (docRelPath: string, rawInner: string) => {
    const clean = safeDecodeUri(rawInner.trim().replace(/\\/g, "/"));
    const lower = normalizeSlashes(clean).toLowerCase();

    const kbHit = byRelLower.get(lower);
    if (kbHit) referenced.add(kbHit);

    const fullHit = byFullLower.get(lower);
    if (fullHit) referenced.add(fullHit);

    const relFromRoot = getRelativePath(normRoot, clean);
    if (relFromRoot) {
      const hit = byRelLower.get(relFromRoot.toLowerCase());
      if (hit) referenced.add(hit);
    }

    // Bare filename wikilink e.g. ![[shot.png]]
    if (!lower.includes("/")) {
      const byName = byNameLower.get(lower);
      if (byName) {
        for (const item of byName) referenced.add(item);
      }
    } else {
      markTarget(docRelPath, clean);
    }
  };

  if (input.manifestCover) {
    markTarget("", input.manifestCover);
  }

  for (const doc of input.docs) {
    let m: RegExpExecArray | null;

    MD_LINK_OR_IMAGE_RE.lastIndex = 0;
    while ((m = MD_LINK_OR_IMAGE_RE.exec(doc.content)) !== null) {
      if (m[2]) markTarget(doc.relativePath, m[2]);
    }

    WIKILINK_RE.lastIndex = 0;
    while ((m = WIKILINK_RE.exec(doc.content)) !== null) {
      if (m[1]) markWikilink(doc.relativePath, m[1]);
    }

    HTML_ATTR_RE.lastIndex = 0;
    while ((m = HTML_ATTR_RE.exec(doc.content)) !== null) {
      if (m[1]) markTarget(doc.relativePath, m[1]);
    }
  }

  const orphans = Array.from(byRelLower.values())
    .filter((assetRel) => !referenced.has(assetRel))
    .sort((a, b) => a.localeCompare(b));

  return {
    totalAssets: byRelLower.size,
    referencedCount: referenced.size,
    orphans
  };
}
