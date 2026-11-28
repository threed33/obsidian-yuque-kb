import { App, TFile, normalizePath, setIcon } from "obsidian";
import { COVER_PRESETS } from "../types";

const PRESET_SET = new Set<string>(COVER_PRESETS.map((p) => p.key));

/**
 * Render either a Lucide icon name or an Emoji string inside `container`.
 */
export function renderIconOrEmoji(
  container: HTMLElement,
  icon: string | undefined,
  fallback = "book-open"
): void {
  container.empty();
  const value = (icon ?? "").trim() || fallback;
  if (/^[a-z0-9-]+$/i.test(value)) {
    setIcon(container, value);
  } else {
    container.setText(value);
  }
}

/**
 * Apply either a CSS gradient preset or a Vault image resource as cover background.
 */
export function applyCoverVisual(app: App, coverEl: HTMLElement, cover?: string): void {
  for (const preset of COVER_PRESETS) {
    coverEl.removeClass(`ykb-cover-${preset.key}`);
  }
  coverEl.removeClass("ykb-cover-image");
  coverEl.setCssStyles({ backgroundImage: "" });

  const value = (cover ?? "").trim() || "gradient-emerald";
  if (PRESET_SET.has(value)) {
    coverEl.addClass(`ykb-cover-${value}`);
    return;
  }

  const file = app.vault.getAbstractFileByPath(normalizePath(value));
  if (file instanceof TFile) {
    const resourceUrl = app.vault.adapter.getResourcePath(file.path);
    coverEl.setCssStyles({ backgroundImage: `url("${resourceUrl}")` });
    coverEl.addClass("ykb-cover-image");
    return;
  }

  coverEl.addClass("ykb-cover-gradient-emerald");
}

/**
 * Format millisecond timestamp into concise Chinese relative time or YYYY-MM-DD.
 */
export function formatRelativeTime(timestamp: number): string {
  if (!timestamp || timestamp <= 0) return "暂无记录";
  const diffMs = Date.now() - timestamp;
  if (diffMs < 60_000) return "刚刚";
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;

  const d = new Date(timestamp);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}
