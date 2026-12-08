#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';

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

const args = parseArgs(process.argv);
if (!args.image || !args.spec || !args.out) {
  console.error('Usage: build_diorama_data.mjs --image <path> [--bg-image <path>] --spec <spec.json> --out <payload.json> [--preview-dir <dir>]');
  process.exit(1);
}

const spec = JSON.parse(fs.readFileSync(args.spec, 'utf8'));

// 1. Determine grid dimensions (W, H)
function probeDimensions(imagePath) {
  const out = execFileSync('ffprobe', [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height',
    '-of', 'csv=p=0:s=x',
    imagePath,
  ], { encoding: 'utf8' }).trim();
  const [wStr, hStr] = out.split('x');
  const w = parseInt(wStr, 10);
  const h = parseInt(hStr, 10);
  if (!w || !h) throw new Error(`Unable to probe dimensions for ${imagePath}: "${out}"`);
  return { w, h };
}

let W = spec.grid?.width;
let H = spec.grid?.height;
if (!W || !H) {
  const src = probeDimensions(args.image);
  const targetPixels = spec.grid?.targetPixels ?? 153600;
  const aspect = src.w / src.h;
  const rawW = Math.sqrt(targetPixels * aspect);
  const rawH = rawW / aspect;
  W = Math.max(64, Math.round(rawW / 8) * 8);
  H = Math.max(64, Math.round(rawH / 8) * 8);
}

// 2. Decode input image at W x H using crisp neighbor sampling
const rawRgb = execFileSync('ffmpeg', [
  '-v', 'error',
  '-i', args.image,
  '-vf', `scale=${W}:${H}:flags=neighbor`,
  '-f', 'rawvideo',
  '-pix_fmt', 'rgb24',
  'pipe:1',
], { maxBuffer: 20 * 1024 * 1024 });

if (rawRgb.length !== W * H * 3) {
  throw new Error(`Expected ${W * H * 3} RGB bytes, got ${rawRgb.length}`);
}

const allPixels = new Array(W * H);
for (let i = 0; i < W * H; i++) {
  allPixels[i] = [rawRgb[i * 3], rawRgb[i * 3 + 1], rawRgb[i * 3 + 2]];
}

// Helpers for normalized coordinates & color filters
function lum(rgb) {
  return 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
}

function matchesColorFilter(rgb, f, x, y) {
  if (!f) return true;
  if (f.rect && x !== undefined && y !== undefined && !inNormRect(x, y, f.rect)) return false;
  if (f.polygon && x !== undefined && y !== undefined) {
    if (!f._pxPoly) f._pxPoly = expandPolygon(f.polygon);
    if (!pointInPoly(x + 0.5, y + 0.5, f._pxPoly)) return false;
  }
  const [r, g, b] = rgb;
  const l = lum(rgb);
  let ok = true;
  if (f.minR !== undefined && r < f.minR) ok = false;
  if (f.maxR !== undefined && r > f.maxR) ok = false;
  if (f.minG !== undefined && g < f.minG) ok = false;
  if (f.maxG !== undefined && g > f.maxG) ok = false;
  if (f.minB !== undefined && b < f.minB) ok = false;
  if (f.maxB !== undefined && b > f.maxB) ok = false;
  if (f.minLum !== undefined && l < f.minLum) ok = false;
  if (f.maxLum !== undefined && l > f.maxLum) ok = false;
  if (f.minRedMinusBlue !== undefined && (r - b) < f.minRedMinusBlue) ok = false;
  if (f.maxRedMinusBlue !== undefined && (r - b) > f.maxRedMinusBlue) ok = false;
  if (f.minBlueMinusRed !== undefined && (b - r) < f.minBlueMinusRed) ok = false;
  if (f.maxBlueMinusRed !== undefined && (b - r) > f.maxBlueMinusRed) ok = false;
  if (f.minBlueMinusGreen !== undefined && (b - g) < f.minBlueMinusGreen) ok = false;
  if (f.maxBlueMinusGreen !== undefined && (b - g) > f.maxBlueMinusGreen) ok = false;
  if (f.minRedMinusGreen !== undefined && (r - g) < f.minRedMinusGreen) ok = false;
  if (f.maxRedMinusGreen !== undefined && (r - g) > f.maxRedMinusGreen) ok = false;
  if (f.minGreenMinusRed !== undefined && (g - r) < f.minGreenMinusRed) ok = false;
  if (f.maxGreenMinusRed !== undefined && (g - r) > f.maxGreenMinusRed) ok = false;
  if (f.maxDistToSeed !== undefined) {
    const seeds = seedColors(f);
    if (seeds.length === 0) ok = false;
    else {
      let best = Infinity;
      for (const s of seeds) {
        const d = colorDistSq(rgb, s);
        if (d < best) best = d;
      }
      if (best > f.maxDistToSeed) ok = false;
    }
  }
  return f.invert ? !ok : ok;
}

function seedColors(f) {
  if (f._seeds) return f._seeds;
  const seeds = [];
  if (Array.isArray(f.seeds)) {
    for (const s of f.seeds) {
      if (Array.isArray(s) && s.length >= 3) seeds.push(s);
    }
  }
  if (Array.isArray(f.seedPoints)) {
    for (const pt of f.seedPoints) {
      const sx = Math.max(0, Math.min(W - 1, Math.round(pt[0] * W - 0.5)));
      const sy = Math.max(0, Math.min(H - 1, Math.round(pt[1] * H - 0.5)));
      seeds.push(allPixels[sy * W + sx]);
    }
  }
  f._seeds = seeds;
  return seeds;
}

function matchesAnyColorFilter(rgb, filterOrList, x, y) {
  if (!filterOrList) return true;
  if (Array.isArray(filterOrList)) {
    return filterOrList.some((f) => matchesColorFilter(rgb, f, x, y));
  }
  return matchesColorFilter(rgb, filterOrList, x, y);
}

function inNormRect(x, y, rect) {
  const [u0, v0, u1, v1] = rect;
  const u = (x + 0.5) / W;
  const v = (y + 0.5) / H;
  return u >= u0 && u < u1 && v >= v0 && v < v1;
}

// 3. Apply optional localized color boosts (e.g. preserving small saturated gems)
if (Array.isArray(spec.palette?.colorBoosts)) {
  for (const boost of spec.palette.colorBoosts) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (boost.rect && !inNormRect(x, y, boost.rect)) continue;
        const p = allPixels[y * W + x];
        if (!matchesAnyColorFilter(p, boost.colorFilter, x, y)) continue;
        if (boost.addRgb) {
          p[0] += boost.addRgb[0];
          p[1] += boost.addRgb[1];
          p[2] += boost.addRgb[2];
        }
        if (boost.minRgb) {
          p[0] = Math.max(p[0], boost.minRgb[0]);
          p[1] = Math.max(p[1], boost.minRgb[1]);
          p[2] = Math.max(p[2], boost.minRgb[2]);
        }
        if (boost.maxRgb) {
          p[0] = Math.min(p[0], boost.maxRgb[0]);
          p[1] = Math.min(p[1], boost.maxRgb[1]);
          p[2] = Math.min(p[2], boost.maxRgb[2]);
        }
        p[0] = Math.max(0, Math.min(255, Math.round(p[0])));
        p[1] = Math.max(0, Math.min(255, Math.round(p[1])));
        p[2] = Math.max(0, Math.min(255, Math.round(p[2])));
      }
    }
  }
}

// 4. Median-cut palette quantization with pinned accent colors
function hexToRgb(hex) {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

function medianCut(pixels, targetCount) {
  if (targetCount <= 0) return [];
  const boxes = [pixels];
  while (boxes.length < targetCount) {
    let bestIdx = -1;
    let bestScore = -1;
    let bestAxis = 0;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.length < 2) continue;
      let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0;
      for (const p of box) {
        if (p[0] < minR) minR = p[0];
        if (p[0] > maxR) maxR = p[0];
        if (p[1] < minG) minG = p[1];
        if (p[1] > maxG) maxG = p[1];
        if (p[2] < minB) minB = p[2];
        if (p[2] > maxB) maxB = p[2];
      }
      const rSpan = (maxR - minR) * 1.1;
      const gSpan = (maxG - minG) * 1.25;
      const bSpan = (maxB - minB) * 0.9;
      const span = Math.max(rSpan, gSpan, bSpan);
      const axis = rSpan >= gSpan && rSpan >= bSpan ? 0 : (gSpan >= bSpan ? 1 : 2);
      const score = span * Math.log2(box.length + 1);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
        bestAxis = axis;
      }
    }
    if (bestIdx < 0) break;
    const chosen = boxes.splice(bestIdx, 1)[0];
    chosen.sort((a, b) => a[bestAxis] - b[bestAxis]);
    const mid = Math.floor(chosen.length / 2);
    boxes.push(chosen.slice(0, mid), chosen.slice(mid));
  }
  return boxes.map((box) => {
    let sr = 0, sg = 0, sb = 0;
    for (const p of box) {
      sr += p[0]; sg += p[1]; sb += p[2];
    }
    const n = box.length;
    return [Math.round(sr / n), Math.round(sg / n), Math.round(sb / n)];
  });
}

const specDir = path.dirname(path.resolve(args.spec));

function decodeImageRgb(imgPath, targetW, targetH) {
  const resolved = path.isAbsolute(imgPath) ? imgPath : path.resolve(specDir, imgPath);
  const raw = execFileSync('ffmpeg', [
    '-v', 'error',
    '-i', resolved,
    '-vf', `scale=${targetW}:${targetH}:flags=neighbor`,
    '-f', 'rawvideo',
    '-pix_fmt', 'rgb24',
    'pipe:1',
  ], { maxBuffer: 20 * 1024 * 1024 });
  if (raw.length !== targetW * targetH * 3) {
    throw new Error(`Expected ${targetW * targetH * 3} RGB bytes for ${resolved}, got ${raw.length}`);
  }
  return raw;
}

// 255 is reserved as the empty-index sentinel in fill grids, so a palette cannot use it.
const totalPalette = Math.max(8, Math.min(255, spec.palette?.count ?? 255));
const pinnedAccents = (spec.palette?.pinnedAccents ?? []).map(hexToRgb);
const mainCount = Math.max(8, totalPalette - pinnedAccents.length);
const paletteSamples = allPixels.map((p) => [...p]);
for (const l of (spec.layers ?? [])) {
  if (!l?.plateImage) continue;
  const raw = decodeImageRgb(l.plateImage, W, H);
  for (let i = 0; i < W * H; i += 8) {
    paletteSamples.push([raw[i * 3], raw[i * 3 + 1], raw[i * 3 + 2]]);
  }
}
const mainColors = medianCut(paletteSamples, mainCount);
const palette = [...pinnedAccents, ...mainColors];

function colorDistSq(a, b) {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return dr * dr * 0.30 + dg * dg * 0.59 + db * db * 0.11;
}

function quantizeRgbBuffer(rawBuf) {
  const out = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const p = [rawBuf[i * 3], rawBuf[i * 3 + 1], rawBuf[i * 3 + 2]];
    let best = 0;
    let bestD = Infinity;
    for (let c = 0; c < palette.length; c++) {
      const d = colorDistSq(p, palette[c]);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    out[i] = best;
  }
  return out;
}

