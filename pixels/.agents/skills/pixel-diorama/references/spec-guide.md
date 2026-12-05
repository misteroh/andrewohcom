# `scene-spec.json` Reference & Recipes

All coordinates in `scene-spec.json` are **normalized `(u, v)`** in `[0, 1]` where `(0, 0)` is top-left and `(1, 1)` is bottom-right.

## Top-Level Fields

```json
{
  "title": "Bistro Twilight",
  "subtitle": "480 × 320 3D Pixel Diorama · Drag to orbit · Scroll to zoom · H to toggle UI",
  "grid": { "targetPixels": 153600 },
  "palette": {
    "count": 255,
    "pinnedAccents": ["#183ab2", "#5c92f0", "#ebbc50", "#fcf6ee", "#140f16"],
    "colorBoosts": [
      {
        "rect": [0.45, 0.65, 0.52, 0.74],
        "colorFilter": { "minBlueMinusRed": 10, "minBlueMinusGreen": 5 },
        "addRgb": [0, 15, 55],
        "minRgb": [18, 42, 145],
        "maxRgb": [80, 130, 238]
      }
    ]
  },
  "layers": [ ... ],
  "bgFill": { "regions": [ ... ] },
  "effects": { ... },
  "ui": {
    "frontLabel": "Portrait",
    "bgColor": "#0f0b12",
    "fogColor": "#130d18"
  },
  "lighting": {
    "ambientColor": "#fff7f0",
    "ambientIntensity": 2.35,
    "keyColor": "#ffeed6",
    "keyIntensity": 0.68
  },
  "presets": {
    "portrait": { "pos": [0, 0, 9.85], "target": [0, 0, 0] },
    "tilt": { "pos": [2.45, 0.45, 8.85], "target": [0.08, -0.04, -0.45] },
    "wide": { "pos": [-1.15, 0.36, 11.9], "target": [0.28, 0, -0.9] }
  }
}
```

## Grid & Palette

- **`grid`**: Omit `width`/`height` to auto-size to multiples of 8 near `targetPixels` (`153600` ≈ `480 × 320` for 3:2, `320 × 480` for 2:3, `384 × 384` for 1:1). Or set explicit `width` and `height`. The default is this higher grid, not `240 × 160`.
- **`palette.count`**: Default `255`. Median-cut allocates `count - pinnedAccents.length` colors automatically. Index `255` is reserved as the empty fill marker, so the count is clamped there.
- **`palette.pinnedAccents`**: Hex strings locked into the palette so small saturated accents (sapphire gems, neon signs, catchlights, bright citrus drinks) never vanish.
- **`palette.colorBoosts`**: Optional pre-quantization RGB boosts inside a normalized `rect: [u0, v0, u1, v1]` matching `colorFilter`.

## Layers (`layers[]`)

Scenes are constrained to **3–4 layers max** (`build_diorama_data.mjs` throws if `layers.length > 4`): a full-bleed `L0` far backdrop, 1–2 midground planes, a unified hero subject, and an optional foreground framing layer. Layers are evaluated **in order** — later matching layers override earlier ones.

