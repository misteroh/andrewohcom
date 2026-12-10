---
name: pixel-diorama
description: >-
  Convert any input photo into a cute, high-resolution interactive Three.js 3D pixel-voxel
  diorama inside a self-contained HTML file. Use when the user provides a photo or image
  and asks for a cute pixel art version, 3D voxel portrait/scene, or interactive Three.js
  pixel diorama.
---

# Pixel Diorama Pipeline

Turn any reference photo into an interactive, multi-layered Three.js (`0.170.0`) 3D pixel-voxel diorama (`index.html`) with perspective-compensated depth layers, seamless occluded background fill, and cozy micro-animations.

> **Portability Note:** This skill lives inside the repository (`pixels/.agents/skills/pixel-diorama/`, symlinked at `pixels/.claude/skills/pixel-diorama/` for Claude Code). All script, template, example, and reference paths below are relative to **this skill directory** (`<skill-dir>`). Resolve `<skill-dir>` from the repo copy rather than global user directories so the pipeline runs identically on any machine and from any agent.

## Prerequisites

- `node` (`>= 18`), `ffmpeg`, and `ffprobe` available in `PATH`.
- An image-viewing tool (to inspect reference photos, generated art, and preview masks).
- An image-generation capability: either a built-in image tool/subagent **or** the bundled [generate_assets.mjs](./scripts/generate_assets.mjs) CLI with `GEMINI_API_KEY` / `GOOGLE_API_KEY` or `OPENAI_API_KEY` set (or ask the user to supply both images if neither is available).
- Optional: a browser automation / Chrome DevTools integration (for live WebGL inspection).

## Repository Source Convention (`<target-dir>/sources/`)

Keep scene folder slugs and thumbnail filenames concise by omitting the word `diorama` from paths/filenames (e.g. `lemon-balcony/`, `assets/thumbs/lemon-balcony.png`). Always archive each scene's high-resolution source bundle under `<target-dir>/sources/` alongside `<target-dir>/index.html`:
- `sources/reference.jpg` — full-resolution reference photo, cropped to the intended frame (kept for iteration and likeness checks; do not downscale this archive)
- `sources/reference_thumb.jpg` — long-edge `720px` JPEG used by the in-scene “original photo” button (the panel only draws at ~320 CSS px)
- `sources/pixel_art.jpg` — approved stylized pixel-art illustration
- `sources/bg_plate.jpg` — aligned `--bg-image` background plate
- `sources/depth.png` — full-res Depth Anything V2 grayscale depth map (`0` = far, `255` = near)
- `sources/bg_depth.png` — aligned Depth Anything V2 map for `bg_plate.jpg` (linear-fitted on unmasked background pixels)
- `sources/mask_*.png` — SlimSAM / RMBG-1.4 instance masks for hero, furniture, or framing layers
- `sources/scene-spec.json` — declarative depth, palette, ML mask/depthMap, and effects spec
- `NOTES.md` — diorama-specific instructions, mask/layer gotchas, and QA notes for re-running the pipeline

## Workflow

### 1. Analyze the Reference Photo (and Read `NOTES.md`)
If `<target-dir>/NOTES.md` already exists, read it first before making any changes. When creating a new diorama (or after solving a scene-specific issue), write/update `<target-dir>/NOTES.md` with any scene-specific rules (crowded backgrounds, open-frame furniture, porous railings, grounded paws, or special blink/effect sampling).