const idxGrid = new Uint8Array(W * H);
for (let i = 0; i < W * H; i++) {
  const p = allPixels[i];
  let best = 0;
  let bestD = Infinity;
  for (let c = 0; c < palette.length; c++) {
    const d = colorDistSq(p, palette[c]);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  idxGrid[i] = best;
}

const bgAntialias = spec.bgFill?.antialias !== false;
let artAaIdxGrid = null;
let artAaRgb = null;
if (bgAntialias) {
  const artAaRaw = execFileSync('ffmpeg', [
    '-v', 'error',
    '-i', args.image,
    '-vf', `scale=${W}:${H}:flags=area`,
    '-f', 'rawvideo',
    '-pix_fmt', 'rgb24',
    'pipe:1',
  ], { maxBuffer: 20 * 1024 * 1024 });
  if (artAaRaw.length === W * H * 3) {
    artAaRgb = new Array(W * H);
    for (let i = 0; i < W * H; i++) {
      artAaRgb[i] = [artAaRaw[i * 3], artAaRaw[i * 3 + 1], artAaRaw[i * 3 + 2]];
    }
    artAaIdxGrid = quantizeRgbBuffer(artAaRaw);
  }
}
let genBgIdxGrid = null;
let genBgRgb = null;
if (args['bg-image']) {
  const bgScaleFlags = bgAntialias ? 'area' : 'neighbor';
  const bgRawRgb = execFileSync('ffmpeg', [
    '-v', 'error',
    '-i', args['bg-image'],
    '-vf', `scale=${W}:${H}:flags=${bgScaleFlags}`,
    '-f', 'rawvideo',
    '-pix_fmt', 'rgb24',
    'pipe:1',
  ], { maxBuffer: 20 * 1024 * 1024 });
  if (bgRawRgb.length !== W * H * 3) {
    throw new Error(`Expected ${W * H * 3} RGB bytes for --bg-image, got ${bgRawRgb.length}`);
  }
  genBgRgb = new Array(W * H);
  for (let i = 0; i < W * H; i++) {
    genBgRgb[i] = [bgRawRgb[i * 3], bgRawRgb[i * 3 + 1], bgRawRgb[i * 3 + 2]];
  }
  genBgIdxGrid = quantizeRgbBuffer(bgRawRgb);
}

// 5. Declarative Multi-Layer Segmentation
const layers = spec.layers ?? [
  { id: 'background', isHero: false, z: -2.0, depth: 0.5 },
  { id: 'subject', isHero: true, z: 0.1, depth: 0.28, rect: [0.15, 0.1, 0.85, 1.0] },
];
if (layers.length > 4) {
  throw new Error(`Scene spec has ${layers.length} layers; maximum allowed is 4 (far background, 1–2 midground, hero/foreground).`);
}

function decodeMaskGray(imgPath, targetW, targetH) {
  const resolved = path.isAbsolute(imgPath) ? imgPath : path.resolve(specDir, imgPath);
  const raw = execFileSync('ffmpeg', [
    '-v', 'error',
    '-i', resolved,
    '-vf', `scale=${targetW}:${targetH}:flags=bilinear`,
    '-f', 'rawvideo',
    '-pix_fmt', 'gray',
    'pipe:1',
  ], { maxBuffer: 20 * 1024 * 1024 });
  if (raw.length !== targetW * targetH) {
    throw new Error(`Expected ${targetW * targetH} gray bytes for ${resolved}, got ${raw.length}`);
  }
  return raw;
}

function expandPolygon(poly) {
  return poly.map(([u, v]) => [
    u <= 0.005 ? -1 : (u >= 0.995 ? W + 1 : u * W),
    v <= 0.005 ? -1 : (v >= 0.995 ? H + 1 : v * H),
  ]);
}

function layerExcludes(layer, rgb, x, y) {
  if (!layer.excludeZones) return false;
  for (const ez of layer.excludeZones) {
    if (ez._maskData && ez._maskData[y * W + x] < (ez.maskThreshold ?? 128)) continue;
    if (ez.rect && !inNormRect(x, y, ez.rect)) continue;
    if (ez.polygon) {
      if (!ez._pxPoly) ez._pxPoly = expandPolygon(ez.polygon);
      if (!pointInPoly(x + 0.5, y + 0.5, ez._pxPoly)) continue;
    }
    if (!ez.colorFilter || matchesAnyColorFilter(rgb, ez.colorFilter, x, y)) return true;
  }
  return false;
}

function hasLayerGeom(layer) {
  return !!(layer.pxPoly || layer.pxPolys || layer.rect || layer.pxStrip || layer.maskData);
}

function layerGeomMatch(layer, x, y) {
  if (layer.maskData && layer.maskData[y * W + x] < layer.maskThreshold) return false;
  if (layer.pxPolys) return layer.pxPolys.some((p) => pointInPoly(x + 0.5, y + 0.5, p));
  if (layer.pxPoly) return pointInPoly(x + 0.5, y + 0.5, layer.pxPoly);
  if (layer.rect) return inNormRect(x, y, layer.rect);
  if (layer.pxStrip) {
    const s = layer.pxStrip;
    return distToSegment(x + 0.5, y + 0.5, s.ax, s.ay, s.bx, s.by) <= s.halfW;
  }
  return !!layer.maskData;
}

function pointInPoly(x, y, pxPoly) {
  let inside = false;
  for (let i = 0, j = pxPoly.length - 1; i < pxPoly.length; j = i++) {
    const xi = pxPoly[i][0], yi = pxPoly[i][1];
    const xj = pxPoly[j][0], yj = pxPoly[j][1];
    const intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi + 1e-9) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const wx = px - ax, wy = py - ay;
  const c1 = vx * wx + vy * wy;
  if (c1 <= 0) return Math.hypot(px - ax, py - ay);
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return Math.hypot(px - bx, py - by);
  const t = c1 / c2;
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

const compiledLayers = layers.map((l, idx) => ({
  ...l,
  index: idx,
  maskData: l.maskImage ? decodeMaskGray(l.maskImage, W, H) : null,
  maskThreshold: l.maskThreshold ?? 128,
  excludeZones: Array.isArray(l.excludeZones)
    ? l.excludeZones.map((ez) => (
      ez?.maskImage ? { ...ez, _maskData: decodeMaskGray(ez.maskImage, W, H) } : ez
    ))
    : l.excludeZones,
  pxPoly: l.polygon ? expandPolygon(l.polygon) : null,
  pxPolys: Array.isArray(l.polygons) ? l.polygons.map(expandPolygon) : null,
  pxStrip: l.strip ? {
    ax: l.strip.p0[0] * W,
    ay: l.strip.p0[1] * H,
    bx: l.strip.p1[0] * W,
    by: l.strip.p1[1] * H,
    halfW: l.strip.halfWidthPx ?? (l.strip.halfWidthNorm ? l.strip.halfWidthNorm * W : 2.3),
  } : null,
}));

const layerGrid = new Uint8Array(W * H);

for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = y * W + x;
    const rgb = allPixels[i];
    let assigned = 0;

    for (let li = 0; li < compiledLayers.length; li++) {
      const layer = compiledLayers[li];
      if (layer.requireHero && !compiledLayers[assigned]?.isHero) continue;

      if (hasLayerGeom(layer) && !layerGeomMatch(layer, x, y)) continue;

      if (layer.colorFilter && !matchesAnyColorFilter(rgb, layer.colorFilter, x, y)) continue;

      if (layerExcludes(layer, rgb, x, y)) continue;

      assigned = li;
    }

    layerGrid[i] = assigned;
  }
}

const plateRemovedFlag = compiledLayers.map((l) => (
  l.plateRemoved !== undefined ? !!l.plateRemoved : (!!l.isHero || l.cutout === true)
));
const touchedRemovedMask = new Uint8Array(W * H);
for (let i = 0; i < W * H; i++) {
  if (plateRemovedFlag[layerGrid[i]]) {
    touchedRemovedMask[i] = 1;
    continue;
  }
  for (const l of compiledLayers) {
    if (!plateRemovedFlag[l.index]) continue;
    if (l.maskData && l.maskData[i] >= 48) {
      touchedRemovedMask[i] = 1;
      break;
    }
  }
}

// 5a. Foreground cutout. With a background plate, hero membership inside each
// hero layer's geometry comes from the art-vs-plate distance. Polygons stay
// loose containers; color filters only choose which hero layer wins.
const isHeroFlag = compiledLayers.map((l) => !!l.isHero);
const usesCutout = compiledLayers.map((l) => l.cutout === true || (!!l.isHero && l.cutout !== false));
const defaultHeroLayer = compiledLayers.findIndex((l) => l.isHero);
const bgCandidateLayers = compiledLayers.filter((l) => !l.isHero);
const cutoutCfg = spec.cutout ?? {};
const cutoutEnabled = !!genBgRgb && cutoutCfg.enabled !== false;
const fgDistSq = cutoutCfg.fgDistSq ?? 280;
const bgDistSq = cutoutCfg.bgDistSq ?? 90;
const growPx = cutoutCfg.growPx ?? 3;
const closePx = cutoutCfg.closePx ?? 1;
const matteDist = new Float32Array(W * H);
const matteClass = new Uint8Array(W * H); // 0 confident bg, 1 uncertain, 2 confident fg
const cutoutStats = { promoted: 0, demoted: 0, snapped: 0, closed: 0 };

function pickBgLayer(x, y) {
  const rgb = allPixels[y * W + x];
  let bgLayer = compiledLayers.findIndex((_, idx) => !usesCutout[idx]);
  if (bgLayer < 0) bgLayer = 0;
  for (const bl of bgCandidateLayers) {
    if (usesCutout[bl.index]) continue;
    if (hasLayerGeom(bl) && !layerGeomMatch(bl, x, y)) continue;
    if (bl.colorFilter && !matchesAnyColorFilter(rgb, bl.colorFilter, x, y)) continue;
    if (layerExcludes(bl, rgb, x, y)) continue;
    bgLayer = bl.index;
  }
  return bgLayer;
}

function dilateMask(src, radius) {
  if (radius <= 0) return src;
  const dst = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!src[y * W + x]) continue;
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(H - 1, y + radius);
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(W - 1, x + radius);
      for (let ny = y0; ny <= y1; ny++) {
        const row = ny * W;
        for (let nx = x0; nx <= x1; nx++) dst[row + nx] = 1;
      }
    }
  }
  return dst;
}

function majorityHeroLayer(x, y, grid) {
  const votes = new Map();
  let best = -1;
  let bestN = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
      const nl = grid[ny * W + nx];
      if (!usesCutout[nl]) continue;
      const n = (votes.get(nl) || 0) + 1;
      votes.set(nl, n);
      if (n > bestN) {
        bestN = n;
        best = nl;
      }
    }
  }
  return { layer: best, count: bestN };
}

function pickHeroLayer(x, y, rgb) {
  let geomFallback = -1;
  let dilatedColor = -1;
  for (let li = compiledLayers.length - 1; li >= 0; li--) {
    const layer = compiledLayers[li];
    if (!usesCutout[li]) continue;
    const undilated = heroGeom[li][y * W + x] === 1;
    const dilated = heroDilated[li][y * W + x] === 1;
    if (!undilated && !dilated) continue;
    if (layer.requireHero && !undilated) continue;
    const colorOk = (!layer.colorFilter || matchesAnyColorFilter(rgb, layer.colorFilter, x, y))
      && !layerExcludes(layer, rgb, x, y);
    if (undilated && colorOk) return li;
    if (undilated && geomFallback < 0 && !layerExcludes(layer, rgb, x, y)) geomFallback = li;
    if (dilated && colorOk && dilatedColor < 0) dilatedColor = li;
  }
  if (geomFallback >= 0) return geomFallback;
  if (dilatedColor >= 0) return dilatedColor;
  const near = majorityHeroLayer(x, y, layerGrid);
  return near.layer;
}

let heroGeom = [];
let heroDilated = [];

