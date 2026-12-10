#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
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

function usage() {
  console.error(
    'Usage: generate_assets.mjs --mode <pixel-art|bg-plate|bg-patch|decompose|cutout> --input <path> ' +
    '(--out <path> | --out-dir <dir>) ' +
    '[--provider auto|gemini|vertex|openai] [--project <gcp-project>] [--model <model>] ' +
    '[--aspect <3:2|2:3|1:1|4:3|3:4>] [--size <1K|2K|4K|8K>] [--background <auto|transparent|opaque>] ' +
    '[--mask <binary-mask.png>] [--extend <auto|top|bottom|both>] [--rect <u0,v0,u1,v1>] ' +
    '[--prompt "<custom prompt>"] [--extra "<additional scene notes>"] [--dry-run]'
  );
}

const args = parseArgs(process.argv);
const mode = args.mode;
const validModes = ['pixel-art', 'bg-plate', 'bg-patch', 'decompose', 'cutout'];
if (!mode || !validModes.includes(mode) || !args.input || (!args.out && !args['out-dir'])) {
  usage();
  process.exit(1);
}

const inputPath = path.resolve(args.input);
const outPath = args.out ? path.resolve(args.out) : null;
const outDir = args['out-dir'] ? path.resolve(args['out-dir']) : (outPath ? path.dirname(outPath) : null);
const maskPath = args.mask ? path.resolve(args.mask) : null;

if (!fs.existsSync(inputPath)) {
  console.error(`Input image not found: ${inputPath}`);
  process.exit(1);
}
if (maskPath && !fs.existsSync(maskPath)) {
  console.error(`Mask image not found: ${maskPath}`);
  process.exit(1);
}

function detectMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

function extFromMime(mime) {
  if (mime === 'image/png') return '.png';
  if (mime === 'image/webp') return '.webp';
  return '.jpg';
}

function defaultPrompt(modeVal, aspectVal, extraVal, rectVal, extendVal, hasMask) {
  const aspectHint = aspectVal ? `exact ${aspectVal} framing` : 'the exact same aspect ratio and framing';
  let extendHint = '';
  if (modeVal === 'pixel-art' && extendVal) {
    const dirDesc =
      extendVal === 'top' ? 'the top edge' :
      extendVal === 'bottom' ? 'the bottom edge' :
      extendVal === 'both' ? 'both the top and bottom edges' :
      'the top and/or bottom edges (whichever looks most natural and balanced for the composition)';
    extendHint =
      ` Do NOT crop the left/right sides or stretch/squash the subject to reach ${aspectVal || 'the target'} aspect ratio; ` +
      `preserve 100% of the reference photo's composition and seamlessly outpaint/extend ${dirDesc} ` +
      `with matching scene environment, lighting, and pixel clusters so the framing feels completely natural.`;
  }
  let base;
  if (modeVal === 'pixel-art') {
    base =
      `Completely re-illustrate this entire reference photo from scratch as a charming, hand-drawn 16-bit SNES / GBA ` +
      `indie-game pixel-art painting in the exact visual style of Coffee Talk, Eastward, and A Space for the Unbound ` +
      `(${aspectHint}, zero borders, zero frames, zero text or watermarks).${extendHint} ` +
      `CRITICAL: Lock EVERY single object — foreground subjects, skin/fur, hair, clothing, furniture, railings, grass/floor, ` +
      `architecture, distant buildings/people, lights, sky, and clouds — onto ONE uniform chunky logical pixel grid ` +
      `(crisp visible square pixel blocks everywhere, zero smooth anti-aliased vector lines, zero anime cel-art outlines). ` +
      `Shade with clean, flat, intentional hand-placed pixel clusters and smooth warm cohesive color bands — ` +
      `NO checkerboard or Bayer dithering noise on skin or fur, NO photographic lens blur or hazy bokeh, NO pixelated-photo ` +
      `filter, and NO harsh heavy black sticker outlines. Use subtle warm hue-shifted selective outlines (sel-out) and rich, ` +
      `vibrant lighting while faithfully preserving layout, pose, expression, and likeness. Re-illustrate background elements ` +
      `(bricks, diners, foliage, lights, skyline) as crisp hand-drawn pixel art rather than blurry photos. ` +
      `Omit loose distracting clutter (such as stray cables or power cords) if present.`;
  } else if (modeVal === 'bg-plate') {
    if (hasMask) {
      base =
        `Edit ONLY the white masked region of this pixel-art image while leaving all black unmasked areas ` +
        `completely unchanged. Completely remove every foreground subject, cast shadow, prop, and edge-occluding ` +
        `frame inside the white mask. Fill the masked region seamlessly with the background walls, sky, railings, ` +
        `foliage, or floor behind them using the exact same crisp square pixel clusters, palette, and lighting — ` +
        `no leftover subject outlines, shadows, or ghosting.`;
    } else {
      base =
        `Generate an aligned 16-bit SNES-era pixel-art background plate (${aspectHint}) matching the exact same ` +
        `pixel-art style, palette, sky, clouds, hills/buildings, foliage, and floor/deck pattern as the input image ` +
        `with 1:1 pixel alignment on all unoccluded areas: pixels that stay must be copied, not redrawn. Completely ` +
        `remove every foreground subject, furniture, sculpture, and edge-occluding frame or pillar. Fill what they ` +
        `covered seamlessly with the sky, walls, railings, foliage, or floor behind them using matching pixel clusters ` +
        `and lighting — no leftover subject outlines, shadows, or ghosting.`;
    }
  } else if (modeVal === 'decompose') {
    base =
      `Decompose this pixel-art scene into separate full-canvas raster PNG layers in back-to-front order, ` +
      `preserving exact 1:1 pixel canvas alignment, scale, palette, and crisp square pixel clusters across every layer. ` +
      `First return Layer 0 as one opaque, cleanly inpainted background plate with all foreground subjects, ` +
      `their cast shadows, and any edge-occluding foreground frames completely removed and seamlessly filled. ` +
      `Then return each major foreground/midground subject or foreground frame as its own separate RGBA PNG layer ` +
      `on a fully transparent background, locked to its exact original position and scale with clean pixel edges ` +
      `and zero leftover background halo.`;
  } else if (modeVal === 'cutout') {
    base =
      `Isolate the foreground subject of this pixel-art image onto a fully transparent RGBA background, ` +
      `preserving 1:1 pixel alignment, scale, crisp square pixel clusters, and delicate edge details ` +
      `(hair, fur wisps, ears, paws/feet, glassware) with zero background halo.`;
  } else {
    const regionDesc = hasMask
      ? 'inside the white binary mask region'
      : (rectVal
        ? `inside normalized region [${rectVal}] (0,0 = top-left, 1,1 = bottom-right)`
        : 'in the defective occluded region described below');
    base =
      `Keep the entire input pixel-art image 1:1 aligned and completely unchanged (${aspectHint}) EXCEPT ` +
      `${regionDesc}. Inside that target patch only, seamlessly repaint and repair any smeared stripes, ` +
      `repeating tile artifacts, warped geometry, or subject ghosts using the exact same crisp square pixel clusters, ` +
      `palette, lighting, and surrounding texture continuity so the repaired area looks natural and hand-authored.`;
  }
  return extraVal ? `${base}\n\nScene specifics: ${extraVal}` : base;
}

