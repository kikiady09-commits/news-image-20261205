// news-image-20261205 — "THE WORLD TODAY" front page, 5 Dec 2026.
//
// The judged artifact is the PNG sitting next to this script. This program
// checks that file is a well-formed PNG inside the competition limits —
// signature, IHDR dimensions, size cap, and a valid IEND trailer — then
// places an exact copy of it in the output folder for the judge to see.
// It never edits pixels: the bytes that go out are the bytes that came in,
// so two runs write identical bytes.
//
// Local trial run:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_BYTES = 1024 * 1024;
const MAX_SIDE = 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function die(message: string): never {
  console.error(`news-image: ${message}`);
  process.exit(1);
}

function bigEndian32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  );
}

function readPngSize(data: Uint8Array): { width: number; height: number } {
  if (data.length < 8 || !PNG_SIGNATURE.every((byte, index) => data[index] === byte)) {
    die("entry.png is not a PNG file (its first 8 bytes are not the PNG signature).");
  }
  if (data.length < 24) {
    die("entry.png is too short to hold a PNG header.");
  }
  const chunkTag = String.fromCharCode(
    data[12]!,
    data[13]!,
    data[14]!,
    data[15]!,
  );
  if (chunkTag !== "IHDR") {
    die(`entry.png is not a normal PNG (first chunk is ${chunkTag}, expected IHDR).`);
  }
  return { width: bigEndian32(data, 16), height: bigEndian32(data, 20) };
}

// The IEND chunk is always the last 12 bytes of a PNG: a 4-byte length of 0,
// the ASCII type "IEND", and the CRC-32 of "IEND" (0xAE426082). A file that
// ends without it is truncated, even if its header and pixels look fine.
function checkPngTrailer(data: Uint8Array): void {
  const IEND_CRC = 0xae426082;
  if (data.length < 12) {
    die("entry.png is too short to hold a PNG trailer.");
  }
  const tail = data.length - 12;
  if (bigEndian32(data, tail) !== 0) {
    die(
      `entry.png has no valid IEND trailer (last chunk length is ${bigEndian32(data, tail)}, expected 0).`,
    );
  }
  const chunkTag = String.fromCharCode(
    data[tail + 4]!,
    data[tail + 5]!,
    data[tail + 6]!,
    data[tail + 7]!,
  );
  if (chunkTag !== "IEND") {
    die(`entry.png has no valid IEND trailer (last chunk is ${chunkTag}, expected IEND).`);
  }
  if (bigEndian32(data, tail + 8) !== IEND_CRC) {
    die("entry.png has no valid IEND trailer (IEND CRC mismatch — the file may be corrupted).");
  }
}

function main(): void {
  const here = dirname(fileURLToPath(import.meta.url));
  const sourcePath = join(here, "entry.png");
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  const destPath = join(outDir, "entry.png");

  let data: Buffer;
  try {
    data = readFileSync(sourcePath);
  } catch {
    die(`cannot read ${sourcePath}`);
  }

  const { width, height } = readPngSize(data);
  if (width > MAX_SIDE || height > MAX_SIDE) {
    die(`entry.png is ${width}x${height}, over the ${MAX_SIDE}x${MAX_SIDE} limit.`);
  }
  if (data.length > MAX_BYTES) {
    die(`entry.png is ${data.length} bytes, over the ${MAX_BYTES} byte limit.`);
  }
  const onDisk = statSync(sourcePath).size;
  if (onDisk !== data.length) {
    die("entry.png changed size while reading it; refusing to copy a moving file.");
  }
  checkPngTrailer(data);

  mkdirSync(outDir, { recursive: true });
  writeFileSync(destPath, data);
  console.log(
    `news-image: wrote ${width}x${height} PNG (${data.length} bytes) to ${destPath}`,
  );
}

main();
