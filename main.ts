// THE WORLD TODAY — front page for Saturday, 5 December 2026.
// A self-contained newspaper generator: pure Node 22 standard library,
// no packages, no network, no fonts on disk. It paints every pixel
// itself (paper, masthead, three procedural photo panels, a dotted
// world map and three brief columns) and writes a deterministic PNG
// to entry.png next to this file. Run with: node main.ts

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

// ------------------------------------------------------------------
// Fixed page geometry and a seeded generator so every run is equal.
// ------------------------------------------------------------------
const PAGE_W = 1024;
const PAGE_H = 1024;
const MARGIN = 28;
const PAPER = [244, 239, 228];
const INK = [24, 22, 20];
const RED = [158, 32, 28];
const FAINT = [120, 112, 96];

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261205);

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
function lerp(a, b, t) {
  return a + (b - a) * t;
}
function mix3(c1, c2, t) {
  return [
    Math.round(lerp(c1[0], c2[0], t)),
    Math.round(lerp(c1[1], c2[1], t)),
    Math.round(lerp(c1[2], c2[2], t)),
  ];
}

// ------------------------------------------------------------------
// Pixel canvas: a plain RGB buffer with small drawing helpers.
// ------------------------------------------------------------------
function makeSheet(w, h, base) {
  const buf = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    buf[i * 3] = base[0];
    buf[i * 3 + 1] = base[1];
    buf[i * 3 + 2] = base[2];
  }
  return { w, h, buf };
}

function putPixel(sheet, x, y, rgb) {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || iy < 0 || ix >= sheet.w || iy >= sheet.h) return;
  const o = (iy * sheet.w + ix) * 3;
  sheet.buf[o] = rgb[0];
  sheet.buf[o + 1] = rgb[1];
  sheet.buf[o + 2] = rgb[2];
}

function paintBox(sheet, x, y, w, h, rgb) {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(sheet.w, Math.round(x + w));
  const y1 = Math.min(sheet.h, Math.round(y + h));
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) {
      const o = (yy * sheet.w + xx) * 3;
      sheet.buf[o] = rgb[0];
      sheet.buf[o + 1] = rgb[1];
      sheet.buf[o + 2] = rgb[2];
    }
  }
}

function paintVGrad(sheet, x, y, w, h, top, bottom) {
  for (let yy = 0; yy < h; yy++) {
    const c = mix3(top, bottom, yy / Math.max(1, h - 1));
    paintBox(sheet, x, y + yy, w, 1, c);
  }
}

function paintLine(sheet, x0, y0, x1, y1, rgb, thick) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const steps = Math.max(Math.abs(dx), Math.abs(dy), 1);
  const r = Math.max(1, Math.round((thick || 1) / 2));
  for (let s = 0; s <= steps; s++) {
    const px = Math.round(x0 + (dx * s) / steps);
    const py = Math.round(y0 + (dy * s) / steps);
    for (let a = -r; a <= r; a++) {
      for (let b = -r; b <= r; b++) putPixel(sheet, px + a, py + b, rgb);
    }
  }
}

function paintDisc(sheet, cx, cy, rad, rgb) {
  const r = Math.round(rad);
  for (let yy = -r; yy <= r; yy++) {
    for (let xx = -r; xx <= r; xx++) {
      if (xx * xx + yy * yy <= r * r) putPixel(sheet, cx + xx, cy + yy, rgb);
    }
  }
}

function paintEllipse(sheet, cx, cy, rx, ry, rgb) {
  for (let yy = -Math.round(ry); yy <= Math.round(ry); yy++) {
    for (let xx = -Math.round(rx); xx <= Math.round(rx); xx++) {
      if ((xx * xx) / (rx * rx) + (yy * yy) / (ry * ry) <= 1) {
        putPixel(sheet, cx + xx, cy + yy, rgb);
      }
    }
  }
}

