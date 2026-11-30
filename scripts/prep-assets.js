/**
 * Prepares offline assets:
 * 1) Copies monaco-editor/min/vs into src/renderer/vendor/monaco/vs
 * 2) Generates crisp Liquid-Glass Prism Crystal PNG + Windows ICO app icon
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const root = path.join(__dirname, '..');

function copyRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyRecursive(s, d);
    else fs.copyFileSync(s, d);
  }
}

// Pure-Node PNG encoder for a crisp 256x256 Prism Crystal icon
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function pointInTri(px, py, ax, ay, bx, by, cx, cy) {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

function distSeg(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const wx = px - ax, wy = py - ay;
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / (vx * vx + vy * vy || 1)));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

function generatePrismIconPng(size) {
  const buf = Buffer.alloc(size * size * 4);
  const half = size / 2;
  const rCorner = size * 0.23;

  const ax = size * 0.50, ay = size * 0.17;
  const bx = size * 0.83, by = size * 0.78;
  const cx = size * 0.17, cy = size * 0.78;
  const mx = size * 0.50, my = size * 0.60;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Rounded square SDF
      const qx = Math.abs(x - half) - (half - rCorner - size * 0.04);
      const qy = Math.abs(y - half) - (half - rCorner - size * 0.04);
      const distRect = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rCorner;
      const alphaMask = Math.max(0, Math.min(1, 0.5 - distRect));
      if (alphaMask <= 0) continue;

      const u = x / size, v = y / size;
      // Dark obsidian-aurora tile backdrop
      let r = 10 + 22 * (1 - v) + 26 * u;
      let g = 16 + 34 * (1 - u) + 12 * v;
      let b = 36 + 52 * u + 30 * (1 - v);

      // Soft ambient glow behind prism
      const glowD = Math.hypot(u - 0.5, v - 0.55);
      const glow = Math.exp(-glowD * glowD * 7.5);
      r += glow * 58;
      g += glow * 85;
      b += glow * 135;

      // Specular glass border on rounded tile
      if (distRect > -size * 0.022 && distRect <= 0.5) {
        const rim = 0.25 + 0.5 * (1 - v) * (1 - u * 0.5);
        r += rim * 140;
        g += rim * 180;
        b += rim * 220;
      }

      // Liquid Glass Crystal Prism facets
      if (pointInTri(x, y, ax, ay, bx, by, cx, cy)) {
        if (pointInTri(x, y, ax, ay, mx, my, cx, cy)) {
          // Left facet: ice cyan glass
          r = r * 0.35 + 103 * 0.65;
          g = g * 0.35 + 232 * 0.65;
          b = b * 0.35 + 249 * 0.65;
        } else if (pointInTri(x, y, ax, ay, bx, by, mx, my)) {
          // Right facet: crystal violet-white highlight
          r = r * 0.28 + 196 * 0.72;
          g = g * 0.28 + 181 * 0.72;
          b = b * 0.28 + 253 * 0.72;
        } else {
          // Bottom facet: rose-indigo refraction
          r = r * 0.3 + 244 * 0.7;
          g = g * 0.3 + 114 * 0.7;
          b = b * 0.3 + 182 * 0.7;
        }
      }

      // Luminous edges of the prism
      const edgeD = Math.min(
        distSeg(x, y, ax, ay, bx, by),
        distSeg(x, y, bx, by, cx, cy),
        distSeg(x, y, cx, cy, ax, ay),
        distSeg(x, y, ax, ay, mx, my)
      );
      const edgeGlow = Math.max(0, 1 - edgeD / (size * 0.022));
      if (edgeGlow > 0) {
        r += edgeGlow * 140;
        g += edgeGlow * 145;
        b += edgeGlow * 155;
      }

      // Center core sparkle
      const coreD = Math.hypot(x - mx, y - my);
      const coreGlow = Math.exp(-(coreD * coreD) / (size * size * 0.0028));
      r += coreGlow * 180;
      g += coreGlow * 210;
      b += coreGlow * 230;

      const idx = (y * size + x) * 4;
      buf[idx] = Math.min(255, Math.round(r));
      buf[idx + 1] = Math.min(255, Math.round(g));
      buf[idx + 2] = Math.min(255, Math.round(b));
      buf[idx + 3] = Math.round(alphaMask * 255);
    }
  }
  return encodePng(size, size, buf);
}

function buildIcoFromPngs(pngEntries) {
  // ICONDIR (6 bytes) + N * ICONDIRENTRY (16 bytes) + raw PNG payloads
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICO
  header.writeUInt16LE(pngEntries.length, 4);

  let offset = 6 + pngEntries.length * 16;
  const entries = [];
  for (const { size, data } of pngEntries) {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size;
    e[1] = size >= 256 ? 0 : size;
    e[2] = 0;
    e[3] = 0;
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...pngEntries.map((p) => p.data)]);
}

function main() {
  const monacoSrc = path.join(root, 'node_modules', 'monaco-editor', 'min', 'vs');
  const monacoDst = path.join(root, 'src', 'renderer', 'vendor', 'monaco', 'vs');

  if (!fs.existsSync(monacoSrc)) {
    throw new Error('monaco-editor not installed yet. Run npm install first.');
  }

  console.log('[prep] Copying offline Monaco Editor runtime...');
  if (fs.existsSync(monacoDst)) fs.rmSync(monacoDst, { recursive: true, force: true });
  copyRecursive(monacoSrc, monacoDst);

  console.log('[prep] Generating Prism Crystal app icon (PNG + ICO)...');
  const assetsDir = path.join(root, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });

  const png256 = generatePrismIconPng(256);
  const png64 = generatePrismIconPng(64);
  const png32 = generatePrismIconPng(32);

  fs.writeFileSync(path.join(assetsDir, 'icon.png'), png256);
  fs.writeFileSync(
    path.join(assetsDir, 'icon.ico'),
    buildIcoFromPngs([
      { size: 256, data: png256 },
      { size: 64, data: png64 },
      { size: 32, data: png32 },
    ])
  );
  console.log('[prep] Done!');
}

main();