if (cutoutEnabled && usesCutout.some(Boolean)) {
  heroGeom = compiledLayers.map((layer) => {
    const mask = new Uint8Array(W * H);
    if (!usesCutout[layer.index]) return mask;
    if (!hasLayerGeom(layer)) return mask;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!layerGeomMatch(layer, x, y)) continue;
        if (layerExcludes(layer, allPixels[y * W + x], x, y)) continue;
        mask[y * W + x] = 1;
      }
    }
    return mask;
  });
  heroDilated = heroGeom.map((mask, li) => (
    usesCutout[li] ? dilateMask(mask, growPx) : mask
  ));

  const inRegion = new Uint8Array(W * H);
  for (const mask of heroDilated) {
    for (let i = 0; i < W * H; i++) if (mask[i]) inRegion[i] = 1;
  }

  for (let i = 0; i < W * H; i++) {
    const d = colorDistSq(allPixels[i], genBgRgb[i]);
    matteDist[i] = d;
    if (!inRegion[i]) continue;
    matteClass[i] = d >= fgDistSq ? 2 : (d <= bgDistSq ? 0 : 1);
  }

  // Grow only through confident-foreground pixels that touch the subject.
  // A loose box must not pull nearby railing or sky chips onto the hero depth,
  // or they float in front of the real background when the camera tilts.
  const seedOwner = new Int16Array(W * H);
  seedOwner.fill(-1);
  const growQueue = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const cur = layerGrid[i];
      if (!usesCutout[cur] || matteClass[i] === 0) continue;
      if (!heroGeom[cur][i] && !heroDilated[cur][i]) continue;
      seedOwner[i] = cur;
      growQueue.push(x, y);
    }
  }
  for (let q = 0; q < growQueue.length; q += 2) {
    const x = growQueue[q];
    const y = growQueue[q + 1];
    const owner = seedOwner[y * W + x];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const ni = ny * W + nx;
      if (seedOwner[ni] !== -1 || matteClass[ni] !== 2) continue;
      if (!heroDilated[owner][ni]) continue;
      if (layerExcludes(compiledLayers[owner], allPixels[ni], nx, ny)) continue;
      const cur = layerGrid[ni];
      if (isHeroFlag[cur] && !usesCutout[cur]) continue;
      seedOwner[ni] = owner;
      growQueue.push(nx, ny);
    }
  }
  for (let i = 0; i < W * H; i++) {
    const owner = seedOwner[i];
    if (owner < 0 || layerGrid[i] === owner) continue;
    if (!usesCutout[layerGrid[i]]) cutoutStats.promoted++;
    layerGrid[i] = owner;
  }

  // Peel confident-background hero pixels that touch the outside without
  // crossing confident foreground. Uncertain rim pixels are left for the snap
  // pass so thin ears, whiskers, and rim light are not eaten.
  const peel = new Uint8Array(W * H);
  const peelQueue = [];
  function tryPeel(x, y) {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    const i = y * W + x;
    if (peel[i] || !inRegion[i] || matteClass[i] !== 0) return;
    const cur = layerGrid[i];
    if (!usesCutout[cur]) return;
    peel[i] = 1;
    peelQueue.push(x, y);
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const cur = layerGrid[i];
      if (!usesCutout[cur]) continue;
      if (!inRegion[i] || matteClass[i] !== 0) continue;
      let edge = false;
      if (x > 0 && !usesCutout[layerGrid[i - 1]]) edge = true;
      else if (x + 1 < W && !usesCutout[layerGrid[i + 1]]) edge = true;
      else if (y > 0 && !usesCutout[layerGrid[i - W]]) edge = true;
      else if (y + 1 < H && !usesCutout[layerGrid[i + W]]) edge = true;
      if (edge) tryPeel(x, y);
    }
  }
  for (let q = 0; q < peelQueue.length; q += 2) {
    const x = peelQueue[q];
    const y = peelQueue[q + 1];
    tryPeel(x - 1, y);
    tryPeel(x + 1, y);
    tryPeel(x, y - 1);
    tryPeel(x, y + 1);
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!peel[i]) continue;
      layerGrid[i] = pickBgLayer(x, y);
      matteClass[i] = 0;
      cutoutStats.demoted++;
    }
  }

  const snapped = new Uint8Array(layerGrid);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!inRegion[i] || matteClass[i] !== 1) continue;
      const cur = layerGrid[i];
      if (isHeroFlag[cur] && !usesCutout[cur]) continue;
      let heroCount = 0;
      let bgCount = 0;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      const votes = new Map();
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
          const ni = ny * W + nx;
          if (matteClass[ni] === 1 && inRegion[ni]) continue;
          const nl = layerGrid[ni];
          if (usesCutout[nl]) {
            heroCount++;
            votes.set(nl, (votes.get(nl) || 0) + 1);
            const p = allPixels[ni];
            sr += p[0]; sg += p[1]; sb += p[2];
          } else if (!isHeroFlag[nl]) {
            bgCount++;
          }
        }
      }
      const rgb = allPixels[i];
      const plateD = colorDistSq(rgb, genBgRgb[i]);
      if (heroCount >= 5 && heroCount >= bgCount) {
        const mean = [sr / heroCount, sg / heroCount, sb / heroCount];
        if (colorDistSq(rgb, mean) <= plateD) {
          let best = -1;
          let bestN = 0;
          for (const [nl, n] of votes) {
            if (n > bestN) { bestN = n; best = nl; }
          }
          if (best >= 0 && best !== cur) {
            snapped[i] = best;
            cutoutStats.snapped++;
          }
        }
      } else if (bgCount >= 6 && bgCount > heroCount && usesCutout[cur]) {
        const closerToPlate = heroCount === 0 || plateD <= colorDistSq(rgb, [sr / heroCount, sg / heroCount, sb / heroCount]);
        if (closerToPlate) {
          snapped[i] = pickBgLayer(x, y);
          cutoutStats.snapped++;
        }
      }
    }
  }
  layerGrid.set(snapped);

  for (let pass = 0; pass < closePx; pass++) {
    const closed = new Uint8Array(layerGrid);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (!inRegion[i] || matteClass[i] === 0) continue;
        if (usesCutout[layerGrid[i]]) continue;
        const near = majorityHeroLayer(x, y, layerGrid);
        if (near.count >= 6 && near.layer >= 0) {
          closed[i] = near.layer;
          cutoutStats.closed++;
        }
      }
    }
    layerGrid.set(closed);
  }

  const speckPx = cutoutCfg.speckPx ?? Math.max(8, Math.round(10 * W / 240));
  if (speckPx > 1) {
    const seen = new Uint8Array(W * H);
    for (let sy = 0; sy < H; sy++) {
      for (let sx = 0; sx < W; sx++) {
        const start = sy * W + sx;
        if (seen[start] || !usesCutout[layerGrid[start]]) continue;
        const owner = layerGrid[start];
        const minCutoutSpeck = compiledLayers[owner].minComponentPx !== undefined
          ? Math.max(1, compiledLayers[owner].minComponentPx)
          : speckPx;
        if (minCutoutSpeck <= 1) continue;
        const queue = [[sx, sy]];
        seen[start] = 1;
        const comp = [];
        let qh = 0;
        while (qh < queue.length) {
          const [cx, cy] = queue[qh++];
          comp.push(cy * W + cx);
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            const np = ny * W + nx;
            if (!seen[np] && layerGrid[np] === owner) {
              seen[np] = 1;
              queue.push([nx, ny]);
            }
          }
        }
        if (comp.length >= minCutoutSpeck) continue;
        for (const idx of comp) {
          const x = idx % W;
          const y = (idx - x) / W;
          layerGrid[idx] = pickBgLayer(x, y);
          cutoutStats.demoted++;
        }
      }
    }
  }
} else if (defaultHeroLayer >= 0) {
  const smoothed = new Uint8Array(layerGrid);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const near = majorityHeroLayer(x, y, layerGrid);
      const curCutout = usesCutout[layerGrid[i]];
      if (!curCutout && near.count >= 7) {
        smoothed[i] = near.layer;
      } else if (curCutout && near.count <= 1) {
        smoothed[i] = pickBgLayer(x, y);
      }
    }
  }
  layerGrid.set(smoothed);
}

// Drop 1px peninsulas. A voxel that barely touches its layer floats off the
// surface when the camera tilts. A 1px-wide bar still has two neighbors, so
// railings and whiskers stay.
function prunePeninsulas(passes) {
  for (let pass = 0; pass < passes; pass++) {
    const next = new Uint8Array(layerGrid);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const cur = layerGrid[i];
        if (compiledLayers[cur].minComponentPx === 0) continue;
        let same = 0;
        const votes = new Map();
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const nl = layerGrid[ny * W + nx];
          if (nl === cur) same++;
          else votes.set(nl, (votes.get(nl) || 0) + 1);
        }
        if (same >= 2) continue;
        let best = cur;
        let bestN = 0;
        for (const [nl, n] of votes) {
          if (n > bestN) { bestN = n; best = nl; }
        }
        if (bestN >= 3) next[i] = best;
      }
    }
    layerGrid.set(next);
  }
}

prunePeninsulas(2);

// 5b. Global 4-connected small-component cleanup across ALL layers
const defaultMinComponentPx = Math.max(16, Math.round(6 * (W * H) / (240 * 160)));
for (let cPass = 0; cPass < 2; cPass++) {
  for (const layer of compiledLayers) {
    const minPx = layer.minComponentPx !== undefined ? layer.minComponentPx : defaultMinComponentPx;
    if (!minPx || minPx <= 1) continue;
    const visited = new Uint8Array(W * H);
    for (let sy = 0; sy < H; sy++) {
      for (let sx = 0; sx < W; sx++) {
        const start = sy * W + sx;
        if (visited[start] || layerGrid[start] !== layer.index) continue;
        const queue = [start];
        visited[start] = 1;
        let qHead = 0;
        while (qHead < queue.length) {
          const cur = queue[qHead++];
          const cx = cur % W;
          const cy = (cur - cx) / W;
          if (cx > 0 && !visited[cur - 1] && layerGrid[cur - 1] === layer.index) {
            visited[cur - 1] = 1; queue.push(cur - 1);
          }
          if (cx + 1 < W && !visited[cur + 1] && layerGrid[cur + 1] === layer.index) {
            visited[cur + 1] = 1; queue.push(cur + 1);
          }
          if (cy > 0 && !visited[cur - W] && layerGrid[cur - W] === layer.index) {
            visited[cur - W] = 1; queue.push(cur - W);
          }
          if (cy + 1 < H && !visited[cur + W] && layerGrid[cur + W] === layer.index) {
            visited[cur + W] = 1; queue.push(cur + W);
          }
        }
        if (queue.length < minPx) {
          const sameCounts = new Map();
          const deeperCounts = new Map();
          const anyCounts = new Map();
          const wantHero = isHeroFlag[layer.index];
          for (const cur of queue) {
            const cx = cur % W;
            const cy = (cur - cx) / W;
            for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
              const nx = cx + dx;
              const ny = cy + dy;
              if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
              const nl = layerGrid[ny * W + nx];
              if (nl === layer.index) continue;
              anyCounts.set(nl, (anyCounts.get(nl) || 0) + 1);
              if (isHeroFlag[nl] === wantHero) sameCounts.set(nl, (sameCounts.get(nl) || 0) + 1);
              else if (nl < layer.index) deeperCounts.set(nl, (deeperCounts.get(nl) || 0) + 1);
            }
          }
          const nbrCounts = sameCounts.size > 0
            ? sameCounts
            : (deeperCounts.size > 0 ? deeperCounts : anyCounts);
          let fallbackLayer = 0;
          let bestCount = -1;
          for (const [nl, cnt] of nbrCounts.entries()) {
            if (cnt > bestCount) {
              bestCount = cnt;
              fallbackLayer = nl;
            }
          }
          for (const cur of queue) {
            layerGrid[cur] = fallbackLayer;
          }
        }
      }
    }
  }
}

prunePeninsulas(1);

// 6. Synthesize Occluded Behind-Hero Fill (bgFillGrid + bgFillLayerGrid)
const layerIndexById = Object.fromEntries(compiledLayers.map((l, idx) => [l.id, idx]));

