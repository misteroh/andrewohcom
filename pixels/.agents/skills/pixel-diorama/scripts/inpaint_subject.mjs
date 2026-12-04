#!/usr/bin/env node
/**
 * Remove a subject with a local LaMa ONNX model, then composite the original
 * subject back onto that fill. Unmasked pixels stay 1:1 with the input.
 *
 *   node inpaint_subject.mjs \
 *     --image sources/pixel_art.jpg \
 *     --mask sources/mask_subject.png \
 *     --out-plate sources/bg_plate.jpg \
 *     --out-art sources/pixel_art.jpg
 *
 * The ONNX file defaults to <repo>/.ml-tools/cache/lama_fp32.onnx
 * (Carve/LaMa-ONNX, Apache-2.0). Download it once; it is not committed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');
const require = createRequire(path.join(repoRoot, '.ml-tools/package.json'));
const ort = require('onnxruntime-node');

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

function ffmpegRaw(args, input) {
  const res = spawnSync('ffmpeg', ['-v', 'error', ...args], {
    input,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.status !== 0) {
    throw new Error(res.stderr?.toString() || 'ffmpeg failed');
  }
  return res.stdout;
}

function probe(file) {
  const out = spawnSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file], { encoding: 'utf8' });
  let w = 0;
  let h = 0;
  for (const line of out.stdout.split('\n')) {
    if (line.includes('pixelWidth')) w = Number(line.trim().split(/\s+/).pop());
    if (line.includes('pixelHeight')) h = Number(line.trim().split(/\s+/).pop());
  }
  if (!w || !h) throw new Error(`Could not read dimensions of ${file}`);
  return { w, h };
}

function loadRgb(file, w, h) {
  return ffmpegRaw(['-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
}

function loadGray(file, w, h) {
  return ffmpegRaw(['-i', file, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1']);
}

function saveJpg(file, rgb, w, h) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  ffmpegRaw([
    '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-i', 'pipe:0',
    '-q:v', '2', file,
  ], rgb);
}

function fillHoles(mask, w, h) {
  const bg = new Uint8Array(w * h);
  const stack = [];
  const push = (i) => {
    if (mask[i] < 128 && !bg[i]) {
      bg[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + w - 1);
  }
  while (stack.length) {
    const i = stack.pop();
    const x = i % w;
    const y = (i - x) / w;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      push(ny * w + nx);
    }
  }
  for (let i = 0; i < w * h; i++) {
    if (mask[i] < 128 && !bg[i]) mask[i] = 255;
  }
}

function dilate(src, w, h, r) {
  const out = Buffer.from(src);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (src[y * w + x] < 128) continue;
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < w) out[yy * w + xx] = 255;
        }
      }
    }
  }
  return out;
}

function erode(src, w, h, r) {
  const out = Buffer.alloc(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let keep = true;
      for (let dy = -r; dy <= r && keep; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) { keep = false; break; }
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w || src[yy * w + xx] < 128) { keep = false; break; }
        }
      }
      if (keep) out[y * w + x] = 255;
    }
  }
  return out;
}

function dropSpecks(mask, w, h, minPx) {
  const seen = new Uint8Array(w * h);
  const out = Buffer.alloc(w * h);
  for (let start = 0; start < w * h; start++) {
    if (mask[start] < 128 || seen[start]) continue;
    const stack = [start];
    const comp = [];
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop();
      comp.push(i);
      const x = i % w;
      const y = (i - x) / w;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const ni = ny * w + nx;
        if (mask[ni] >= 128 && !seen[ni]) {
          seen[ni] = 1;
          stack.push(ni);
        }
      }
    }
    if (comp.length >= minPx) {
      for (const i of comp) out[i] = 255;
    }
  }
  return out;
}

function smoothBoundary(mask, w, h) {
  const src = Buffer.from(mask);
  const out = Buffer.from(mask);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (src[(y + dy) * w + (x + dx)] >= 128) n++;
        }
      }
      const i = y * w + x;
      if (src[i] >= 128 && n < 3) out[i] = 0;
      else if (src[i] < 128 && n >= 6) out[i] = 255;
    }
  }
  return out;
}

function cleanMask(mask, w, h) {
  fillHoles(mask, w, h);
  let m = dilate(mask, w, h, 1);
  m = erode(m, w, h, 1);
  m = smoothBoundary(m, w, h);
  m = dropSpecks(m, w, h, 80);
  fillHoles(m, w, h);
  return m;
}

function resizeRgb(rgb, w, h, tw, th) {
  return ffmpegRaw([
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-i', 'pipe:0',
    '-vf', `scale=${tw}:${th}:flags=lanczos`,
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
  ], rgb);
}

function resizeGray(gray, w, h, tw, th) {
  return ffmpegRaw([
    '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${w}x${h}`, '-i', 'pipe:0',
    '-vf', `scale=${tw}:${th}:flags=lanczos`,
    '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1',
  ], gray);
}

const args = parseArgs(process.argv);
if (!args.image || !args.mask || !args['out-plate']) {
  console.error('Usage: inpaint_subject.mjs --image <art> --mask <mask.png> --out-plate <bg.jpg> [--out-art <art.jpg>] [--out-mask <clean.png>] [--model <onnx>]');
  process.exit(1);
}

const modelPath = path.resolve(args.model || path.join(repoRoot, '.ml-tools/cache/lama_fp32.onnx'));
if (!fs.existsSync(modelPath)) {
  console.error(`Missing LaMa ONNX at ${modelPath}. Download Carve/LaMa-ONNX lama_fp32.onnx into .ml-tools/cache/.`);
  process.exit(1);
}

const { w, h } = probe(args.image);
const rgb = Buffer.from(loadRgb(args.image, w, h));
const mask0 = Buffer.from(loadGray(args.mask, w, h));
const subject = cleanMask(mask0, w, h);
let hole = dilate(subject, w, h, 2);
let outlinePx = 0;

// The drawn contour sits one or more pixels outside the mask. Fold that fringe
// into the hole when it is a dark or subject-colored line in front of a lighter
// background. A dark region that keeps going, such as night sky, stays put.
function absorbOutline(targetHole, body) {
  const lumAt = (i) => {
    const o = i * 3;
    return rgb[o] * 0.299 + rgb[o + 1] * 0.587 + rgb[o + 2] * 0.114;
  };
  const distSq = (a, b) => {
    const ao = a * 3;
    const bo = b * 3;
    const dr = rgb[ao] - rgb[bo];
    const dg = rgb[ao + 1] - rgb[bo + 1];
    const db = rgb[ao + 2] - rgb[bo + 2];
    return dr * dr + dg * dg + db * db;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (body[i] < 128) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const run = [];
        let px = x;
        let py = y;
        let lighter = null;
        for (let step = 1; step <= 8; step++) {
          px += dx;
          py += dy;
          if (px < 0 || py < 0 || px >= w || py >= h) break;
          const ni = py * w + px;
          if (body[ni] >= 128) break;
          const L = lumAt(ni);
          if (L < 62 || distSq(i, ni) < 2200) {
            run.push(ni);
            continue;
          }
          lighter = L;
          break;
        }
        if (lighter == null || lighter < 75 || run.length === 0 || run.length > 5) continue;
        for (const ni of run) {
          if (targetHole[ni] >= 128) continue;
          targetHole[ni] = 255;
          outlinePx++;
        }
      }
    }
  }
}
absorbOutline(hole, subject);

// Pull contact shadows under the silhouette into the hole so they are not left behind.
for (let y = 0; y < h; y++) {
  for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (subject[i] < 128 || (y + 1 < h && subject[i + w] >= 128)) continue;
    const y1 = Math.min(h - 1, y + 28);
    for (let yy = y; yy <= y1; yy++) {
      for (let dx = -6; dx <= 6; dx++) {
        const xx = x + dx;
        if (xx >= 0 && xx < w) hole[yy * w + xx] = 255;
      }
    }
  }
}

let holePx = 0;
for (let i = 0; i < w * h; i++) if (hole[i] >= 128) holePx++;
if (!holePx) throw new Error('Mask is empty');

const session = await ort.InferenceSession.create(modelPath, { executionProviders: ['cpu'] });
const imageName = session.inputNames.find((n) => n.toLowerCase().includes('image')) || session.inputNames[0];
const maskName = session.inputNames.find((n) => n.toLowerCase().includes('mask')) || session.inputNames[1];
const S = 512;
let outputScale = null;

async function fillWindow(plate, x0, y0, commit) {
  const imageTensor = new Float32Array(3 * S * S);
  const maskTensor = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const gx = Math.min(w - 1, x0 + x);
      const gy = Math.min(h - 1, y0 + y);
      const si = gy * w + gx;
      const i = y * S + x;
      imageTensor[i] = plate[si * 3] / 255;
      imageTensor[S * S + i] = plate[si * 3 + 1] / 255;
      imageTensor[2 * S * S + i] = plate[si * 3 + 2] / 255;
      const inside = x0 + x < w && y0 + y < h;
      maskTensor[i] = inside && hole[si] >= 128 ? 1 : 0;
    }
  }
  const out = await session.run({
    [imageName]: new ort.Tensor('float32', imageTensor, [1, 3, S, S]),
    [maskName]: new ort.Tensor('float32', maskTensor, [1, 1, S, S]),
  });
  const data = out[session.outputNames[0]].data;
  if (outputScale == null) {
    let peak = 0;
    for (let i = 0; i < data.length; i += 97) peak = Math.max(peak, data[i]);
    outputScale = peak <= 1.5 ? 255 : 1;
  }
  let wrote = 0;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const gx = x0 + x;
      const gy = y0 + y;
      if (gx >= w || gy >= h || hole[gy * w + gx] < 128 || !commit(gx, gy)) continue;
      const i = y * S + x;
      const d = (gy * w + gx) * 3;
      plate[d] = Math.max(0, Math.min(255, Math.round(data[i] * outputScale)));
      plate[d + 1] = Math.max(0, Math.min(255, Math.round(data[S * S + i] * outputScale)));
      plate[d + 2] = Math.max(0, Math.min(255, Math.round(data[2 * S * S + i] * outputScale)));
      wrote++;
    }
  }
  return wrote;
}

function componentsOf(mask) {
  const seen = new Uint8Array(w * h);
  const groups = [];
  for (let start = 0; start < w * h; start++) {
    if (mask[start] < 128 || seen[start]) continue;
    const stack = [start];
    const comp = [];
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop();
      comp.push(i);
      const x = i % w;
      const y = (i - x) / w;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const ni = ny * w + nx;
        if (mask[ni] >= 128 && !seen[ni]) {
          seen[ni] = 1;
          stack.push(ni);
        }
      }
    }
    groups.push(comp);
  }
  return groups;
}

async function fillCrop(plate, localHole) {
  let minX = w;
  let minY = h;
  let maxX = 0;
  let maxY = 0;
  for (let i = 0; i < w * h; i++) {
    if (localHole[i] < 128) continue;
    const x = i % w;
    const y = (i - x) / w;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  const margin = Math.round(Math.max(bw, bh) * 0.45) + 24;
  const x0 = Math.max(0, minX - margin);
  const y0 = Math.max(0, minY - margin);
  const x1 = Math.min(w, maxX + 1 + margin);
  const y1 = Math.min(h, maxY + 1 + margin);
  const cw = x1 - x0;
  const ch = y1 - y0;
  const cropRgb = Buffer.alloc(cw * ch * 3);
  const cropMask = Buffer.alloc(cw * ch);
  for (let y = 0; y < ch; y++) {
    plate.copy(cropRgb, y * cw * 3, ((y0 + y) * w + x0) * 3, ((y0 + y) * w + x0 + cw) * 3);
    for (let x = 0; x < cw; x++) cropMask[y * cw + x] = localHole[(y0 + y) * w + x0 + x];
  }
  const smallRgb = resizeRgb(cropRgb, cw, ch, S, S);
  const smallMask = resizeGray(cropMask, cw, ch, S, S);
  const imageTensor = new Float32Array(3 * S * S);
  const maskTensor = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) {
    imageTensor[i] = smallRgb[i * 3] / 255;
    imageTensor[S * S + i] = smallRgb[i * 3 + 1] / 255;
    imageTensor[2 * S * S + i] = smallRgb[i * 3 + 2] / 255;
    maskTensor[i] = smallMask[i] >= 128 ? 1 : 0;
  }
  const out = await session.run({
    [imageName]: new ort.Tensor('float32', imageTensor, [1, 3, S, S]),
    [maskName]: new ort.Tensor('float32', maskTensor, [1, 1, S, S]),
  });
  const data = out[session.outputNames[0]].data;
  if (outputScale == null) {
    let peak = 0;
    for (let i = 0; i < data.length; i += 97) peak = Math.max(peak, data[i]);
    outputScale = peak <= 1.5 ? 255 : 1;
  }
  const smallOut = Buffer.alloc(S * S * 3);
  for (let i = 0; i < S * S; i++) {
    const o = i * 3;
    smallOut[o] = Math.max(0, Math.min(255, Math.round(data[i] * outputScale)));
    smallOut[o + 1] = Math.max(0, Math.min(255, Math.round(data[S * S + i] * outputScale)));
    smallOut[o + 2] = Math.max(0, Math.min(255, Math.round(data[2 * S * S + i] * outputScale)));
  }
  const cropOut = resizeRgb(smallOut, S, S, cw, ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      if (cropMask[y * cw + x] < 128) continue;
      const d = ((y0 + y) * w + x0 + x) * 3;
      const s = (y * cw + x) * 3;
      plate[d] = cropOut[s];
      plate[d + 1] = cropOut[s + 1];
      plate[d + 2] = cropOut[s + 2];
    }
  }
}

const plate = Buffer.from(rgb);
if (args.seed) {
  const seed = Buffer.from(loadRgb(args.seed, w, h));
  for (let i = 0; i < w * h; i++) {
    if (hole[i] < 128) continue;
    const o = i * 3;
    plate[o] = seed[o];
    plate[o + 1] = seed[o + 1];
    plate[o + 2] = seed[o + 2];
  }
  const ring = Buffer.alloc(w * h);
  const reach = 18;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (hole[i] < 128) continue;
      let edge = false;
      for (let dy = -reach; dy <= reach && !edge; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h || hole[yy * w + xx] < 128) {
            edge = true;
            break;
          }
        }
      }
      if (edge) ring[i] = 255;
    }
  }
  hole = ring;
  for (let y0 = 0; y0 < h; y0 += 360) {
    for (let x0 = 0; x0 < w; x0 += 360) {
      let hit = false;
      for (let y = y0; y < Math.min(h, y0 + 512) && !hit; y += 4) {
        for (let x = x0; x < Math.min(w, x0 + 512); x += 4) {
          if (ring[y * w + x] >= 128) { hit = true; break; }
        }
      }
      if (hit) await fillWindow(plate, x0, y0, () => true);
    }
  }
}
const groups = args.seed ? [] : componentsOf(subject);
for (const comp of groups) {
  const local = Buffer.alloc(w * h);
  for (const i of comp) local[i] = 255;
  let localHole = dilate(local, w, h, 2);
  absorbOutline(localHole, local);
  for (const i of comp) {
    const x = i % w;
    const y = (i - x) / w;
    if (y + 1 < h && local[(y + 1) * w + x] >= 128) continue;
    const y1 = Math.min(h - 1, y + 22);
    for (let yy = y; yy <= y1; yy++) {
      for (let dx = -5; dx <= 5; dx++) {
        const xx = x + dx;
        if (xx >= 0 && xx < w) localHole[yy * w + xx] = 255;
      }
    }
  }
  await fillCrop(plate, localHole);
}
let leftover = 0;

const art = Buffer.from(plate);
for (let i = 0; i < w * h; i++) {
  if (subject[i] < 128) continue;
  const o = i * 3;
  art[o] = rgb[o];
  art[o + 1] = rgb[o + 1];
  art[o + 2] = rgb[o + 2];
}

saveJpg(args['out-plate'], plate, w, h);
if (args['out-art']) saveJpg(args['out-art'], art, w, h);
if (args['out-mask']) {
  ffmpegRaw([
    '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${w}x${h}`, '-i', 'pipe:0', args['out-mask'],
  ], subject);
}

const subPx = subject.reduce((n, v) => n + (v >= 128 ? 1 : 0), 0);
console.log(JSON.stringify({
  ok: true,
  width: w,
  height: h,
  subjectPx: subPx,
  holePx,
  outlinePx,
  leftover,
  plate: path.resolve(args['out-plate']),
  art: args['out-art'] ? path.resolve(args['out-art']) : null,
}));
