#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const mlToolsDir = path.resolve(__dirname, '../../../../.ml-tools');
const transformersEntry = path.join(mlToolsDir, 'node_modules/@huggingface/transformers/dist/transformers.node.mjs');

if (!fs.existsSync(transformersEntry)) {
  console.error(`Missing @huggingface/transformers at ${transformersEntry}. Run npm install inside ${mlToolsDir}.`);
  process.exit(1);
}

const tf = await import(pathToFileURL(transformersEntry).href);
const { AutoModel, AutoProcessor, RawImage, SamModel, env, pipeline } = tf;

env.cacheDir = path.join(mlToolsDir, 'cache');
env.allowLocalModels = true;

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

function saveGrayRawImage(dataUint8, width, height, outPath) {
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  const img = new RawImage(dataUint8, width, height, 1);
  return img.save(outPath);
}

async function readGrayData(imgPath, width, height) {
  let img = await RawImage.read(imgPath);
  if (img.width !== width || img.height !== height) {
    img = await img.resize(width, height);
  }
  const { data, channels } = img;
  const out = new Uint8Array(width * height);
  if (channels === 1) {
    out.set(data);
  } else {
    for (let i = 0; i < width * height; i++) {
      out[i] = Math.round(0.299 * data[i * channels] + 0.587 * data[i * channels + 1] + 0.114 * data[i * channels + 2]);
    }
  }
  return out;
}

async function runDepth(args) {
  if (!args.image || !args.out) {
    throw new Error('--mode depth requires --image and --out');
  }
  const modelId = args.model || 'onnx-community/depth-anything-v2-small';
  const reqDtype = args.dtype || 'q8';

  const rawImg = await RawImage.read(args.image);
  const w = rawImg.width;
  const h = rawImg.height;

  let estimator;
  try {
    estimator = await pipeline('depth-estimation', modelId, { dtype: reqDtype });
  } catch (err) {
    if (reqDtype !== 'fp32') {
      console.warn(`dtype "${reqDtype}" failed for ${modelId} (${err.message}); falling back to fp32`);
      estimator = await pipeline('depth-estimation', modelId, { dtype: 'fp32' });
    } else {
      throw err;
    }
  }

  const res = await estimator(rawImg);
  let depthImg = res.depth;
  if (depthImg.width !== w || depthImg.height !== h) {
    depthImg = await depthImg.resize(w, h);
  }

  let gray = new Uint8Array(w * h);
  if (depthImg.channels === 1) {
    gray.set(depthImg.data);
  } else {
    for (let i = 0; i < w * h; i++) {
      gray[i] = depthImg.data[i * depthImg.channels];
    }
  }

  let alignStats = null;
  if (args['align-to']) {
    const ref = await readGrayData(args['align-to'], w, h);
    const excl = args['exclude-mask'] ? await readGrayData(args['exclude-mask'], w, h) : null;
    let n = 0;
    let sumX = 0;
    let sumY = 0;
    let sumXX = 0;
    let sumXY = 0;
    for (let i = 0; i < w * h; i++) {
      if (excl && excl[i] >= 128) continue;
      const x = gray[i];
      const y = ref[i];
      sumX += x;
      sumY += y;
      sumXX += x * x;
      sumXY += x * y;
      n++;
    }
    if (n > 0) {
      const meanX = sumX / n;
      const meanY = sumY / n;
      const varX = sumXX / n - meanX * meanX;
      const covXY = sumXY / n - meanX * meanY;
      const a = varX > 1e-4 ? Math.max(0.05, covXY / varX) : 1.0;
      const b = meanY - a * meanX;
      const aligned = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) {
        aligned[i] = Math.max(0, Math.min(255, Math.round(a * gray[i] + b)));
      }
      gray = aligned;
      alignStats = { pixels: n, scale: Number(a.toFixed(4)), offset: Number(b.toFixed(2)) };
    }
  }

  await saveGrayRawImage(gray, w, h, args.out);
  console.log(JSON.stringify({ mode: 'depth', model: modelId, width: w, height: h, alignStats, out: args.out }));
}