function nearestPaletteIdx(rgb) {
  let best = 0;
  let bestD = Infinity;
  for (let c = 0; c < palette.length; c++) {
    const d = colorDistSq(rgb, palette[c]);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

const usePlateFill = !!genBgRgb && spec.bgFill?.usePlate !== false;
const plateFillRgb = new Array(W * H);
const plateFillIdx = new Uint8Array(W * H);
const plateFillForcedLayer = new Int16Array(W * H);
plateFillIdx.fill(255);
plateFillForcedLayer.fill(-1);

if (usePlateFill) {
  for (let i = 0; i < W * H; i++) {
    plateFillRgb[i] = genBgRgb[i];
    plateFillIdx[i] = genBgIdxGrid[i];
  }
}

if (Array.isArray(spec.bgFill?.patches)) {
  for (const patch of spec.bgFill.patches) {
    if (!patch?.image) continue;
    const imgPath = path.isAbsolute(patch.image) ? patch.image : path.resolve(specDir, patch.image);
    const pxPoly = patch.polygon ? expandPolygon(patch.polygon) : null;
    const forcedLi = patch.layerId && layerIndexById[patch.layerId] !== undefined
      ? layerIndexById[patch.layerId]
      : -1;
    const onlyOccluded = patch.onlyOccluded !== false;

    if (patch.cropToRect === true && patch.rect) {
      const [u0, v0, u1, v1] = patch.rect;
      const rx0 = Math.max(0, Math.floor(u0 * W));
      const ry0 = Math.max(0, Math.floor(v0 * H));
      const rx1 = Math.min(W, Math.ceil(u1 * W));
      const ry1 = Math.min(H, Math.ceil(v1 * H));
      const rw = Math.max(1, rx1 - rx0);
      const rh = Math.max(1, ry1 - ry0);
      const raw = decodeImageRgb(imgPath, rw, rh);
      for (let y = ry0; y < ry1; y++) {
        for (let x = rx0; x < rx1; x++) {
          if (!inNormRect(x, y, patch.rect)) continue;
          if (pxPoly && !pointInPoly(x + 0.5, y + 0.5, pxPoly)) continue;
          const i = y * W + x;
          if (onlyOccluded && !plateRemovedFlag[layerGrid[i]]) continue;
          const pi = ((y - ry0) * rw + (x - rx0)) * 3;
          const rgb = [raw[pi], raw[pi + 1], raw[pi + 2]];
          plateFillRgb[i] = rgb;
          plateFillIdx[i] = nearestPaletteIdx(rgb);
          if (forcedLi >= 0) plateFillForcedLayer[i] = forcedLi;
        }
      }
    } else {
      const raw = decodeImageRgb(imgPath, W, H);
      const qIdx = quantizeRgbBuffer(raw);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          if (patch.rect && !inNormRect(x, y, patch.rect)) continue;
          if (pxPoly && !pointInPoly(x + 0.5, y + 0.5, pxPoly)) continue;
          const i = y * W + x;
          if (onlyOccluded && !plateRemovedFlag[layerGrid[i]]) continue;
          plateFillRgb[i] = [raw[i * 3], raw[i * 3 + 1], raw[i * 3 + 2]];
          plateFillIdx[i] = qIdx[i];
          if (forcedLi >= 0) plateFillForcedLayer[i] = forcedLi;
        }
      }
    }
  }
}

const seamZones = (spec.bgFill?.shadowZones ?? []).map((z) => ({
  rect: z.rect ?? null,
  poly: z.polygon ? expandPolygon(z.polygon) : null,
  maxPlateToRim: z.maxPlateToRim ?? 1600,
}));

function matchShadowZone(x, y) {
  for (const z of seamZones) {
    if (z.rect && !inNormRect(x, y, z.rect)) continue;
    if (z.poly && !pointInPoly(x + 0.5, y + 0.5, z.poly)) continue;
    return z;
  }
  return null;
}

function inShadowZone(x, y) {
  return !!matchShadowZone(x, y);
}

let seamCleaned = 0;
if (usePlateFill) {
  // Replace demoted or subpixel-mask-edge removed-layer pixels on deeper layers
  // directly with the clean plate so no hero outline or dark rim strands on L0/L1.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (plateRemovedFlag[layerGrid[i]] || !touchedRemovedMask[i]) continue;
      if (plateFillIdx[i] === 255 || !plateFillRgb[i]) continue;
      if (inShadowZone(x, y)) continue;
      idxGrid[i] = plateFillIdx[i];
      allPixels[i] = plateFillRgb[i];
      seamCleaned++;
    }
  }

  const seamCleanPx = spec.bgFill?.seamCleanPx ?? 2;
  if (seamCleanPx > 0) {
    const distRem = new Int16Array(W * H);
    distRem.fill(-1);
    const sq = [];
    for (let i = 0; i < W * H; i++) {
      if (plateRemovedFlag[layerGrid[i]]) {
        distRem[i] = 0;
        sq.push(i);
      }
    }
    for (let qh = 0; qh < sq.length; qh++) {
      const cur = sq[qh];
      const nd = distRem[cur] + 1;
      if (nd > seamCleanPx) continue;
      const cx = cur % W;
      const cy = (cur - cx) / W;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
        const ni = ny * W + nx;
        if (distRem[ni] === -1) {
          distRem[ni] = nd;
          sq.push(ni);
        }
      }
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (plateRemovedFlag[layerGrid[i]]) continue;
        if (distRem[i] < 1 || distRem[i] > seamCleanPx) continue;
        if (plateFillIdx[i] === 255 || !plateFillRgb[i]) continue;
        if (inShadowZone(x, y)) continue;
        const artL = lum(allPixels[i]);
        const plateL = lum(plateFillRgb[i]);
        if (plateL - artL > 22 && artL < 65) {
          idxGrid[i] = plateFillIdx[i];
          allPixels[i] = plateFillRgb[i];
          seamCleaned++;
        } else if (distRem[i] <= 2 && artL >= 65 && colorDistSq(allPixels[i], plateFillRgb[i]) > 260) {
          // Stranded bright/warm foreground rim pixel (e.g. hair/skin/fur clipped tight by ML mask):
          // promote it to the adjacent plateRemoved layer so it does not float on L0.
          let adjRemoved = -1;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
            const nl = layerGrid[ny * W + nx];
            if (plateRemovedFlag[nl]) { adjRemoved = nl; break; }
          }
          if (adjRemoved >= 0) {
            layerGrid[i] = adjRemoved;
            seamCleaned++;
          }
        }
      }
    }
  }
}

// Pixels whose hidden view should come from the plate: removed subjects, plus
// cast shadows and contact darkening inside explicit shadowZones.
const revealPlate = new Uint8Array(W * H);
const attachGrid = new Uint8Array(W * H);
let plateRepaired = 0;
let shadowAttached = 0;

if (usePlateFill) {
  for (let i = 0; i < W * H; i++) {
    if (plateRemovedFlag[layerGrid[i]]) revealPlate[i] = 1;
  }

  if (seamZones.length > 0) {
    const reach = Math.max(18, Math.round(Math.max(W, H) * 0.2));
    const distToRemoved = new Int16Array(W * H);
    distToRemoved.fill(-1);
    const dq = [];
    for (let i = 0; i < W * H; i++) {
      if (revealPlate[i]) {
        distToRemoved[i] = 0;
        dq.push(i);
      }
    }
    for (let qh = 0; qh < dq.length; qh++) {
      const cur = dq[qh];
      const nd = distToRemoved[cur] + 1;
      if (nd > reach) continue;
      const cx = cur % W;
      const cy = (cur - cx) / W;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
        const ni = ny * W + nx;
        if (distToRemoved[ni] === -1) {
          distToRemoved[ni] = nd;
          dq.push(ni);
        }
      }
    }

    // Pixels the plate left alone. Shadows are scored against the nearest one.
    const stable = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) {
      if (revealPlate[i]) continue;
      const art = allPixels[i];
      const plate = plateFillRgb[i];
      if (!art || !plate) continue;
      if (colorDistSq(art, plate) <= 260) stable[i] = 1;
    }
    const rimCost = new Float32Array(W * H);
    const rimX = new Int16Array(W * H);
    const rimY = new Int16Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (stable[i]) {
          rimCost[i] = 0;
          rimX[i] = x;
          rimY[i] = y;
        } else {
          rimCost[i] = 1e9;
          rimX[i] = -1;
          rimY[i] = -1;
        }
      }
    }
    const relaxRim = (i, ni, step) => {
      const nc = rimCost[ni] + step;
      if (nc < rimCost[i]) {
        rimCost[i] = nc;
        rimX[i] = rimX[ni];
        rimY[i] = rimY[ni];
      }
    };
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (x > 0) relaxRim(i, i - 1, 1);
        if (y > 0) relaxRim(i, i - W, 1.15);
      }
    }
    for (let y = H - 1; y >= 0; y--) {
      for (let x = W - 1; x >= 0; x--) {
        const i = y * W + x;
        if (x + 1 < W) relaxRim(i, i + 1, 1);
        if (y + 1 < H) relaxRim(i, i + W, 1.15);
      }
    }

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (revealPlate[i] || distToRemoved[i] <= 0) continue;
        const sZone = matchShadowZone(x, y);
        if (!sZone) continue;
        const art = allPixels[i];
        const plate = plateFillRgb[i];
        if (!art || !plate) continue;
        const artLum = art[0] * 0.30 + art[1] * 0.59 + art[2] * 0.11;
        const plateLum = plate[0] * 0.30 + plate[1] * 0.59 + plate[2] * 0.11;
        if (plateLum - artLum < 18) continue;
        if (art[0] > plate[0] + 18 || art[1] > plate[1] + 18 || art[2] > plate[2] + 18) continue;
        const sx = rimX[i];
        const sy = rimY[i];
        if (sx < 0 || sy < 0 || layerGrid[sy * W + sx] !== layerGrid[i]) continue;
        const rim = allPixels[sy * W + sx];
        if (!rim) continue;
        const plateToRim = colorDistSq(plate, rim);
        if (plateToRim > sZone.maxPlateToRim || plateToRim > colorDistSq(art, rim)) continue;
        revealPlate[i] = 1;
        attachGrid[i] = 1;
        shadowAttached++;
      }
    }
  }
}

// Apply area-averaged anti-aliasing from pixel_art.jpg strictly >= 2px outside the hero mask
// so background lines stay smooth, visible cast shadows stay 100% intact (no bright halo from bg_plate),
// and zero hero pixels bleed across the silhouette boundary.
if (bgAntialias && artAaIdxGrid && artAaRgb) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (plateRemovedFlag[layerGrid[i]] || attachGrid[i]) continue;
      let nearHero = false;
      for (let dy = -2; dy <= 2 && !nearHero; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= H) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= W) continue;
          if (plateRemovedFlag[layerGrid[ny * W + nx]]) {
            nearHero = true;
            break;
          }
        }
      }
      if (nearHero) continue;
      idxGrid[i] = artAaIdxGrid[i];
      allPixels[i] = artAaRgb[i];
    }
  }
}

function pickPlateBgLayer(x, y, rgb, maxLayerIdx) {
  let best = compiledLayers.findIndex((_, li) => li < maxLayerIdx && !plateRemovedFlag[li]);
  if (best < 0) best = 0;
  for (let li = 0; li < maxLayerIdx; li++) {
    if (plateRemovedFlag[li]) continue;
    const layer = compiledLayers[li];
    if (hasLayerGeom(layer) && !layerGeomMatch(layer, x, y)) continue;
    if (layer.colorFilter && !matchesAnyColorFilter(rgb, layer.colorFilter, x, y)) continue;
    if (layerExcludes(layer, rgb, x, y)) continue;
    best = li;
  }
  return best;
}

const noSubjLayerGrid = new Uint8Array(W * H);
const noSubjIdxGrid = new Uint8Array(W * H);
noSubjLayerGrid.fill(255);
noSubjIdxGrid.fill(255);

for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!revealPlate[i]) {
      noSubjLayerGrid[i] = layerGrid[i];
      noSubjIdxGrid[i] = idxGrid[i];
    } else if (plateFillIdx[i] !== 255) {
      const forced = plateFillForcedLayer[i];
      const targetL = (forced >= 0 && forced < layerGrid[i])
        ? forced
        : pickPlateBgLayer(x, y, plateFillRgb[i], layerGrid[i]);
      noSubjLayerGrid[i] = targetL;
      noSubjIdxGrid[i] = plateFillIdx[i];
    }
  }
}

