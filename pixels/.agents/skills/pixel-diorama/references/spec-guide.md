# `scene-spec.json` Reference & Recipes

All coordinates in `scene-spec.json` are **normalized `(u, v)`** in `[0, 1]` where `(0, 0)` is top-left and `(1, 1)` is bottom-right.

## Top-Level Fields

```json
{
  "title": "Bistro Twilight",
  "subtitle": "480 × 320 3D Pixel Diorama · Drag to orbit · Scroll to zoom · H to toggle UI",
  "grid": { "targetPixels": 153600 },
  "palette": {
    "count": 64,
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
- **`palette.count`**: Default `64`. Median-cut allocates `count - pinnedAccents.length` colors automatically.
- **`palette.pinnedAccents`**: Hex strings locked into the palette so small saturated accents (sapphire gems, neon signs, catchlights, bright citrus drinks) never vanish.
- **`palette.colorBoosts`**: Optional pre-quantization RGB boosts inside a normalized `rect: [u0, v0, u1, v1]` matching `colorFilter`.

## Layers (`layers[]`)

Layers are evaluated **in order** — later matching layers override earlier ones.

| Field | Description |
| :--- | :--- |
| `id` | Unique layer identifier (referenced by `bgFill` or `effects`). |
| `isHero` | `true` for foreground subject layers (moved into `portraitRoot` with breathing + behind-subject `bgFill`). These layers are plate-matted unless `cutout` is `false`. |
| `z` | World Z depth: a fixed number, a `slope`, or a `dome` (see below). |
| `depth` | Voxel thickness along Z (recommended `0.42–0.55` for background, `0.24–0.34` for hero, `0.16` for thin foreground strands/jewelry). |
| `polygon` | Array of `[u, v]` vertices (`0..1`). Hit tests use the pixel center. Edges `<= 0.005` or `>= 0.995` extend 1px past the boundary so edge pixels never drop. With a background plate, draw this loose; the matte cuts the real silhouette. |
| `rect` | `[u0, v0, u1, v1]` shorthand. |
| `strip` | `{ "p0": [u0, v0], "p1": [u1, v1], "halfWidthPx": 2.3 }` for thin strands, poles, or whiskers. |
| `requireHero` | `true` to only override pixels already matched by an earlier `isHero: true` layer (ideal for cheek strands or jewelry). |
| `colorFilter` | Object (or array of objects, OR-ed). With a plate, this only chooses which cutout layer wins inside the matte. Optional per-clause `rect`, channel bounds, `minLum/maxLum`, red/green/blue difference bounds, `invert`, and `maxDistToSeed` with `seeds: [[r,g,b], ...]` or `seedPoints: [[u,v], ...]` sampled from the art. |
| `excludeZones` | Array of `{ rect?, colorFilter? }` exclusions (e.g., trim dark sky pixels at a silhouette corner). |
| `cutout` | `true` to matte a non-hero layer (door frames, pillars) from the plate without making it breathe. `false` to keep a hero layer on color filters only. |
| `minComponentPx` | Optional integer: removes 8-connected components smaller than this size, reattaching them to the neighboring layer of the same hero/background class when one exists (e.g. `10`–`25` strips floating sky specks). |
| `scroll` | Unused. Offsetting a layer, or the whole backdrop, opens a dark seam around every silhouette in front of it. Leave it off. |
| `metallic` / `metallicZones` | Renders matching voxels with metallic specular highlights (jewelry, metal trim, water glints). |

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

1. **Generative `--bg-image` (recommended)**: Pass an AI-inpainted background plate to `build_diorama_data.mjs --bg-image <path>`. The plate is nearest-neighbor scaled into the scene palette and is both the cutout matte and the source for behind-hero fill (`bgFillRle`) and occluded deeper planes (`extraBgLayers`).
2. **Behind-hero `bgFill.regions[]`** (still resolves `bgFillLayerGrid` even when `--bg-image` is passed, and provides fallback fill when `--bg-image` is omitted):
   - Optional region matchers: `rect`, `uMin`/`uMax`, `vMin`/`vMax`.
   - `"mode": "tile"` with `"sourceRect": [u0, v0, u1, v1]` tiles an unoccluded textured region (brick wall, foliage, sky).
   - `"mode": "nearest"` searches outward for the nearest unoccluded non-hero pixel (`maxSearchPx`: default `36`).
   - `"layerId"` specifies which background layer's `z` rule the fill voxels inherit.
3. **Multi-layer `bgFill.autoMultiLayer` / `bgFill.extraLayers[]`**:
   - By default (`autoMultiLayer !== false` when ≥ 2 non-hero layers exist), `build_diorama_data.mjs` also synthesizes `extraBgLayers` behind non-hero midground/foreground layers (and extends each layer downward up to `24px` behind closer layers) so steep 3D tilts show zero black gaps.
   - Set `"autoMultiLayer": false` to disable, or provide explicit `"extraLayers": [{ "layerId": "sf_sky", "rect": [0, 0, 1, 0.55], "extendDownPx": 16, "skipColorFilter": ... }]`.
   - **Edge-occluding frames:** When foreground pillars or doorway frames cover the left/right image margins completely, provide explicit `extraLayers` with `rect` spanning `[0, ..., 1, ...]` so occluded margin strips still receive deep background geometry behind the frame.
   - **`skipColorFilter`:** Add `skipColorFilter` on a midground `extraLayers` entry (e.g. `neighbor_houses` or `sf_buildings`) to skip open-sky palette colors behind tall thin props so sky renders strictly on `L0` rather than floating at building depth.
   - `"source": "extend"` forces column-band extension instead of `--bg-image` sampling. Any `(x, y, layerIdx)` covered by `extraBgLayers` is automatically deduplicated from `bgFillRle`.

## Template Depth, Framing & Mobile Motion Controls

The Three.js template ([template.html](../resources/template.html)) automatically applies:
- **Crisp relief & Z compression**: scales layer Z values by `Z_SCALE = 0.65`, clamps extrusion thicknesses (`0.06–0.11` hero, `0.08–0.14` background), and front-aligns all voxels (`z - depth * 0.5`) with subtle directional vertex shading so tilted silhouettes remain crisp.
- **3D shadow-box frustum casing**: builds a perspective-matched dark bezel & backplate around the voxel bounds (invisible edge-on in `Portrait`, clean frame when orbited within `±0.52` rad azimuth and `0.36π..0.62π` polar).
- **Phone accelerometer/gyro Motion**: shows a `Motion` HUD button on mobile/touch devices (with iOS `requestPermission()` support and `DeviceMotionEvent` gravity fallback), plus radius-preserving `OrbitControls` release handling.

## Effects (`effects`)

- **`breathing`**: `{ "amplitude": 0.022, "speed": 1.45 }` (`amplitude: 0` disables).
- **`blinks[]`**: `{ "rect": [u0, v0, u1, v1], "lidSample": [u, v], "shadowSample": [u, v], "lashHex": "#18121a", "lashRowOffset": 4, "layerId": "head", "intervalMin": 3.5, "intervalMax": 5.5, "duration": 0.14 }`.
- **`bokehLights`**: `{ "autoDetectRect": [u0, v0, u1, v1], "minLum": 225, "minSpacingPx": 10, "layerId": "deep_bg", "color": "#ffd792", "baseScale": 0.65, "opacity": 0.34 }`, plus optional manual `"points": [[u, v], ...]`.
- **`sparkles[]`**: `[{ "pos": [u, v], "z": 0.42, "color": "#fff5cc", "phase": 0.3 }]`.
- **`risingParticles[]`**: `[{ "pos": [u, v], "z": -1.16, "count": 7, "color": "#ffe49e", "spread": 0.24, "height": 0.30, "speed": 0.22 }]`.
- **`pointLights[]`**: `[{ "pos": [u, v], "z": -0.9, "color": "#ff771c", "intensity": 1.55, "distance": 5.8, "decay": 1.45 }]`.
- **`motes`**: `{ "count": 24, "colorA": "#ffc878", "colorB": "#ffe8b8", "zMin": -2.2, "zMax": -0.35 }`.
- **Occluded fill** samples the background plate. Plate pixels that still match the foreground art are treated as a failed removal and are not pasted onto the layer behind. The builder searches outward for nearby background that actually differs. Do not add `scroll`; moving layers opens seams around every foreground shape.

## Quick Scene Recipes

- **Portraits**: `deep_bg` (`-2.4`) → angled walls/ground (`slope`) → midground props (`-1.2`) → hero body (`-0.1`) → head (`dome` `0.06..0.20`) → strands/earrings (`0.27`) → hands (`dome` `0.36..0.46`). Add `blinks` + `sparkles` on jewelry.
- **Pets**: Background (`-2.2`) → floor/grass (`slope` along `y` from `0.65..1.0`) → body (`-0.05`) → head (`dome` `0.08..0.22`) → muzzle/nose/ears (`0.26`). Add `blinks` + floating grass/sun motes.
- **Landscapes / Cafés / Rooms**: Sky/far horizon (`-3.0`) → midground buildings/trees (`-1.8`) → sloped ground/street (`slope` along `y`) → foreground silhouettes/lamps/table (`-0.5` to `0.2`). Add `bokehLights` on streetlamps/windows and `risingParticles` on coffee cups or chimneys.

## Cutout & Depth Hygiene Checklist

- **Ground-contact Z alignment:** Compute `evalLayerZ` of the sloped ground/grass/cushion at every foot/paw contact `v` coordinate. Set the standing subject's `z` (fixed or gentle `x`-slope across rear-to-front stance) flush with that surface so feet sit right on their shadows across all tilt angles.
- **Hero seam-bridging threshold (`raw dz > 0.56`):** Because the renderer bridges connected `isHero` steps when `0.005 < dz * 0.65 <= 0.36`, keep connected anatomical parts (e.g. body ↔ head, coat ↔ wine glass) within `raw dz <= 0.55`, and keep unrelated midground `isHero` objects (e.g. background arches/sculptures behind ears) separated by `raw dz > 0.56` (`>= 0.65`).
- **Protect rim-lights & dark interiors:** The plate matte keeps sunset rim-lights and sunlit fur when they differ from the plate. Use `maxDistToSeed` / `seedPoints` when a sub-layer still needs a color test, and add a localized `colorFilter` only for dark pupils or muzzles the matte preview left on the wrong layer.
- **Translucent props (wine glasses, windows):** Combine `{ maxLum: 64 }` (for dark contents/outlines) with `{ minLum: 140, maxRedMinusBlue: 28 }` (for cool/neutral specular rims) inside a tight polygon so muted warm/blue sky peeking through the glass stays on the background layer.