| Field | Description |
| :--- | :--- |
| `id` | Unique layer identifier (referenced by `bgFill` or `effects`). |
| `isHero` | `true` for foreground subject layers (moved into `portraitRoot` with breathing + behind-subject `bgFill`). These layers are plate-matted unless `cutout` is `false`. |
| `z` | World Z depth: a fixed number, a `slope`, or a `dome` (see below). |
| `depth` | Voxel thickness along Z (recommended `0.42–0.55` for background, `0.24–0.34` for hero, `0.16` for thin foreground props). |
| `polygon` | Array of `[u, v]` vertices (`0..1`). Hit tests use the pixel center. Edges `<= 0.005` or `>= 0.995` extend 1px past the boundary so edge pixels never drop. With a background plate, draw this loose; the matte cuts the real silhouette. |
| `polygons` | Array of `[u, v]` polygons (matches if the pixel falls inside any polygon in the list — ideal for combining disconnected left/right midground props into a single layer). |
| `maskImage` | Path (relative to `scene-spec.json`) to a grayscale ML mask PNG (`>= maskThreshold`, default `128`). Can be combined with `polygon`/`rect`/`excludeZones`. |
| `maskThreshold` | Grayscale cutoff `0..255` for `maskImage` (default `128`). |
| `rect` | `[u0, v0, u1, v1]` shorthand. |
| `strip` | `{ "p0": [u0, v0], "p1": [u1, v1], "halfWidthPx": 2.3 }` for thin strands, poles, or whiskers. |
| `requireHero` | `true` to only override pixels already matched by an earlier `isHero: true` layer. |
| `colorFilter` | Object (or array of objects, OR-ed). With a plate, this only chooses which cutout layer wins inside the matte. Optional per-clause `rect` or `polygon`, channel bounds, `minLum/maxLum`, red/green/blue difference bounds, `invert`, and `maxDistToSeed` with `seeds: [[r,g,b], ...]` or `seedPoints: [[u,v], ...]` sampled from the art. |
| `excludeZones` | Array of `{ maskImage?, maskThreshold?, rect?, polygon?, colorFilter? }` exclusions (e.g., exclude another ML mask or trim sky pockets at a silhouette corner). |
| `cutout` | `true` to matte a non-hero layer (door frames, pillars) from the plate without making it breathe. `false` to keep a hero layer on color filters only. |
| `plateRemoved` | Optional boolean overriding whether `bg_plate.jpg` removes this layer cleanly (`true` by default for `isHero` or `cutout: true` layers). Set `true` on geometry-cut foreground frames/pillars that `bg_plate.jpg` removed so hidden behind-frame geometry uses the plate instead of tiled extrapolation. |
| `plateImage` / `depthImage` | Optional paths (relative to `scene-spec.json`) for a deeper layer's clean inpainted plate (`backdrop_plate.jpg`) and aligned depth map (`backdrop_depth.png`). When set on `L0`, `extraBgLayers` emits `plateImage` behind unremoved porous midground layers (like balcony slats) instead of Chamfer mirroring, and unifies visible + hidden `L0` depth onto `depthImage`. |
| `minComponentPx` | Optional integer overriding global 4-connected small-component cleanup (default scales to `~24` px at `480 × 320`; set lower such as `4` for thin tree twigs/strands/earrings, or `0` to disable on a layer). |
| `scroll` | Unused. Offsetting a layer, or the whole backdrop, opens a dark seam around every silhouette in front of it. Leave it off. |
| `metallic` / `metallicZones` | Renders matching voxels with metallic specular highlights (jewelry, metal trim, water glints). Each `metallicZones` entry accepts `rect` + `colorFilter`. |

### Dynamic Z Rules

- **Constant**: `"z": -1.28`
- **Slope** (angled walls, ceilings, floors):
  ```json
  { "type": "slope", "axis": "x", "from": 0.0, "to": 0.317, "base": -0.52, "delta": -1.85 }
  ```
  Optional `crossAxis` (`"x"`/`"y"`), `crossFrom`, `crossTo` multiply `delta` smoothly across two axes (e.g. a corner awning).
- **Dome** (subtle 3D curvature on faces, pets, or hands):
  ```json
  { "type": "dome", "center": [0.45, 0.425], "radius": [0.14, 0.24], "base": 0.06, "peak": 0.14, "falloff": 0.72 }
  ```

### Continuous ML Depth (`depthMap`)

Adding top-level `"depthMap"` overrides discrete per-layer flat/sloped Z with quantized continuous depth from `ml_segment.mjs --mode depth` while still using `layers[]` for hero cutout, `plateRemoved` behind-subject fill, rim-halo repair, and same-layer extrusion boundaries:

```json
"depthMap": {
  "image": "depth.png",
  "bgImage": "bg_depth.png",
  "zFar": -2.55,
  "zNear": 0.25,
  "levels": 95,
  "rimRepairPx": 3,
  "smoothRadius": 2,
  "colorSigma": 32
}
```

- `rimRepairPx` (default `3`): repairs soft neural edge halos by snapping foreground/midground rim depths to their color-weighted interior depth and pushing far-backdrop rim bleed back.
- `smoothRadius` / `colorSigma` (defaults `2` / `32`): same-layer color-guided Joint Bilateral smoothing applied to both `depthRle` and `bgDepthRle`.

## Plate matte (`cutout`)

When `--bg-image` is passed, every `isHero` layer (and any layer with `"cutout": true`) is re-cut inside its geometry:

- Both images are scaled with nearest-neighbor into the same palette. A pixel is confident foreground when its weighted RGB distance from the plate is `>= fgDistSq` (default `280`, about a 17-level step), confident background at `<= bgDistSq` (default `90`), and uncertain in between.
- Confident foreground joins a cutout layer only when it touches that layer through other confident-foreground pixels, and only inside `growPx` (default `3`). Railing, sky, and furniture chips inside a loose box stay on their own depth instead of floating in front of the subject. Components smaller than `speckPx` (default `6`) are dropped.
- Confident background that touches the outside of the cutout, without crossing confident foreground, is peeled off. Interior pixels the plate failed to change stay.
- Uncertain pixels then snap to whichever side most of their confident neighbors belong to, and a 1px close fills enclosed gaps (`closePx`, default `1`).