// Clean tiny (< 8 px) misclassified layer specks strictly inside plate-removed regions
{
  const seen = new Uint8Array(W * H);
  for (let sy = 0; sy < H; sy++) {
    for (let sx = 0; sx < W; sx++) {
      const start = sy * W + sx;
      if (seen[start] || !plateRemovedFlag[layerGrid[start]]) continue;
      const curL = noSubjLayerGrid[start];
      if (curL === 255) continue;
      const queue = [start];
      seen[start] = 1;
      let qh = 0;
      while (qh < queue.length) {
        const cur = queue[qh++];
        const cx = cur % W;
        const cy = (cur - cx) / W;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
          const ni = ny * W + nx;
          if (!seen[ni] && plateRemovedFlag[layerGrid[ni]] && noSubjLayerGrid[ni] === curL) {
            seen[ni] = 1;
            queue.push(ni);
          }
        }
      }
      if (queue.length >= 8) continue;
      const votes = new Map();
      for (const cur of queue) {
        const cx = cur % W;
        const cy = (cur - cx) / W;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
          const nl = noSubjLayerGrid[ny * W + nx];
          if (nl !== curL && nl !== 255) {
            votes.set(nl, (votes.get(nl) || 0) + 1);
          }
        }
      }
      let bestL = -1;
      let bestN = 0;
      for (const [nl, cnt] of votes.entries()) {
        if (cnt > bestN) {
          bestN = cnt;
          bestL = nl;
        }
      }
      if (bestL >= 0) {
        for (const cur of queue) noSubjLayerGrid[cur] = bestL;
      }
    }
  }
}

// Occluded interior dark-halo guard: repair dark rim artifacts baked inside the plate
// right along the inner boundary of revealPlate when both exterior and deeper interior
// pixels on the same layer are substantially brighter.
if (usePlateFill) {
  const distInReveal = new Int16Array(W * H).fill(-1);
  const distOutReveal = new Int16Array(W * H).fill(-1);
  const qIn = [];
  const qOut = [];
  for (let i = 0; i < W * H; i++) {
    if (!revealPlate[i]) {
      distInReveal[i] = 0;
      qIn.push(i);
    } else {
      distOutReveal[i] = 0;
      qOut.push(i);
    }
  }
  for (let qh = 0; qh < qIn.length; qh++) {
    const cur = qIn[qh];
    const nd = distInReveal[cur] + 1;
    if (nd > 7) continue;
    const cx = cur % W;
    const cy = (cur - cx) / W;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
      const ni = ny * W + nx;
      if (distInReveal[ni] === -1) {
        distInReveal[ni] = nd;
        qIn.push(ni);
      }
    }
  }
  for (let qh = 0; qh < qOut.length; qh++) {
    const cur = qOut[qh];
    const nd = distOutReveal[cur] + 1;
    if (nd > 8) continue;
    const cx = cur % W;
    const cy = (cur - cx) / W;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
      const ni = ny * W + nx;
      if (distOutReveal[ni] === -1) {
        distOutReveal[ni] = nd;
        qOut.push(ni);
      }
    }
  }

  const repairedIdx = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!revealPlate[i] || distInReveal[i] < 1 || distInReveal[i] > 5) continue;
      if (!plateFillRgb[i] || plateFillIdx[i] === 255) continue;
      const myL = lum(plateFillRgb[i]);
      if (myL >= 65) continue;
      const targetL = noSubjLayerGrid[i];
      if (targetL === 255) continue;

      const extLums = [];
      const intLums = [];
      let bestCand = -1;
      let bestCandD2 = Infinity;
      for (let dy = -12; dy <= 12; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= H) continue;
        for (let dx = -12; dx <= 12; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= W) continue;
          const ni = ny * W + nx;
          if (noSubjLayerGrid[ni] !== targetL) continue;
          if (!revealPlate[ni] && distOutReveal[ni] >= 3 && distOutReveal[ni] <= 8) {
            extLums.push(lum(allPixels[ni]));
          } else if (revealPlate[ni] && distInReveal[ni] >= 6 && plateFillRgb[ni]) {
            intLums.push(lum(plateFillRgb[ni]));
          }
        }
      }
      if (extLums.length < 4 || intLums.length < 4) continue;
      extLums.sort((a, b) => a - b);
      intLums.sort((a, b) => a - b);
      const extMed = extLums[Math.floor(extLums.length / 2)];
      const intMed = intLums[Math.floor(intLums.length / 2)];
      if (myL >= extMed - 30 || myL >= intMed - 30) continue;

      const minCleanL = Math.min(extMed, intMed) - 18;
      for (let dy = -12; dy <= 12; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= H) continue;
        for (let dx = -12; dx <= 12; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= W) continue;
          const ni = ny * W + nx;
          if (noSubjLayerGrid[ni] !== targetL) continue;
          const isExtClean = !revealPlate[ni] && distOutReveal[ni] >= 3 && distOutReveal[ni] <= 8;
          const isIntClean = revealPlate[ni] && distInReveal[ni] >= 6 && plateFillRgb[ni];
          if (!isExtClean && !isIntClean) continue;
          const cRgb = isIntClean ? plateFillRgb[ni] : allPixels[ni];
          if (lum(cRgb) < minCleanL) continue;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestCandD2) {
            bestCandD2 = d2;
            bestCand = ni;
          }
        }
      }
      if (bestCand >= 0) {
        const isInt = revealPlate[bestCand];
        repairedIdx.push([i, isInt ? plateFillRgb[bestCand] : allPixels[bestCand], isInt ? plateFillIdx[bestCand] : idxGrid[bestCand]]);
      }
    }
  }
  for (const [i, cRgb, cIdx] of repairedIdx) {
    plateFillRgb[i] = cRgb;
    plateFillIdx[i] = cIdx;
    noSubjIdxGrid[i] = cIdx;
    plateRepaired++;
  }
}

const bgFillGrid = new Uint8Array(W * H);
const bgFillLayerGrid = new Uint8Array(W * H);
bgFillGrid.fill(255);

const bgFillRegions = spec.bgFill?.regions ?? [];

const distFromHero = new Int16Array(W * H);
distFromHero.fill(-1);
{
  const hq = [];
  for (let i = 0; i < W * H; i++) {
    if (isHeroFlag[layerGrid[i]]) {
      distFromHero[i] = 0;
      hq.push(i);
    }
  }
  for (let qh = 0; qh < hq.length; qh++) {
    const cur = hq[qh];
    const nd = distFromHero[cur] + 1;
    if (nd > 5) continue;
    const cx = cur % W;
    const cy = (cur - cx) / W;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= H) continue;
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        if (nx < 0 || nx >= W) continue;
        const ni = ny * W + nx;
        if (distFromHero[ni] === -1) {
          distFromHero[ni] = nd;
          hq.push(ni);
        }
      }
    }
  }
}

function isCleanNonHero(idx, minHeroDist) {
  if (isHeroFlag[layerGrid[idx]]) return false;
  if (minHeroDist <= 1) return true;
  const d = distFromHero[idx];
  return d === -1 || d >= minHeroDist;
}

function pickNearestUnoccluded(x, y, maxRadius = 40) {
  for (const minDist of [3, 1]) {
    for (let r = 1; r <= maxRadius; r++) {
      if (x + r < W && isCleanNonHero(y * W + (x + r), minDist)) {
        const idx = y * W + (x + r);
        return { colorIdx: idxGrid[idx], layerIdx: layerGrid[idx] };
      }
      if (x - r >= 0 && isCleanNonHero(y * W + (x - r), minDist)) {
        const idx = y * W + (x - r);
        return { colorIdx: idxGrid[idx], layerIdx: layerGrid[idx] };
      }
      if (y - r >= 0 && isCleanNonHero((y - r) * W + x, minDist)) {
        const idx = (y - r) * W + x;
        return { colorIdx: idxGrid[idx], layerIdx: layerGrid[idx] };
      }
    }
  }
  for (let fy = 0; fy < H; fy += 4) {
    for (let fx = 0; fx < W; fx += 4) {
      if (!isHeroFlag[layerGrid[fy * W + fx]]) {
        return { colorIdx: idxGrid[fy * W + fx], layerIdx: layerGrid[fy * W + fx] };
      }
    }
  }
  return { colorIdx: 0, layerIdx: 0 };
}

for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!isHeroFlag[layerGrid[i]] && !plateRemovedFlag[layerGrid[i]] && !attachGrid[i]) continue;

    if (noSubjIdxGrid[i] !== 255 && noSubjLayerGrid[i] !== 255) {
      bgFillGrid[i] = noSubjIdxGrid[i];
      bgFillLayerGrid[i] = noSubjLayerGrid[i];
      continue;
    }

    let handled = false;
    for (const reg of bgFillRegions) {
      if (reg.rect && !inNormRect(x, y, reg.rect)) continue;
      if (reg.uMax !== undefined && x / W > reg.uMax) continue;
      if (reg.uMin !== undefined && x / W < reg.uMin) continue;
      if (reg.vMax !== undefined && y / H > reg.vMax) continue;
      if (reg.vMin !== undefined && y / H < reg.vMin) continue;

      const targetLayerIdx = reg.layerId && layerIndexById[reg.layerId] !== undefined
        ? layerIndexById[reg.layerId]
        : 0;

      if (reg.mode === 'tile' && reg.sourceRect) {
        const [su0, sv0, su1, sv1] = reg.sourceRect;
        const sx0 = Math.floor(su0 * W);
        const sy0 = Math.floor(sv0 * H);
        const sw = Math.max(1, Math.floor((su1 - su0) * W));
        const sh = Math.max(1, Math.floor((sv1 - sv0) * H));
        const sx = sx0 + (((x * 7 + y * 3) % sw + sw) % sw);
        const sy = sy0 + ((y % sh + sh) % sh);
        const sIdx = sy * W + sx;
        if (!isHeroFlag[layerGrid[sIdx]]) {
          bgFillGrid[i] = idxGrid[sIdx];
          bgFillLayerGrid[i] = targetLayerIdx;
          handled = true;
          break;
        }
        const fx = sx0 + (x % sw);
        const fy = sy0 + (y % Math.max(1, Math.floor(sh * 0.65)));
        bgFillGrid[i] = idxGrid[fy * W + fx];
        bgFillLayerGrid[i] = targetLayerIdx;
        handled = true;
        break;
      } else {
        const picked = pickNearestUnoccluded(x, y, reg.maxSearchPx ?? 36);
        bgFillGrid[i] = picked.colorIdx;
        bgFillLayerGrid[i] = reg.layerId ? targetLayerIdx : picked.layerIdx;
        handled = true;
        break;
      }
    }

    if (!handled) {
      const picked = pickNearestUnoccluded(x, y, 40);
      bgFillGrid[i] = picked.colorIdx;
      bgFillLayerGrid[i] = picked.layerIdx;
    }
  }
}

const layerPlateAssets = new Map();
for (const l of compiledLayers) {
  if (!l.plateImage) continue;
  const raw = decodeImageRgb(l.plateImage, W, H);
  const rgbArr = new Array(W * H);
  for (let i = 0; i < W * H; i++) rgbArr[i] = [raw[i * 3], raw[i * 3 + 1], raw[i * 3 + 2]];
  layerPlateAssets.set(l.index, {
    rgb: rgbArr,
    idx: quantizeRgbBuffer(raw),
    depthImage: l.depthImage ?? null,
  });
}

// 6b. Synthesize Multi-Layer Occluded Fill (extraBgLayers) behind midground & background layers
const extraBgRaw = [];
const enableAutoMultiLayer = Array.isArray(spec.bgFill?.extraLayers) ||
  (spec.bgFill?.autoMultiLayer !== false && bgCandidateLayers.length >= 2) ||
  layerPlateAssets.size > 0;