const aspect = args.aspect && ['3:2', '2:3', '1:1', '4:3', '3:4'].includes(args.aspect) ? args.aspect : null;
const extend = args.extend && ['auto', 'top', 'bottom', 'both'].includes(args.extend) ? args.extend : null;
const imageSize = args.size && ['1K', '2K', '4K', '8K'].includes(args.size.toUpperCase()) ? args.size.toUpperCase() : null;
const rawBg = args.background ? args.background.toUpperCase() : null;
const background = rawBg && ['AUTO', 'TRANSPARENT', 'OPAQUE'].includes(rawBg)
  ? rawBg
  : (mode === 'cutout' ? 'TRANSPARENT' : (mode === 'decompose' ? 'AUTO' : null));
const rect = args.rect || null;
const prompt = args.prompt || defaultPrompt(mode, aspect, args.extra, rect, extend, !!maskPath);
const mimeType = detectMimeType(inputPath);
const dryRun = args['dry-run'] === 'true';

const vertexKey = process.env.VERTEX_API_KEY || process.env.GOOGLE_CLOUD_API_KEY || '';
const geminiKey = process.env.GOOGLE_GENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '';
const openaiKey = process.env.OPENAI_API_KEY || '';
const gcpProject = args.project || process.env.GOOGLE_CLOUD_PROJECT || process.env.VERTEX_PROJECT || '';

let provider = (args.provider || 'auto').toLowerCase();
if (!['auto', 'gemini', 'vertex', 'openai'].includes(provider)) {
  console.error(`Unsupported --provider "${provider}". Use auto, gemini, vertex, or openai.`);
  process.exit(1);
}
if (provider === 'auto') {
  if (process.env.GOOGLE_GENAI_API_KEY) provider = 'gemini';
  else if (vertexKey) provider = 'vertex';
  else if (geminiKey) provider = 'gemini';
  else if (openaiKey) provider = 'openai';
  else if (dryRun) provider = 'gemini';
  else {
    console.error(
      'Missing API key for image generation. Set VERTEX_API_KEY (or GOOGLE_CLOUD_API_KEY) for Vertex AI, ' +
      'GEMINI_API_KEY (or GOOGLE_API_KEY) for Gemini AI Studio, ' +
      'or OPENAI_API_KEY for OpenAI (or re-run with --dry-run to inspect the request configuration).'
    );
    process.exit(1);
  }
}