async function runRmbg(args) {
  if (!args.image || !args.out) {
    throw new Error('--mode rmbg requires --image and --out');
  }
  const modelId = args.model || 'briaai/RMBG-1.4';
  const rawImg = await RawImage.read(args.image);
  const w = rawImg.width;
  const h = rawImg.height;

  const model = await AutoModel.from_pretrained(modelId, {
    config: { model_type: 'custom' },
  });
  const processor = await AutoProcessor.from_pretrained(modelId, {
    config: {
      do_normalize: true,
      do_pad: false,
      do_rescale: true,
      do_resize: true,
      image_mean: [0.5, 0.5, 0.5],
      image_std: [1, 1, 1],
      resample: 2,
      rescale_factor: 0.00392156862745098,
      size: { width: 1024, height: 1024 },
    },
  });

  const { pixel_values } = await processor(rawImg);
  const { output } = await model({ input: pixel_values });
  const maskTensor = output[0].mul(255).clamp(0, 255).to('uint8');
  let maskImg = RawImage.fromTensor(maskTensor);
  if (maskImg.width !== w || maskImg.height !== h) {
    maskImg = await maskImg.resize(w, h);
  }
  const outGray = new Uint8Array(w * h);
  if (maskImg.channels === 1) {
    outGray.set(maskImg.data);
  } else {
    for (let i = 0; i < w * h; i++) outGray[i] = maskImg.data[i * maskImg.channels];
  }
  await saveGrayRawImage(outGray, w, h, args.out);

  let fgPx = 0;
  for (let i = 0; i < w * h; i++) if (outGray[i] >= 128) fgPx++;
  console.log(JSON.stringify({ mode: 'rmbg', model: modelId, width: w, height: h, fgRatio: Number((fgPx / (w * h)).toFixed(4)), out: args.out }));
}

function loadPrompts(promptsArg) {
  let raw = promptsArg;
  if (fs.existsSync(promptsArg)) {
    raw = fs.readFileSync(promptsArg, 'utf8');
  }
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [parsed];
}