Inspect the uploaded/target photo with your image-viewing tool and note:
- **Aspect ratio & framing** (`3:2` landscape, `2:3` portrait, `1:1` square — `build_diorama_data.mjs` auto-picks multiples of 8 near ~153,600 pixels, e.g. `480 × 320`, `320 × 480`, or `384 × 384`, if `grid.width`/`grid.height` are omitted). **Portrait default (`2:3` / 3:2 vertical):** for portrait photos (`H > W`, e.g. `3:4` or `4:5` phone shots), default to `2:3` by **AI-extending the top and/or bottom** via `generate_assets.mjs --aspect 2:3 --extend auto` (or `top`/`bottom`/`both` depending on what looks most natural) rather than cropping the sides.
- **Subject & depth layers (3–4 layers max — SNES Shadow-Box Rule):** Design every diorama around **3 or at most 4 depth layers** (enforced by `build_diorama_data.mjs`):
  - `L0` **Far Backdrop**: one full-bleed plane uniting sky, clouds, and distant hills/buildings.
  - `L1` **Midground** *(and optional `L2` second midground)*: cleanly separable midground architecture/foliage/railings, using a continuous `slope` Z for receding floors, grass, or water.
  - **Hero / Subject**: one unified foreground subject (use subtle `dome`/`slope` relief or `metallicZones` instead of detached anatomical sub-layers).
  - *(Optional)* **Foreground Frame**: a doorway frame or pillar only when it frames the outer edges.
- **Grounded contact points** (where paws, shoes, chairs, or sculptures meet the sloped floor/grass/cushion).
- **Small high-contrast accents** to protect during quantization (eyes/catchlights, jewelry/gems, crystal glasses/drinks, coral/red accents, neon signs, flowers).
- **Subtle animations** that fit the mood (eye blinks, jewelry/glass sparkles, bokeh string lights, rising steam/bubbles, drifting motes).
- **Keep every depth layer locked in place.** Do not slide a layer, including the whole backdrop, out from behind the subject. A positional offset opens a dark seam around every foreground silhouette. Occluded fill must come from background that is actually different from the foreground art, never a flat copy of the tree, person, or railing pasted onto the layer behind it.

### 2. Generate & Verify Stylized Pixel Art
Save the full-resolution reference photo to `<target-dir>/sources/reference.jpg`. Keep that file at the camera's resolution — extra pixels are what later likeness and regeneration passes need. Then write the small overlay thumbnail the scene button actually loads:

```bash
ffmpeg -y -v error -i "<target-dir>/sources/reference.jpg" \
  -vf "scale=720:720:force_original_aspect_ratio=decrease" \
  -q:v 3 -map_metadata -1 \
  "<target-dir>/sources/reference_thumb.jpg"
```

Generate `<target-dir>/sources/pixel_art.jpg` from the full-resolution reference using either your environment's image-generation tool/subagent **or** [generate_assets.mjs](./scripts/generate_assets.mjs):

```bash
node "<skill-dir>/scripts/generate_assets.mjs" \
  --mode pixel-art \
  --input "<target-dir>/sources/reference.jpg" \
  --out "<target-dir>/sources/pixel_art.jpg" \
  --aspect 3:2 \
  --extra "<scene-specific likeness, colors, pose, and framing notes>"
```

For portrait photos (`H > W`, e.g. `3:4` or `4:5`), default to `--aspect 2:3 --extend auto` (or `--extend top` / `--extend bottom` / `--extend both` depending on whether extra sky/ceiling above or floor/ground below looks better) so the AI naturally outpaints the top and/or bottom instead of cropping the sides or squashing the subject.

