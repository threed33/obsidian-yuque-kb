import { normalizeSlashes } from "./path-utils";

const textDecoder = new TextDecoder("utf-8");
const textEncoder = new TextEncoder();

interface CompressionStreamCtor {
  new (format: "gzip"): {
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array>;
  };
}

export function isGzipBuffer(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/**
 * Decompress gzip bytes using Web Streams `DecompressionStream` (mobile & desktop compatible).
 */
export async function decompressGzip(bytes: Uint8Array): Promise<Uint8Array> {
  const DecompCtor = (globalThis as unknown as { DecompressionStream?: CompressionStreamCtor })
    .DecompressionStream;
  if (!DecompCtor) {
    throw new Error("当前运行环境不支持 DecompressionStream，无法解压 gzip 归档");
  }

  const ds = new DecompCtor("gzip");
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const stream = new Blob([ab]).stream().pipeThrough(ds as unknown as TransformStream<Uint8Array, Uint8Array>);
  const outBuf = await new Response(stream).arrayBuffer();
  return new Uint8Array(outBuf);
}

function readNullTermString(buf: Uint8Array, start: number, len: number): string {
  let end = start;
  const limit = Math.min(start + len, buf.length);
  while (end < limit && buf[end] !== 0) {
    end++;
  }
  return textDecoder.decode(buf.subarray(start, end));
}

function parseOctal(buf: Uint8Array, start: number, len: number): number {
  const raw = readNullTermString(buf, start, len).trim();
  if (!raw) return 0;
  const parsed = Number.parseInt(raw, 8);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isZeroBlock(buf: Uint8Array, offset: number): boolean {
  const end = Math.min(offset + 512, buf.length);
  for (let i = offset; i < end; i++) {
    if (buf[i] !== 0) return false;
  }
  return true;
}

function parsePaxPath(paxBytes: Uint8Array): string | null {
  const text = textDecoder.decode(paxBytes);
  for (const line of text.split("\n")) {
    const spaceIdx = line.indexOf(" ");
    if (spaceIdx === -1) continue;
    const kv = line.slice(spaceIdx + 1);
    if (kv.startsWith("path=")) {
      return kv.slice(5);
    }
  }
  return null;
}

/**
 * Parse a USTAR/PAX/GNU-LongLink tar archive buffer into a map of normalized path -> file bytes.
 */
export function extractTarEntries(tarBytes: Uint8Array): Map<string, Uint8Array> {
  const entries = new Map<string, Uint8Array>();
  let offset = 0;
  let gnuLongName: string | null = null;
  let paxPath: string | null = null;

  while (offset + 512 <= tarBytes.length) {
    if (isZeroBlock(tarBytes, offset)) {
      break;
    }

    const name = readNullTermString(tarBytes, offset, 100);
    const size = parseOctal(tarBytes, offset + 124, 12);
    const typeCode = tarBytes[offset + 156] ?? 0;
    const typeFlag = typeCode === 0 ? "0" : String.fromCharCode(typeCode);
    const prefix = readNullTermString(tarBytes, offset + 345, 155);

    const dataStart = offset + 512;
    const dataEnd = Math.min(dataStart + size, tarBytes.length);
    const payload = tarBytes.subarray(dataStart, dataEnd);

    if (typeFlag === "L") {
      gnuLongName = readNullTermString(payload, 0, payload.length);
    } else if (typeFlag === "x") {
      paxPath = parsePaxPath(payload);
    } else {
      const rawPath = paxPath ?? gnuLongName ?? (prefix ? `${prefix}/${name}` : name);
      gnuLongName = null;
      paxPath = null;

      if (typeFlag === "0" || typeFlag === "") {
        const clean = normalizeSlashes(rawPath.replace(/^\.\//, ""));
        if (clean) {
          entries.set(clean, tarBytes.slice(dataStart, dataEnd));
        }
      }
    }

    const paddedSize = Math.ceil(size / 512) * 512;
    offset = dataStart + paddedSize;
  }

  return entries;
}

function writeOctalField(target: Uint8Array, offset: number, length: number, value: number): void {
  const str = value.toString(8).padStart(length - 1, "0") + "\0";
  const encoded = textEncoder.encode(str);
  target.set(encoded.subarray(0, length), offset);
}

/**
 * Pure USTAR tar archive builder (used for self-contained testing and archive utilities).
 */
export function createTarArchive(files: ReadonlyArray<{ name: string; content: Uint8Array }>): Uint8Array {
  const blocks: Uint8Array[] = [];

  for (const file of files) {
    const header = new Uint8Array(512);
    const nameBytes = textEncoder.encode(file.name);
    if (nameBytes.length <= 100) {
      header.set(nameBytes, 0);
    } else {
      const clean = normalizeSlashes(file.name);
      const splitIdx = clean.lastIndexOf("/");
      const prefix = splitIdx > 0 ? clean.slice(0, splitIdx) : "";
      const base = splitIdx > 0 ? clean.slice(splitIdx + 1) : clean;
      header.set(textEncoder.encode(base).subarray(0, 100), 0);
      header.set(textEncoder.encode(prefix).subarray(0, 155), 345);
    }

    writeOctalField(header, 100, 8, 0o644);
    writeOctalField(header, 108, 8, 0);
    writeOctalField(header, 116, 8, 0);
    writeOctalField(header, 124, 12, file.content.length);
    writeOctalField(header, 136, 12, Math.floor(Date.now() / 1000));

    // Checksum placeholder (8 spaces)
    for (let i = 148; i < 156; i++) header[i] = 0x20;
    header[156] = "0".charCodeAt(0);
    header.set(textEncoder.encode("ustar\0"), 257);
    header.set(textEncoder.encode("00"), 263);

    let checksum = 0;
    for (let i = 0; i < 512; i++) {
      checksum += header[i] ?? 0;
    }
    const chkStr = checksum.toString(8).padStart(6, "0") + "\0 ";
    header.set(textEncoder.encode(chkStr), 148);

    blocks.push(header);

    const paddedLen = Math.ceil(file.content.length / 512) * 512;
    if (paddedLen > 0) {
      const dataBlock = new Uint8Array(paddedLen);
      dataBlock.set(file.content, 0);
      blocks.push(dataBlock);
    }
  }

  // Two 512-byte zero EOF blocks
  blocks.push(new Uint8Array(1024));

  const total = blocks.reduce((sum, b) => sum + b.length, 0);
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const b of blocks) {
    out.set(b, cursor);
    cursor += b.length;
  }
  return out;
}