async function runSam(args) {
  if (!args.image || !args.prompts || (!args.out && !args['multi-out'])) {
    throw new Error('--mode sam requires --image, --prompts, and --out (or --multi-out)');
  }
  const modelId = args.model || 'Xenova/slimsam-77-uniform';
  const groups = loadPrompts(args.prompts);

  const rawImg = await RawImage.read(args.image);
  const w = rawImg.width;
  const h = rawImg.height;

  const model = await SamModel.from_pretrained(modelId);
  const processor = await AutoProcessor.from_pretrained(modelId);

  const baseProcessed = await processor(rawImg);
  const embeddings = await model.get_image_embeddings({ pixel_values: baseProcessed.pixel_values });

  const combined = new Uint8Array(w * h);
  const groupStats = [];

  for (let gi = 0; gi < groups.length; gi++) {
    const grp = groups[gi];
    const hasPoints = Array.isArray(grp.points) && grp.points.length > 0;
    const hasBox = Array.isArray(grp.box) && grp.box.length === 4;
    if (!hasPoints && !hasBox) {
      throw new Error(`Prompt group ${gi} must include points and/or box`);
    }

    const forwardInputs = { ...embeddings };
    if (hasPoints) {
      const pxPts = grp.points.map(([u, v]) => [u * w, v * h]);
      const labels = grp.labels ?? grp.points.map(() => 1);
      const ptsTensor = processor.reshape_input_points(
        [[pxPts]],
        baseProcessed.original_sizes,
        baseProcessed.reshaped_input_sizes
      );
      const lblTensor = processor.image_processor.add_input_labels([[labels]], ptsTensor);
      forwardInputs.input_points = ptsTensor;
      forwardInputs.input_labels = lblTensor;
    }
    if (hasBox) {
      const [u0, v0, u1, v1] = grp.box;
      const boxPx = [[[u0 * w, v0 * h, u1 * w, v1 * h]]];
      forwardInputs.input_boxes = processor.reshape_input_points(
        boxPx,
        baseProcessed.original_sizes,
        baseProcessed.reshaped_input_sizes,
        true
      );
    }

    const outputs = await model.forward(forwardInputs);
    const masks = await processor.post_process_masks(
      outputs.pred_masks,
      baseProcessed.original_sizes,
      baseProcessed.reshaped_input_sizes,
      { mask_threshold: grp.maskThreshold ?? 0, binarize: true }
    );

    const scores = Array.from(outputs.iou_scores.data).map(Number);
    let chosenIdx = grp.maskIndex;
    if (chosenIdx === undefined || chosenIdx < 0 || chosenIdx >= scores.length) {
      chosenIdx = 0;
      for (let k = 1; k < scores.length; k++) {
        if (scores[k] > scores[chosenIdx]) chosenIdx = k;
      }
    }

    const mTensor = masks[0]; // dims: [1, num_masks, h, w]
    const numMasks = mTensor.dims[1];
    const stride = w * h;
    const offset = chosenIdx * stride;
    const groupMask = new Uint8Array(stride);
    let pxCount = 0;
    const op = grp.op === 'subtract' ? 'subtract' : 'union';
    for (let i = 0; i < stride; i++) {
      if (mTensor.data[offset + i]) {
        groupMask[i] = 255;
        pxCount++;
        if (op === 'subtract') combined[i] = 0;
        else combined[i] = 255;
      }
    }

    if (args['multi-out']) {
      const name = grp.name || `mask_${gi}`;
      await saveGrayRawImage(groupMask, w, h, path.join(args['multi-out'], `${name}.png`));
    }

    groupStats.push({
      name: grp.name || `group_${gi}`,
      chosenIdx,
      iouScores: scores.map((s) => Number(s.toFixed(3))),
      numMasks,
      pxCount,
      coverage: Number((pxCount / stride).toFixed(4)),
    });
  }

  let totalPx = 0;
  for (let i = 0; i < w * h; i++) if (combined[i] >= 128) totalPx++;

  if (args.out) {
    await saveGrayRawImage(combined, w, h, args.out);
  }
  console.log(JSON.stringify({
    mode: 'sam',
    model: modelId,
    width: w,
    height: h,
    groups: groupStats,
    totalCoverage: Number((totalPx / (w * h)).toFixed(4)),
    out: args.out || null,
  }));
}

async function runCombineMasks(args) {
  if (!args.inputs || !args.out) {
    throw new Error('--mode combine-masks requires --inputs <a.png,b.png,...> and --out');
  }
  const paths = args.inputs.split(',').map((s) => s.trim()).filter(Boolean);
  if (paths.length === 0) throw new Error('No input masks provided');
  const op = args.op || 'union';
  const first = await RawImage.read(paths[0]);
  const w = first.width;
  const h = first.height;
  const acc = await readGrayData(paths[0], w, h);
  for (let k = 1; k < paths.length; k++) {
    const cur = await readGrayData(paths[k], w, h);
    for (let i = 0; i < w * h; i++) {
      if (op === 'subtract') {
        if (cur[i] >= 128) acc[i] = 0;
      } else if (op === 'intersect') {
        acc[i] = acc[i] >= 128 && cur[i] >= 128 ? Math.max(acc[i], cur[i]) : 0;
      } else {
        if (cur[i] > acc[i]) acc[i] = cur[i];
      }
    }
  }
  await saveGrayRawImage(acc, w, h, args.out);
  let fgPx = 0;
  for (let i = 0; i < w * h; i++) if (acc[i] >= 128) fgPx++;
  console.log(JSON.stringify({ mode: 'combine-masks', op, inputs: paths, width: w, height: h, coverage: Number((fgPx / (w * h)).toFixed(4)), out: args.out }));
}

const args = parseArgs(process.argv);
try {
  if (args.mode === 'depth') await runDepth(args);
  else if (args.mode === 'rmbg') await runRmbg(args);
  else if (args.mode === 'sam') await runSam(args);
  else if (args.mode === 'combine-masks') await runCombineMasks(args);
  else {
    console.error('Usage: ml_segment.mjs --mode <depth|rmbg|sam|combine-masks> ...');
    process.exit(1);
  }
} catch (err) {
  console.error(err);
  process.exit(1);
}