> **Selection & Canonical Prompt Rule:** Prefer running [generate_assets.mjs](./scripts/generate_assets.mjs) directly (which defaults to `gemini-nano-banana-3`) whenever `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `VERTEX_API_KEY`, or `OPENAI_API_KEY` is set in the shell. When no API key is configured and you delegate to Antigravity's built-in `image-generator` subagent instead, **do not ad-lib a new style prompt** — run `generate_assets.mjs` with `--dry-run` first (for `--mode pixel-art`, `--mode decompose`, or `--mode bg-plate`) and pass its exact printed prompt to `image-generator` so the cozy indie-game palette, warm harmonious shading, and clean sel-out edge style stay identical across both paths.
>
> **Structured `--extra` Scene Breakdown:** After inspecting `reference.jpg` in Step 1, write `--extra` as a rich, structured breakdown rather than a one-sentence summary: (1) **Subject & Pose** (likeness, expression, gaze, hands/paws), (2) **Hair, Clothing & Small Accents** (jewelry, glasses, hats/berets, patterns, textures to keep crisp), and (3) **Background Zones** (left/right/sky/foreground elements, lighting mood, and natural bokeh/atmosphere).

Style requirements:
- Exact aspect ratio & framing (`3:2` landscape, `2:3` portrait via AI top/bottom extension for taller-than-wide photos, or `1:1`); zero borders, frames, watermarks, or text; crisp square pixel clusters (~256-color 16-bit SNES-era RPG pixel-art feel with cohesive hue-shifted ramps and subtle dithering).
- **Clean composition choices:** omit distracting foreground clutter (such as loose hanging electrical cords) when it cleans up the scene without changing the subject. Keep subject edges clean and natural with subtle hue-shifted pixel shading (sel-out) that integrates with the lighting — avoid harsh black outlines, jarring sticker-like hard cutouts, or blurry halo fringes (ML masks handle cutout separation).

Inspect `<target-dir>/sources/pixel_art.jpg` side-by-side against `<target-dir>/sources/reference.jpg`. If likeness, pose, small details, outpainted margins, or pixel crispness drift, run a refinement pass before continuing.

### 2b. Inpaint the subject out, then composite it back
Segment the hero on the raw pixel art first (step 2d, SlimSAM / RMBG) so `mask_hero.png` exists. Then fill the hole with the local LaMa model and put the original subject pixels back on top. That composited file becomes `pixel_art.jpg`. The filled image, without the subject, is `bg_plate.jpg`. Unmasked pixels stay 1:1, so orbiting reveals the same background the portrait is standing on.

Download the model once (Apache-2.0, not committed) if it is not already cached:

```bash
curl -L --fail -o "<repo>/.ml-tools/cache/lama_fp32.onnx" \
  "https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx"
```

```bash
node "<skill-dir>/scripts/inpaint_subject.mjs" \
  --image "<target-dir>/sources/pixel_art.jpg" \
  --mask "<target-dir>/sources/mask_hero.png" \
  --out-plate "<target-dir>/sources/bg_plate.jpg" \
  --out-art "<target-dir>/sources/pixel_art.jpg" \
  --out-mask "<target-dir>/sources/mask_hero.png"
