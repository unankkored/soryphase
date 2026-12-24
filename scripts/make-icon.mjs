// Generates the 1024x1024 Soryphase signal mark without an image dependency.
// Usage: node scripts/make-icon.mjs && npx tauri icon src-tauri/app-icon.png
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";

const N = 1024;
const px = Buffer.alloc(N * N * 4);
const set = (x, y, r, g, b, a = 255) => {
  const i = (y * N + x) * 4;
  px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a;
};
const inset = 64, radius = 150;
const inRounded = (x, y) => {
  const lo = inset, hi = N - inset - 1;
  if (x < lo || y < lo || x > hi || y > hi) return false;
  const cx = Math.min(Math.max(x, lo + radius), hi - radius);
  const cy = Math.min(Math.max(y, lo + radius), hi - radius);
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
};
// Distance from point to segment.
const seg = (px_, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px_ - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px_ - (ax + t * dx), py - (ay + t * dy));
};
// Two offset paths form a loop, with opposing colours marking the phase shift.
const upper = [[228, 564], [228, 379], [340, 267], [548, 267], [688, 407], [793, 407]];
const lower = upper.map(([x, y]) => [N - x, N - y]);
const background = [25, 20, 32];
const lilac = [224, 206, 255];
const mint = [131, 231, 211];
const distanceTo = (x, y, path) => {
  let distance = Infinity;
  for (let i = 1; i < path.length; i++) {
    distance = Math.min(distance, seg(x, y, ...path[i - 1], ...path[i]));
  }
  return distance;
};
for (let y = 0; y < N; y++) {
  for (let x = 0; x < N; x++) {
    if (!inRounded(x, y)) { set(x, y, 0, 0, 0, 0); continue; }
    const first = distanceTo(x, y, upper);
    const second = distanceTo(x, y, lower);
    const mark = first < second ? lilac : mint;
    const coverage = Math.max(0, Math.min(1, 55 - Math.min(first, second)));
    set(x, y, ...background.map((base, i) => Math.round(base + (mark[i] - base) * coverage)));
  }
}
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, sum]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 6;
const raw = Buffer.alloc((N * 4 + 1) * N);
for (let y = 0; y < N; y++) px.copy(raw, y * (N * 4 + 1) + 1, y * N * 4, (y + 1) * N * 4);
writeFileSync("src-tauri/app-icon.png", Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
]));
console.log("wrote src-tauri/app-icon.png");
