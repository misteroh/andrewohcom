# Interactive 3D Pixel Dioramas

This directory (`pixels/`) is a self-contained workspace for generating and publishing interactive Three.js 3D pixel-voxel dioramas.

## Skill Location & Discovery

- Canonical skill: `.agents/skills/pixel-diorama/SKILL.md` (symlinked at `.claude/skills/pixel-diorama` for Claude Code).
- Read `.agents/skills/pixel-diorama/SKILL.md` and `.agents/skills/pixel-diorama/references/spec-guide.md` before building or editing any diorama.

## Bundled Scripts (Zero External npm Packages)

- `.agents/skills/pixel-diorama/scripts/generate_assets.mjs` — **Mandatory** standalone image-generation CLI (defaults to `gemini-nano-banana-3` via `GEMINI_API_KEY` / `GOOGLE_API_KEY` / `VERTEX_API_KEY`, or `OPENAI_API_KEY`) for `--mode pixel-art`, `--mode decompose` (3–6 aligned RGBA PNG layers + auto-extracted `mask_layer_*.png` + Layer 0 background plate), `--mode cutout` (native RGBA subject cutout), `--mode bg-plate`, and `--mode bg-patch` (with optional `--mask <binary.png>` hard-mask editing). **Never** fall back to built-in Antigravity `generate_image` / `image-generator` tools — if no API key is configured, stop and request `GEMINI_API_KEY`.
- `.agents/skills/pixel-diorama/scripts/ml_segment.mjs` — Local Node ONNX CLI (using `@huggingface/transformers` inside `.ml-tools/`, zero API cost) for `--mode depth` (`Depth Anything V2` + `--align-to` plate alignment), `--mode sam` (`SlimSAM` point-prompt masks), `--mode rmbg` (`RMBG-1.4` portrait matting), and `--mode combine-masks`.
- `.agents/skills/pixel-diorama/scripts/build_diorama_data.mjs` — Quantization, layer/ML-mask segmentation, continuous depth-map rim-halo repair & joint bilateral filtering, behind-hero/multi-layer fill, previews, and RLE payload packing.
- `.agents/skills/pixel-diorama/scripts/render_html.mjs` — Injects the payload into `.agents/skills/pixel-diorama/resources/template.html` and validates JS syntax via `node --check`.
- `.agents/skills/pixel-diorama/scripts/render_orbit_sheet.mjs` — Pure-Node 3×3 9-angle orbit contact-sheet renderer (`--zoom-hero`, `--hide-subject`) for visual QA of masks, depth separation, and background inpainting without a browser.

## Project Conventions

- **ML 3D Depth (Default)**: Build every diorama with `ml_segment.mjs` (`depth.png`, aligned `bg_depth.png`, and `SlimSAM`/`RMBG-1.4` `mask_*.png` under `<slug>/sources/`) wired into `scene-spec.json` (`depthMap` with `rimRepairPx: 3`, `smoothRadius: 2`, `colorSigma: 32`, `levels: 95`) so scenes combine clean foreground/layer separation with continuous per-pixel 3D relief.
- **Layer cap (3–4 max)**: Constrain every diorama to 3–4 depth layers max (`L0` far backdrop, 1–2 midground planes, unified hero subject, optional foreground frame) — enforced by `build_diorama_data.mjs`. Keep `scroll` disabled; use `--bg-image` for cutout matting and layer-classified behind-subject fill, never behind unremoved midground layers (which use eroded-interior continuation), and always pass both the subject-removed QA check (`preview_no_subject.png` + live `?hideSubject=1`) and the 9-angle orbit visual QA check (`render_orbit_sheet.mjs` with `--zoom-hero`, `--hide-subject`, `--highlight-cracks`, and `grounding.floatingWarning` / visual contact checks for background depth cracks, subject outline leaks, and floating subjects).
- **Per-diorama bundles (`<slug>/`)**: Keep `<slug>` concise and omit the word `diorama` from scene folder paths and thumbnail filenames (e.g., `lemon-balcony/`, `assets/thumbs/lemon-balcony.png`). Each scene contains `index.html`, `README.md`, `NOTES.md` (scene-specific pipeline instructions & QA gotchas — read before re-running), and `<slug>/sources/` (`reference.jpg` at full resolution, cropped to the intended frame; `reference_thumb.jpg` at a 720px long edge for the in-scene photo button; `pixel_art.jpg`, `bg_plate.jpg`, `depth.png`, `bg_depth.png`, `mask_*.png`, `scene-spec.json`) so any scene can be re-iterated cleanly on any machine or paired with reference-photo comparison views.
- **Portrait default (`2:3` / 3:2 vertical via AI extension)**: For portrait photos (`H > W`, e.g. `3:4` or `4:5`), default to `2:3` aspect ratio (`320 × 480` grid) by passing `--aspect 2:3 --extend auto` (or `top`/`bottom`/`both`) to `generate_assets.mjs --mode pixel-art` so the AI seamlessly extends the top and/or bottom rather than cropping the sides.
- **Clean background plate & wisp hygiene (`--hide-subject` QA)**: Absorb thin dark hair/fur wisps and clothing outlines outside RMBG (`|pixel_art - bg_plate_raw|`) into `mask_hero.png` so wisps never strand on the background. When compositing `bg_plate_raw.jpg` into `bg_plate.jpg`, extend past adjacent cast shadows so you never leave a light/dark arm-shaped wedge, and never stencil-darken `bg_plate.jpg` to `mask_hero.png`. Always re-verify with `render_orbit_sheet.mjs --hide-subject` after any `bg_plate.jpg` edit.
- **Blink sampling QA**: Give each eye its own tight `rect` and adjacent matte skin/fur `lidSample` (never a nose-bridge highlight or shared point across eyes), and verify the compiled `lidHex` values inside `index.html` match the surrounding fur/skin luminance before shipping.
- **Grid resolution**: Build at `480 × 320` for 3:2, `320 × 480` for 2:3, and `384 × 384` for 1:1 (about 153,600 pixels). Do not drop back to `240 × 160`.
- **Gallery (`index.html` + `assets/thumbs/<slug>.png`)**: Generate `480×320` (`320×480` for portrait) nearest-neighbor thumbnails from `preview_quantized.png` and add a matching card to `index.html`.
- **Push every change to production**: This is a prototype. After each change that affects the site or scenes, commit the relevant files and push `main`. GitHub Pages deploys from that branch. Do not wait to be asked, and do not batch unrelated work. Leave out `.ml-tools/`, `to process/`, `.DS_Store`, and anything with secrets.

## Subjects

- **Lemon**: The user's pied French Bulldog featured in scenes is named **Lemon**.
