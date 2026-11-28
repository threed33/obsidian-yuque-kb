const INVALID_FILENAME_CHARS = /[\\/:*?"<>|]/;

function hasControlChar(input: string): boolean {
  for (let i = 0; i < input.length; i++) {
    if (input.charCodeAt(i) <= 0x1f) return true;
  }
  return false;
}

function replaceControlChars(input: string, replacement: string): string {
  let out = "";
  for (let i = 0; i < input.length; i++) {
    out += input.charCodeAt(i) <= 0x1f ? replacement : input[i];
  }
  return out;
}

/**
 * Normalize path separators to forward slashes and trim leading/trailing slashes.
 */
export function normalizeSlashes(input: string): string {
  if (!input) return "";
  return input
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
}

/**
 * Join path segments cleanly using forward slashes.
 */
export function joinPath(...parts: string[]): string {
  const cleaned = parts
    .map((p) => normalizeSlashes(p))
    .filter((p) => p.length > 0);
  return cleaned.join("/");
}

/**
 * Return parent directory path, or "" if the path has a single segment.
 */
export function dirname(filePath: string): string {
  const normalized = normalizeSlashes(filePath);
  const idx = normalized.lastIndexOf("/");
  if (idx <= 0) return "";
  return normalized.slice(0, idx);
}

/**
 * Return the final path segment.
 */
export function basename(filePath: string): string {
  const normalized = normalizeSlashes(filePath);
  if (!normalized) return "";
  const idx = normalized.lastIndexOf("/");
  return idx === -1 ? normalized : normalized.slice(idx + 1);
}

/**
 * Strip trailing .md extension (case-insensitive).
 */
export function stripMdExt(name: string): string {
  return name.replace(/\.md$/i, "");
}

/**
 * Compute path relative to rootPath with strict segment boundary checks.
 * Returns "" if fullPath === rootPath, or null if fullPath is outside rootPath.
 */
export function getRelativePath(rootPath: string, fullPath: string): string | null {
  const normRoot = normalizeSlashes(rootPath);
  const normFull = normalizeSlashes(fullPath);

  if (normRoot === "") {
    return normFull;
  }
  if (normFull === normRoot) {
    return "";
  }
  if (normFull.startsWith(`${normRoot}/`)) {
    return normFull.slice(normRoot.length + 1);
  }
  return null;
}

/**
 * Check if two folder paths are identical or one is an ancestor of the other.
 */
export function isOverlappingPath(pathA: string, pathB: string): boolean {
  const a = normalizeSlashes(pathA);
  const b = normalizeSlashes(pathB);
  if (a === b) return true;
  if (a === "" || b === "") return true;
  return b.startsWith(`${a}/`) || a.startsWith(`${b}/`);
}

/**
 * Validate whether a node name is safe for cross-platform file systems.
 */
export function isInvalidFileName(name: string, metaFileName = "_kb.json"): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed !== name) {
    if (!trimmed) return true;
  }
  if (trimmed === "." || trimmed === "..") return true;
  if (INVALID_FILENAME_CHARS.test(trimmed) || hasControlChar(trimmed)) return true;
  if (trimmed.endsWith(".")) return true;

  const lower = trimmed.toLowerCase();
  const metaLower = metaFileName.toLowerCase();
  const metaStem = metaLower.replace(/\.[^.]+$/, "");
  if (lower === metaLower || lower === `${metaStem}.md` || lower === metaStem) {
    return true;
  }
  return false;
}

/**
 * Sanitize arbitrary title text into a valid file/folder base name.
 */
export function sanitizeFileName(name: string): string {
  const cleaned = replaceControlChars(name, "-")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .replace(/\.+$/, "")
    .trim();
  return cleaned || "未命名文档";
}

/**
 * Generate a non-colliding sibling name using case-insensitive comparison.
 */
export function generateUniqueName(baseName: string, existingNames: Iterable<string>): string {
  const existing = new Set<string>();
  for (const item of existingNames) {
    existing.add(item.toLowerCase());
  }
  if (!existing.has(baseName.toLowerCase())) {
    return baseName;
  }
  let counter = 2;
  while (existing.has(`${baseName} ${counter}`.toLowerCase())) {
    counter++;
  }
  return `${baseName} ${counter}`;
}
