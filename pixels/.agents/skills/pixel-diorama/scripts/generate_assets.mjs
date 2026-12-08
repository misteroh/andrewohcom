#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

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
    'Usage: generate_assets.mjs --mode <pixel-art|bg-plate|bg-patch> --input <path> --out <path> ' +
    '[--provider auto|gemini|vertex|openai] [--project <gcp-project>] [--model <model>] [--aspect <3:2|2:3|1:1|4:3|3:4>] ' +
    '[--extend <auto|top|bottom|both>] [--rect <u0,v0,u1,v1>] [--prompt "<custom prompt>"] [--extra "<additional scene notes>"] [--dry-run]'
  );
}

const args = parseArgs(process.argv);
const mode = args.mode;
if (!mode || !['pixel-art', 'bg-plate', 'bg-patch'].includes(mode) || !args.input || !args.out) {
  usage();
  process.exit(1);
}

const inputPath = path.resolve(args.input);
const outPath = path.resolve(args.out);
if (!fs.existsSync(inputPath)) {
  console.error(`Input image not found: ${inputPath}`);
  process.exit(1);
}

function detectMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

function defaultPrompt(modeVal, aspectVal, extraVal, rectVal, extendVal) {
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
      `Create a cute, charming, cozy high-resolution indie-game pixel-art illustration ` +
      `(similar to Coffee Talk / A Space for the Unbound) based faithfully on this reference photo ` +
      `(${aspectHint}, zero borders, zero frames, zero text or watermarks, crisp square pixel blocks, ` +
      `clean intentional pixel clusters, cohesive ~256-color palette, warm harmonious shading, and subtle ` +
      `cute stylization).${extendHint} Re-illustrate the scene cleanly on a pixel grid rather than applying a flat ` +
      `pixelated-photo filter. Faithfully preserve the layout, lighting, natural skin tones, pose, expression, ` +
      `and likeness, rendering foreground subjects with crisp pixel detail while keeping the background's ` +
      `atmospheric depth-of-field softness. Omit loose distracting clutter (such as stray cables) if present. ` +
      `Keep subject edges clean, natural, and well-defined using subtle hue-shifted pixel shading ` +
      `(selective outlining / sel-out) that integrates harmonically with the scene lighting — avoid harsh black ` +
      `outlines, jarring sticker-like hard cutouts, or blurry photographic halo fringes. Render fine details ` +
      `(hair, rim-lights, ears, paws/feet, crystal glassware) cleanly and delicately.`;
  } else if (modeVal === 'bg-plate') {
    base =
      `Generate an aligned 16-bit SNES-era pixel-art background plate (${aspectHint}) matching the exact same ` +
      `pixel-art style, palette, sky, clouds, hills/buildings, foliage, and floor/deck pattern as the input image ` +
      `with 1:1 pixel alignment on all unoccluded areas: pixels that stay must be copied, not redrawn. Completely ` +
      `remove every foreground subject, furniture, sculpture, and edge-occluding frame or pillar. Fill what they ` +
      `covered seamlessly with the sky, walls, railings, foliage, or floor behind them using matching pixel clusters ` +
      `and lighting — no leftover subject outlines, shadows, or ghosting.`;
  } else {
    const regionDesc = rectVal
      ? `inside normalized region [${rectVal}] (0,0 = top-left, 1,1 = bottom-right)`
      : 'in the defective occluded region described below';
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
const rect = args.rect || null;
const prompt = args.prompt || defaultPrompt(mode, aspect, args.extra, rect, extend);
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
  ((provider === 'gemini' || provider === 'vertex') ? 'gemini-nano-banana-2.1' : 'gpt-image-1');

if (dryRun) {
  console.log(JSON.stringify({
    ok: true,
    dryRun: true,
    mode,
    provider,
    model,
    project: gcpProject || null,
    aspect: aspect || 'preserve-input',
    rect,
    input: inputPath,
    out: outPath,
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

const inputBuf = fs.readFileSync(inputPath);

async function runGemini(isVertex = false) {
  const generationConfig = {
    responseModalities: ['TEXT', 'IMAGE'],
  };
  if (aspect) {
    generationConfig.imageConfig = { aspectRatio: aspect };
  }
  const payload = {
    contents: [
      {
        role: 'user',
        parts: [
          { text: prompt },
          { inlineData: { mimeType, data: inputBuf.toString('base64') } },
        ],
      },
    ],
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
  let fallback = null;
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    const inline = part.inlineData || part.inline_data;
    if (!inline?.data) continue;
    const result = {
      buffer: Buffer.from(inline.data, 'base64'),
      outMime: inline.mimeType || inline.mime_type || 'image/png',
      usageMetadata: body?.usageMetadata ?? null,
    };
    if (!part.thought) return result;
    if (!fallback) fallback = result;
  }
  if (fallback) return fallback;
  throw new Error(`${isVertex ? 'Vertex AI' : 'Gemini'} response contained no image part: ${JSON.stringify(body)}`);
}

async function runOpenAI() {
  const sizeMap = { '3:2': '1536x1024', '2:3': '1024x1536', '1:1': '1024x1024' };
  const form = new FormData();
  form.append('model', model);
  form.append('prompt', prompt);
  form.append('image', new Blob([inputBuf], { type: mimeType }), path.basename(inputPath));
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
      buffer: Buffer.from(item.b64_json, 'base64'),
      outMime: 'image/png',
    };
  }
  if (item?.url) {
    const imgRes = await fetch(item.url);
    if (!imgRes.ok) throw new Error(`Failed downloading OpenAI result URL (${imgRes.status})`);
    return {
      buffer: Buffer.from(await imgRes.arrayBuffer()),
      outMime: imgRes.headers.get('content-type') || 'image/png',
    };
  }
  throw new Error(`OpenAI response contained no image data: ${JSON.stringify(body)}`);
}

const result = provider === 'openai' ? await runOpenAI() : await runGemini(provider === 'vertex');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, result.buffer);
console.log(JSON.stringify({
  ok: true,
  provider,
  model,
  out: outPath,
  bytes: result.buffer.length,
  mimeType: result.outMime,
  usageMetadata: result.usageMetadata ?? null,
}));