const model =
  args.model ||
  process.env.PIXEL_DIORAMA_IMAGE_MODEL ||
  ((provider === 'gemini' || provider === 'vertex') ? 'gemini-nano-banana-3' : 'gpt-image-1');

if (dryRun) {
  console.log(JSON.stringify({
    ok: true,
    dryRun: true,
    mode,
    provider,
    model,
    project: gcpProject || null,
    aspect: maskPath ? 'locked-to-base-image' : (aspect || 'preserve-input'),
    imageSize: imageSize || 'default-1K',
    background: background || 'default',
    mask: maskPath,
    rect,
    input: inputPath,
    out: outPath,
    outDir,
    mimeType,
    prompt,
  }, null, 2));
  process.exit(0);
}

const activeVertexKey = vertexKey || geminiKey;
if (provider === 'vertex' && !activeVertexKey) {
  console.error('VERTEX_API_KEY (or GOOGLE_CLOUD_API_KEY / GEMINI_API_KEY) is required when using --provider vertex.');
  process.exit(1);
}
if (provider === 'gemini' && !geminiKey) {
  console.error('GEMINI_API_KEY (or GOOGLE_API_KEY) is required when using --provider gemini.');
  process.exit(1);
}
if (provider === 'openai' && !openaiKey) {
  console.error('OPENAI_API_KEY is required when using --provider openai.');
  process.exit(1);
}
if (provider === 'openai' && (mode === 'decompose' || mode === 'cutout')) {
  console.error(`--mode ${mode} requires Gemini Nano Banana 3 (--provider gemini or vertex).`);
  process.exit(1);
}

const inputBuf = fs.readFileSync(inputPath);
const maskBuf = maskPath ? fs.readFileSync(maskPath) : null;

async function runGemini(isVertex = false) {
  const imageConfig = {};
  if (aspect && !maskPath) {
    imageConfig.aspectRatio = aspect;
  }
  if (background) {
    imageConfig.background = background;
  }
  if (imageSize && !(maskPath && (imageSize === '4K' || imageSize === '8K'))) {
    imageConfig.imageSize = imageSize;
  }

  const generationConfig = {
    responseModalities: ['TEXT', 'IMAGE'],
  };
  if (Object.keys(imageConfig).length > 0) {
    generationConfig.imageConfig = imageConfig;
  }

  const userParts = [{ text: prompt }];
  if (maskBuf) {
    userParts.push({
      inlineData: { mimeType, data: inputBuf.toString('base64') },
      imageMetadata: { referenceType: 'BASE_IMAGE' },
    });
    userParts.push({
      inlineData: { mimeType: 'image/png', data: maskBuf.toString('base64') },
      imageMetadata: { referenceType: 'MASK' },
    });
  } else {
    userParts.push({
      inlineData: { mimeType, data: inputBuf.toString('base64') },
    });
  }

  const payload = {
    contents: [{ role: 'user', parts: userParts }],
    generationConfig,
  };

  async function postGenerate(endpoint, apiKey) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text };
    }
    return { res, body };
  }

  let res;
  let body;
  if (isVertex) {
    const initialEndpoint = gcpProject
      ? `https://aiplatform.googleapis.com/v1/projects/${encodeURIComponent(gcpProject)}/locations/global/publishers/google/models/${encodeURIComponent(model)}:generateContent`
      : `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(model)}:generateContent`;
    ({ res, body } = await postGenerate(initialEndpoint, activeVertexKey));
    if (!res.ok && res.status === 404 && !gcpProject) {
      const m = JSON.stringify(body).match(/projects\/([a-zA-Z0-9_-]+)\/locations\//);
      if (m) {
        const globalEndpoint = `https://aiplatform.googleapis.com/v1/projects/${encodeURIComponent(m[1])}/locations/global/publishers/google/models/${encodeURIComponent(model)}:generateContent`;
        ({ res, body } = await postGenerate(globalEndpoint, activeVertexKey));
      }
    }
  } else {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    ({ res, body } = await postGenerate(endpoint, geminiKey));
  }

  if (!res.ok) {
    throw new Error(`${isVertex ? 'Vertex AI' : 'Gemini'} API error (${res.status}): ${JSON.stringify(body)}`);
  }

  const parts = body?.candidates?.[0]?.content?.parts || [];
  const images = [];
  const thoughtImages = [];
  const texts = [];
  for (const part of parts) {
    if (part.text && !part.thought) texts.push(part.text);
    const inline = part.inlineData || part.inline_data;
    if (!inline?.data) continue;
    const item = {
      buffer: Buffer.from(inline.data, 'base64'),
      outMime: inline.mimeType || inline.mime_type || 'image/png',
    };
    if (part.thought) thoughtImages.push(item);
    else images.push(item);
  }
  const finalImages = images.length > 0 ? images : thoughtImages;
  if (finalImages.length === 0) {
    throw new Error(`${isVertex ? 'Vertex AI' : 'Gemini'} response contained no image part: ${JSON.stringify(body)}`);
  }
  return {
    images: finalImages,
    texts,
    usageMetadata: body?.usageMetadata ?? null,
  };
}

