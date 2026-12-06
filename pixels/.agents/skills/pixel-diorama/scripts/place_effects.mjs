#!/usr/bin/env node
/**
 * Sample eye blinks and specular sparkles from the composited pixel art and
 * write them into scene-spec.json. Coordinates are normalized, so they survive
 * the builder's grid resize.
 *
 *   node place_effects.mjs --image sources/pixel_art.jpg --mask sources/mask_hero.png \
 *     --spec sources/scene-spec.json --layer lemon_and_chairs
 */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (!k.startsWith('--')) continue;
    const key = k.slice(2);
    const val = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
    args[key] = val;
  }
  return args;
}

function ffmpegRaw(args) {
  const res = spawnSync('ffmpeg', ['-v', 'error', ...args], { maxBuffer: 64 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(res.stderr?.toString() || 'ffmpeg failed');
  return res.stdout;
}

function probe(file) {
  const res = spawnSync('ffprobe', [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height',
    '-of', 'csv=p=0:s=x',
    file,
  ], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(res.stderr?.toString() || `ffprobe failed on ${file}`);
  const [wStr, hStr] = res.stdout.trim().split('x');
  const w = Number(wStr);
  const h = Number(hStr);
  if (!w || !h) throw new Error(`Could not read dimensions of ${file}`);
  return { w, h };
}

const args = parseArgs(process.argv);
if (!args.image || !args.mask || !args.spec || !args.layer) {
  console.error('Usage: place_effects.mjs --image <art> --mask <mask> --spec <scene-spec.json> --layer <heroLayerId>');
  process.exit(1);
}

const { w, h } = probe(args.image);
const rgb = ffmpegRaw(['-i', args.image, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
const mask = ffmpegRaw(['-i', args.mask, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1']);
const lum = new Uint8Array(w * h);
let minX = w;
let minY = h;
let maxX = 0;
let maxY = 0;
for (let i = 0; i < w * h; i++) {
  lum[i] = Math.round(rgb[i * 3] * 0.299 + rgb[i * 3 + 1] * 0.587 + rgb[i * 3 + 2] * 0.114);
  if (mask[i] >= 128) {
    const x = i % w;
    const y = (i - x) / w;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
}
const headY1 = minY + Math.round((maxY - minY) * 0.62);

const seen = new Uint8Array(w * h);
const eyes = [];
for (let start = 0; start < w * h; start++) {
  if (seen[start] || mask[start] < 128 || lum[start] > 55) continue;
  const y0 = (start - (start % w)) / w;
  if (y0 < minY || y0 > headY1) { seen[start] = 1; continue; }
  const stack = [start];
  const comp = [];
  seen[start] = 1;
  let sumX = 0;
  let sumY = 0;
  let minCX = w;
  let minCY = h;
  let maxCX = 0;
  let maxCY = 0;
  while (stack.length) {
    const i = stack.pop();
    comp.push(i);
    const x = i % w;
    const y = (i - x) / w;
    sumX += x;
    sumY += y;
    if (x < minCX) minCX = x;
    if (y < minCY) minCY = y;
    if (x > maxCX) maxCX = x;
    if (y > maxCY) maxCY = y;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const ni = ny * w + nx;
      if (!seen[ni] && mask[ni] >= 128 && lum[ni] <= 55 && ny <= headY1) {
        seen[ni] = 1;
        stack.push(ni);
      }
    }
  }
  const bw = maxCX - minCX + 1;
  const bh = maxCY - minCY + 1;
  if (comp.length < 8 || comp.length > 500 || bw > h * 0.08 || bh > h * 0.06) continue;
  eyes.push({
    n: comp.length,
    cx: sumX / comp.length,
    cy: sumY / comp.length,
    x0: minCX,
    y0: minCY,
    x1: maxCX,
    y1: maxCY,
  });
}
eyes.sort((a, b) => a.cy - b.cy || a.cx - b.cx);
// Keep a horizontal pair, or the single highest eye.
let chosen = [];
for (let i = 0; i < eyes.length && chosen.length < 2; i++) {
  const e = eyes[i];
  if (!chosen.length) { chosen.push(e); continue; }
  const other = chosen[0];
  if (Math.abs(e.cy - other.cy) < h * 0.03 && Math.abs(e.cx - other.cx) > w * 0.015) chosen.push(e);
}
chosen.sort((a, b) => a.cx - b.cx);

const norm = (x, y) => [Number((x / w).toFixed(4)), Number((y / h).toFixed(4))];
const blinks = chosen.map((e) => {
  const padX = Math.max(2, Math.round((e.x1 - e.x0) * 0.35));
  const padY = Math.max(2, Math.round((e.y1 - e.y0) * 0.45));
  return {
    rect: [
      Number((Math.max(0, e.x0 - padX) / w).toFixed(4)),
      Number((Math.max(0, e.y0 - padY) / h).toFixed(4)),
      Number((Math.min(w - 1, e.x1 + padX) / w).toFixed(4)),
      Number((Math.min(h - 1, e.y1 + padY) / h).toFixed(4)),
    ],
    lidSample: norm(e.cx, Math.max(0, e.y0 - 2)),
    shadowSample: norm(e.cx, e.cy),
    lashHex: '#161418',
    lashRowOffset: 2,
    layerId: args.layer,
    intervalMin: 3.2,
    intervalMax: 5.8,
    duration: 0.14,
  };
});

const blinkRects = blinks.map((b) => b.rect);
function inBlink(x, y) {
  const u = x / w;
  const v = y / h;
  return blinkRects.some(([u0, v0, u1, v1]) => u >= u0 - 0.01 && u <= u1 + 0.01 && v >= v0 - 0.01 && v <= v1 + 0.01);
}

const peaks = [];
for (let y = 1; y < h - 1; y++) {
  for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    if (mask[i] < 128 || lum[i] < 214 || inBlink(x, y)) continue;
    let brighter = true;
    let brightNeighbors = 0;
    for (let dy = -1; dy <= 1 && brighter; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const n = lum[(y + dy) * w + (x + dx)];
        if (n > lum[i]) brighter = false;
        if (n >= 200) brightNeighbors++;
      }
    }
    if (brighter && brightNeighbors <= 4) peaks.push({ x, y, lum: lum[i] });
  }
}
peaks.sort((a, b) => b.lum - a.lum);
const sparkles = [];
for (const p of peaks) {
  if (sparkles.length >= 4) break;
  if (sparkles.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < Math.min(w, h) * 0.045)) continue;
  sparkles.push(p);
}

const spec = JSON.parse(fs.readFileSync(args.spec, 'utf8'));
spec.effects = spec.effects || {};
spec.effects.blinks = blinks;
spec.effects.sparkles = sparkles.map((s, i) => ({
  pos: norm(s.x, s.y),
  z: 0.08,
  color: '#fff6d8',
  phase: Number((i * 1.7).toFixed(2)),
}));
if (spec.cutout) spec.cutout.enabled = false;
fs.writeFileSync(args.spec, JSON.stringify(spec, null, 2) + '\n');
console.log(JSON.stringify({
  blinks: blinks.map((b) => b.rect),
  sparkles: spec.effects.sparkles.map((s) => s.pos),
}, null, 2));