// Even-odd scanline fill for simple polygons given as [x, y] pairs.
function paintPoly(sheet, pts, rgb) {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  for (let y = Math.ceil(minY); y <= Math.floor(maxY); y++) {
    const xs = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) {
        const t = (y - a[1]) / (b[1] - a[1]);
        xs.push(a[0] + t * (b[0] - a[0]));
      }
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      paintBox(sheet, Math.ceil(xs[k]), y, Math.floor(xs[k + 1]) - Math.ceil(xs[k]), 1, rgb);
    }
  }
}

function paintRule(sheet, x, y, w, rgb, thick) {
  paintBox(sheet, x, y, w, thick || 1, rgb);
}

// ------------------------------------------------------------------
// A hand-drawn 5x7 bitmap alphabet. Glyphs are rows of '1' (ink)
// and '0' (blank); the renderer scales them up for headlines.
// ------------------------------------------------------------------
const GLYPHS = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  J: ["00111", "00010", "00010", "00010", "00010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  ",": ["00000", "00000", "00000", "00000", "01100", "00100", "01000"],
  "'": ["00100", "00100", "01000", "00000", "00000", "00000", "00000"],
  "-": ["00000", "00000", "00000", "01110", "00000", "00000", "00000"],
  ":": ["00000", "01100", "01100", "00000", "01100", "01100", "00000"],
  ";": ["00000", "01100", "01100", "00000", "01100", "00100", "01000"],
  "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
  "%": ["10001", "10010", "00100", "01000", "01001", "10001", "00000"],
  "(": ["00010", "00100", "01000", "01000", "01000", "00100", "00010"],
  ")": ["01000", "00100", "00010", "00010", "00010", "00100", "01000"],
  "$": ["00100", "01111", "10100", "01110", "00101", "11110", "00100"],
  "?": ["01110", "10001", "00001", "00110", "00100", "00000", "00100"],
  "!": ["00100", "00100", "00100", "00100", "00100", "00000", "00100"],
  "&": ["01100", "10010", "10100", "01000", "10101", "10010", "01101"],
  "*": ["00000", "00100", "10101", "01110", "10101", "00100", "00000"],
  "+": ["00000", "00100", "00100", "01110", "00100", "00100", "00000"],
  "=": ["00000", "00000", "11111", "00000", "11111", "00000", "00000"],
  _: ["00000", "00000", "00000", "00000", "00000", "00000", "11111"],
  "#": ["01010", "01010", "11111", "01010", "11111", "01010", "01010"],
};

// Bullets are drawn as discs, not glyph rows.
function cleanText(raw) {
  return raw
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/É/g, "E")
    .replace(/é/g, "e")
    .replace(/ñ/g, "n")
    .replace(/Ñ/g, "N")
    .replace(/°/g, "o")
    .toUpperCase();
}

function glyphWidth(scale) {
  return 6 * scale;
}

function measureLine(text, scale) {
  const clean = cleanText(text);
  let w = 0;
  for (const ch of clean) {
    w += glyphWidth(scale);
  }
  return w - scale;
}

function drawGlyph(sheet, ch, x, y, scale, rgb, bold) {
  const rows = GLYPHS[ch];
  if (!rows) return;
  const passes = bold ? [0, 1] : [0];
  for (const ox of passes) {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 5; c++) {
        if (rows[r][c] === "1") {
          paintBox(sheet, x + ox + c * scale, y + r * scale, scale, scale, rgb);
        }
      }
    }
  }
}

function drawBullet(sheet, x, y, scale, rgb) {
  const s = Math.max(2, scale);
  paintDisc(sheet, x + 2 * scale + Math.floor(s / 2), y + 3 * scale, s, rgb);
}

function drawLineOfType(sheet, text, x, y, scale, rgb, bold) {
  const clean = cleanText(text);
  let cx = x;
  for (const ch of clean) {
    if (ch === " ") {
      cx += glyphWidth(scale);
    } else if (ch === "•") {
      drawBullet(sheet, cx, y, scale, rgb);
      cx += glyphWidth(scale);
    } else if (ch === '"') {
      drawGlyph(sheet, "'", cx, y, scale, rgb, bold);
      drawGlyph(sheet, "'", cx + 3 * scale, y, scale, rgb, bold);
      cx += glyphWidth(scale);
    } else if (GLYPHS[ch]) {
      drawGlyph(sheet, ch, cx, y, scale, rgb, bold);
      cx += glyphWidth(scale);
    } else {
      cx += glyphWidth(scale);
    }
  }
  return cx;
}

