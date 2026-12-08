#!/usr/bin/env node
/**
 * Render a 3x3 contact sheet of 9 orbit views (azimuth x polar extremes)
 * directly from a built diorama index.html or payload.json using a pure-Node
 * software perspective Z-buffer matching template.html voxel geometry.
 *
 * Usage:
 *   node render_orbit_sheet.mjs --html <slug/index.html> --out <preview_orbits.png>
 *     [--tile-w 360] [--zoom-hero] [--hide-subject] [--az 0.135] [--pol 0.1508]
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      args[key] = true;
    } else {
      args[key] = next;
      i++;
    }
  }
  return args;
}

function decodeRle(b64, expectedLen) {
  const buf = Buffer.from(b64, 'base64');
  const out = new Uint8Array(expectedLen);
  let ptr = 0;
  for (let i = 0; i < buf.length; i += 2) {
    const count = buf[i];
    const val = buf[i + 1];
    for (let k = 0; k < count && ptr < expectedLen; k++) {
      out[ptr++] = val;
    }
  }
  return out;
}

function parseHexRgb(hex, fallback = [12, 15, 20]) {
  if (!hex || typeof hex !== 'string' || !hex.startsWith('#') || hex.length < 7) {
    return fallback;
  }
  return [
    parseInt(hex.slice(1, 3), 16) || 0,
    parseInt(hex.slice(3, 5), 16) || 0,
    parseInt(hex.slice(5, 7), 16) || 0,
  ];
}

// --- Pure-Node PNG writer ---
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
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

function writeRgbPng(outPath, width, height, rgb) {
  const stride = width * 3;
  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + stride);
    raw[rowStart] = 0; // filter None
    Buffer.from(rgb.buffer, rgb.byteOffset + y * stride, stride).copy(raw, rowStart + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 6 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, png);
}

function extractVoxelDataFromHtml(htmlText) {
  const marker = 'const VOXEL_DATA = ';
  const idx = htmlText.indexOf(marker);
  if (idx < 0) {
    throw new Error('Could not find "const VOXEL_DATA = " in HTML file.');
  }
  const jsonStart = idx + marker.length;
  // Find the matching semicolon at the end of the single-line JSON assignment
  const lineEnd = htmlText.indexOf(';\n', jsonStart);
  const altEnd = htmlText.indexOf(';</script>', jsonStart);
  const endIdx = lineEnd >= 0 ? (altEnd >= 0 ? Math.min(lineEnd, altEnd) : lineEnd) : altEnd;
  if (endIdx < 0) {
    throw new Error('Could not find end of VOXEL_DATA JSON in HTML file.');
  }
  return JSON.parse(htmlText.slice(jsonStart, endIdx));
}

function buildVoxels(VOXEL_DATA, hideSubject) {
  const W = VOXEL_DATA.w;
  const H = VOXEL_DATA.h;
  const PIXEL_SIZE = 6.4 / Math.max(H, W * 0.667);
  const WORLD_H = H * PIXEL_SIZE;
  const CAM_Z0 = (WORLD_H / 2) / Math.tan((35 * Math.PI / 180) / 2) * 0.975;
  const Z_SCALE = 1.15;

  const idxGrid = decodeRle(VOXEL_DATA.idxRle, W * H);
  const layerGrid = decodeRle(VOXEL_DATA.layerRle, W * H);
  const bgFillGrid = decodeRle(VOXEL_DATA.bgFillRle, W * H);
  const bgFillLayerGrid = decodeRle(VOXEL_DATA.bgFillLayerRle, W * H);
  const attachGrid = VOXEL_DATA.attachRle ? decodeRle(VOXEL_DATA.attachRle, W * H) : null;

  const depthMapCfg = VOXEL_DATA.depthMap;
  const hasDepthMap = !!(depthMapCfg && VOXEL_DATA.depthRle);
  const depthBytes = hasDepthMap ? decodeRle(VOXEL_DATA.depthRle, W * H) : null;
  const bgDepthBytes = hasDepthMap && VOXEL_DATA.bgDepthRle
    ? decodeRle(VOXEL_DATA.bgDepthRle, W * H)
    : depthBytes;

  const paletteRgb = (VOXEL_DATA.paletteHex || []).map((h) => parseHexRgb(h, [0, 0, 0]));
  const metaList = VOXEL_DATA.layerMeta;

  function depthByteToScaledZ(b) {
    const t = b / (depthMapCfg.levels || 95);
    return (depthMapCfg.zFar + t * (depthMapCfg.zNear - depthMapCfg.zFar)) * Z_SCALE;
  }

  function toWorldX(px) { return (px - W / 2 + 0.5) * PIXEL_SIZE; }
  function toWorldY(py) { return (H / 2 - py - 0.5) * PIXEL_SIZE; }

  function evalLayerZ(zRule, x, y) {
    if (typeof zRule === 'number') return zRule;
    if (!zRule || typeof zRule !== 'object') return 0;
    const u = x / W;
    const v = y / H;
    if (zRule.type === 'slope') {
      const val = zRule.axis === 'y' ? v : u;
      const span = (zRule.to - zRule.from) || 1;
      const t = Math.max(0, Math.min(1, (val - zRule.from) / span));
      let crossT = 1;
      if (zRule.crossAxis) {
        const cVal = zRule.crossAxis === 'y' ? v : u;
        const cSpan = (zRule.crossTo - zRule.crossFrom) || 1;
        crossT = Math.max(0, Math.min(1, (cVal - zRule.crossFrom) / cSpan));
      }
      return zRule.base + (zRule.delta * t * crossT);
    }
    if (zRule.type === 'dome') {
      const dx = (u - zRule.center[0]) / (zRule.radius[0] || 0.2);
      const dy = (v - zRule.center[1]) / (zRule.radius[1] || 0.2);
      const dome = Math.max(0, 1 - (dx * dx + dy * dy) * (zRule.falloff ?? 0.72));
      return zRule.base + dome * zRule.peak;
    }
    return 0;
  }

  function evalScaledZ(zRule, x, y) {
    return evalLayerZ(zRule, x, y) * Z_SCALE;
  }

  function getVoxelDepth(meta) {
    const raw = meta.depth ?? (meta.isHero ? 0.28 : 0.50);
    const px = PIXEL_SIZE / 0.04;
    return (meta.isHero
      ? Math.min(0.11, Math.max(0.06, raw * 0.30))
      : Math.min(0.14, Math.max(0.08, raw * 0.24))) * px;
  }

  function slopedOverlap(meta, x, y, wz, baseDepth) {
    if (!meta || typeof meta.z !== 'object' || meta.z === null) {
      return { depth: baseDepth, sMult: 1 };
    }
    let maxDz = 0;
    if (x > 0) maxDz = Math.max(maxDz, Math.abs(wz - evalScaledZ(meta.z, x - 1, y)));
    if (x + 1 < W) maxDz = Math.max(maxDz, Math.abs(wz - evalScaledZ(meta.z, x + 1, y)));
    if (y > 0) maxDz = Math.max(maxDz, Math.abs(wz - evalScaledZ(meta.z, x, y - 1)));
    if (y + 1 < H) maxDz = Math.max(maxDz, Math.abs(wz - evalScaledZ(meta.z, x, y + 1)));
    if (maxDz <= 0.0005) return { depth: baseDepth, sMult: 1 };
    const maxRadialSep = Math.max(Math.abs(toWorldX(x)), Math.abs(toWorldY(y))) * maxDz / CAM_Z0;
    const denom = Math.max(1e-4, PIXEL_SIZE * ((CAM_Z0 - wz) / CAM_Z0));
    return {
      depth: Math.max(baseDepth, maxDz + 0.045),
      sMult: 1 + Math.min(0.35, maxRadialSep / denom),
    };
  }

  function continuousOverlap(grid, layerMatch, x, y, wz, baseDepth) {
    let maxDz = 0;
    const isHeroLayer = layerMatch !== null && !!metaList[layerMatch]?.isHero;
    const maxBridgeDz = isHeroLayer ? 0.45 : 0.20;
    const maxDepthCap = isHeroLayer ? 0.48 : 0.28;
    const checkNbr = (nx, ny) => {
      const ni = ny * W + nx;
      if (layerMatch !== null && layerGrid[ni] !== layerMatch) return;
      const dz = wz - grid[ni];
      if (dz > 0 && dz <= maxBridgeDz && dz > maxDz) maxDz = dz;
    };
    if (x > 0) checkNbr(x - 1, y);
    if (x + 1 < W) checkNbr(x + 1, y);
    if (y > 0) checkNbr(x, y - 1);
    if (y + 1 < H) checkNbr(x, y + 1);
    if (x > 0 && y > 0) checkNbr(x - 1, y - 1);
    if (x + 1 < W && y > 0) checkNbr(x + 1, y - 1);
    if (x > 0 && y + 1 < H) checkNbr(x - 1, y + 1);
    if (x + 1 < W && y + 1 < H) checkNbr(x + 1, y + 1);
    if (maxDz <= 0.0005) return { depth: baseDepth, sMult: 1 };
    const maxRadialSep = Math.max(Math.abs(toWorldX(x)), Math.abs(toWorldY(y))) * maxDz / CAM_Z0;
    const denom = Math.max(1e-4, PIXEL_SIZE * ((CAM_Z0 - wz) / CAM_Z0));
    return {
      depth: Math.max(baseDepth, Math.min(maxDepthCap, maxDz + 0.048)),
      sMult: 1 + Math.min(0.85, (2.1 * maxRadialSep) / denom),
    };
  }

  const zGrid = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const m = metaList[layerGrid[i]] || metaList[0];
      zGrid[i] = hasDepthMap ? depthByteToScaledZ(depthBytes[i]) : evalScaledZ(m.z, x, y);
    }
  }

  const bgDepthGrid = hasDepthMap ? new Float32Array(W * H) : null;
  if (hasDepthMap) {
    for (let i = 0; i < W * H; i++) {
      const rawWz = depthByteToScaledZ(bgDepthBytes[i]);
      bgDepthGrid[i] = metaList[layerGrid[i]]?.isHero ? Math.min(rawWz, zGrid[i] - 0.02) : rawWz;
    }
  }

  const voxels = [];
  const heroBounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity, count: 0 };

  function pushVoxel(x, y, z, s, depth, colorIdx, isHero) {
    const rgb = paletteRgb[colorIdx] || [0, 0, 0];
    const hx = PIXEL_SIZE * s * 0.5;
    const hy = PIXEL_SIZE * s * 0.5;
    const hz = depth * 0.5;
    voxels.push({ x, y, z, hx, hy, hz, r: rgb[0], g: rgb[1], b: rgb[2] });
    if (isHero) {
      if (x - hx < heroBounds.minX) heroBounds.minX = x - hx;
      if (x + hx > heroBounds.maxX) heroBounds.maxX = x + hx;
      if (y - hy < heroBounds.minY) heroBounds.minY = y - hy;
      if (y + hy > heroBounds.maxY) heroBounds.maxY = y + hy;
      if (z - hz < heroBounds.minZ) heroBounds.minZ = z - hz;
      if (z + hz > heroBounds.maxZ) heroBounds.maxZ = z + hz;
      heroBounds.count++;
    }
  }

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const lIdx = layerGrid[i];
      const meta = metaList[lIdx] || metaList[0];
      const wx = toWorldX(x);
      const wy = toWorldY(y);
      const wz = zGrid[i];
      const pScale = (CAM_Z0 - wz) / CAM_Z0;
      const ov = hasDepthMap
        ? (!meta.isHero && bgDepthGrid
            ? continuousOverlap(bgDepthGrid, null, x, y, wz, getVoxelDepth(meta))
            : continuousOverlap(zGrid, lIdx, x, y, wz, getVoxelDepth(meta)))
        : slopedOverlap(meta, x, y, wz, getVoxelDepth(meta));
      let depth = ov.depth;

      if (attachGrid && attachGrid[i]) {
        if (!hideSubject) {
          pushVoxel(wx * pScale, wy * pScale, wz - depth * 0.5, pScale * ov.sMult, depth, idxGrid[i], true);
        }
        const fillIdx = bgFillGrid[i];
        if (fillIdx !== 255) {
          const fillLayerIdx = bgFillLayerGrid[i];
          const fillMeta = metaList[fillLayerIdx] || metaList[0];
          const fz = wz - 0.012;
          const fpScale = (CAM_Z0 - fz) / CAM_Z0;
          const fBaseDepth = Math.max(getVoxelDepth(fillMeta), 0.08 * (PIXEL_SIZE / 0.04));
          const fov = hasDepthMap
            ? continuousOverlap(bgDepthGrid, null, x, y, fz, fBaseDepth)
            : slopedOverlap(fillMeta, x, y, fz, fBaseDepth);
          pushVoxel(wx * fpScale, wy * fpScale, fz - fov.depth * 0.5, fpScale * fov.sMult, fov.depth, fillIdx, false);
        }
      } else if (!meta.isHero) {
        pushVoxel(wx * pScale, wy * pScale, wz - depth * 0.5, pScale * ov.sMult, depth, idxGrid[i], false);
      } else {
        const fillIdx = bgFillGrid[i];
        if (fillIdx !== 255) {
          const fillLayerIdx = bgFillLayerGrid[i];
          const fillMeta = metaList[fillLayerIdx] || metaList[0];
          const fz = hasDepthMap
            ? bgDepthGrid[i]
            : Math.min(evalScaledZ(fillMeta.z, x, y), wz - 0.004);
          const fpScale = (CAM_Z0 - fz) / CAM_Z0;
          const fBaseDepth = Math.max(getVoxelDepth(fillMeta), 0.08 * (PIXEL_SIZE / 0.04));
          const fov = hasDepthMap
            ? continuousOverlap(bgDepthGrid, null, x, y, fz, fBaseDepth)
            : slopedOverlap(fillMeta, x, y, fz, fBaseDepth);
          pushVoxel(wx * fpScale, wy * fpScale, fz - fov.depth * 0.5, fpScale * fov.sMult, fov.depth, fillIdx, false);
        }

        if (!hideSubject) {
          let maxHeroDz = 0;
          for (let dy = -1; dy <= 1; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= H) continue;
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = x + dx;
              if (nx < 0 || nx >= W) continue;
              const ni = ny * W + nx;
              if (layerGrid[ni] === lIdx) continue;
              const nMeta = metaList[layerGrid[ni]] || metaList[0];
              if (!nMeta.isHero) continue;
              const dz = wz - zGrid[ni];
              if (dz > 0.005 && dz <= 0.62 && dz > maxHeroDz) {
                maxHeroDz = dz;
              }
            }
          }
          if (maxHeroDz > 0) {
            depth = Math.max(depth, Math.min(0.64, maxHeroDz + 0.06));
          }
          pushVoxel(wx * pScale, wy * pScale, wz - depth * 0.5, pScale * ov.sMult, depth, idxGrid[i], true);
        }
      }
    }
  }

  for (const entry of (VOXEL_DATA.extraBgLayers || [])) {
    const eGrid = decodeRle(entry.rle, W * H);
    const eMeta = metaList[entry.layerIdx] || metaList[0];
    const eBaseDepth = Math.max(getVoxelDepth(eMeta), 0.08 * (PIXEL_SIZE / 0.04));
    const eDepthBytes = hasDepthMap && entry.depthRle ? decodeRle(entry.depthRle, W * H) : null;
    const eDepthGrid = eDepthBytes ? new Float32Array(W * H) : null;
    if (eDepthGrid) {
      for (let i = 0; i < W * H; i++) eDepthGrid[i] = depthByteToScaledZ(eDepthBytes[i]);
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const idx = eGrid[i];
        if (idx === 255) continue;
        const lMeta = metaList[layerGrid[i]];
        const surfaceBgLayer = (lMeta?.isHero || lMeta?.plateRemoved) ? bgFillLayerGrid[i] : layerGrid[i];
        let wz;
        let eov;
        if (eDepthGrid) {
          const closerZ = (entry.layerIdx < surfaceBgLayer && bgDepthGrid)
            ? Math.min(zGrid[i], bgDepthGrid[i])
            : zGrid[i];
          wz = entry.layerIdx < surfaceBgLayer
            ? Math.min(eDepthGrid[i], closerZ - 0.06)
            : eDepthGrid[i];
          eov = continuousOverlap(eDepthGrid, null, x, y, wz, eBaseDepth);
        } else if (hasDepthMap && bgDepthGrid) {
          if (entry.layerIdx === surfaceBgLayer) {
            wz = bgDepthGrid[i];
            eov = continuousOverlap(bgDepthGrid, null, x, y, wz, eBaseDepth);
          } else {
            const gap = Math.max(1, surfaceBgLayer - entry.layerIdx);
            wz = Math.min(bgDepthGrid[i] - 0.28 * gap, zGrid[i] - 0.28 * gap, evalScaledZ(eMeta.z, x, y));
            eov = { depth: eBaseDepth, sMult: 1 };
          }
        } else {
          wz = Math.min(evalScaledZ(eMeta.z, x, y), zGrid[i] - 0.004);
          eov = slopedOverlap(eMeta, x, y, wz, eBaseDepth);
        }
        const pScale = (CAM_Z0 - wz) / CAM_Z0;
        pushVoxel(
          toWorldX(x) * pScale,
          toWorldY(y) * pScale,
          wz - eov.depth * 0.5,
          pScale * eov.sMult,
          eov.depth,
          idx,
          false
        );
      }
    }
  }

  // Subject-grounding check: compare bottommost non-cropped hero contact rows vs underlying ground
  const contactDzs = [];
  for (let x = 0; x < W; x++) {
    let yBot = -1;
    for (let y = H - 1; y >= 0; y--) {
      if (metaList[layerGrid[y * W + x]]?.isHero) {
        yBot = y;
        break;
      }
    }
    if (yBot < 0 || yBot >= H - 8) continue;
    const gy = Math.min(H - 1, yBot + 2);
    const gi = gy * W + x;
    if (metaList[layerGrid[gi]]?.isHero) continue;
    const zHero = zGrid[yBot * W + x];
    const zGround = bgDepthGrid ? bgDepthGrid[gi] : zGrid[gi];
    contactDzs.push(zHero - zGround);
  }
  contactDzs.sort((a, b) => a - b);
  const groundContactCols = contactDzs.length;
  const p20ContactDz = groundContactCols > 0
    ? Number(contactDzs[Math.floor(groundContactCols * 0.2)].toFixed(3))
    : 0;
  const medianContactDz = groundContactCols > 0
    ? Number(contactDzs[Math.floor(groundContactCols * 0.5)].toFixed(3))
    : 0;
  const p90ContactDz = groundContactCols > 0
    ? Number(contactDzs[Math.min(groundContactCols - 1, Math.floor(groundContactCols * 0.9))].toFixed(3))
    : 0;
  const grounding = {
    groundContactCols,
    p20ContactDz,
    medianContactDz,
    p90ContactDz,
    floatingWarning: groundContactCols >= 15 && p20ContactDz > 0.25 && medianContactDz > 0.35,
  };

  return { W, H, PIXEL_SIZE, WORLD_H, CAM_Z0, voxels, heroBounds, grounding };
}

function makeCameraBasis(az, pol, radius, target = [0, 0, 0]) {
  const phi = Math.PI / 2 + pol;
  const sinPhi = Math.sin(phi);
  const camX = target[0] + radius * sinPhi * Math.sin(az);
  const camY = target[1] + radius * Math.cos(phi);
  const camZ = target[2] + radius * sinPhi * Math.cos(az);

  // forward = normalize(target - cam)
  let fx = target[0] - camX;
  let fy = target[1] - camY;
  let fz = target[2] - camZ;
  const fLen = Math.hypot(fx, fy, fz) || 1;
  fx /= fLen; fy /= fLen; fz /= fLen;

  // right = normalize(forward x up(0,1,0)) = (-fz, 0, fx)
  let rx = -fz;
  let ry = 0;
  let rz = fx;
  const rLen = Math.hypot(rx, rz) || 1;
  rx /= rLen; rz /= rLen;

  // camUp = right x forward
  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  return { camX, camY, camZ, rx, ry, rz, ux, uy, uz, fx, fy, fz };
}

function computeZoomTransform(tileW, tileH, cam, heroBounds, fovDeg = 35) {
  const tanHalfY = Math.tan((fovDeg * Math.PI / 180) * 0.5);
  const aspect = tileW / tileH;
  const tanHalfX = tanHalfY * aspect;

  if (!heroBounds || heroBounds.count === 0) {
    return {
      projX: (vx, vz) => (0.5 + 0.5 * (vx / (vz * tanHalfX))) * tileW,
      projY: (vy, vz) => (0.5 - 0.5 * (vy / (vz * tanHalfY))) * tileH,
    };
  }

  // Project the 8 corners of heroBounds at front camera to find NDC bounds
  let minNdcX = Infinity, maxNdcX = -Infinity;
  let minNdcY = Infinity, maxNdcY = -Infinity;
  const xs = [heroBounds.minX, heroBounds.maxX];
  const ys = [heroBounds.minY, heroBounds.maxY];
  const zs = [heroBounds.minZ, heroBounds.maxZ];

  for (const wx of xs) {
    for (const wy of ys) {
      for (const wz of zs) {
        const dx = wx - cam.camX;
        const dy = wy - cam.camY;
        const dz = wz - cam.camZ;
        const vx = dx * cam.rx + dy * cam.ry + dz * cam.rz;
        const vy = dx * cam.ux + dy * cam.uy + dz * cam.uz;
        const vz = Math.max(0.1, dx * cam.fx + dy * cam.fy + dz * cam.fz);
        const ndcX = vx / (vz * tanHalfX);
        const ndcY = vy / (vz * tanHalfY);
        if (ndcX < minNdcX) minNdcX = ndcX;
        if (ndcX > maxNdcX) maxNdcX = ndcX;
        if (ndcY < minNdcY) minNdcY = ndcY;
        if (ndcY > maxNdcY) maxNdcY = ndcY;
      }
    }
  }

  const spanX = Math.max(0.05, maxNdcX - minNdcX);
  const spanY = Math.max(0.05, maxNdcY - minNdcY);
  const pad = 1.24; // ~12% margin each side
  const scale = Math.min(2 / (spanX * pad), 2 / (spanY * pad));
  const cx = 0.5 * (minNdcX + maxNdcX);
  const cy = 0.5 * (minNdcY + maxNdcY);

  return {
    projX: (vx, vz) => (0.5 + 0.5 * ((vx / (vz * tanHalfX) - cx) * scale)) * tileW,
    projY: (vy, vz) => (0.5 - 0.5 * ((vy / (vz * tanHalfY) - cy) * scale)) * tileH,
  };
}

function rasterizeQuad(rgb, zbuf, W, H, p0, p1, p2, p3, cr, cg, cb) {
  const minX = Math.max(0, Math.floor(Math.min(p0[0], p1[0], p2[0], p3[0])));
  const maxX = Math.min(W - 1, Math.ceil(Math.max(p0[0], p1[0], p2[0], p3[0])));
  const minY = Math.max(0, Math.floor(Math.min(p0[1], p1[1], p2[1], p3[1])));
  const maxY = Math.min(H - 1, Math.ceil(Math.max(p0[1], p1[1], p2[1], p3[1])));
  if (minX > maxX || minY > maxY) return;

  // Rasterize 2 triangles: (p0, p1, p2) and (p0, p2, p3)
  rasterTri(rgb, zbuf, W, minX, maxX, minY, maxY, p0, p1, p2, cr, cg, cb);
  rasterTri(rgb, zbuf, W, minX, maxX, minY, maxY, p0, p2, p3, cr, cg, cb);
}

function rasterTri(rgb, zbuf, W, minX, maxX, minY, maxY, a, b, c, cr, cg, cb) {
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area) < 1e-6) return;
  const invArea = 1 / area;
  const sign = area > 0 ? 1 : -1;

  for (let py = minY; py <= maxY; py++) {
    const sy = py + 0.5;
    for (let px = minX; px <= maxX; px++) {
      const sx = px + 0.5;
      const w0 = ((b[0] - sx) * (c[1] - sy) - (b[1] - sy) * (c[0] - sx)) * sign;
      if (w0 < -1e-4) continue;
      const w1 = ((c[0] - sx) * (a[1] - sy) - (c[1] - sy) * (a[0] - sx)) * sign;
      if (w1 < -1e-4) continue;
      const w2 = ((a[0] - sx) * (b[1] - sy) - (a[1] - sy) * (b[0] - sx)) * sign;
      if (w2 < -1e-4) continue;

      const u = w0 * invArea * sign;
      const v = w1 * invArea * sign;
      const w = 1 - u - v;
      const z = u * a[2] + v * b[2] + w * c[2];
      const idx = py * W + px;
      if (z < zbuf[idx]) {
        zbuf[idx] = z;
        const p = idx * 3;
        rgb[p] = cr;
        rgb[p + 1] = cg;
        rgb[p + 2] = cb;
      }
    }
  }
}

function countInteriorCracks(zbuf, rgb, W, H, highlightCracks) {
  const rowMin = new Int32Array(H).fill(W);
  const rowMax = new Int32Array(H).fill(-1);
  const colMin = new Int32Array(W).fill(H);
  const colMax = new Int32Array(W).fill(-1);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (zbuf[y * W + x] < Infinity) {
        if (x < rowMin[y]) rowMin[y] = x;
        if (x > rowMax[y]) rowMax[y] = x;
        if (y < colMin[x]) colMin[x] = y;
        if (y > colMax[x]) colMax[x] = y;
      }
    }
  }
  let cracks = 0;
  for (let y = 1; y < H - 1; y++) {
    if (rowMax[y] <= rowMin[y]) continue;
    for (let x = rowMin[y] + 1; x < rowMax[y]; x++) {
      const idx = y * W + x;
      if (zbuf[idx] === Infinity && y > colMin[x] && y < colMax[x]) {
        cracks++;
        if (highlightCracks) {
          rgb[idx * 3] = 255;
          rgb[idx * 3 + 1] = 0;
          rgb[idx * 3 + 2] = 255;
        }
      }
    }
  }
  return cracks;
}

function renderTile(sceneData, az, pol, tileW, tileH, bgRgb, zoomTransform, highlightCracks) {
  const { CAM_Z0, voxels } = sceneData;
  const cam = makeCameraBasis(az, pol, CAM_Z0);
  const tanHalfY = Math.tan((35 * Math.PI / 180) * 0.5);
  const tanHalfX = tanHalfY * (tileW / tileH);

  const projX = zoomTransform ? zoomTransform.projX : (vx, vz) => (0.5 + 0.5 * (vx / (vz * tanHalfX))) * tileW;
  const projY = zoomTransform ? zoomTransform.projY : (vy, vz) => (0.5 - 0.5 * (vy / (vz * tanHalfY))) * tileH;

  const rgb = new Uint8Array(tileW * tileH * 3);
  const zbuf = new Float32Array(tileW * tileH);
  zbuf.fill(Infinity);
  for (let i = 0; i < tileW * tileH; i++) {
    rgb[i * 3] = bgRgb[0];
    rgb[i * 3 + 1] = bgRgb[1];
    rgb[i * 3 + 2] = bgRgb[2];
  }

  const projectPt = (wx, wy, wz) => {
    const dx = wx - cam.camX;
    const dy = wy - cam.camY;
    const dz = wz - cam.camZ;
    const vx = dx * cam.rx + dy * cam.ry + dz * cam.rz;
    const vy = dx * cam.ux + dy * cam.uy + dz * cam.uz;
    const vz = dx * cam.fx + dy * cam.fy + dz * cam.fz;
    if (vz <= 0.05) return null;
    return [projX(vx, vz), projY(vy, vz), vz];
  };

  for (let i = 0; i < voxels.length; i++) {
    const v = voxels[i];
    const x0 = v.x - v.hx, x1 = v.x + v.hx;
    const y0 = v.y - v.hy, y1 = v.y + v.hy;
    const z0 = v.z - v.hz, z1 = v.z + v.hz;

    // 1. Front (+Z) face
    if (cam.camZ > z1) {
      const p00 = projectPt(x0, y0, z1);
      const p10 = projectPt(x1, y0, z1);
      const p11 = projectPt(x1, y1, z1);
      const p01 = projectPt(x0, y1, z1);
      if (p00 && p10 && p11 && p01) {
        if (!(Math.max(p00[0], p10[0], p11[0], p01[0]) < 0 ||
              Math.min(p00[0], p10[0], p11[0], p01[0]) >= tileW ||
              Math.max(p00[1], p10[1], p11[1], p01[1]) < 0 ||
              Math.min(p00[1], p10[1], p11[1], p01[1]) >= tileH)) {
          rasterizeQuad(rgb, zbuf, tileW, tileH, p00, p10, p11, p01, v.r, v.g, v.b);
        }
      }
    }

    // 2. X side face facing camera
    if (cam.camX > x1) {
      const p00 = projectPt(x1, y0, z0);
      const p10 = projectPt(x1, y0, z1);
      const p11 = projectPt(x1, y1, z1);
      const p01 = projectPt(x1, y1, z0);
      if (p00 && p10 && p11 && p01) {
        rasterizeQuad(
          rgb, zbuf, tileW, tileH, p00, p10, p11, p01,
          Math.round(v.r * 0.86), Math.round(v.g * 0.86), Math.round(v.b * 0.86)
        );
      }
    } else if (cam.camX < x0) {
      const p00 = projectPt(x0, y0, z0);
      const p10 = projectPt(x0, y0, z1);
      const p11 = projectPt(x0, y1, z1);
      const p01 = projectPt(x0, y1, z0);
      if (p00 && p10 && p11 && p01) {
        rasterizeQuad(
          rgb, zbuf, tileW, tileH, p00, p10, p11, p01,
          Math.round(v.r * 0.86), Math.round(v.g * 0.86), Math.round(v.b * 0.86)
        );
      }
    }

    // 3. Y top/bottom face facing camera
    if (cam.camY > y1) {
      const p00 = projectPt(x0, y1, z0);
      const p10 = projectPt(x1, y1, z0);
      const p11 = projectPt(x1, y1, z1);
      const p01 = projectPt(x0, y1, z1);
      if (p00 && p10 && p11 && p01) {
        rasterizeQuad(
          rgb, zbuf, tileW, tileH, p00, p10, p11, p01,
          Math.round(v.r * 0.90), Math.round(v.g * 0.90), Math.round(v.b * 0.90)
        );
      }
    } else if (cam.camY < y0) {
      const p00 = projectPt(x0, y0, z0);
      const p10 = projectPt(x1, y0, z0);
      const p11 = projectPt(x1, y0, z1);
      const p01 = projectPt(x0, y0, z1);
      if (p00 && p10 && p11 && p01) {
        rasterizeQuad(
          rgb, zbuf, tileW, tileH, p00, p10, p11, p01,
          Math.round(v.r * 0.90), Math.round(v.g * 0.90), Math.round(v.b * 0.90)
        );
      }
    }
  }

  const bgCrackPixels = countInteriorCracks(zbuf, rgb, tileW, tileH, highlightCracks);
  return { rgb, bgCrackPixels };
}

function main() {
  const args = parseArgs(process.argv);
  if ((!args.html && !args.payload) || !args.out) {
    console.error('Usage: node render_orbit_sheet.mjs (--html <index.html> | --payload <payload.json>) --out <out.png> [--tile-w 360] [--zoom-hero] [--hide-subject] [--highlight-cracks] [--hard-orbit] [--az 0.28] [--pol 0.2136]');
    process.exit(1);
  }

  const VOXEL_DATA = args.payload
    ? JSON.parse(fs.readFileSync(args.payload, 'utf8'))
    : extractVoxelDataFromHtml(fs.readFileSync(args.html, 'utf8'));

  const hideSubject = !!args['hide-subject'];
  const zoomHero = !!args['zoom-hero'];
  const hardOrbit = !!args['hard-orbit'];
  const azMax = args.az !== undefined ? parseFloat(args.az) : (hardOrbit ? 0.40 : 0.28);
  const polMax = args.pol !== undefined ? parseFloat(args.pol) : (hardOrbit ? 0.095 * Math.PI : 0.068 * Math.PI);

  const sceneData = buildVoxels(VOXEL_DATA, hideSubject);
  const { W, H, CAM_Z0, heroBounds } = sceneData;
  const defaultTileW = W >= H ? 360 : 280;
  const tileW = args['tile-w'] ? parseInt(args['tile-w'], 10) : defaultTileW;
  const tileH = Math.max(1, Math.round(tileW * H / W));
  const bgRgb = parseHexRgb(VOXEL_DATA.ui?.bgColor, [12, 15, 20]);

  const frontCam = makeCameraBasis(0, 0, CAM_Z0);
  const zoomTransform = zoomHero ? computeZoomTransform(tileW, tileH, frontCam, heroBounds) : null;

  const azVals = [-azMax, 0, azMax];
  const polVals = [-polMax, 0, polMax];
  const gap = 2;
  const sheetW = tileW * 3 + gap * 2;
  const sheetH = tileH * 3 + gap * 2;
  const sheetRgb = new Uint8Array(sheetW * sheetH * 3);
  // Fill sheet with dark separator color (#24242c)
  for (let i = 0; i < sheetW * sheetH; i++) {
    sheetRgb[i * 3] = 36;
    sheetRgb[i * 3 + 1] = 36;
    sheetRgb[i * 3 + 2] = 44;
  }

  const highlightCracks = !!args['highlight-cracks'];
  let bgCrackPixels = 0;
  const t0 = Date.now();
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const { rgb: tileRgb, bgCrackPixels: tileCracks } = renderTile(
        sceneData, azVals[c], polVals[r], tileW, tileH, bgRgb, zoomTransform, highlightCracks
      );
      bgCrackPixels += tileCracks;
      const ox = c * (tileW + gap);
      const oy = r * (tileH + gap);
      for (let y = 0; y < tileH; y++) {
        const srcRow = y * tileW * 3;
        const dstRow = ((oy + y) * sheetW + ox) * 3;
        sheetRgb.set(tileRgb.subarray(srcRow, srcRow + tileW * 3), dstRow);
      }
    }
  }

  writeRgbPng(args.out, sheetW, sheetH, sheetRgb);
  console.log(JSON.stringify({
    out: args.out,
    grid: [W, H],
    voxels: sceneData.voxels.length,
    tile: [tileW, tileH],
    sheet: [sheetW, sheetH],
    zoomHero,
    hideSubject,
    bgCrackPixels,
    grounding: sceneData.grounding,
    ms: Date.now() - t0,
  }));
}

main();
