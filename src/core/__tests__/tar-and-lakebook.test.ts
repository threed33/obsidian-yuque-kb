import { describe, expect, it } from "vitest";
import {
  createTarArchive,
  decompressGzip,
  extractTarEntries,
  isGzipBuffer
} from "../tar-reader";
import { parseLakebookArchive, preprocessLakeHtml } from "../lakebook-parser";

const enc = new TextEncoder();

async function gzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("gzip");
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const stream = new Blob([ab]).stream().pipeThrough(cs);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

describe("tar-reader and lakebook-parser", () => {
  it("decodes Yuque Lake card tags into semantic HTML", () => {
    const codeCardVal = encodeURIComponent(JSON.stringify({ mode: "ts", code: "const x = 1;" }));
    const imgCardVal = encodeURIComponent(JSON.stringify({ src: "https://example.com/a.png", name: "arch" }));
    const html = `<p>Intro</p><card type="block" name="codeblock" value="data:${codeCardVal}"></card><card type="inline" name="image" value="data:${imgCardVal}"></card><card type="block" name="hr"></card>`;

    const out = preprocessLakeHtml(html);
    expect(out).toContain('<pre><code class="language-ts">const x = 1;</code></pre>');
    expect(out).toContain('<img src="https://example.com/a.png" alt="arch" />');
    expect(out).toContain("<hr />");
  });

  it("extracts gzipped .lakebook tar and builds Inside-Folder import plan", async () => {
    const tocYml = [
      "- type: META",
      "  title: meta",
      "- type: DOC",
      "  title: 快速入门",
      "  uuid: u-start",
      "  url: start-slug",
      "  child_uuid: u-install",
      "- type: DOC",
      "  title: 安装步骤",
      "  uuid: u-install",
      "  parent_uuid: u-start",
      "  url: install-slug",
      "- type: TITLE",
      "  title: 进阶专题",
      "  uuid: u-group",
      "  child_uuid: u-perf",
      "- type: DOC",
      "  title: 性能优化",
      "  uuid: u-perf",
      "  parent_uuid: u-group",
      "  url: perf-slug",
      "- type: DOC",
      "  title: 性能优化",
      "  uuid: u-perf-dup",
      "  parent_uuid: u-group",
      "  url: perf-dup-slug"
    ].join("\n");

    const metaJson = JSON.stringify({
      meta: JSON.stringify({
        book: {
          name: "语雀测试知识库",
          description: "来自湖书导出的知识体系",
          tocYml
        }
      })
    });

    const tar = createTarArchive([
      { name: "export-dir/$meta.json", content: enc.encode(metaJson) },
      {
        name: "export-dir/start-slug.json",
        content: enc.encode(JSON.stringify({ doc: { body: "<p>欢迎使用知识库</p>" } }))
      },
      {
        name: "export-dir/install-slug.json",
        content: enc.encode(JSON.stringify({ doc: { body: "<p>运行 npm install</p>" } }))
      },
      {
        name: "export-dir/perf-slug.json",
        content: enc.encode(JSON.stringify({ doc: { body: "<p>减少重排</p>" } }))
      },
      {
        name: "export-dir/perf-dup-slug.json",
        content: enc.encode(JSON.stringify({ doc: { body: "<p>重复标题自动去重</p>" } }))
      }
    ]);

    const gz = await gzipBytes(tar);
    expect(isGzipBuffer(gz)).toBe(true);

    const extractedTar = await decompressGzip(gz);
    const entries = extractTarEntries(extractedTar);
    const plan = parseLakebookArchive(entries);

    expect(plan.title).toBe("语雀测试知识库");
    expect(plan.description).toBe("来自湖书导出的知识体系");
    expect(plan.docCount).toBe(4);
    expect(plan.groupCount).toBe(1);
    expect(plan.orderMap).toEqual({
      "": ["快速入门", "进阶专题"],
      快速入门: ["安装步骤"],
      进阶专题: ["性能优化", "性能优化 2"]
    });
    expect(plan.nodeMeta["进阶专题"]).toEqual({ isGroup: true });
    expect(plan.foldersToCreate).toEqual(["快速入门", "进阶专题"]);
    expect(plan.filesToWrite.map((f) => f.relativePath)).toEqual([
      "快速入门/快速入门.md",
      "快速入门/安装步骤.md",
      "进阶专题/性能优化.md",
      "进阶专题/性能优化 2.md"
    ]);
    expect(plan.filesToWrite[0]?.content).toContain("欢迎使用知识库");
  });
});
