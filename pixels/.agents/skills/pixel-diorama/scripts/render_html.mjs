#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE_PATH = path.resolve(__dirname, '../resources/template.html');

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
if (!args.payload || !args.out) {
  console.error('Usage: render_html.mjs --payload <payload.json> --out <index.html> [--readme <README.md>]');
  process.exit(1);
}

const payload = JSON.parse(fs.readFileSync(args.payload, 'utf8'));
let html = fs.readFileSync(TEMPLATE_PATH, 'utf8');

const safeJson = JSON.stringify(payload).replace(/<\//g, '<\\/');
const titleEscaped = String(payload.ui?.title || '3D Pixel Diorama')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;');
const bgColor = String(payload.ui?.bgColor || '#0f0b12');

html = html
  .replace('__TITLE_PLACEHOLDER__', titleEscaped)
  .replace('__BG_COLOR_PLACEHOLDER__', bgColor)
  .replace('__VOXEL_DATA_PLACEHOLDER__', safeJson);

// Verify generated <script type="module"> syntax cleanly via node --check
const scriptMatch = html.match(/<script type="module">([\s\S]*?)<\/script>/);
if (!scriptMatch) {
  throw new Error('Template missing <script type="module"> block');
}
execFileSync('node', ['--input-type=module', '--check'], {
  input: scriptMatch[1],
  stdio: ['pipe', 'pipe', 'inherit'],
});

const outPath = path.resolve(args.out);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, html, 'utf8');

if (args.readme) {
  const frontLabel = payload.ui?.frontLabel || 'Portrait';
  const readme = `# ${payload.ui?.title || '3D Pixel Art Diorama'}

An interactive Three.js \`${payload.w} × ${payload.h}\` (${(payload.w * payload.h).toLocaleString()}-pixel) 3D pixel-voxel diorama.

## Features

- **High-resolution \`${payload.w} × ${payload.h}\` 3D voxel diorama** with a ${payload.paletteHex.length}-color palette and ${payload.layerMeta.length} semantic depth layers.
- **Generative multi-layer background fill & 3D shadow-box framing** behind foreground and midground layers so orbiting or tilting in 3D reveals clean depth with zero dark gaps or jagged borders.
- **Interactive camera & effects**: breathing motion, animated blinks/sparkles/bokeh lights (when configured), \`OrbitControls\`, phone tilt **Motion** mode, and retro **Pixel Mode**.

## How to Run

Open \`${path.basename(outPath)}\` directly in a modern WebGL-capable browser (internet access is required to load Three.js \`0.170.0\` from jsDelivr), or serve the folder locally:

\`\`\`bash
python3 -m http.server 8000
\`\`\`

Then visit \`http://localhost:8000\`.

## Controls

- **Drag**: Orbit camera around the 3D pixel-voxel layers
- **Motion** (mobile): Tilt your phone to orbit the diorama (gyroscope / accelerometer)
- **Scroll**: Zoom in / out
- **${frontLabel} / 3D Tilt / Wide**: Camera angle presets
- **Auto-Sway**: Gentle continuous camera drift
- **Pixel Mode**: Switch between crisp 3D voxels and a 2× CRT scanline overlay
- **Hide UI (\`H\`)**: Toggle the HUD overlay for clean viewing
`;
  const readmePath = path.resolve(args.readme);
  fs.mkdirSync(path.dirname(readmePath), { recursive: true });
  fs.writeFileSync(readmePath, readme, 'utf8');
}

console.log(JSON.stringify({
  outHtml: outPath,
  bytes: fs.statSync(outPath).size,
  syntaxCheck: 'ok',
}));
