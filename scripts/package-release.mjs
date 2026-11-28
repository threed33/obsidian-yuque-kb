import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const ROOT = process.cwd();
const PLUGIN_ASSETS = ["main.js", "manifest.json", "styles.css"];
const NODE_BUILTIN_REQUIRE_RE =
  /\brequire\s*\(\s*["'](?:node:)?(?:fs|path|zlib|child_process|os|crypto|http|https)["']\s*\)/;

const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[i] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

function buildZipArchive(files) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.zipPath.replace(/\\/g, "/"), "utf8");
    const uncompressed = file.data;
    const compressed = zlib.deflateRawSync(uncompressed, { level: 9 });
    const useDeflate = compressed.length < uncompressed.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? compressed : uncompressed;
    const crc = crc32(uncompressed);
    const { dosTime, dosDate } = toDosDateTime(file.mtime);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(0x0314, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    localChunks.push(localHeader, nameBuf, payload);
    centralChunks.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDir = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, centralDir, eocd]);
}

function main() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const versions = JSON.parse(fs.readFileSync(path.join(ROOT, "versions.json"), "utf8"));

  const pluginId = manifest.id;
  const version = manifest.version;

  if (!pluginId || !version) {
    console.error("Error: manifest.json must define both id and version.");
    process.exit(1);
  }
  if (pkg.version !== version) {
    console.error(`Error: version mismatch (manifest.json=${version}, package.json=${pkg.version}).`);
    process.exit(1);
  }
  if (!versions[version]) {
    console.error(`Error: versions.json does not contain an entry for version ${version}.`);
    process.exit(1);
  }

  for (const file of PLUGIN_ASSETS) {
    const abs = path.join(ROOT, file);
    if (!fs.existsSync(abs)) {
      console.error(`Error: required release asset "${file}" does not exist. Run \`npm run build\` first.`);
      process.exit(1);
    }
  }

  const mainJsText = fs.readFileSync(path.join(ROOT, "main.js"), "utf8");
  const builtinMatch = mainJsText.match(NODE_BUILTIN_REQUIRE_RE);
  if (builtinMatch) {
    console.error(`Error: mobile compatibility check failed; found Node built-in require in main.js: ${builtinMatch[0]}`);
    process.exit(1);
  }

  const distDir = path.join(ROOT, "dist");
  const pluginDir = path.join(distDir, pluginId);
  const releaseAssetsDir = path.join(distDir, "release-assets");
  const zipPath = path.join(distDir, `${pluginId}-${version}.zip`);

  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(pluginDir, { recursive: true });
  fs.mkdirSync(releaseAssetsDir, { recursive: true });

  const zipEntries = [];
  for (const file of PLUGIN_ASSETS) {
    const src = path.join(ROOT, file);
    const stat = fs.statSync(src);
    const data = fs.readFileSync(src);

    fs.copyFileSync(src, path.join(pluginDir, file));
    fs.copyFileSync(src, path.join(releaseAssetsDir, file));
    zipEntries.push({
      zipPath: `${pluginId}/${file}`,
      data,
      mtime: stat.mtime
    });
  }

  const zipBuffer = buildZipArchive(zipEntries);
  fs.writeFileSync(zipPath, zipBuffer);

  console.log(`\nPackaged ${manifest.name} (${pluginId}) v${version} [HasNodeBuiltins=False]`);
  console.log(`- Folder:         ${path.relative(ROOT, pluginDir)}`);
  console.log(`- Release assets: ${path.relative(ROOT, releaseAssetsDir)}`);
  for (const file of PLUGIN_ASSETS) {
    const size = fs.statSync(path.join(releaseAssetsDir, file)).size;
    console.log(`    - ${file} (${size} bytes)`);
  }
  console.log(`- Zip archive:    ${path.relative(ROOT, zipPath)} (${zipBuffer.length} bytes)`);
}

main();
