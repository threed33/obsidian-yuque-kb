import { describe, expect, it } from "vitest";
import { findOrphanAssets, resolveRelativeLinkPath } from "../asset-auditor";

describe("asset-auditor", () => {
  it("resolves relative paths cleanly and rejects root escapes", () => {
    expect(resolveRelativeLinkPath("OWASP/越权.md", "../assets/a.png")).toBe("assets/a.png");
    expect(resolveRelativeLinkPath("ctf/考核/Top.md", "../../assets/my%20pic.png#w=200")).toBe(
      "assets/my pic.png"
    );
    expect(resolveRelativeLinkPath("Root.md", "assets/b.png")).toBe("assets/b.png");
    expect(resolveRelativeLinkPath("Root.md", "../outside.png")).toBeNull();
    expect(resolveRelativeLinkPath("Root.md", "https://cdn.nlark.com/x.png")).toBeNull();
  });

  it("detects unreferenced orphan assets across markdown, wikilink, html, and cover", () => {
    const res = findOrphanAssets({
      kbRootPath: "KnowledgeBases/SecKB",
      assetRelPaths: [
        "assets/md-rel.png",
        "assets/url encoded.png",
        "assets/wiki-bare.png",
        "assets/wiki-path.jpg",
        "assets/html-img.webp",
        "assets/cover.png",
        "assets/orphan-1.png",
        "assets/orphan-2.jpg"
      ],
      manifestCover: "KnowledgeBases/SecKB/assets/cover.png",
      docs: [
        {
          relativePath: "AWD/AWD课件.md",
          content: [
            "![a](../assets/md-rel.png)",
            "![b](../assets/url%20encoded.png)",
            "![[wiki-bare.png|500]]",
            "![[KnowledgeBases/SecKB/assets/wiki-path.jpg]]",
            '<img src="../assets/html-img.webp" alt="html" />',
            "![remote](https://cdn.nlark.com/remote.png)"
          ].join("\n")
        }
      ]
    });

    expect(res.totalAssets).toBe(8);
    expect(res.referencedCount).toBe(6);
    expect(res.orphans).toEqual(["assets/orphan-1.png", "assets/orphan-2.jpg"]);
  });
});