```json
"cutout": { "fgDistSq": 280, "bgDistSq": 90, "growPx": 3, "closePx": 1 }
```

Set `"cutout": { "enabled": false }` to skip the matte. Inspect `preview_matte.png` (bright subject, dark unchanged background) and `preview_cutout.png` (cutout pixels full color, everything else dimmed) before tightening color filters.

Rects are half-open on pixel centers: a pixel is inside when `(x + 0.5) / width` is in `[u0, u1)`.

## Occluded Behind-Subject & Multi-Layer Fill (`--bg-image` & `bgFill`)

1. **Generative `--bg-image` (`bgFill.usePlate` & `bgFill.patches[]`):** Passing `build_diorama_data.mjs --bg-image <path>` aligns and quantizes the plate for Step 5a cutout matting AND provides layer-classified occluded fill behind `plateRemoved` layers (hero layers and geometry-cut frames/pillars with `"plateRemoved": true`), while never copying plate pixels behind unremoved midground layers (which use eroded-interior Chamfer continuation). Set `"usePlate": false` under `bgFill` to opt out. If `preview_no_subject.png` shows a localized defective patch behind the subject, regenerate just that region into `<target-dir>/sources/patch_<name>.png` and override it with:
   ```json
   "patches": [
     { "image": "sources/patch_wall.png", "rect": [0.35, 0.25, 0.65, 0.75], "layerId": "backdrop", "cropToRect": false, "onlyOccluded": true }
   ]
   ```
   (`layerId`, `polygon`, `cropToRect`, and `onlyOccluded` are optional; `layerId` forces the destination layer when `colorFilter` alone would split it).
2. **Behind-hero `bgFill.regions[]`** (fallback fill behind `isHero` pixels when `--bg-image` is omitted or `usePlate` is `false`):
   - Optional region matchers: `rect`, `uMin`/`uMax`, `vMin`/`vMax`.
   - `"mode": "tile"` with `"sourceRect": [u0, v0, u1, v1]` tiles an unoccluded textured region (brick wall, foliage, sky).
   - `"mode": "nearest"` searches outward for the nearest unoccluded non-hero pixel (`distFromHero >= 3` preferred, `maxSearchPx`: default `36`).
   - `"layerId"` specifies which background layer's `z` rule the fill voxels inherit.
3. **Multi-layer `bgFill.autoMultiLayer` / `bgFill.extraLayers[]`**:
   - By default (`autoMultiLayer !== false` when ≥ 2 non-hero layers exist), `build_diorama_data.mjs` synthesizes clean `extraBgLayers` behind closer layers using distance-eroded interior seeds (`distFromCloser >= 3`), anisotropic Chamfer continuation (preferring horizontal continuity), and reflected texture lookup. `L0` always fills 100% of `W × H` behind closer layers; midground layers fill within dilated visible reach (`±padX`, `-padUp..+padDown`) unless `fullRect: true` is set.
   - Set `"autoMultiLayer": false` to disable, or provide explicit `"extraLayers": [{ "layerId": "backdrop", "rect": [0, 0, 1, 1], "fullRect": true, "extendDownPx": 16, "skipColorFilter": ... }]`.
   - **Edge-occluding frames:** When foreground pillars or doorway frames cover the left/right image margins completely, provide explicit `extraLayers` with `rect` spanning `[0, ..., 1, ...]` and `fullRect: true` so occluded margin strips still receive deep background geometry behind the frame.
   - **`skipColorFilter`:** Exclude dark foreground twig/frame pixels or bright specular highlights from `cleanSeed` so they are never propagated into deeper sky or building fills. Any `(x, y, layerIdx)` covered by `extraBgLayers` is automatically deduplicated from `bgFillRle`.

## Template Depth, Framing & Mobile Motion Controls