```

The script cleans the mask (fills pinholes `< 320` px while preserving genuine open-frame cutouts via `--max-hole-px`, drops specks, knocks off one-pixel spikes) and inpaints each connected piece in its own crop (or in native-resolution overlapped `512×512` windows with `--tiled`). By default, `hole` dilates circularly by `~1.7%` of the long edge (`16–24` full-res px, configurable via `--dilate`) and runs an 8-directional `absorbOutline` pass (`--absorb-outline false` disables for porous midground railings) so drawn dark contours and JPEG fringes never remain outside the hole. Use `--keep-masks <p1,p2>` for extra foreground layers (like door frames) that should be removed from `bg_plate.jpg` and composited back into `pixel_art.jpg` without merging into `mask_hero.png`, and `--remove-only-masks <p1,p2>` for clutter to erase from both. When the subject fills most of the frame, pass `--seed <bg_plate_raw.jpg>` so `inpaint_subject.mjs` locally color-matches the seed and runs LaMa only on the outer seam ring (`~20px` outside the subject). For porous midground layers (such as balcony railings or fence slats), segment `mask_midground.png` on `bg_plate.jpg` + `bg_depth.png`, then run `inpaint_subject.mjs` with `--dilate 4 --shadow-pad 0 --max-hole-px 0 --absorb-outline false --tiled --no-composite` on the railing-only mask to generate `backdrop_plate.jpg` and aligned `backdrop_depth.png` wired into `L0` via `"plateImage"` and `"depthImage"`. Inspect `bg_plate.jpg` on its own: the scene has to look finished with the subject gone, including no dark stroke around where the silhouette was. A smeared railing or a leftover arm means the mask is wrong — fix the mask and run this step again before building.

Because the plate matches the art outside that cleaned mask, set `"cutout": { "enabled": false }` and let `maskImage` be the silhouette. The color-distance matte chews ears, glass rims, and paws.

> **Never stencil-darken `bg_plate.jpg` to `mask_hero.png`:** Never darken, tint, or paint cast shadows onto `bg_plate.jpg` using `mask_hero.png` as a mask. Any tonal change shaped like the subject mask immediately appears as a dark ghost silhouette behind the subject when orbiting. Keep `bg_plate.jpg` clean, natural, and continuous with the surrounding scene, and always re-verify with `render_orbit_sheet.mjs --hide-subject` after any `bg_plate.jpg` edit to confirm zero subject outline or tonal seam remains.
>
> **Absorb thin hair/fur wisps & never bisect cast shadows:** RMBG-1.4 often trims thin 1–2px dark ear/hair wisps and subject outlines outside `mask_hero.png`, stranding them on the background when orbiting. After generating `bg_plate_raw.jpg`, absorb any nearby dark wisp/outline pixels (`lum < 70` where `|pixel_art - bg_plate_raw| > 75` within ~16px of hair/ears or ~6px of clothing rims) into `mask_hero.png`. Likewise, when compositing `bg_plate_raw.jpg` into `pixel_art.jpg` to build `bg_plate.jpg`, extend the composite mask past any cast shadow next to limbs/sleeves so you never bisect a cast shadow and leave a light/dark arm-shaped cutout wedge on the background plate.

A full redraw (`generate_assets.mjs --mode bg-plate`) is only a fallback when the LaMa file cannot be downloaded. If you use it, copy unoccluded pixels from `pixel_art.jpg` and keep only the filled hole.

### 2c. Nano Banana 3 Native Layer Decomposition & Hard-Mask Plates (Recommended when Gemini API is configured)
With `gemini-nano-banana-3`, you can split an approved `pixel_art.jpg` into **Layer 0 (inpainted background plate)** plus **aligned transparent RGBA foreground/midground layers** (and auto-extracted `mask_layer_*.png` alpha masks) in one API call:

```bash
node "<skill-dir>/scripts/generate_assets.mjs" \
  --mode decompose \
  --input "<target-dir>/sources/pixel_art.jpg" \
  --out-dir "<target-dir>/sources/v3_layers" \
  --out "<target-dir>/sources/bg_plate_raw.jpg" \
  --extra "<list back-to-front layers: Layer 0 clean background, Layer 1 hero subject, optional Layer 2 foreground frame>"
```

- Inspect every returned `layer_*.png` and `mask_layer_*.png` alongside `pixel_art.jpg`. Copy unoccluded pixels 1:1 from `pixel_art.jpg` (or run `inpaint_subject.mjs --seed bg_plate_raw.jpg`) so unmasked background stays 1:1 aligned and `bgSeamJumpPixels` stays `0`.
- For targeted background removal or cast-shadow cleanup, pass a binary PNG mask (`--mask`) to `--mode bg-plate` or `--mode bg-patch` so Nano Banana 3 edits **only** white mask pixels and preserves black unmasked pixels 1:1:

```bash
node "<skill-dir>/scripts/generate_assets.mjs" \
  --mode bg-plate \
  --input "<target-dir>/sources/pixel_art.jpg" \
  --mask "<target-dir>/sources/mask_bg_exclude.png" \
  --out "<target-dir>/sources/bg_plate_raw.jpg" \
  --extra "<list foreground hero subjects, cast shadows, and edge frames inside the mask to remove and fill>"