function drawCentred(sheet, text, cx, y, scale, rgb, bold) {
  const w = measureLine(text, scale);
  drawLineOfType(sheet, text, cx - Math.floor(w / 2), y, scale, rgb, bold);
}

function wrapLines(text, maxW, scale) {
  const words = cleanText(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = "";
  for (const word of words) {
    const trial = cur ? cur + " " + word : word;
    if (measureLine(trial, scale) <= maxW || !cur) {
      cur = trial;
    } else {
      lines.push(cur);
      cur = word;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function drawParagraph(sheet, text, x, y, maxW, scale, rgb, leading, bold, centred) {
  const lines = wrapLines(text, maxW, scale);
  const step = leading || 7 * scale + 4;
  lines.forEach((ln, i) => {
    const ly = y + i * step;
    if (centred) drawCentred(sheet, ln, x + Math.floor(maxW / 2), ly, scale, rgb, bold);
    else drawLineOfType(sheet, ln, x, ly, scale, rgb, bold);
  });
  return y + lines.length * step;
}

// ------------------------------------------------------------------
// PNG writer: raw RGB scanlines, zlib deflate, CRC32 chunks.
// ------------------------------------------------------------------
function crcTable() {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
}
const CRC_T = crcTable();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_T[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}
function encodePng(sheet) {
  const raw = Buffer.alloc(sheet.h * (1 + sheet.w * 3));
  for (let y = 0; y < sheet.h; y++) {
    raw[y * (1 + sheet.w * 3)] = 0;
    raw.set(sheet.buf.subarray(y * sheet.w * 3, (y + 1) * sheet.w * 3), y * (1 + sheet.w * 3) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(sheet.w, 0);
  ihdr.writeUInt32BE(sheet.h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------------
// Procedural photo panels. Each paints an illustration of the scene
// inside the given rectangle — no external images are used.
// ------------------------------------------------------------------
function panelFrame(sheet, x, y, w, h) {
  paintBox(sheet, x, y, w, 2, INK);
  paintBox(sheet, x, y + h - 2, w, 2, INK);
  paintBox(sheet, x, y, 2, h, INK);
  paintBox(sheet, x + w - 2, y, 2, h, INK);
}

function paintHavana(sheet, x, y, w, h) {
  paintVGrad(sheet, x, y, w, h, [143, 180, 214], [216, 228, 234]);
  paintDisc(sheet, x + Math.floor(w * 0.82), y + Math.floor(h * 0.18), 16, [245, 238, 205]);
  // Far skyline, pale blue-grey blocks with lit windows.
  for (let i = 0; i < 14; i++) {
    const bw = 22 + Math.floor(rand() * 30);
    const bx = x + Math.floor((i / 14) * w) + Math.floor(rand() * 6);
    const bh = 26 + Math.floor(rand() * 42);
    const by = y + Math.floor(h * 0.62) - bh;
    const tone = 150 + Math.floor(rand() * 40);
    paintBox(sheet, bx, by, bw, bh, [tone - 30, tone - 12, tone + 8]);
    for (let wy = by + 5; wy < by + bh - 4; wy += 8) {
      for (let wx = bx + 4; wx < bx + bw - 4; wx += 8) {
        if (rand() < 0.4) paintBox(sheet, wx, wy, 3, 4, [250, 240, 200]);
      }
    }
  }
  // The Capitol dome, centre-left.
  const cxp = x + Math.floor(w * 0.32);
  const baseY = y + Math.floor(h * 0.66);
  paintBox(sheet, cxp - 52, baseY - 34, 104, 34, [232, 226, 210]);
  for (let c = -44; c <= 44; c += 11) {
    paintBox(sheet, cxp + c, baseY - 30, 3, 26, [190, 182, 164]);
  }
  paintEllipse(sheet, cxp, baseY - 34, 46, 30, [226, 219, 200]);
  paintBox(sheet, cxp - 4, baseY - 72, 8, 10, [200, 192, 172]);
  paintDisc(sheet, cxp, baseY - 74, 4, [190, 182, 164]);
  // Fighter jet sweeping across the sky, slim fuselage and swept wings.
  const jx = x + Math.floor(w * 0.52);
  const jy = y + Math.floor(h * 0.26);
  const jet = [58, 58, 56];
  paintPoly(
    sheet,
    [
      [jx - 150, jy + 1],
      [jx - 40, jy - 6],
      [jx + 70, jy - 2],
      [jx + 132, jy + 3],
      [jx + 70, jy + 5],
      [jx - 30, jy + 7],
      [jx - 150, jy + 4],
    ],
    jet
  );
  paintPoly(
    sheet,
    [
      [jx - 20, jy - 4],
      [jx + 30, jy - 34],
      [jx + 52, jy - 32],
      [jx + 40, jy - 3],
    ],
    [48, 50, 52]
  );
  paintPoly(
    sheet,
    [
      [jx + 84, jy - 4],
      [jx + 108, jy - 38],
      [jx + 128, jy - 36],
      [jx + 112, jy + 4],
    ],
    [48, 50, 52]
  );
  paintBox(sheet, jx + 96, jy - 26, 22, 12, [176, 32, 28]);
  paintBox(sheet, jx + 96, jy - 14, 22, 6, [240, 240, 235]);
  paintBox(sheet, jx + 96, jy - 8, 22, 6, [40, 90, 160]);
  paintDisc(sheet, jx + 107, jy - 20, 3, [250, 250, 245]);
  paintDisc(sheet, jx - 148, jy + 4, 4, [255, 190, 90]);
  // Warm rooftops along the bottom edge.
  const roofs = [
    [0.0, 0.78, 0.2, 176, 106, 74],
    [0.18, 0.82, 0.24, 150, 88, 62],
    [0.42, 0.8, 0.22, 188, 116, 80],
    [0.64, 0.84, 0.18, 164, 98, 66],
    [0.82, 0.79, 0.18, 178, 108, 72],
  ];
  for (const r of roofs) {
    const rx = x + Math.floor(r[0] * w);
    const ry = y + Math.floor(r[1] * h);
    const rw = Math.floor(r[2] * w);
    const rh = Math.floor(h - r[1] * h);
    paintBox(sheet, rx, ry, rw, rh, [r[3], r[4], r[5]]);
    for (let wy = ry + 6; wy < y + h - 6; wy += 10) {
      for (let wx = rx + 6; wx < rx + rw - 6; wx += 12) {
        if (rand() < 0.5) paintBox(sheet, wx, wy, 4, 5, [60, 48, 40]);
      }
    }
  }
  // Two onlookers on a balcony at the far left.
  paintBox(sheet, x + 6, y + Math.floor(h * 0.6), 26, 8, [70, 60, 52]);
  paintDisc(sheet, x + 13, y + Math.floor(h * 0.56), 4, [52, 40, 34]);
  paintDisc(sheet, x + 24, y + Math.floor(h * 0.57), 4, [90, 60, 44]);
  panelFrame(sheet, x, y, w, h);
}

function paintFireTruck(sheet, x, y, w, rgb) {
  const h = Math.floor(w * 0.42);
  paintBox(sheet, x, y, w, h, rgb);
  paintBox(sheet, x + Math.floor(w * 0.62), y - Math.floor(h * 0.42), Math.floor(w * 0.38), Math.floor(h * 0.42), [200, 204, 206]);
  paintBox(sheet, x + Math.floor(w * 0.66), y - Math.floor(h * 0.34), Math.floor(w * 0.14), Math.floor(h * 0.26), [40, 60, 80]);
  paintLine(sheet, x + 4, y + 2, x + Math.floor(w * 0.55), y - Math.floor(h * 0.55), [210, 210, 205], 2);
  paintDisc(sheet, x + Math.floor(w * 0.22), y + h, Math.floor(w * 0.09), [20, 20, 20]);
  paintDisc(sheet, x + Math.floor(w * 0.78), y + h, Math.floor(w * 0.09), [20, 20, 20]);
  paintBox(sheet, x + 2, y + 2, Math.floor(w * 0.16), Math.floor(h * 0.4), [240, 240, 235]);
}

function paintSarov(sheet, x, y, w, h) {
  paintVGrad(sheet, x, y, w, h, [26, 36, 48], [52, 62, 74]);
  // Industrial silhouettes: chimneys and tanks.
  for (let i = 0; i < 5; i++) {
    const bx = x + 12 + i * Math.floor(w / 5);
    paintBox(sheet, bx, y + Math.floor(h * 0.3) + (i % 2) * 12, 14, Math.floor(h * 0.55), [18, 24, 32]);
    paintBox(sheet, bx - 2, y + Math.floor(h * 0.3) + (i % 2) * 12, 18, 5, [30, 38, 48]);
  }
  paintEllipse(sheet, x + Math.floor(w * 0.78), y + Math.floor(h * 0.62), 46, 34, [30, 40, 50]);
  paintEllipse(sheet, x + Math.floor(w * 0.86), y + Math.floor(h * 0.66), 34, 26, [36, 46, 56]);
  // The blaze: layered flame discs and tongues.
  const fx = x + Math.floor(w * 0.42);
  const fy = y + Math.floor(h * 0.62);
  const flames = [
    [0, 0, 52, [217, 58, 18]],
    [-26, 8, 40, [240, 110, 20]],
    [28, 10, 38, [240, 110, 20]],
    [0, -14, 40, [255, 150, 26]],
    [-12, -22, 26, [255, 194, 26]],
    [14, -20, 24, [255, 214, 80]],
  ];
  for (const f of flames) paintDisc(sheet, fx + f[0], fy + f[1], f[2], f[3]);
  paintPoly(
    sheet,
    [
      [fx - 34, fy + 10],
      [fx - 8, fy - 74],
      [fx + 6, fy - 20],
      [fx + 22, fy - 64],
      [fx + 40, fy + 10],
    ],
    [255, 170, 40]
  );
  // Smoke rolling up into the night sky.
  const smoke = [
    [-30, -70, 26],
    [6, -96, 32],
    [34, -72, 24],
    [-6, -122, 28],
    [22, -140, 22],
  ];
  for (const s of smoke) paintDisc(sheet, fx + s[0], fy + s[1], s[2], [74, 78, 84]);
  // Snowy ground, two fire trucks, and a water arc.
  paintBox(sheet, x, y + Math.floor(h * 0.82), w, Math.floor(h * 0.18), [198, 204, 208]);
  paintFireTruck(sheet, x + 18, y + Math.floor(h * 0.72), 92, [178, 32, 26]);
  paintFireTruck(sheet, x + w - 128, y + Math.floor(h * 0.74), 84, [168, 28, 24]);
  for (let t = 0; t <= 24; t++) {
    const px = x + 110 + (t / 24) * (fx - x - 150);
    const py = y + Math.floor(h * 0.7) - Math.sin((t / 24) * Math.PI) * 52;
    paintDisc(sheet, px, py, 3, [190, 220, 235]);
    paintDisc(sheet, px + 3, py + 4, 2, [170, 205, 225]);
  }
  for (let i = 0; i < 26; i++) {
    paintDisc(sheet, x + Math.floor(rand() * w), y + Math.floor(rand() * h * 0.3), 1, [220, 225, 230]);
  }
  panelFrame(sheet, x, y, w, h);
}

function paintKyiv(sheet, x, y, w, h) {
  paintVGrad(sheet, x, y, w, h, [178, 184, 188], [140, 146, 150]);
  // A damaged apartment block with a jagged, shelled roofline.
  const bx = x + Math.floor(w * 0.3);
  const bw = Math.floor(w * 0.52);
  const by = y + Math.floor(h * 0.3);
  const bh = Math.floor(h * 0.58);
  const jag = [
    [bx, by + bh],
    [bx, by + 26],
    [bx + 26, by + 8],
    [bx + 52, by + 30],
    [bx + 84, by + 2],
    [bx + 118, by + 24],
    [bx + 150, by + 10],
    [bx + 182, by + 34],
    [bx + bw, by + 18],
    [bx + bw, by + bh],
  ];
  paintPoly(sheet, jag, [122, 126, 128]);
  paintBox(sheet, bx, by + 34, 10, bh - 34, [104, 108, 110]);
  for (let wy = by + 44; wy < by + bh - 10; wy += 22) {
    for (let wx = bx + 18; wx < bx + bw - 14; wx += 26) {
      const broken = rand() < 0.45;
      paintBox(sheet, wx, wy, 14, 16, broken ? [38, 36, 34] : [70, 76, 82]);
      if (broken) paintLine(sheet, wx, wy, wx + 14, wy + 16, [20, 18, 16], 1);
    }
  }
  // Grey smoke above the ruin and rubble at its foot.
  const puffs = [
    [0.48, 0.16, 24],
    [0.58, 0.1, 30],
    [0.68, 0.18, 22],
    [0.4, 0.22, 18],
  ];
  for (const p of puffs) {
    paintDisc(sheet, x + Math.floor(p[0] * w), y + Math.floor(p[1] * h), p[2], [168, 170, 172]);
  }
  paintPoly(
    sheet,
    [
      [bx - 8, y + h - 26],
      [bx + 40, y + h - 58],
      [bx + 90, y + h - 34],
      [bx + 150, y + h - 62],
      [bx + 210, y + h - 30],
      [bx + bw + 10, y + h - 26],
    ],
    [96, 90, 84]
  );
  for (let i = 0; i < 14; i++) {
    paintBox(sheet, bx + 6 + Math.floor(rand() * (bw - 12)), y + h - 34 - Math.floor(rand() * 22), 5, 4, [70, 66, 60]);
  }
  // Street, fire truck, and small rescue figures.
  paintBox(sheet, x, y + h - 26, w, 26, [112, 110, 106]);
  paintFireTruck(sheet, x + 16, y + h - 58, 86, [178, 32, 26]);
  for (let i = 0; i < 6; i++) {
    const fx2 = x + Math.floor(w * 0.62) + i * 16;
    const fy2 = y + h - 34;
    paintBox(sheet, fx2, fy2 - 12, 6, 12, [34, 34, 36]);
    paintDisc(sheet, fx2 + 3, fy2 - 15, 3, [40, 34, 28]);
  }
  panelFrame(sheet, x, y, w, h);
}

function paintWorldMap(sheet, x, y, w, h) {
  paintBox(sheet, x, y, w, h, [253, 252, 247]);
  // Rough continent blobs; a grid dot lands only inside one of them.
  const blobs = [
    [0.16, 0.3, 0.115, 0.1],
    [0.27, 0.62, 0.055, 0.115],
    [0.5, 0.25, 0.05, 0.06],
    [0.525, 0.5, 0.07, 0.105],
    [0.68, 0.28, 0.135, 0.095],
    [0.845, 0.68, 0.05, 0.045],
  ];
  const step = 8;
  for (let gy = y + 6; gy < y + h - 4; gy += step) {
    for (let gx = x + 6; gx < x + w - 4; gx += step) {
      const nx = (gx - x) / w;
      const ny = (gy - y) / h;
      for (const b of blobs) {
        const dx = (nx - b[0]) / b[2];
        const dy = (ny - b[1]) / b[3];
        if (dx * dx + dy * dy <= 1) {
          paintDisc(sheet, gx, gy, 2, [185, 178, 162]);
          break;
        }
      }
    }
  }
  // Red dateline markers for the day's stories: a bold outer ring so
  // each dateline reads clearly even at thumbnail size.
  const marks = [
    [0.205, 0.42],
    [0.575, 0.22],
    [0.53, 0.245],
    [0.685, 0.38],
    [0.145, 0.38],
    [0.885, 0.72],
    [0.5, 0.335],
    [0.855, 0.55],
  ];
  for (const m of marks) {
    const mx = x + Math.floor(m[0] * w);
    const my = y + Math.floor(m[1] * h);
    paintDisc(sheet, mx, my, 5, RED);
    paintDisc(sheet, mx, my, 3, [255, 255, 255]);
    paintDisc(sheet, mx, my, 2, RED);
  }
  panelFrame(sheet, x, y, w, h);
}

// ------------------------------------------------------------------
// The front page itself: masthead, top story, two photo stories,
// three brief columns and the black footer ticker.
// ------------------------------------------------------------------
const BRIEF_COLUMNS = [
  {
    kicker: "ASIA",
    items: [
      ["RBI HIKES RATE TO 6%", "India's central bank raises its repo rate half a point to tame inflation."],
      ["PAPUA UNREST KILLS 62", "At least 62 dead in separatist riots, police say."],
      ["GUKESH DRAWS GAME 9", "India's champion holds Sindarov but still trails by two in the world title match."],
    ],
  },
  {
    kicker: "SPORT & MARKETS",
    items: [
      ["BITCOIN SLIDES BELOW $50,000", "Encryption-security fears drag crypto lower."],
      ["CHEETAH QUADS AT KUNO", "A Botswana cheetah gives birth to four cubs in India."],
      ["LAGARDE TO LEAD WEF", "Christine Lagarde elected head of the World Economic Forum."],
    ],
  },
  {
    kicker: "THE WORLD IN BRIEF",
    items: [
      ["FORT HOOD EXECUTION SET", "US Army to carry out its first execution in 65 years as the Supreme Court clears the way."],
      ["HOSTAGES AT REKO DIQ", "Militants seize workers at Barrick's copper-gold project in Pakistan."],
      ["BOAT SINKS OFF TUNISIA", "At least 23 African migrants die in the latest Mediterranean crossing."],
    ],
  },
];

function specklePaper(sheet) {
  for (let i = 0; i < 5200; i++) {
    const px = Math.floor(rand() * sheet.w);
    const py = Math.floor(rand() * sheet.h);
    const d = rand() < 0.5 ? -14 : 10;
    const o = (py * sheet.w + px) * 3;
    sheet.buf[o] = clamp(sheet.buf[o] + d, 0, 255);
    sheet.buf[o + 1] = clamp(sheet.buf[o + 1] + d, 0, 255);
    sheet.buf[o + 2] = clamp(sheet.buf[o + 2] + d, 0, 255);
  }
  for (let i = 0; i < 26; i++) {
    const px = Math.floor(rand() * sheet.w);
    const py = Math.floor(rand() * sheet.h);
    paintDisc(sheet, px, py, 1, [200, 192, 176]);
  }
}

function buildFrontPage() {
  const sheet = makeSheet(PAGE_W, PAGE_H, PAPER);
  const cx = Math.floor(PAGE_W / 2);
  const left = MARGIN;
  const right = PAGE_W - MARGIN;
  const innerW = right - left;

  // Masthead.
  drawCentred(sheet, "THE WORLD TODAY", cx, 24, 9, INK, true);
  paintRule(sheet, left, 96, innerW, INK, 2);
  drawCentred(sheet, "SATURDAY, 5 DECEMBER 2026", cx, 104, 3, RED, true);
  paintRule(sheet, left, 132, innerW, INK, 1);
  drawCentred(
    sheet,
    "The day's news from every continent - in one page  •  Havana  •  Sarov  •  Kyiv  •  New Delhi  •  Fort Hood  •  Canberra",
    cx,
    141,
    1,
    INK,
    false
  );
  paintRule(sheet, left, 164, innerW, INK, 1);
  paintRule(sheet, left, 168, innerW, INK, 3);

  // Top row: Havana photo on the left, lead story on the right.
  const photoX = left;
  const photoW = 470;
  const storyX = left + photoW + 22;
  const storyW = right - storyX;
  paintHavana(sheet, photoX, 176, photoW, 210);
  drawParagraph(
    sheet,
    "HAVANA - A military jet races over the capital after a mystery plane drops leaflets.",
    photoX,
    392,
    photoW,
    1,
    INK,
    11,
    false,
    false
  );

  drawCentred(sheet, "AMERICAS  •  CARIBBEAN", storyX + Math.floor(storyW / 2), 182, 2, RED, true);
  drawCentred(sheet, "MYSTERY PLANE", storyX + Math.floor(storyW / 2), 204, 5, INK, true);
  drawCentred(sheet, "OVER HAVANA", storyX + Math.floor(storyW / 2), 244, 5, INK, true);
  drawParagraph(
    sheet,
    "Cuba denounces a 'flagrant' airspace violation after a small plane drops leaflets calling for independence; a military jet scrambles overhead.",
    storyX,
    288,
    storyW,
    2,
    INK,
    18,
    false,
    false
  );
  paintRule(sheet, storyX, 366, storyW, INK, 1);
  drawCentred(sheet, "THE DAY ON THE MAP", storyX + Math.floor(storyW / 2), 374, 2, INK, true);
  paintWorldMap(sheet, storyX, 392, storyW, 90);
  drawCentred(sheet, "Red dots mark the day's datelines.", storyX + Math.floor(storyW / 2), 488, 1, FAINT, false);

  // Middle row: the two photo stories side by side.
  const midY = 506;
  const midH = 150;
  const kyivX = left + photoW + 22;
  paintSarov(sheet, photoX, midY, photoW, midH);
  paintKyiv(sheet, kyivX, midY, storyW - 6, midH);

  drawCentred(sheet, "BLAST AT RUSSIA'S TOP", photoX + Math.floor(photoW / 2), 666, 3, INK, true);
  drawCentred(sheet, "NUCLEAR CENTRE", photoX + Math.floor(photoW / 2), 690, 3, INK, true);
  drawParagraph(
    sheet,
    "Fire at Sarov kills five; officials insist no radiation risk.",
    photoX,
    716,
    photoW,
    2,
    INK,
    18,
    false,
    true
  );
  drawCentred(sheet, "KYIV STRIKES KILL 25", kyivX + Math.floor((storyW - 6) / 2), 666, 3, INK, true);
  drawParagraph(
    sheet,
    "Russian attacks hit the capital and damage the German embassy.",
    kyivX,
    690,
    storyW - 6,
    2,
    INK,
    18,
    false,
    true
  );

  // Thick divider above the brief columns.
  paintRule(sheet, left, 756, innerW, INK, 3);
  paintRule(sheet, left, 762, innerW, INK, 1);

  // Three brief columns with vertical separators.
  const colW = Math.floor((innerW - 44) / 3);
  BRIEF_COLUMNS.forEach((col, ci) => {
    const colX = left + ci * (colW + 22);
    if (ci > 0) paintBox(sheet, colX - 11, 780, 1, 180, INK);
    drawCentred(sheet, col.kicker, colX + Math.floor(colW / 2), 772, 2, RED, true);
    let yy = 796;
    for (const item of col.items) {
      yy = drawParagraph(sheet, item[0], colX, yy, colW, 2, INK, 18, true, true);
      yy = drawParagraph(sheet, item[1], colX, yy + 2, colW, 1, INK, 11, false, true);
      yy += 8;
    }
  });

  // Black footer ticker, two lines, with breathing room at the page edge.
  paintBox(sheet, left, 968, innerW, 48, [18, 18, 18]);
  drawCentred(sheet, "ALSO: GONZALEZ RETURNS TO CARACAS  •  EL NINO TO PERSIST INTO 2027, UN WARNS", cx, 976, 2, [245, 242, 235], true);
  drawCentred(sheet, "AUSTRALIA BAKES IN A 44.9oC HEATWAVE  •  SATURDAY, 5 DECEMBER 2026", cx, 994, 2, [245, 242, 235], false);

  specklePaper(sheet);
  return sheet;
}

function main() {
  const sheet = buildFrontPage();
  const png = encodePng(sheet);
  // Competition rule: the program writes one image to /output/entry.png
  // (or $MAKEFUN_OUTPUT_DIR). The grader runs with CWD "/" on a read-only
  // filesystem, so a relative "entry.png" write throws and exits 1.
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  const destPath = join(outDir, "entry.png");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(destPath, png);
  console.log("wrote " + destPath + " (" + png.length + " bytes, " + PAGE_W + "x" + PAGE_H + ")");
}

main();