The Three.js template ([template.html](../resources/template.html)) automatically applies:
- **Crisp relief, watertight slopes & Z compression**: scales layer Z values by `Z_SCALE = 0.65`, clamps extrusion thicknesses (`0.06–0.11` hero, `0.08–0.14` background), clamps hidden fill Z safely behind the occluder (`<= zGrid[i] - 0.004`), computes `slopedOverlap` on `slope`/`dome` surfaces so tilted edges remain watertight, and front-aligns voxels (`z - depth * 0.5`) with subtle directional vertex shading.
- **3D shadow-box frustum casing**: builds a perspective-matched dark bezel & backplate around the voxel bounds (invisible edge-on in `Portrait`, clean frame when orbited within `±0.11` rad azimuth, `0.465π..0.535π` polar, and `0.88×..1.12× CAM_Z0` zoom).
- **Phone accelerometer/gyro Motion**: shows a `Motion` HUD button on mobile/touch devices (with iOS `requestPermission()` support and `DeviceMotionEvent` gravity fallback), plus radius-preserving `OrbitControls` release handling.

## Effects (`effects`)

- **`breathing`**: `{ "amplitude": 0.022, "speed": 1.45 }` (`amplitude: 0` disables; keep `0` when the `isHero` layer includes grounded furniture or planted paws).
- **`blinks[]`**: `{ "rect": [u0, v0, u1, v1], "lidSample": [u, v], "shadowSample": [u, v], "lashHex": "#18121a", "lashRowOffset": 4, "layerId": "hero", "intervalMin": 3.5, "intervalMax": 5.5, "duration": 0.14 }`.
- **`bokehLights`**: `{ "autoDetectRect": [u0, v0, u1, v1], "minLum": 225, "minSpacingPx": 10, "layerId": "backdrop", "color": "#ffd792", "baseScale": 0.65, "opacity": 0.34 }`, plus optional manual `"points": [[u, v], ...]`.
- **`sparkles[]`**: `[{ "pos": [u, v], "z": 0.42, "color": "#fff5cc", "phase": 0.3 }]`.
- **`risingParticles[]`**: `[{ "pos": [u, v], "z": -1.16, "count": 7, "color": "#ffe49e", "spread": 0.24, "height": 0.30, "speed": 0.22 }]`.
- **`pointLights[]`**: `[{ "pos": [u, v], "z": -0.9, "color": "#ff771c", "intensity": 1.55, "distance": 5.8, "decay": 1.45 }]`.
- **`motes`**: `{ "count": 24, "colorA": "#ffc878", "colorB": "#ffe8b8", "zMin": -2.2, "zMax": -0.35 }`.

## Quick Scene Recipes (3–4 Layers Max)

- **Portraits (3 layers)**: `L0` unified backdrop (with optional `slope` on angled side walls) → `L1` midground prop/diner (`-0.9`) → `L2` unified `portrait_hero` (`dome` centered on face/shoulders, `metallicZones` for jewelry). Add `blinks` + `sparkles` + `bokehLights`.
- **Pets / People Outdoors (4 layers)**: `L0` unified sky + far buildings/hills (`-2.8`) → `L1` midground trees/railing + sloped floor/grass (`slope` along `y`) → `L2` midground landmark or hero (`-1.1` or `-0.25`) → `L3` foreground hero or framing edge (`0.25`). Keep grounded heroes on a steady `z` (`breathing.amplitude = 0`).
- **Landscapes / Twilight Horizons (4 layers)**: `L0` sky + far skyline (`-2.75`) → `L1` sloped bay/street (`slope` along `y`) → `L2` midground bridge/landmark (`-0.7`) → `L3` foreground shoreline (`slope` `0.0..0.4`). Add `bokehLights` and `sparkles`.

## Cutout & Depth Hygiene Checklist

- **Enforce the 3–4 layer cap:** Consolidate sky, clouds, and far silhouettes into `L0`; merge connected props or continuous ground planes using `polygons[]` + `slope`/`dome` Z.
- **Ground-contact Z alignment:** Compute `evalLayerZ` of the sloped ground/grass/cushion at every foot/paw contact `v` coordinate. Set the standing subject's `z` (fixed or gentle `x`-slope across rear-to-front stance) flush with that surface so feet sit right on their shadows across all tilt angles.
- **Hero seam-bridging threshold (`raw dz > 0.56`):** Because the renderer bridges cross-layer `isHero` steps when `0.005 < dz * 0.65 <= 0.36`, keep unrelated `isHero` layers (e.g. a sculpture behind a pet's ears) separated by `raw dz > 0.56` (`>= 0.65`).
- **Protect rim-lights & translucent props:** Use `maxDistToSeed`/`seedPoints` or per-clause `polygon`/`rect` filters, combine `{ maxLum }` + `{ maxRedMinusBlue }` in tight polygons for glasses/windows, and inspect `preview_cutout.png` + `preview_depth_layers.png` before building final HTML.