```

- When `--mask` is omitted (or using a fallback model), `--mode bg-plate` still runs full-frame plate redraws; keep exact pixel-art style, framing, and 1:1 alignment on unoccluded pixels, and verify against `pixel_art.jpg` before building.

### 2d. Generate ML Depth Map & Instance Masks (Default — ML 3D Depth)
All new dioramas default to **ML 3D Depth**, pairing local ONNX segmentation (`SlimSAM` / `RMBG-1.4`) with continuous `Depth Anything V2` relief via [ml_segment.mjs](./scripts/ml_segment.mjs):

1. Generate the main depth map on full-res `pixel_art.jpg`:
   ```bash
   node "<skill-dir>/scripts/ml_segment.mjs" \
     --mode depth --image "<target-dir>/sources/pixel_art.jpg" --out "<target-dir>/sources/depth.png"
   ```
2. Segment foreground subjects, furniture, and framing layers (`mask_*.png`) using `--mode sam` (`Xenova/slimsam-77-uniform` normalized point prompts) and/or `--mode rmbg` (`briaai/RMBG-1.4` for clean portrait hair/edges), combining masks with `--mode combine-masks` when needed. Inspect every mask PNG with your image-viewing tool and refine prompts if any limb, furniture slat, or edge bleeds.
3. Generate the aligned background depth map on `bg_plate.jpg`, fitting scale/offset over unmasked background pixels so revealed surfaces sit seamlessly in 3D:
   ```bash
   node "<skill-dir>/scripts/ml_segment.mjs" \
     --mode depth --image "<target-dir>/sources/bg_plate.jpg" \
     --align-to "<target-dir>/sources/depth.png" \
     --exclude-mask "<target-dir>/sources/mask_bg_exclude.png" \
     --out "<target-dir>/sources/bg_depth.png"
   ```
4. Wire `"maskImage"` on matching layers (and/or `excludeZones`) and add the top-level `"depthMap"` block (`image: "depth.png"`, `bgImage: "bg_depth.png"`, `zFar`, `zNear`, `levels: 95`, `rimRepairPx: 3`, `smoothRadius: 2`, `colorSigma: 32`) in `scene-spec.json`. Run depth **after** the LaMa composite, on the finished `pixel_art.jpg`. For a slim profile or silhouette, set `depthMap.heroFlatten` around `0.8` so the depth model does not turn the body into a round volume, and keep `breathing.amplitude` at `0`.

### 2e. Place blinks and sparkles
Every scene with a face gets `effects.blinks`. Every scene with jewelry, glass, or a small catchlight gets `effects.sparkles`. Sample them from the composited art, in normalized coordinates, on the hero layer:

```bash
node "<skill-dir>/scripts/place_effects.mjs" \
  --image "<target-dir>/sources/pixel_art.jpg" \
  --mask "<target-dir>/sources/mask_hero.png" \
  --spec "<target-dir>/sources/scene-spec.json" \
  --layer "<hero-layer-id>"
```

Blink hygiene rules (mandatory — prevents mismatched or boxy closed eyes):
- **Tight eye rects:** Each `rect` covers only the open eyeball and its catchlights — never the brow, cheek, nose bridge, or surrounding markings.
- **Per-eye `lidSample` on adjacent matte skin/fur:** Give each eye its own `lidSample` directly on the matte skin or fur touching that eye's lid (never reuse one eye's point for the other eye or sample across a nose-bridge highlight or tan brow spot). `build_diorama_data.mjs` takes a 3×3 median-luminance sample around `lidSample` (and supports an explicit `lidHex` override if needed).
- **Dark lash crease:** Set `lashHex` to a tone equal to or darker than the eyelid fur/lashes (e.g. `#090707`–`#18121a`).
- **Verify compiled `lidHex` after building:** Inspect `"blinks":[...]` in the generated `index.html` and confirm every `lidHex` matches the actual surrounding skin/fur luminance (e.g. `#141212`–`#241d1c` on a dark-furred dog, never a washed-out light grey like `#494845`). If any eye's `lidHex` looks too bright or off-tone, move `lidSample` (or set `lidHex` explicitly) and rebuild.
- Sparkles stay off the eye rects. Check the rects against the art before building: a blink that covers a cheek, or a sparkle in the sky, gets deleted. `place_effects.mjs` also sets `cutout.enabled` to `false`.

