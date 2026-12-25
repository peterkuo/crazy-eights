import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function roundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function ringSDF(px, py, cx, cy, r, t) {
  return Math.abs(Math.hypot(px - cx, py - cy) - r) - t;
}

// Crisp geometric "8" SDF made of two stacked overlapping rings
function inEight(px, py, cx, cy, s) {
  const x = (px - cx) / s;
  const y = (py - cy) / s;
  const top = ringSDF(x, y, 0, -0.22, 0.21, 0.105);
  const bot = ringSDF(x, y, 0, 0.22, 0.25, 0.11);
  return top < 0 || bot < 0;
}

// Small 4-color suit emblem pips around the edge of the icon
function inDiamond(px, py, cx, cy, r) {
  return Math.abs(px - cx) + Math.abs(py - cy) < r;
}

function rot(px, py, cx, cy, deg) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const x = px - cx, y = py - cy;
  return [cx + x * c - y * s, cy + x * s + y * c];
}

function renderPNG(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const bg = [0x34, 0x57, 0x47];       // Deep pine felt
  const bgDark = [0x21, 0x39, 0x2f];
  const ivory = [0xfb, 0xf9, 0xf4];
  const backCard = [0xe8, 0xe2, 0xd4];
  const border = [0xc9, 0xc0, 0xae];
  const gold = [0xd8, 0xa4, 0x48];
  const crimson = [0xc0, 0x39, 0x2b];
  const blue = [0x1e, 0x62, 0xa8];
  const green = [0x1f, 0x7a, 0x4c];
  const ink = [0x24, 0x22, 0x1e];

  const ss = 2;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let rAcc = 0, gAcc = 0, bAcc = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const rad = Math.hypot(u - 0.5, v - 0.5);
          const t = Math.min(1, rad / 0.72);
          let col = [
            bg[0] + (bgDark[0] - bg[0]) * t * 0.6,
            bg[1] + (bgDark[1] - bg[1]) * t * 0.6,
            bg[2] + (bgDark[2] - bg[2]) * t * 0.6
          ];

          // Subtle 4-color wild ring arcs around the perimeter
          const ringDist = ringSDF(u, v, 0.5, 0.5, 0.43, 0.016);
          if (ringDist < 0) {
            if (u < 0.5 && v < 0.5) col = green;
            else if (u >= 0.5 && v < 0.5) col = blue;
            else if (u >= 0.5 && v >= 0.5) col = crimson;
            else col = gold;
          }

          // Back tilted card
          const [bx, by] = rot(u, v, 0.39, 0.53, -16);
          const dBack = roundedRect(bx, by, 0.39, 0.53, 0.19, 0.27, 0.038);
          if (dBack < 0) {
            col = dBack > -0.012 ? border : backCard;
            const inner = roundedRect(bx, by, 0.39, 0.53, 0.15, 0.225, 0.02);
            if (inner > -0.008 && inner < 0) col = blue;
          }

          // Front upright ivory card with bold Wild "8"
          const [fx, fy] = rot(u, v, 0.54, 0.49, 6);
          const dShadow = roundedRect(fx - 0.016, fy - 0.02, 0.54, 0.49, 0.23, 0.295, 0.042);
          if (dShadow < 0 && roundedRect(fx, fy, 0.54, 0.49, 0.23, 0.295, 0.042) >= 0) {
            col = [col[0] * 0.58, col[1] * 0.58, col[2] * 0.58];
          }
          const dFront = roundedRect(fx, fy, 0.54, 0.49, 0.23, 0.295, 0.042);
          if (dFront < 0) {
            col = dFront > -0.013 ? border : ivory;
            // Subtle wild 4-color top bar
            if (fy > 0.228 && fy < 0.262 && fx > 0.35 && fx < 0.73) {
              const seg = (fx - 0.35) / 0.38;
              col = seg < 0.25 ? green : seg < 0.5 ? blue : seg < 0.75 ? crimson : ink;
            }
            // Bold geometric "8"
            if (inEight(fx, fy, 0.54, 0.50, 0.29)) col = ink;
            // Four corner mini-diamonds representing wild suit change
            if (inDiamond(fx, fy, 0.385, 0.335, 0.032)) col = green;
            if (inDiamond(fx, fy, 0.695, 0.335, 0.032)) col = blue;
            if (inDiamond(fx, fy, 0.385, 0.675, 0.032)) col = crimson;
            if (inDiamond(fx, fy, 0.695, 0.675, 0.032)) col = gold;
          }

          rAcc += col[0]; gAcc += col[1]; bAcc += col[2];
        }
      }
      const off = y * (size * 3 + 1) + 1 + x * 3;
      raw[off] = Math.round(rAcc / (ss * ss));
      raw[off + 1] = Math.round(gAcc / (ss * ss));
      raw[off + 2] = Math.round(bAcc / (ss * ss));
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  writeFileSync(`icons/app-${n}.png`, renderPNG(n));
}
console.log('Generated crazy-eights icons: 180, 192, 512');