if (enableAutoMultiLayer) {
  const layerCounts = new Int32Array(compiledLayers.length);
  for (let i = 0; i < W * H; i++) {
    if (noSubjLayerGrid[i] !== 255) layerCounts[noSubjLayerGrid[i]]++;
    else layerCounts[layerGrid[i]]++;
  }

  const extraSpecs = Array.isArray(spec.bgFill?.extraLayers)
    ? spec.bgFill.extraLayers
    : bgCandidateLayers.map((bl) => ({ layerId: bl.id }));

  for (const es of extraSpecs) {
    const li = es.layerId && layerIndexById[es.layerId] !== undefined ? layerIndexById[es.layerId] : -1;
    if (li < 0 || layerCounts[li] === 0) continue;

    // 1. Distance from closer remaining layers (after subject removal) so midground silhouettes are never sampled into deeper layers
    const distFromCloser = new Int16Array(W * H);
    distFromCloser.fill(-1);
    const bfsQ = [];
    for (let i = 0; i < W * H; i++) {
      if (noSubjLayerGrid[i] !== 255 && noSubjLayerGrid[i] > li) {
        distFromCloser[i] = 0;
        bfsQ.push(i);
      }
    }
    for (let qh = 0; qh < bfsQ.length; qh++) {
      const cur = bfsQ[qh];
      const nd = distFromCloser[cur] + 1;
      if (nd > 4) continue;
      const cx = cur % W;
      const cy = (cur - cx) / W;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= H) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= W) continue;
          const ni = ny * W + nx;
          if (distFromCloser[ni] === -1) {
            distFromCloser[ni] = nd;
            bfsQ.push(ni);
          }
        }
      }
    }

    const cleanSeed = new Uint8Array(W * H);
    let seedCount = 0;
    for (const cleanR of [3, 2, 1, 0]) {
      cleanSeed.fill(0);
      seedCount = 0;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = y * W + x;
          if (noSubjLayerGrid[i] !== li || noSubjIdxGrid[i] === 255) continue;
          const dc = distFromCloser[i];
          if (dc !== -1 && dc < cleanR) continue;
          if (es.skipColorFilter && matchesAnyColorFilter(palette[noSubjIdxGrid[i]], es.skipColorFilter, x, y)) {
            continue;
          }
          cleanSeed[i] = 1;
          seedCount++;
        }
      }
      if (seedCount >= 20) break;
    }
    if (seedCount === 0) continue;

    // 2. Anisotropic 2-pass Chamfer nearest-clean-seed propagation
    const cost = new Float32Array(W * H);
    const srcX = new Int16Array(W * H);
    const srcY = new Int16Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (cleanSeed[i]) {
          cost[i] = 0;
          srcX[i] = x;
          srcY[i] = y;
        } else {
          cost[i] = 1e9;
          srcX[i] = -1;
          srcY[i] = -1;
        }
      }
    }
    const relax = (i, ni, stepCost) => {
      const nc = cost[ni] + stepCost;
      if (nc < cost[i]) {
        cost[i] = nc;
        srcX[i] = srcX[ni];
        srcY[i] = srcY[ni];
      }
    };
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (x > 0) relax(i, i - 1, 1.0);
        if (y > 0) {
          relax(i, i - W, 3.0);
          if (x > 0) relax(i, i - W - 1, 3.2);
          if (x + 1 < W) relax(i, i - W + 1, 3.2);
        }
      }
    }
    for (let y = H - 1; y >= 0; y--) {
      for (let x = W - 1; x >= 0; x--) {
        const i = y * W + x;
        if (x + 1 < W) relax(i, i + 1, 1.0);
        if (y + 1 < H) {
          relax(i, i + W, 3.0);
          if (x + 1 < W) relax(i, i + W + 1, 3.2);
          if (x > 0) relax(i, i + W - 1, 3.2);
        }
      }
    }

    // 3. Determine coverage extent
    let x0 = 0, y0 = 0, x1 = W - 1, y1 = H - 1;
    let reach = null;
    if (li > 0) {
      const padX = Math.round(48 * W / 240);
      const padDown = es.extendDownPx !== undefined
        ? Math.round(es.extendDownPx * H / 160)
        : Math.round(32 * H / 160);
      const padUp = Math.round(16 * H / 160);

      if (es.rect) {
        x0 = Math.max(0, Math.floor(es.rect[0] * W));
        y0 = Math.max(0, Math.floor(es.rect[1] * H));
        x1 = Math.min(W - 1, Math.ceil(es.rect[2] * W));
        y1 = Math.min(H - 1, Math.ceil(es.rect[3] * H) + padDown);
      }

      if (es.fullRect !== true) {
        const vis = new Uint8Array(W * H);
        for (let i = 0; i < W * H; i++) {
          if (noSubjLayerGrid[i] === li) vis[i] = 1;
        }
        const horiz = new Uint8Array(W * H);
        for (let y = 0; y < H; y++) {
          const row = y * W;
          let cnt = 0;
          for (let kx = 0; kx <= Math.min(W - 1, padX); kx++) cnt += vis[row + kx];
          for (let x = 0; x < W; x++) {
            if (cnt > 0) horiz[row + x] = 1;
            const rem = x - padX;
            if (rem >= 0) cnt -= vis[row + rem];
            const add = x + padX + 1;
            if (add < W) cnt += vis[row + add];
          }
        }
        reach = new Uint8Array(W * H);
        for (let x = 0; x < W; x++) {
          let cnt = 0;
          for (let ky = 0; ky <= Math.min(H - 1, padUp); ky++) cnt += horiz[ky * W + x];
          for (let y = 0; y < H; y++) {
            if (cnt > 0) reach[y * W + x] = 1;
            const rem = y - padDown;
            if (rem >= 0) cnt -= horiz[rem * W + x];
            const add = y + padUp + 1;
            if (add < H) cnt += horiz[add * W + x];
          }
        }
      }
    }

    // 4. Emit plate-revealed fill directly for removed layers on li, and plateImage or reflected interior fill behind unremoved closer layers
    const arr = new Uint8Array(W * H);
    arr.fill(255);
    let filledCount = 0;
    const span = 14;
    const lpAsset = layerPlateAssets.get(li);

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (layerGrid[i] <= li) continue;

        const isPlateDirect = plateRemovedFlag[layerGrid[i]] && noSubjIdxGrid[i] !== 255 && noSubjLayerGrid[i] !== 255;
        if (isPlateDirect) {
          if (noSubjLayerGrid[i] === li) {
            arr[i] = noSubjIdxGrid[i];
            filledCount++;
            continue;
          }
          if (noSubjLayerGrid[i] < li) {
            continue;
          }
          // noSubjLayerGrid[i] > li (a remaining closer layer like L1 behind removed hero/frame): fill li underneath
        }

        if (x < x0 || x > x1 || y < y0 || y > y1) continue;
        if (reach && !reach[i]) continue;
        if (lpAsset) {
          arr[i] = lpAsset.idx[i];
          filledCount++;
          continue;
        }
        const sx = srcX[i];
        const sy = srcY[i];
        if (sx < 0 || sy < 0) continue;
        const dx = x - sx;
        const dy = y - sy;
        let candIdx;
        if (Math.abs(dx) <= 16 && Math.abs(dy) <= 4) {
          candIdx = noSubjIdxGrid[sy * W + sx];
        } else {
          const mx = sx - Math.sign(dx) * (Math.abs(dx) % span);
          const my = sy - Math.sign(dy) * (Math.abs(dy) % span);
          if (mx >= 0 && mx < W && my >= 0 && my < H && cleanSeed[my * W + mx] === 1) {
            candIdx = noSubjIdxGrid[my * W + mx];
          } else {
            candIdx = noSubjIdxGrid[sy * W + sx];
          }
        }
        arr[i] = candIdx;
        filledCount++;
      }
    }

    if (filledCount > 0) {
      extraBgRaw.push({ layerIdx: li, arr, count: filledCount, depthGrid: null });
    }
  }

  // Deduplicate: clear bgFillGrid where extraBgRaw already emits the same (pixel, layerIdx)
  const stride = compiledLayers.length;
  const covered = new Set();
  for (const entry of extraBgRaw) {
    for (let i = 0; i < W * H; i++) {
      if (entry.arr[i] !== 255) {
        covered.add(i * stride + entry.layerIdx);
      }
    }
  }
  for (let i = 0; i < W * H; i++) {
    if (bgFillGrid[i] !== 255 && covered.has(i * stride + bgFillLayerGrid[i])) {
      bgFillGrid[i] = 255;
    }
  }
}

// 7. Resolve Declarative Effects
const effectsOut = {
  breathing: spec.effects?.breathing ?? { amplitude: 0.022, speed: 1.45 },
  motes: spec.effects?.motes ?? { count: 24, colorA: '#ffc878', colorB: '#ffe8b8', zMin: -2.2, zMax: -0.35 },
  pointLights: spec.effects?.pointLights ?? [],
  risingParticles: spec.effects?.risingParticles ?? [],
  sparkles: spec.effects?.sparkles ?? [],
  bokehLights: [],
  blinks: [],
  cloudDrift: (() => {
    const cd = spec.effects?.cloudDrift;
    if (!cd) return null;
    if (!cd.maskImage) return cd;
    const gray = decodeMaskGray(cd.maskImage, W, H);
    const bin = new Uint8Array(W * H);
    const thr = cd.maskThreshold ?? 128;
    for (let i = 0; i < W * H; i++) bin[i] = gray[i] >= thr ? 1 : 0;
    const out = { ...cd, skyMaskRle: rleEncode(bin) };
    delete out.maskImage;
    return out;
  })(),
  waveMotion: (() => {
    const wm = spec.effects?.waveMotion;
    if (!wm) return null;
    if (!wm.maskImage) return wm;
    const gray = decodeMaskGray(wm.maskImage, W, H);
    const bin = new Uint8Array(W * H);
    const thr = wm.maskThreshold ?? 128;
    for (let i = 0; i < W * H; i++) bin[i] = gray[i] >= thr ? 1 : 0;
    const out = { ...wm, maskRle: rleEncode(bin) };
    delete out.maskImage;
    return out;
  })(),
};

// Resolve bokehLights (auto-detect + explicit points)
const bokehSpec = spec.effects?.bokehLights;
if (bokehSpec) {
  const detected = [];
  if (bokehSpec.autoDetectRect) {
    const [u0, v0, u1, v1] = bokehSpec.autoDetectRect;
    const minLum = bokehSpec.minLum ?? 225;
    const minSpacing = bokehSpec.minSpacingPx ?? 10;
    const x0 = Math.max(0, Math.floor(u0 * W));
    const y0 = Math.max(0, Math.floor(v0 * H));
    const x1 = Math.min(W - 1, Math.ceil(u1 * W));
    const y1 = Math.min(H - 1, Math.ceil(v1 * H));
    for (let y = y0; y <= y1; y += 3) {
      for (let x = x0; x <= x1; x += 3) {
        const rgb = allPixels[y * W + x];
        if (lum(rgb) >= minLum && rgb[0] > 235 && rgb[1] > 225) {
          if (!detected.some((b) => Math.hypot(b[0] - x, b[1] - y) < minSpacing)) {
            detected.push([x, y]);
          }
        }
      }
    }
  }
  const manual = (bokehSpec.points ?? []).map(([u, v]) => [u * W, v * H]);
  effectsOut.bokehLights = {
    points: [...detected, ...manual],
    layerIdx: bokehSpec.layerId && layerIndexById[bokehSpec.layerId] !== undefined
      ? layerIndexById[bokehSpec.layerId]
      : 0,
    color: bokehSpec.color ?? '#ffd792',
    baseScale: bokehSpec.baseScale ?? 0.65,
    opacity: bokehSpec.opacity ?? 0.34,
  };
}

