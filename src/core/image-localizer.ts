import { dirname, normalizeSlashes } from "./path-utils";

const FENCE_RE = /^([`~]{3,})/;

const MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
  "image/avif": "avif",
  "image/x-icon": "ico"
};

const KNOWN_IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif", "ico"]);

/**
 * Strip `#fragment` from a URL before network fetch (Yuque CDN URLs often carry `#clientId=...`).
 */
export function stripUrlFragment(url: string): string {
  const hashIdx = url.indexOf("#");
  return hashIdx === -1 ? url : url.slice(0, hashIdx);
}

/**
 * Infer a clean image file extension from HTTP Content-Type header or URL pathname.
 */
export function inferImageExtension(url: string, contentType?: string): string {
  if (contentType) {
    const cleanMime = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
    const mapped = MIME_TO_EXT[cleanMime];
    if (mapped) return mapped;
  }

  const noHash = stripUrlFragment(url);
  const noQuery = noHash.split("?")[0] ?? noHash;
  const lastSlash = noQuery.lastIndexOf("/");
  const lastSegment = lastSlash === -1 ? noQuery : noQuery.slice(lastSlash + 1);
  const dotIdx = lastSegment.lastIndexOf(".");
  if (dotIdx !== -1 && dotIdx < lastSegment.length - 1) {
    const ext = lastSegment.slice(dotIdx + 1).toLowerCase();
    if (KNOWN_IMAGE_EXTS.has(ext)) {
      return ext === "jpeg" ? "jpg" : ext;
    }
  }

  return "png";
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Build a deterministic, ASCII-safe filename for a remote image URL.
 */
export function buildAssetFileName(url: string, contentType?: string): string {
  const fetchUrl = stripUrlFragment(url);
  const noQuery = fetchUrl.split("?")[0] ?? fetchUrl;
  const rawBase = noQuery.slice(noQuery.lastIndexOf("/") + 1);
  const stemRaw = rawBase.replace(/\.[a-z0-9]+$/i, "");
  const safeStem = stemRaw
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);

  const hash = fnv1aHex(fetchUrl);
  const ext = inferImageExtension(fetchUrl, contentType);
  return safeStem ? `${safeStem}-${hash}.${ext}` : `img-${hash}.${ext}`;
}

/**
 * Split markdown into alternating non-fence and fenced-code segments so code blocks are untouched.
 */
function splitByCodeFences(markdown: string): Array<{ text: string; isCode: boolean }> {
  const lines = markdown.split("\n");
  const segments: Array<{ text: string; isCode: boolean }> = [];
  let buffer: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  const flush = (isCode: boolean) => {
    if (buffer.length > 0) {
      segments.push({ text: buffer.join("\n"), isCode });
      buffer = [];
    }
  };

  for (const line of lines) {
    const trimmed = line.trimStart();
    const match = trimmed.match(FENCE_RE);
    if (!inFence && match?.[1]) {
      flush(false);
      inFence = true;
      fenceChar = match[1][0] ?? "`";
      fenceLen = match[1].length;
      buffer.push(line);
      continue;
    }

    if (inFence && match?.[1]) {
      const ch = match[1][0] ?? "";
      if (ch === fenceChar && match[1].length >= fenceLen && trimmed.slice(match[1].length).trim() === "") {
        buffer.push(line);
        flush(true);
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
        continue;
      }
    }

    buffer.push(line);
  }

  flush(inFence);
  return segments;
}

const MD_IMAGE_RE = /!\[([^\]]*)\]\((<?)(https?:\/\/[^)\s>]+)(>?)(?:\s+("[^"]*"|'[^']*'))?\)/gi;
const HTML_IMAGE_RE = /<img\b([^>]*?)\bsrc=["'](https?:\/\/[^"']+)["']([^>]*)\/?>/gi;

/**
 * Extract unique remote http/https image URLs from Markdown & HTML img tags outside fenced code blocks.
 */
export function extractRemoteImageUrls(markdown: string): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();

  for (const seg of splitByCodeFences(markdown)) {
    if (seg.isCode) continue;

    MD_IMAGE_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = MD_IMAGE_RE.exec(seg.text)) !== null) {
      const url = m[3];
      if (url && !seen.has(url)) {
        seen.add(url);
        urls.push(url);
      }
    }

    HTML_IMAGE_RE.lastIndex = 0;
    while ((m = HTML_IMAGE_RE.exec(seg.text)) !== null) {
      const url = m[2];
      if (url && !seen.has(url)) {
        seen.add(url);
        urls.push(url);
      }
    }
  }

  return urls;
}

/**
 * Compute relative path from a markdown file inside the KB to a KB-relative asset path.
 */
export function computeRelativeAssetPath(docRelPathInKB: string, assetRelPathInKB: string): string {
  const docDir = dirname(normalizeSlashes(docRelPathInKB));
  const cleanAsset = normalizeSlashes(assetRelPathInKB);
  if (!docDir) return cleanAsset;
  const depth = docDir.split("/").filter(Boolean).length;
  return `${"../".repeat(depth)}${cleanAsset}`;
}

function extractAltFromHtmlAttrs(before: string, after: string): string {
  const combined = `${before} ${after}`;
  const altMatch = combined.match(/\balt=["']([^"']*)["']/i);
  return altMatch?.[1] ?? "";
}

/**
 * Rewrite successfully localized remote image URLs in Markdown to local relative asset paths.
 * URLs absent from `urlToAssetRelPath` are left intact as a safe fallback.
 */
export function rewriteMarkdownImageUrls(
  markdown: string,
  docRelPathInKB: string,
  urlToAssetRelPath: ReadonlyMap<string, string>
): { content: string; replacedCount: number } {
  if (urlToAssetRelPath.size === 0) {
    return { content: markdown, replacedCount: 0 };
  }

  let replacedCount = 0;
  const segments = splitByCodeFences(markdown);

  const rewritten = segments
    .map((seg) => {
      if (seg.isCode) return seg.text;

      let out = seg.text.replace(
        MD_IMAGE_RE,
        (full, alt: string, _lt: string, url: string, _gt: string, titlePart: string | undefined) => {
          const assetRel = urlToAssetRelPath.get(url);
          if (!assetRel) return full;
          replacedCount++;
          const relPath = computeRelativeAssetPath(docRelPathInKB, assetRel);
          return titlePart ? `![${alt}](${relPath} ${titlePart})` : `![${alt}](${relPath})`;
        }
      );

      out = out.replace(
        HTML_IMAGE_RE,
        (full, before: string, url: string, after: string) => {
          const assetRel = urlToAssetRelPath.get(url);
          if (!assetRel) return full;
          replacedCount++;
          const alt = extractAltFromHtmlAttrs(before, after);
          const relPath = computeRelativeAssetPath(docRelPathInKB, assetRel);
          return `![${alt}](${relPath})`;
        }
      );

      return out;
    })
    .join("\n");

  return { content: rewritten, replacedCount };
}
