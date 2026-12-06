#!/usr/bin/env node
/**
 * Remove a subject with a local LaMa ONNX model, then composite the original
 * subject back onto that fill. Unmasked pixels stay 1:1 with the input.
 *
 *   node inpaint_subject.mjs \
 *     --image sources/pixel_art.jpg \
 *     --mask sources/mask_hero.png \
 *     --out-plate sources/bg_plate.jpg \
 *     --out-art sources/pixel_art.jpg
 *
 * Options:
 *   --keep-masks <p1,p2>         Extra foreground masks removed from plate & kept in --out-art
 *   --remove-only-masks <p1,p2>  Clutter masks erased from both plate & --out-art
 *   --seed <bg_plate_raw.jpg>    Full-frame seed plate with local color match & seam LaMa blend
 *   --dilate <px>                Circular hole dilation radius (default ~1.7% of max(w,h), min 16)
 *   --shadow-pad <px>            Downward contact-shadow pad in px (default 24; 0 to disable)
 *   --max-hole-px <n>            Only fill interior mask holes smaller than n px (default 320)
 *   --tiled                      Force native-res overlapped 512x512 LaMa tiling (for wide/porous masks)
 *   --no-composite               Do not write --out-art even if provided
 *   --seam-lama <true|false>     Run LaMa seam blending in --seed mode (default true)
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

function loadRgb(file) {
  return ffmpegRaw(['-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
}

function loadGrayScaled(file, w, h) {
  return ffmpegRaw([
    '-i', file,
    '-vf', `scale=${w}:${h}:flags=bilinear`,
    '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1',
  ]);
}

function saveJpg(file, rgb, w, h) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  ffmpegRaw([
    '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-i', 'pipe:0',
    '-q:v', '2', file,
  ], rgb);
}

function fillSmallHoles(mask, w, h, maxHolePx) {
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
  const seen = new Uint8Array(w * h);
  for (let start = 0; start < w * h; start++) {
    if (mask[start] >= 128 || bg[start] || seen[start]) continue;
    const comp = [];
    const q = [start];
    seen[start] = 1;
    while (q.length) {
      const i = q.pop();
      comp.push(i);
      const x = i % w;
      const y = (i - x) / w;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const ni = ny * w + nx;
        if (mask[ni] < 128 && !bg[ni] && !seen[ni]) {
          seen[ni] = 1;
          q.push(ni);
        }
      }
    }
    if (maxHolePx > 0 && comp.length <= maxHolePx) {
      for (const i of comp) mask[i] = 255;
    }
  }
}

function dilateBox(src, w, h, r) {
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

function dilateDisk(src, w, h, r) {
  if (r <= 0) return Buffer.from(src);
  const out = Buffer.from(src);
  const r2 = r * r;
  const offsets = [];
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy <= r2) offsets.push([dx, dy]);
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (src[i] < 128) continue;
      // Only dilate from boundary pixels for speed
      let isEdge = false;
      if (x === 0 || x === w - 1 || y === 0 || y === h - 1) isEdge = true;
      else if (src[i - 1] < 128 || src[i + 1] < 128 || src[i - w] < 128 || src[i + w] < 128) isEdge = true;
      if (!isEdge) continue;
      for (const [dx, dy] of offsets) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx >= 0 && xx < w && yy >= 0 && yy < h) out[yy * w + xx] = 255;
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

function cleanMask(mask, w, h, maxHolePx) {
  fillSmallHoles(mask, w, h, maxHolePx);
  let m = dilateBox(mask, w, h, 1);
  m = erode(m, w, h, 1);
  m = smoothBoundary(m, w, h);
  m = dropSpecks(m, w, h, 80);
  fillSmallHoles(m, w, h, maxHolePx);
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

function bfsDistance(mask, w, h, maxDist, inside = false) {
  const dist = new Int16Array(w * h);
  dist.fill(-1);
  const q = [];
  for (let i = 0; i < w * h; i++) {
    const isSeed = inside ? mask[i] < 128 : mask[i] >= 128;
    if (isSeed) {
      dist[i] = 0;
      q.push(i);
    }
  }
  for (let qh = 0; qh < q.length; qh++) {
    const cur = q[qh];
    const nd = dist[cur] + 1;
    if (nd > maxDist) continue;
    const cx = cur % w;
    const cy = (cur - cx) / w;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const ni = ny * w + nx;
      if (dist[ni] === -1) {
        dist[ni] = nd;
        q.push(ni);
      }
    }
  }
  return dist;
}

const args = parseArgs(process.argv);
if (!args.image || !args.mask || !args['out-plate']) {
  console.error('Usage: inpaint_subject.mjs --image <art> --mask <mask.png> --out-plate <bg.jpg> [--out-art <art.jpg>] [--out-mask <clean.png>] [--keep-masks <a,b>] [--remove-only-masks <a,b>] [--seed <raw.jpg>] [--dilate <px>] [--shadow-pad <px>] [--max-hole-px <n>] [--tiled] [--no-composite]');
  process.exit(1);
}

const modelPath = path.resolve(args.model || path.join(repoRoot, '.ml-tools/cache/lama_fp32.onnx'));
if (!fs.existsSync(modelPath)) {
  console.error(`Missing LaMa ONNX at ${modelPath}. Download Carve/LaMa-ONNX lama_fp32.onnx into .ml-tools/cache/.`);
  process.exit(1);
}

const { w, h } = probe(args.image);
const maxHolePx = Number(args['max-hole-px'] ?? 320);
const dilatePx = Number(args.dilate ?? Math.max(16, Math.round(Math.max(w, h) * 0.017)));
const shadowPad = Number(args['shadow-pad'] ?? 24);
const useTiled = args.tiled === 'true';
const useSeamLama = args['seam-lama'] !== 'false';
const noComposite = args['no-composite'] === 'true';

const rgb = Buffer.from(loadRgb(args.image));
const mask0 = Buffer.from(loadGrayScaled(args.mask, w, h));
const subject = cleanMask(mask0, w, h, maxHolePx);

// keepComposite = subject U keep-masks (restored onto --out-art)
const keepComposite = Buffer.from(subject);
if (args['keep-masks']) {
  for (const p of args['keep-masks'].split(',').map((s) => s.trim()).filter(Boolean)) {
    const km = loadGrayScaled(p, w, h);
    for (let i = 0; i < w * h; i++) {
      if (km[i] >= 128) keepComposite[i] = 255;
    }
  }
}

// removedUnion = keepComposite U remove-only-masks (erased from plate, and remove-only also erased from art)
const removedUnion = Buffer.from(keepComposite);
const removeOnlyMask = Buffer.alloc(w * h);
if (args['remove-only-masks']) {
  for (const p of args['remove-only-masks'].split(',').map((s) => s.trim()).filter(Boolean)) {
    const rm = loadGrayScaled(p, w, h);
    for (let i = 0; i < w * h; i++) {
      if (rm[i] >= 128) {
        removedUnion[i] = 255;
        removeOnlyMask[i] = 255;
      }
    }
  }
}

// Compute tight contourFringe directly around keepComposite (1..6 full-res px dark
// outline strokes) so --out-art only replaces actual dark outline/clutter, while
// --out-plate uses the full dilated hole.
const contourFringe = Buffer.alloc(w * h);
if (args['absorb-outline'] !== 'false') {
  const lumAt = (i) => {
    const o = i * 3;
    return rgb[o] * 0.299 + rgb[o + 1] * 0.587 + rgb[o + 2] * 0.114;
  };
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (keepComposite[i] < 128) continue;
      let isBorder = false;
      if (x === 0 || x === w - 1 || y === 0 || y === h - 1) isBorder = true;
      else if (keepComposite[i - 1] < 128 || keepComposite[i + 1] < 128 || keepComposite[i - w] < 128 || keepComposite[i + w] < 128) isBorder = true;
      if (!isBorder) continue;
      for (const [dx, dy] of dirs) {
        const run = [];
        let px = x, py = y, outerLum = null, runMinLum = 255;
        for (let step = 1; step <= 8; step++) {
          px += dx; py += dy;
          if (px < 0 || py < 0 || px >= w || py >= h) break;
          const ni = py * w + px;
          if (keepComposite[ni] >= 128) break;
          const L = lumAt(ni);
          if (L < 62) {
            run.push(ni);
            if (L < runMinLum) runMinLum = L;
            continue;
          }
          outerLum = L;
          break;
        }
        if (outerLum == null || run.length === 0 || run.length > 6) continue;
        if (outerLum < 52 || outerLum - runMinLum < 20) continue;
        for (const ni of run) contourFringe[ni] = 255;
      }
    }
  }
}

const hole = dilateDisk(removedUnion, w, h, dilatePx);
let outlinePx = 0;

// Absorb any remaining dark/subject-colored contour strokes beyond the dilated hole
// when the background further out is cleaner, without eating continuous dark sky.
function absorbOutline(targetHole, sourceMask) {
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
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  const snapshot = Buffer.from(targetHole);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (snapshot[i] < 128) continue;
      // Only cast rays from the outer boundary of the hole
      let isBorder = false;
      if (x === 0 || x === w - 1 || y === 0 || y === h - 1) isBorder = true;
      else if (snapshot[i - 1] < 128 || snapshot[i + 1] < 128 || snapshot[i - w] < 128 || snapshot[i + w] < 128) isBorder = true;
      if (!isBorder) continue;

      for (const [dx, dy] of dirs) {
        const run = [];
        let px = x;
        let py = y;
        let outerLum = null;
        let runMinLum = 255;
        for (let step = 1; step <= 14; step++) {
          px += dx;
          py += dy;
          if (px < 0 || py < 0 || px >= w || py >= h) break;
          const ni = py * w + px;
          if (snapshot[ni] >= 128 || sourceMask[ni] >= 128) break;
          const L = lumAt(ni);
          if (L < 65 || distSq(i, ni) < 1800) {
            run.push(ni);
            if (L < runMinLum) runMinLum = L;
            continue;
          }
          outerLum = L;
          break;
        }
        if (outerLum == null || run.length === 0 || run.length > 10) continue;
        // Require the outer background to be meaningfully brighter than the dark contour
        if (runMinLum < 38 ? outerLum < 48 : (outerLum < 72 || outerLum - runMinLum < 16)) continue;
        for (const ni of run) {
          if (targetHole[ni] >= 128) continue;
          targetHole[ni] = 255;
          outlinePx++;
        }
      }
    }
  }
}
if (args['absorb-outline'] !== 'false') {
  absorbOutline(hole, removedUnion);
}

// Pull contact shadows under the silhouette into the hole so they are not left behind.
if (shadowPad > 0) {
  const padX = Math.max(4, Math.round(shadowPad * 0.25));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (removedUnion[i] < 128 || (y + 1 < h && removedUnion[i + w] >= 128)) continue;
      const y1 = Math.min(h - 1, y + shadowPad);
      for (let yy = y; yy <= y1; yy++) {
        for (let dx = -padX; dx <= padX; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < w) hole[yy * w + xx] = 255;
        }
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

async function runLamaWindow(srcPlate, maskBuf, x0, y0) {
  const imageTensor = new Float32Array(3 * S * S);
  const maskTensor = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const gx = Math.min(w - 1, x0 + x);
      const gy = Math.min(h - 1, y0 + y);
      const si = gy * w + gx;
      const i = y * S + x;
      imageTensor[i] = srcPlate[si * 3] / 255;
      imageTensor[S * S + i] = srcPlate[si * 3 + 1] / 255;
      imageTensor[2 * S * S + i] = srcPlate[si * 3 + 2] / 255;
      const inside = x0 + x < w && y0 + y < h;
      maskTensor[i] = inside && maskBuf[si] >= 128 ? 1 : 0;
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
  return data;
}

async function fillTiled(plate, maskBuf, writeMask = maskBuf) {
  const frozen = Buffer.from(plate);
  const accum = new Float32Array(w * h * 3);
  const weights = new Float32Array(w * h);
  const stride = 256;

  const xs = [];
  for (let x0 = 0; x0 < Math.max(1, w - S); x0 += stride) xs.push(x0);
  if (w > S && xs[xs.length - 1] !== w - S) xs.push(w - S);
  if (xs.length === 0) xs.push(0);

  const ys = [];
  for (let y0 = 0; y0 < Math.max(1, h - S); y0 += stride) ys.push(y0);
  if (h > S && ys[ys.length - 1] !== h - S) ys.push(h - S);
  if (ys.length === 0) ys.push(0);

  for (const y0 of ys) {
    for (const x0 of xs) {
      let hit = false;
      for (let y = y0; y < Math.min(h, y0 + S) && !hit; y += 2) {
        for (let x = x0; x < Math.min(w, x0 + S); x += 2) {
          if (maskBuf[y * w + x] >= 128) { hit = true; break; }
        }
      }
      if (!hit) continue;
      const data = await runLamaWindow(frozen, maskBuf, x0, y0);
      for (let y = 0; y < S; y++) {
        const gy = y0 + y;
        if (gy >= h) continue;
        const wy = Math.sin(Math.PI * (y + 0.5) / S);
        for (let x = 0; x < S; x++) {
          const gx = x0 + x;
          if (gx >= w) continue;
          const gi = gy * w + gx;
          if (writeMask[gi] < 128) continue;
          const wx = Math.sin(Math.PI * (x + 0.5) / S);
          const wt = Math.max(1e-3, wx * wx * wy * wy);
          const si = y * S + x;
          const d = gi * 3;
          accum[d] += Math.max(0, Math.min(255, data[si] * outputScale)) * wt;
          accum[d + 1] += Math.max(0, Math.min(255, data[S * S + si] * outputScale)) * wt;
          accum[d + 2] += Math.max(0, Math.min(255, data[2 * S * S + si] * outputScale)) * wt;
          weights[gi] += wt;
        }
      }
    }
  }

  for (let i = 0; i < w * h; i++) {
    if (weights[i] <= 0) continue;
    const inv = 1 / weights[i];
    const d = i * 3;
    plate[d] = Math.max(0, Math.min(255, Math.round(accum[d] * inv)));
    plate[d + 1] = Math.max(0, Math.min(255, Math.round(accum[d + 1] * inv)));
    plate[d + 2] = Math.max(0, Math.min(255, Math.round(accum[d + 2] * inv)));
  }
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
  if (cw > S * 1.15 || ch > S * 1.15) {
    await fillTiled(plate, localHole);
    return;
  }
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

function colorMatchSeed(seed, ref, maskHole) {
  const distOut = bfsDistance(maskHole, w, h, 44, false);
  const gw = 8;
  const gh = 8;
  const sumDr = new Float64Array(gw * gh);
  const sumDg = new Float64Array(gw * gh);
  const sumDb = new Float64Array(gw * gh);
  const cnt = new Float64Array(gw * gh);
  let globDr = 0, globDg = 0, globDb = 0, globN = 0;

  for (let y = 0; y < h; y++) {
    const gy = Math.min(gh - 1, Math.floor((y * gh) / h));
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const d = distOut[i];
      if (d < 4 || d > 44) continue;
      const o = i * 3;
      const dr = ref[o] - seed[o];
      const dg = ref[o + 1] - seed[o + 1];
      const db = ref[o + 2] - seed[o + 2];
      // Ignore outlier pixels where seed & ref disagree strongly
      if (dr * dr + dg * dg + db * db > 2500) continue;
      const gx = Math.min(gw - 1, Math.floor((x * gw) / w));
      const gi = gy * gw + gx;
      sumDr[gi] += dr;
      sumDg[gi] += dg;
      sumDb[gi] += db;
      cnt[gi]++;
      globDr += dr;
      globDg += dg;
      globDb += db;
      globN++;
    }
  }
  const gDr = globN > 0 ? globDr / globN : 0;
  const gDg = globN > 0 ? globDg / globN : 0;
  const gDb = globN > 0 ? globDb / globN : 0;
  const cellDr = new Float32Array(gw * gh);
  const cellDg = new Float32Array(gw * gh);
  const cellDb = new Float32Array(gw * gh);
  for (let i = 0; i < gw * gh; i++) {
    const clamp = (v) => Math.max(-28, Math.min(28, v));
    cellDr[i] = clamp(cnt[i] >= 12 ? sumDr[i] / cnt[i] : gDr);
    cellDg[i] = clamp(cnt[i] >= 12 ? sumDg[i] / cnt[i] : gDg);
    cellDb[i] = clamp(cnt[i] >= 12 ? sumDb[i] / cnt[i] : gDb);
  }
  const out = Buffer.from(seed);
  for (let y = 0; y < h; y++) {
    const fy = ((y + 0.5) * gh) / h - 0.5;
    const y0 = Math.max(0, Math.min(gh - 1, Math.floor(fy)));
    const y1 = Math.min(gh - 1, y0 + 1);
    const ty = Math.max(0, Math.min(1, fy - y0));
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (maskHole[i] < 128) continue;
      const fx = ((x + 0.5) * gw) / w - 0.5;
      const x0 = Math.max(0, Math.min(gw - 1, Math.floor(fx)));
      const x1 = Math.min(gw - 1, x0 + 1);
      const tx = Math.max(0, Math.min(1, fx - x0));
      const bilerp = (arr) => {
        const a = arr[y0 * gw + x0] * (1 - tx) + arr[y0 * gw + x1] * tx;
        const b = arr[y1 * gw + x0] * (1 - tx) + arr[y1 * gw + x1] * tx;
        return a * (1 - ty) + b * ty;
      };
      const o = i * 3;
      out[o] = Math.max(0, Math.min(255, Math.round(seed[o] + bilerp(cellDr))));
      out[o + 1] = Math.max(0, Math.min(255, Math.round(seed[o + 1] + bilerp(cellDg))));
      out[o + 2] = Math.max(0, Math.min(255, Math.round(seed[o + 2] + bilerp(cellDb))));
    }
  }
  return out;
}

const plate = Buffer.from(rgb);
if (args.seed) {
  const rawSeed = Buffer.from(loadRgb(args.seed));
  const matchedSeed = colorMatchSeed(rawSeed, rgb, hole);
  for (let i = 0; i < w * h; i++) {
    if (hole[i] < 128) continue;
    const o = i * 3;
    plate[o] = matchedSeed[o];
    plate[o + 1] = matchedSeed[o + 1];
    plate[o + 2] = matchedSeed[o + 2];
  }

  if (useSeamLama) {
    // Run LaMa only on a narrow seam ring centered on the outer boundary of `hole`
    // (already ~20px outside the subject, in clean background).
    const distIn = bfsDistance(hole, w, h, 14, true);
    const distOut = bfsDistance(hole, w, h, 10, false);
    const seamMask = Buffer.alloc(w * h);
    for (let i = 0; i < w * h; i++) {
      if ((distIn[i] >= 1 && distIn[i] <= 8) || (distOut[i] >= 1 && distOut[i] <= 4)) {
        seamMask[i] = 255;
      }
    }
    const seamResult = Buffer.from(plate);
    await fillTiled(seamResult, seamMask, seamMask);
    // Feather the seam result smoothly back into `plate`
    for (let i = 0; i < w * h; i++) {
      let alpha = 0;
      if (distIn[i] >= 1 && distIn[i] <= 8) {
        alpha = distIn[i] <= 5 ? 1 : 0.5 * (1 + Math.cos(Math.PI * (distIn[i] - 5) / 4));
      } else if (distOut[i] >= 1 && distOut[i] <= 4) {
        alpha = 0.5 * (1 + Math.cos(Math.PI * distOut[i] / 5));
      }
      if (alpha <= 0) continue;
      const o = i * 3;
      plate[o] = Math.round(plate[o] * (1 - alpha) + seamResult[o] * alpha);
      plate[o + 1] = Math.round(plate[o + 1] * (1 - alpha) + seamResult[o + 1] * alpha);
      plate[o + 2] = Math.round(plate[o + 2] * (1 - alpha) + seamResult[o + 2] * alpha);
    }
  }
} else if (useTiled) {
  await fillTiled(plate, hole);
} else {
  const groups = componentsOf(hole);
  for (const comp of groups) {
    const localHole = Buffer.alloc(w * h);
    for (const i of comp) localHole[i] = 255;
    await fillCrop(plate, localHole);
  }
}

const art = Buffer.from(rgb);
for (let i = 0; i < w * h; i++) {
  if (keepComposite[i] >= 128) continue;
  if (contourFringe[i] < 128 && removeOnlyMask[i] < 128) continue;
  const o = i * 3;
  art[o] = plate[o];
  art[o + 1] = plate[o + 1];
  art[o + 2] = plate[o + 2];
}

saveJpg(args['out-plate'], plate, w, h);
if (args['out-art'] && !noComposite) saveJpg(args['out-art'], art, w, h);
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
  dilatePx,
  subjectPx: subPx,
  holePx,
  outlinePx,
  plate: path.resolve(args['out-plate']),
  art: args['out-art'] && !noComposite ? path.resolve(args['out-art']) : null,
}));
