/**
 * Filter selected node keys so that any key whose ancestor is already selected is excluded.
 * Prevents double-moving or double-deleting nested nodes in batch operations.
 */
export function filterTopLevelSelectedKeys(keys: Iterable<string>): string[] {
  const unique = Array.from(new Set(keys)).sort((a, b) => a.length - b.length);
  const topLevel: string[] = [];

  for (const key of unique) {
    const hasSelectedAncestor = topLevel.some(
      (ancestor) => key === ancestor || key.startsWith(`${ancestor}/`)
    );
    if (!hasSelectedAncestor) {
      topLevel.push(key);
    }
  }
  return topLevel;
}

/**
 * Compute inclusive visible key range between `anchorKey` and `targetKey` for Shift+Click selection.
 */
export function getRangeKeys(
  visibleKeys: readonly string[],
  anchorKey: string,
  targetKey: string
): string[] {
  const startIdx = visibleKeys.indexOf(anchorKey);
  const endIdx = visibleKeys.indexOf(targetKey);
  if (startIdx === -1 || endIdx === -1) {
    return targetKey ? [targetKey] : [];
  }
  const lo = Math.min(startIdx, endIdx);
  const hi = Math.max(startIdx, endIdx);
  return visibleKeys.slice(lo, hi + 1);
}
