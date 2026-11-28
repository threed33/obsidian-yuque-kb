import { describe, expect, it } from "vitest";
import {
  buildAssetFileName,
  computeRelativeAssetPath,
  extractRemoteImageUrls,
  inferImageExtension,
  rewriteMarkdownImageUrls,
  stripUrlFragment
} from "../image-localizer";

describe("image-localizer", () => {
  it("strips hash fragments and infers extensions accurately", () => {
    const yuqueUrl =
      "https://cdn.nlark.com/yuque/0/2026/png/55788014/1784260209983-abc.png#clientId=u1&width=800";
    expect(stripUrlFragment(yuqueUrl)).toBe(
      "https://cdn.nlark.com/yuque/0/2026/png/55788014/1784260209983-abc.png"
    );
    expect(inferImageExtension(yuqueUrl)).toBe("png");
    expect(inferImageExtension("https://example.com/img?id=1", "image/webp; charset=utf-8")).toBe(
      "webp"
    );
    expect(inferImageExtension("https://example.com/photo.JPEG")).toBe("jpg");

    const fileA = buildAssetFileName(yuqueUrl);
    const fileB = buildAssetFileName(stripUrlFragment(yuqueUrl));
    expect(fileA).toBe(fileB);
    expect(fileA.endsWith(".png")).toBe(true);
  });

  it("extracts markdown & html remote images while skipping fenced code blocks", () => {
    const md = [
      "# Title",
      "![diagram](https://cdn.nlark.com/a.png#width=400)",
      '<img src="https://cdn.nlark.com/b.jpg" alt="photo" />',
      "![local](./assets/already-local.png)",
      "```markdown",
      "![inside-code](https://cdn.nlark.com/should-ignore.png)",
      '<img src="https://cdn.nlark.com/ignore-html.png" />',
      "```",
      "![repeat](https://cdn.nlark.com/a.png#width=400)"
    ].join("\n");

    expect(extractRemoteImageUrls(md)).toEqual([
      "https://cdn.nlark.com/a.png#width=400",
      "https://cdn.nlark.com/b.jpg"
    ]);
  });

  it("computes relative asset paths and rewrites only localized URLs", () => {
    expect(computeRelativeAssetPath("Root.md", "assets/a.png")).toBe("assets/a.png");
    expect(computeRelativeAssetPath("OWASP/越权.md", "assets/a.png")).toBe("../assets/a.png");
    expect(computeRelativeAssetPath("ctf/考核/Top.md", "assets/a.png")).toBe("../../assets/a.png");

    const md = [
      "![diagram](https://cdn.nlark.com/a.png#w=1)",
      '<img src="https://cdn.nlark.com/b.jpg" alt="shot" />',
      "![broken](https://cdn.nlark.com/fail.png)",
      "```",
      "![code](https://cdn.nlark.com/a.png#w=1)",
      "```"
    ].join("\n");

    const map = new Map<string, string>([
      ["https://cdn.nlark.com/a.png#w=1", "assets/a.png"],
      ["https://cdn.nlark.com/b.jpg", "assets/b.jpg"]
    ]);

    const res = rewriteMarkdownImageUrls(md, "OWASP/越权.md", map);
    expect(res.replacedCount).toBe(2);
    expect(res.content).toContain("![diagram](../assets/a.png)");
    expect(res.content).toContain("![shot](../assets/b.jpg)");
    expect(res.content).toContain("![broken](https://cdn.nlark.com/fail.png)");
    expect(res.content).toContain("![code](https://cdn.nlark.com/a.png#w=1)");
  });
});
