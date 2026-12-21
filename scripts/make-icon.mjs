// Draws the 1024×1024 app icon (PNG) without any graphics library:
// a teal rounded square with a table outline and a check mark.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const N = 1024, SS = 3;
const px = new Uint8Array(N * N * 4);
const inRound = (x, y, x0, y0, x1, y1, r) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
const distSeg = (x, y, a, b, c, d) => {
  const dx = c - a, dy = d - b;
  const t = Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (a + t * dx), y - (b + t * dy));
};
// Table outline and grid lines (white), check mark (mint)
const W = 34;
const rect = [[260, 290, 764, 290], [764, 290, 764, 734], [764, 734, 260, 734], [260, 734, 260, 290]];
const grid = [[260, 418, 764, 418], [430, 290, 430, 734]];
const check = [[520, 590, 590, 660], [590, 660, 712, 532]];
for (let y = 0; y < N; y++) {
  for (let x = 0; x < N; x++) {
    let bg = 0, white = 0, mint = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const X = x + (sx + 0.5) / SS, Y = y + (sy + 0.5) / SS;
      if (!inRound(X, Y, 100, 100, 924, 924, 190)) continue;
      bg++;
      if (check.some((s) => distSeg(X, Y, ...s) <= 30)) mint++;
      else if (rect.some((s) => distSeg(X, Y, ...s) <= W / 2 + 2) || grid.some((s) => distSeg(X, Y, ...s) <= W / 2 - 3)) white++;
    }
    const k = SS * SS, a = bg / k;
    const fw = bg ? white / bg : 0, fm = bg ? mint / bg : 0;
    const t = y / N;
    const r0 = 36 + (24 - 36) * t, g0 = 110 + (78 - 110) * t, b0 = 100 + (70 - 100) * t;
    const i = (y * N + x) * 4;
    px[i] = Math.round(r0 * (1 - fw - fm) + 255 * fw + 143 * fm);
    px[i + 1] = Math.round(g0 * (1 - fw - fm) + 255 * fw + 227 * fm);
    px[i + 2] = Math.round(b0 * (1 - fw - fm) + 255 * fw + 201 * fm);
    px[i + 3] = Math.round(a * 255);
  }
}
const crc = (buf) => { let c, tb = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; tb[n] = c >>> 0; } let r = 0xffffffff; for (const b of buf) r = tb[(r ^ b) & 0xff] ^ (r >>> 8); return (r ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const raw = Buffer.alloc(N * (N * 4 + 1));
for (let y = 0; y < N; y++) { raw[y * (N * 4 + 1)] = 0; Buffer.from(px.buffer, y * N * 4, N * 4).copy(raw, y * (N * 4 + 1) + 1); }
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 6;
writeFileSync(process.argv[2] ?? 'icon.png', Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