// Resolve blinks (use 3x3 median-luminance sampling so a single stray highlight/dither pixel never washes out an eyelid)
function sampleMedianHex(cx, cy) {
  const samples = [];
  for (let dy = -1; dy <= 1; dy++) {
    const yy = Math.max(0, Math.min(H - 1, cy + dy));
    for (let dx = -1; dx <= 1; dx++) {
      const xx = Math.max(0, Math.min(W - 1, cx + dx));
      const rgb = palette[idxGrid[yy * W + xx]];
      const lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
      samples.push({ lum, rgb });
    }
  }
  samples.sort((a, b) => a.lum - b.lum);
  return rgbToHex(samples[Math.floor(samples.length / 2)].rgb);
}
for (const bl of (spec.effects?.blinks ?? [])) {
  const lidPt = bl.lidSample ?? [0.49, 0.325];
  const shdPt = bl.shadowSample ?? [0.48, 0.33];
  const lx = Math.max(0, Math.min(W - 1, Math.round(lidPt[0] * W)));
  const ly = Math.max(0, Math.min(H - 1, Math.round(lidPt[1] * H)));
  const sx = Math.max(0, Math.min(W - 1, Math.round(shdPt[0] * W)));
  const sy = Math.max(0, Math.min(H - 1, Math.round(shdPt[1] * H)));
  const [u0, v0, u1, v1] = bl.rect;
  effectsOut.blinks.push({
    x0: Math.round(u0 * W),
    y0: Math.round(v0 * H),
    x1: Math.round(u1 * W),
    y1: Math.round(v1 * H),
    lidHex: bl.lidHex ?? sampleMedianHex(lx, ly),
    shadowHex: bl.shadowHex ?? sampleMedianHex(sx, sy),
    lashHex: bl.lashHex ?? '#18121a',
    lashRowOffset: bl.lashRowOffset ?? 4,
    layerIdx: bl.layerId && layerIndexById[bl.layerId] !== undefined
      ? layerIndexById[bl.layerId]
      : (defaultHeroLayer >= 0 ? defaultHeroLayer : 0),
    intervalMin: bl.intervalMin ?? 3.5,
    intervalMax: bl.intervalMax ?? 5.5,
    duration: bl.duration ?? 0.14,
  });
}

// 8. Export debug PNGs if --preview-dir requested
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcBuf), 0);
  return Buffer.concat([len, t, data, crc]);
}

function savePng(destPath, width, height, scale, getRgb) {
  const PW = width * scale;
  const PH = height * scale;
  const raw = Buffer.alloc((1 + PW * 3) * PH);
  for (let y = 0; y < height; y++) {
    for (let sy = 0; sy < scale; sy++) {
      const ry = y * scale + sy;
      const rowStart = ry * (1 + PW * 3);
      raw[rowStart] = 0;
      for (let x = 0; x < width; x++) {
        const rgb = getRgb(x, y);
        for (let sx = 0; sx < scale; sx++) {
          const off = rowStart + 1 + (x * scale + sx) * 3;
          raw[off] = rgb[0];
          raw[off + 1] = rgb[1];
          raw[off + 2] = rgb[2];
        }
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(PW, 0);
  ihdr.writeUInt32BE(PH, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const idat = zlib.deflateSync(raw, { level: 6 });
  fs.writeFileSync(destPath, Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]));
}

const noSubjCompIdx = new Uint8Array(W * H);
const noSubjCompLayer = new Int16Array(W * H);
noSubjCompIdx.fill(255);
noSubjCompLayer.fill(-1);
for (let i = 0; i < W * H; i++) {
  if (!isHeroFlag[layerGrid[i]]) {
    noSubjCompIdx[i] = idxGrid[i];
    noSubjCompLayer[i] = layerGrid[i];
  }
}
for (const entry of extraBgRaw) {
  if (isHeroFlag[entry.layerIdx]) continue;
  for (let i = 0; i < W * H; i++) {
    if (entry.arr[i] !== 255 && entry.layerIdx > noSubjCompLayer[i]) {
      noSubjCompIdx[i] = entry.arr[i];
      noSubjCompLayer[i] = entry.layerIdx;
    }
  }
}
for (let i = 0; i < W * H; i++) {
  if (bgFillGrid[i] !== 255 && !isHeroFlag[bgFillLayerGrid[i]] && bgFillLayerGrid[i] > noSubjCompLayer[i]) {
    noSubjCompIdx[i] = bgFillGrid[i];
    noSubjCompLayer[i] = bgFillLayerGrid[i];
  }
}
for (let i = 0; i < W * H; i++) {
  if (revealPlate[i] && plateFillIdx[i] !== 255 && noSubjLayerGrid[i] !== 255) {
    noSubjCompIdx[i] = plateFillIdx[i];
    noSubjCompLayer[i] = noSubjLayerGrid[i];
  }
}
let noSubjectHoles = 0;
for (let i = 0; i < W * H; i++) {
  if (noSubjCompIdx[i] === 255) noSubjectHoles++;
}

// 7b. Optional Continuous Depth Map (depthRle + optional bgDepthRle)
let depthMeta = null;
let depthGrid = null;
let bgDepthGrid = null;
if (spec.depthMap?.image) {
  const levels = Math.max(16, Math.min(254, spec.depthMap.levels ?? 95));
  const gamma = spec.depthMap.gamma ?? 1.0;
  const rimRepairPx = spec.depthMap.rimRepairPx ?? 3;
  const smoothR = spec.depthMap.smoothRadius ?? 2;
  const colorSigma = spec.depthMap.colorSigma ?? 32;
  const spatialSigma = Math.max(0.8, smoothR * 0.75);
  const twoSpatialSq = 2 * spatialSigma * spatialSigma;
  const twoColorSq = 2 * colorSigma * colorSigma;
  const twoDepthSq = 2 * 0.12 * 0.12;

  const processDepthMap = (rawBytes, refLayers, refRgb) => {
    const norm = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) {
      const v = rawBytes[i] / 255;
      norm[i] = gamma === 1.0 ? v : Math.pow(v, gamma);
    }

    // A depth model reads a dark coat as a round volume. Pull hero pixels toward
    // the front of the figure so a profile stays a profile when the camera tilts.
    const heroFlatten = spec.depthMap.heroFlatten ?? 0;
    if (heroFlatten > 0) {
      let peak = 0;
      for (let i = 0; i < W * H; i++) {
        if (isHeroFlag[refLayers[i]]) peak = Math.max(peak, norm[i]);
      }
      if (peak > 0) {
        const keep = 1 - heroFlatten;
        for (let i = 0; i < W * H; i++) {
          if (!isHeroFlag[refLayers[i]]) continue;
          norm[i] = peak - (peak - norm[i]) * keep;
        }
      }
    }

    if (rimRepairPx > 0) {
      const maxRimW = Math.max(rimRepairPx, 5);
      const distFromDeeper = new Int16Array(W * H);
      const distFromCloser = new Int16Array(W * H);
      distFromDeeper.fill(-1);
      distFromCloser.fill(-1);
      const qDeeper = [];
      const qCloser = [];

      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = y * W + x;
          const li = refLayers[i];
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
            const nli = refLayers[ny * W + nx];
            if (li > 0 && nli < li && distFromDeeper[i] === -1) {
              distFromDeeper[i] = 1;
              qDeeper.push(i);
            }
            if (nli > li && distFromCloser[i] === -1) {
              distFromCloser[i] = 1;
              qCloser.push(i);
            }
          }
        }
      }

      const maxBfs = maxRimW + 4;
      for (let qh = 0; qh < qDeeper.length; qh++) {
        const cur = qDeeper[qh];
        const nd = distFromDeeper[cur] + 1;
        if (nd > maxBfs) continue;
        const cx = cur % W;
        const cy = (cur - cx) / W;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
          const ni = ny * W + nx;
          if (refLayers[ni] === refLayers[cur] && distFromDeeper[ni] === -1) {
            distFromDeeper[ni] = nd;
            qDeeper.push(ni);
          }
        }
      }
      for (let qh = 0; qh < qCloser.length; qh++) {
        const cur = qCloser[qh];
        const nd = distFromCloser[cur] + 1;
        if (nd > maxBfs) continue;
        const cx = cur % W;
        const cy = (cur - cx) / W;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
          const ni = ny * W + nx;
          if (refLayers[ni] === refLayers[cur] && distFromCloser[ni] === -1) {
            distFromCloser[ni] = nd;
            qCloser.push(ni);
          }
        }
      }

      const repaired = new Float32Array(norm);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = y * W + x;
          const li = refLayers[i];
          const effectiveRimPx = isHeroFlag[li] ? Math.max(rimRepairPx, 5) : rimRepairPx;
          if (li > 0 && distFromDeeper[i] !== -1 && distFromDeeper[i] <= effectiveRimPx) {
            const searchR = effectiveRimPx + 4;
            const myDist = distFromDeeper[i];
            let wSum = 0;
            let dSum = 0;
            const sameSamples = [];
            for (let dy = -searchR; dy <= searchR; dy++) {
              const ny = y + dy;
              if (ny < 0 || ny >= H) continue;
              for (let dx = -searchR; dx <= searchR; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = x + dx;
                if (nx < 0 || nx >= W) continue;
                const ni = ny * W + nx;
                if (refLayers[ni] !== li) continue;
                const nd = distFromDeeper[ni];
                if (Math.abs(dx) <= 5 && Math.abs(dy) <= 5 && (nd === -1 || nd >= myDist)) {
                  sameSamples.push(norm[ni]);
                }
                if (nd === -1 || nd > effectiveRimPx) {
                  const w = 1 / (dx * dx + dy * dy);
                  wSum += w;
                  dSum += w * norm[ni];
                }
              }
            }
            let targetDepth = null;
            if (wSum > 1e-6) {
              targetDepth = dSum / wSum;
            } else if (sameSamples.length >= 2) {
              sameSamples.sort((a, b) => a - b);
              targetDepth = sameSamples[Math.min(sameSamples.length - 1, Math.floor(sameSamples.length * 0.80))];
            }
            if (targetDepth !== null && norm[i] < targetDepth - 0.008) {
              repaired[i] = targetDepth;
            }
          } else if (distFromCloser[i] !== -1 && distFromCloser[i] <= rimRepairPx) {
            const cSearchR = rimRepairPx + 10;
            let wSum = 0;
            let dSum = 0;
            for (let dy = -cSearchR; dy <= cSearchR; dy++) {
              const ny = y + dy;
              if (ny < 0 || ny >= H) continue;
              for (let dx = -cSearchR; dx <= cSearchR; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = x + dx;
                if (nx < 0 || nx >= W) continue;
                const ni = ny * W + nx;
                if (refLayers[ni] !== li) continue;
                const nd = distFromCloser[ni];
                if (nd === -1 || nd > rimRepairPx) {
                  const w = 1 / (dx * dx + dy * dy);
                  wSum += w;
                  dSum += w * norm[ni];
                }
              }
            }
            if (wSum > 1e-6) {
              const targetDepth = dSum / wSum;
              if (norm[i] > targetDepth + 0.008) {
                repaired[i] = targetDepth;
              }
            }
          }
        }
      }
      norm.set(repaired);
    }

    const out = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const c = norm[i];
        let val = c;
        if (smoothR > 0) {
          const li = refLayers[i];
          const myRgb = refRgb[i];
          let wSum = 1.0;
          let dSum = c;
          for (let dy = -smoothR; dy <= smoothR; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= H) continue;
            for (let dx = -smoothR; dx <= smoothR; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = x + dx;
              if (nx < 0 || nx >= W) continue;
              const ni = ny * W + nx;
              if (refLayers[ni] !== li) continue;
              const nv = norm[ni];
              const dd = nv - c;
              const w = Math.exp(-(dx * dx + dy * dy) / twoSpatialSq)
                * Math.exp(-colorDistSq(myRgb, refRgb[ni]) / twoColorSq)
                * Math.exp(-(dd * dd) / twoDepthSq);
              wSum += w;
              dSum += w * nv;
            }
          }
          val = dSum / wSum;
        }
        out[i] = Math.max(0, Math.min(levels, Math.round(val * levels)));
      }
    }

    return out;
  };

  const rawDepth = decodeMaskGray(spec.depthMap.image, W, H);
  depthGrid = processDepthMap(rawDepth, layerGrid, allPixels);

  if (spec.depthMap.bgImage) {
    const rawBgDepth = decodeMaskGray(spec.depthMap.bgImage, W, H);
    const bgLayers = new Uint8Array(W * H);
    const bgRgbSrc = new Array(W * H);
    for (let i = 0; i < W * H; i++) {
      bgLayers[i] = noSubjLayerGrid[i] !== 255 ? noSubjLayerGrid[i] : layerGrid[i];
      bgRgbSrc[i] = genBgRgb ? genBgRgb[i] : allPixels[i];
    }
    bgDepthGrid = processDepthMap(rawBgDepth, bgLayers, bgRgbSrc);
    for (let i = 0; i < W * H; i++) {
      const li = layerGrid[i];
      if (plateRemovedFlag[li]) {
        bgDepthGrid[i] = Math.min(bgDepthGrid[i], Math.max(0, depthGrid[i] - 1));
      } else if (!isHeroFlag[li]) {
        // Keep unmasked background surface depth unified with bg_depth.png so
        // no depth cliff/crack forms along the hero silhouette when orbiting.
        depthGrid[i] = bgDepthGrid[i];
      }
    }
  }

  for (const entry of extraBgRaw) {
    const lpAsset = layerPlateAssets.get(entry.layerIdx);
    if (!lpAsset?.depthImage) continue;
    const rawLayerDepth = decodeMaskGray(lpAsset.depthImage, W, H);
    const uniformLayer = new Uint8Array(W * H);
    uniformLayer.fill(entry.layerIdx);
    entry.depthGrid = processDepthMap(rawLayerDepth, uniformLayer, lpAsset.rgb);
    for (let i = 0; i < W * H; i++) {
      if (layerGrid[i] === entry.layerIdx) depthGrid[i] = entry.depthGrid[i];
      if (bgDepthGrid && (noSubjLayerGrid[i] !== 255 ? noSubjLayerGrid[i] : layerGrid[i]) === entry.layerIdx) {
        bgDepthGrid[i] = entry.depthGrid[i];
      }
    }
  }

  depthMeta = {
    zFar: spec.depthMap.zFar ?? -2.55,
    zNear: spec.depthMap.zNear ?? 0.25,
    levels,
  };
}