async function runOpenAI() {
  const sizeMap = { '3:2': '1536x1024', '2:3': '1024x1536', '1:1': '1024x1024' };
  const form = new FormData();
  form.append('model', model);
  form.append('prompt', prompt);
  form.append('image', new Blob([inputBuf], { type: mimeType }), path.basename(inputPath));
  if (maskBuf) {
    form.append('mask', new Blob([maskBuf], { type: 'image/png' }), path.basename(maskPath));
  }
  if (aspect && sizeMap[aspect]) {
    form.append('size', sizeMap[aspect]);
  }
  const res = await fetch('https://api.openai.com/v1/images/edits', {
    method: 'POST',
    headers: { Authorization: `Bearer ${openaiKey}` },
    body: form,
  });
  const body = await res.json();
  if (!res.ok) {
    throw new Error(`OpenAI API error (${res.status}): ${JSON.stringify(body)}`);
  }
  const item = body?.data?.[0];
  if (item?.b64_json) {
    return {
      images: [{ buffer: Buffer.from(item.b64_json, 'base64'), outMime: 'image/png' }],
      texts: [],
      usageMetadata: null,
    };
  }
  if (item?.url) {
    const imgRes = await fetch(item.url);
    if (!imgRes.ok) throw new Error(`Failed downloading OpenAI result URL (${imgRes.status})`);
    return {
      images: [{
        buffer: Buffer.from(await imgRes.arrayBuffer()),
        outMime: imgRes.headers.get('content-type') || 'image/png',
      }],
      texts: [],
      usageMetadata: null,
    };
  }
  throw new Error(`OpenAI response contained no image data: ${JSON.stringify(body)}`);
}

function tryExtractAlpha(pngPath, outMaskPath) {
  const res = spawnSync('ffmpeg', [
    '-y', '-v', 'error', '-i', pngPath,
    '-vf', 'format=rgba,alphaextract',
    outMaskPath,
  ], { encoding: 'utf8' });
  return res.status === 0;
}

const result = provider === 'openai' ? await runOpenAI() : await runGemini(provider === 'vertex');

if (mode === 'decompose') {
  fs.mkdirSync(outDir, { recursive: true });
  const savedLayers = [];
  for (let i = 0; i < result.images.length; i++) {
    const img = result.images[i];
    const ext = extFromMime(img.outMime);
    const filename = i === 0 ? `layer_0_bg${ext}` : `layer_${i}${ext}`;
    const filePath = path.join(outDir, filename);
    fs.writeFileSync(filePath, img.buffer);
    let maskOut = null;
    if (i > 0 && img.outMime === 'image/png') {
      const candidateMask = path.join(outDir, `mask_layer_${i}.png`);
      if (tryExtractAlpha(filePath, candidateMask)) {
        maskOut = candidateMask;
      }
    }
    savedLayers.push({
      index: i,
      role: i === 0 ? 'background' : `foreground_${i}`,
      path: filePath,
      maskPath: maskOut,
      bytes: img.buffer.length,
      mimeType: img.outMime,
    });
  }
  if (outPath && result.images.length > 0) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, result.images[0].buffer);
  }
  console.log(JSON.stringify({
    ok: true,
    mode,
    provider,
    model,
    layerCount: savedLayers.length,
    layers: savedLayers,
    out: outPath,
    outDir,
    texts: result.texts,
    usageMetadata: result.usageMetadata ?? null,
  }, null, 2));
} else {
  const chosen = result.images[result.images.length - 1];
  const target = outPath || path.join(outDir, `out${extFromMime(chosen.outMime)}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, chosen.buffer);
  let maskOut = null;
  if (mode === 'cutout' && chosen.outMime === 'image/png') {
    const candidateMask = target.replace(/\.[^.]+$/, '_mask.png');
    if (tryExtractAlpha(target, candidateMask)) {
      maskOut = candidateMask;
    }
  }
  console.log(JSON.stringify({
    ok: true,
    mode,
    provider,
    model,
    out: target,
    maskOut,
    bytes: chosen.buffer.length,
    mimeType: chosen.outMime,
    usageMetadata: result.usageMetadata ?? null,
  }));
}