### 3. Author `scene-spec.json` & Build Voxel Payload
Sample the exact normalized `(u, v)` bounds and RGB ranges of key subjects/accents (e.g. with `ffmpeg` raw RGB output in a short Python/Node scratch helper if needed), then write `<target-dir>/sources/scene-spec.json` following [the spec guide](./references/spec-guide.md) (and [the Bistro Twilight example](./examples/bistro-spec.json)).

Apply these **cutout & depth hygiene rules** when writing `scene-spec.json`:
1. **Stay within the 3–4 layer cap:** Group distant scenery into `L0` instead of splitting clouds, haze, and far hills. Group complex objects with shared ground/midground planes using `polygons[]` + per-clause `polygon`/`rect` filters and continuous `slope`/`dome` Z rules, so every layer boundary is clean and free of tiny floating specks.
2. **Let the background plate cut the silhouette.** With `--bg-image`, hero layers (`isHero: true`, or any layer with `"cutout": true`) use art-versus-plate distance as the matte inside their `polygon`, `polygons[]`, `rect`, or `strip`. Draw those shapes **loose** — a few pixels outside the subject — rather than tracing every ear and paw. The builder keeps pixels that differ from the plate, peels plate-matching pixels that connect to the outside (without seeding from outer frame borders), and grows the silhouette onto plate-removed rim pixels while respecting `excludeZones`. Set `"cutout": false` on a hero layer that must stay color-filter only. Tune the whole scene with top-level `cutout.fgDistSq` (default `280`), `cutout.bgDistSq` (default `90`), and `cutout.growPx` (default `3`).
3. **Use color filters only for sub-parts and leftovers.** `colorFilter` chooses which layer wins and segments non-cutout layers (or scenes with no plate). Prefer `maxDistToSeed` plus `seedPoints`, or per-clause `polygon`/`rect`, over brittle stacks of global thresholds. Add `excludeZones` (`rect` or `polygon`) for pockets the matte preview got wrong.
4. **Plant standing subjects on the ground (zero floating feet):** Set a standing subject's bottom Z flush with the underlying sloped floor/grass/cushion Z at the exact paw/foot contact rows (use a gentle `x`-slope for 3/4 stances whose rear vs. front paws sit at different depth rows) so legs never detach from paws or shadows when tilted.
5. **Prevent unwanted hero seam-bridging:** The template bridges adjacent cross-layer `isHero: true` pixels when `0.005 < dz * 0.65 <= 0.36`. Keep unrelated midground `isHero` props (e.g. sculptures or background props behind a pet's ears) separated from foreground hero layers by **raw `dz > 0.56`** (`dz * 0.65 > 0.36`).
6. **Do not offset layers to fake parallax.** Sliding clouds, water, or the whole backdrop leaves a dark seam around every shape in front of them. Leave `scroll` off. Hidden behind-layer fill uses layer-classified `--bg-image` fill (plus `bgFill.patches[]`) behind `plateRemoved` layers, and distance-eroded interior continuation behind unremoved midground layers (`L0` always fills 100% behind closer layers) — never copy `--bg-image` behind unremoved midground props.
7. **Cover completely occluded margins explicitly:** If a foreground doorway frame or pillar completely occludes the left or right image edges (`u: 0..0.15` or `0.90..1.0`), list explicit `bgFill.extraLayers` rects spanning `u: 0..1` with `fullRect: true` as needed. Use `skipColorFilter` on `extraLayers` to keep frame/tree/glint highlights from being sampled into deeper sky or building fills. Mark edge frames `"cutout": true` only when the plate removes them.

Run [build_diorama_data.mjs](./scripts/build_diorama_data.mjs):

```bash
node "<skill-dir>/scripts/build_diorama_data.mjs" \
  --image "<target-dir>/sources/pixel_art.jpg" \
  --bg-image "<target-dir>/sources/bg_plate.jpg" \
  --spec "<target-dir>/sources/scene-spec.json" \
  --out "<scratch/payload.json>" \
  --preview-dir "<scratch/previews>"
```

**Mandatory visual check:** inspect `<scratch/previews>/preview_quantized.png`, `<scratch/previews>/preview_bg_quantized.png`, `<scratch/previews>/preview_depth_map.png`, `<scratch/previews>/preview_matte.png`, `<scratch/previews>/preview_cutout.png`, `<scratch/previews>/preview_depth_layers.png`, `<scratch/previews>/preview_no_subject.png`, and `<scratch/previews>/preview_no_subject_layers.png`:
- Confirm `preview_quantized.png` preserves small accent colors (add `palette.pinnedAccents` or `palette.colorBoosts` if a small gem, catchlight, crystal rim, or bright chair hue darkened).
- Confirm `preview_matte.png` is bright on the subject and dark on unoccluded background. A bright halo in the sky, or a dark subject, means the plate drifted — regenerate it before tuning thresholds.
- Confirm `preview_cutout.png` (subject at full color, everything else dimmed) has a hard silhouette: paw tips, ears, and rim light present, no sky wedges inside the body, no leftover fringe. Iterate on the loose polygon, `cutout` thresholds, or the plate until that silhouette is clean, then check `preview_depth_layers.png` for layer assignment.
- **Subject-removed QA check (`preview_no_subject.png` & `preview_no_subject_layers.png`):** Ask yourself honestly: **"Does the scene still look good with the subject removed?"** Confirm zero magenta holes (`noSubjectHoles: 0`), zero leftover subject rims, dark contour strokes, wires, or paw shards, clean layer assignment in `preview_no_subject_layers.png`, and no smeared stripes or weird inpainted blobs behind the subject or removed edge frames (`plateRemoved: true`).
  - If a sliver or misclassified region shows up, fix `excludeZones` / `colorFilter` / `plateRemoved` in `scene-spec.json`.
  - If an occluded patch itself looks bad visually, regenerate **only** that bad patch using [generate_assets.mjs](./scripts/generate_assets.mjs) (`--mode bg-patch --input <preview_no_subject.png> --out <target-dir>/sources/patch_<name>.png --rect u0,v0,u1,v1 --extra "<what should appear there>"`) or an image-editing subagent, wire it into `bgFill.patches[]`, rebuild, and re-inspect until clean.

### 4. Assemble Self-Contained `index.html` (and Optional Gallery Thumbnails)
Run [render_html.mjs](./scripts/render_html.mjs) to inject `VOXEL_DATA` into [the Three.js template](./resources/template.html), generate `README.md`, and run an automatic `node --input-type=module --check` syntax validation:

```bash
node "<skill-dir>/scripts/render_html.mjs" \
  --payload "<scratch/payload.json>" \
  --out "<target-dir>/index.html" \
  --readme "<target-dir>/README.md"
```

If adding the scene to a gallery with cards: generate a crisp nearest-neighbor thumbnail directly from `preview_quantized.png`:

```bash
ffmpeg -y -v error -i "<scratch/previews>/preview_quantized.png" \
  -vf "scale=480:320:flags=neighbor" "<gallery-assets-dir>/<slug>.png"   # use 320:480 for 2:3 portrait
```

### 4b. 9-Angle Orbit Visual QA (Mandatory)
Before finishing any diorama, render a 3×3 contact sheet across all 9 `OrbitControls` azimuth/polar extremes using [render_orbit_sheet.mjs](./scripts/render_orbit_sheet.mjs) (pure Node, zero browser required):

```bash
node "<skill-dir>/scripts/render_orbit_sheet.mjs" \
  --html "<target-dir>/index.html" \
  --out "<scratch>/preview_orbits.png"

node "<skill-dir>/scripts/render_orbit_sheet.mjs" \
  --html "<target-dir>/index.html" \
  --zoom-hero \
  --out "<scratch>/preview_orbits_hero.png"

node "<skill-dir>/scripts/render_orbit_sheet.mjs" \
  --html "<target-dir>/index.html" \
  --hide-subject \
  --out "<scratch>/preview_orbits_nosubj.png"
```

Visually inspect all three PNG sheets with your image-viewing tool:
- **`preview_orbits_hero.png` & `preview_orbits.png`**:
  - Check every outer-column and outer-row tile for bad masks, stuck background slivers (e.g., poles/arrows/railings clinging to ears, fur, or hair), floating rim fragments, or depth smears.
  - **Background seam continuity (`bgSeamWarning` in `build_diorama_data.mjs` + `--hard-orbit`):** Check `bgSeamJumpPixels` and `bgSeamWarning` in the `build_diorama_data.mjs` JSON report. If `bgSeamWarning: true`, occluded `bgFill` pixels just inside `mask_hero.png` differ sharply in brightness from adjacent visible background pixels (e.g. a bright unshadowed plate behind a shadowed limb/arm). Run `render_orbit_sheet.mjs --hard-orbit` (`az=0.40`, ~23° drag) to inspect the exposed behind-limb strip and blend the background plate's local shadow tone geometrically (never masked to `mask_hero.png`) until the seam disappears.
  - **Subject grounding (top-row looking down & bottom-row looking up in `preview_orbits_hero.png`):** Check `grounding` in the JSON output (`p20ContactDz`, `medianContactDz`, `floatingWarning`) and visually verify that standing/seated subjects and grounded props stay planted on the grass, berm, floor, or seat without detaching or sliding away from adjacent objects when orbiting. If `floatingWarning: true` and the subject should be grounded (not a cropped waist-up portrait in front of a deeper crowd), align each hero column's bottom edge in `sources/depth.png` flush to `sources/bg_depth.png` (`+2` raw levels) while keeping gentle torso/head relief.
- **`preview_orbits_nosubj.png`**: check behind-subject background inpainting across all 9 angles for magenta holes, dark seams, blurred blobs, misaligned `bg_depth.png` surfaces, **background depth cracks** along the hero silhouette (use `--highlight-cracks` if needed to spot interior void cracks), and **subject stroke/outline leaks** (e.g., dark leg/body outlines, hair curls, or hood rims) left behind in `bg_plate.jpg` or outside `mask_*.png` and exposed when orbiting.
- If any angle shows a mask sliver, background crack, or outline leak, fix `mask_*.png` / `depth.png` / `bg_plate.jpg` / `scene-spec.json`, rebuild Steps 3–4b, and re-inspect all 9 angles until clean.

### 5. Live WebGL Inspection & Tuning
Verify the live rendered scene from every angle:
1. Start a temporary local server (`python3 -m http.server 8765 --directory "<serve-root>"`).
2. Open the page in a real browser using whichever browser/DevTools automation tool your environment provides (respecting user rules — e.g. connect to the user's active browser session rather than spawning headless browsers when restricted, or ask the user to open `http://localhost:8765/` if no browser tool is available).
3. Check for zero console/page errors, then capture and visually inspect **all four** angles:
   - **Portrait / Front view** (100% pixel-faithful to `preview_quantized.png`)
   - **3D Tilt** preset
   - **Steep left-and-above drag** (exposes right-side occlusions behind foreground objects/frames)
   - **Steep right-and-above drag** (exposes left-side occlusions behind backs, legs, props, and frames)
4. **Subject-removed live check (`?hideSubject=1`):** Also open `?hideSubject=1` (or call `window.__toggleSubject(false)` in DevTools) and inspect Front, 3D Tilt, and steep left/right drags to confirm behind-subject patches look seamless and sit on the right depth layer with zero black cracks or midground ghosting.
5. Confirm: all feet/paws are planted cleanly on their ground/shadow, zero floating back/rim fragments, zero sky/building wedges or floating specks, zero dark occlusion voids behind doorway frames/pillars or furniture, aligned blinks/sparkles/bokeh, and clean shadow-box framing.
6. Tune `scene-spec.json` (or regenerate localized `bgFill.patches[]`) and rebuild Steps 3–4 if any angle reveals a seam, cutout issue, or ugly occluded patch; when satisfied, close test tabs and stop the temporary HTTP server.