if (args['preview-dir']) {
  fs.mkdirSync(args['preview-dir'], { recursive: true });
  savePng(path.join(args['preview-dir'], 'preview_quantized.png'), W, H, 4, (x, y) => palette[idxGrid[y * W + x]]);
  if (depthGrid && depthMeta) {
    savePng(path.join(args['preview-dir'], 'preview_depth_map.png'), W, H, 4, (x, y) => {
      const v = Math.round((depthGrid[y * W + x] / depthMeta.levels) * 255);
      return [v, v, v];
    });
  }
  if (genBgIdxGrid) {
    savePng(path.join(args['preview-dir'], 'preview_bg_quantized.png'), W, H, 4, (x, y) => palette[genBgIdxGrid[y * W + x]]);
  }

  const DEBUG_LAYER_COLORS = [
    [30, 25, 45],
    [160, 82, 55],
    [240, 150, 40],
    [15, 110, 110],
    [215, 175, 95],
    [255, 210, 185],
    [255, 240, 80],
    [135, 185, 255],
    [210, 130, 240],
    [120, 235, 175],
  ];
  savePng(path.join(args['preview-dir'], 'preview_depth_layers.png'), W, H, 4, (x, y) => {
    const l = layerGrid[y * W + x];
    return DEBUG_LAYER_COLORS[l % DEBUG_LAYER_COLORS.length];
  });
  if (genBgRgb) {
    const heatMax = Math.max(fgDistSq * 2, 1);
    savePng(path.join(args['preview-dir'], 'preview_matte.png'), W, H, 4, (x, y) => {
      const t = Math.max(0, Math.min(1, matteDist[y * W + x] / heatMax));
      const v = Math.round(t * 255);
      return [v, v, v];
    });
  }
  savePng(path.join(args['preview-dir'], 'preview_cutout.png'), W, H, 4, (x, y) => {
    const rgb = palette[idxGrid[y * W + x]];
    if (!usesCutout[layerGrid[y * W + x]]) return [rgb[0] * 0.22, rgb[1] * 0.22, rgb[2] * 0.22];
    return rgb;
  });
  savePng(path.join(args['preview-dir'], 'preview_no_subject.png'), W, H, 4, (x, y) => {
    const c = noSubjCompIdx[y * W + x];
    return c === 255 ? [255, 0, 255] : palette[c];
  });
  savePng(path.join(args['preview-dir'], 'preview_no_subject_layers.png'), W, H, 4, (x, y) => {
    const l = noSubjCompLayer[y * W + x];
    return l < 0 ? [255, 0, 255] : DEBUG_LAYER_COLORS[l % DEBUG_LAYER_COLORS.length];
  });
}

// 9. Pack compact RLE + Base64 payload
function rleEncode(arr) {
  const out = [];
  let i = 0;
  while (i < arr.length) {
    const val = arr[i];
    let run = 1;
    while (i + run < arr.length && arr[i + run] === val && run < 255) {
      run++;
    }
    out.push(run, val);
    i += run;
  }
  return Buffer.from(out).toString('base64');
}

const layerMeta = compiledLayers.map((l, idx) => ({
  id: l.id,
  isHero: !!l.isHero,
  plateRemoved: plateRemovedFlag[idx],
  z: l.z ?? 0,
  depth: l.depth ?? (l.isHero ? 0.28 : 0.5),
  metallic: !!l.metallic,
  metallicZones: l.metallicZones ?? null,
  scroll: l.scroll ?? null,
}));

const extraBgLayers = extraBgRaw.map((e) => ({
  layerIdx: e.layerIdx,
  rle: rleEncode(e.arr),
  depthRle: e.depthGrid ? rleEncode(e.depthGrid) : null,
}));
const extraBgVoxels = extraBgRaw.reduce((acc, e) => acc + e.count, 0);

const bgStride = Math.max(1, Math.round(spec.grid?.bgStride ?? 1));
if (bgStride > 1) {
  const isHeroLayerArr = layerMeta.map((m) => !!m.isHero);
  for (let by = 0; by < H; by += bgStride) {
    const cy = Math.min(H - 1, by + Math.floor(bgStride / 2));
    for (let bx = 0; bx < W; bx += bgStride) {
      const cx = Math.min(W - 1, bx + Math.floor(bgStride / 2));
      // Pick representative non-hero pixel (prefer center, else first non-hero in block)
      let repI = cy * W + cx;
      if (isHeroLayerArr[layerGrid[repI]]) {
        for (let dy = 0; dy < bgStride && by + dy < H; dy++) {
          for (let dx = 0; dx < bgStride && bx + dx < W; dx++) {
            const ni = (by + dy) * W + (bx + dx);
            if (!isHeroLayerArr[layerGrid[ni]]) { repI = ni; break; }
          }
        }
      }
      const repIdx = idxGrid[repI];
      const repDepth = depthGrid ? depthGrid[repI] : 0;
      const repBgDepth = bgDepthGrid ? bgDepthGrid[repI] : 0;
      // Also pick representative bgFill if any hero pixel exists in this block
      let repFill = 255;
      let repFillLayer = 0;
      for (let dy = 0; dy < bgStride && by + dy < H && repFill === 255; dy++) {
        for (let dx = 0; dx < bgStride && bx + dx < W; dx++) {
          const ni = (by + dy) * W + (bx + dx);
          if (bgFillGrid[ni] !== 255) {
            repFill = bgFillGrid[ni];
            repFillLayer = bgFillLayerGrid[ni];
            break;
          }
        }
      }
      for (let dy = 0; dy < bgStride && by + dy < H; dy++) {
        for (let dx = 0; dx < bgStride && bx + dx < W; dx++) {
          const ni = (by + dy) * W + (bx + dx);
          if (!isHeroLayerArr[layerGrid[ni]]) {
            idxGrid[ni] = repIdx;
            if (depthGrid) depthGrid[ni] = repDepth;
          }
          if (bgDepthGrid) bgDepthGrid[ni] = repBgDepth;
          if (repFill !== 255 && bgFillGrid[ni] !== 255) {
            bgFillGrid[ni] = repFill;
            bgFillLayerGrid[ni] = repFillLayer;
          }
        }
      }
    }
  }
}

const payload = {
  w: W,
  h: H,
  bgStride: bgStride > 1 ? bgStride : undefined,
  paletteHex: palette.map(rgbToHex),
  idxRle: rleEncode(idxGrid),
  layerRle: rleEncode(layerGrid),
  bgFillRle: rleEncode(bgFillGrid),
  bgFillLayerRle: rleEncode(bgFillLayerGrid),
  attachRle: rleEncode(attachGrid),
  extraBgLayers,
  layerMeta,
  depthMap: depthMeta,
  depthRle: depthGrid ? rleEncode(depthGrid) : null,
  bgDepthRle: bgDepthGrid ? rleEncode(bgDepthGrid) : null,
  effects: effectsOut,
  ui: {
    title: spec.title ?? '3D Pixel Diorama',
    description: spec.description ?? '',
    exif: spec.exif ?? null,
    subtitle: spec.subtitle ?? `${W} × ${H} 3D Pixel Diorama · Drag to orbit · Scroll to zoom · H to toggle UI`,
    frontLabel: spec.ui?.frontLabel ?? 'Portrait',
    bgColor: spec.ui?.bgColor ?? '#0f0b12',
    fogColor: spec.ui?.fogColor ?? '#130d18',
    ambientColor: spec.lighting?.ambientColor ?? '#fff7f0',
    ambientIntensity: spec.lighting?.ambientIntensity ?? 2.35,
    keyColor: spec.lighting?.keyColor ?? '#ffeed6',
    keyIntensity: spec.lighting?.keyIntensity ?? 0.68,
  },
  presets: spec.presets ?? null,
};

// Measure occluded bgFill vs adjacent visible background luminance jump along hero boundaries
let bgSeamJumpPixels = 0;
let bgSeamMaxJump = 0;
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!plateRemovedFlag[layerGrid[i]]) continue;
    const fillIdx = bgFillGrid[i];
    if (fillIdx === 255 || !palette[fillIdx]) continue;
    const frgb = palette[fillIdx];
    const flum = 0.299 * frgb[0] + 0.587 * frgb[1] + 0.114 * frgb[2];
    let maxStep = 0;
    const nbrs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let k = 0; k < 4; k++) {
      const nx = x + nbrs[k][0];
      const ny = y + nbrs[k][1];
      if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
      const ni = ny * W + nx;
      if (plateRemovedFlag[layerGrid[ni]] || attachGrid[ni]) continue;
      const vrgb = palette[idxGrid[ni]];
      if (!vrgb) continue;
      const vlum = 0.299 * vrgb[0] + 0.587 * vrgb[1] + 0.114 * vrgb[2];
      const dl = Math.abs(flum - vlum);
      if (dl > maxStep) maxStep = dl;
    }
    if (maxStep > bgSeamMaxJump) bgSeamMaxJump = maxStep;
    if (maxStep > 32) bgSeamJumpPixels++;
  }
}
const bgSeamWarning = bgSeamJumpPixels >= 25;

fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
fs.writeFileSync(args.out, JSON.stringify(payload));
console.log(JSON.stringify({
  grid: `${W}x${H}`,
  paletteColors: palette.length,
  payloadBytes: fs.statSync(args.out).size,
  extraBgVoxels,
  noSubjectHoles,
  plateRepaired,
  seamCleaned,
  shadowAttached,
  bgSeamJumpPixels,
  bgSeamMaxJump: Math.round(bgSeamMaxJump * 10) / 10,
  bgSeamWarning,
  cutout: cutoutEnabled ? cutoutStats : null,
  bokehDetected: effectsOut.bokehLights.points?.length ?? 0,
  blinks: effectsOut.blinks.length,
}));
