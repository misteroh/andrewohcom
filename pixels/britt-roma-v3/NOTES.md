# Bistro Twilight (v3 — Nano Banana 3)

## Pipeline Comparison vs Original (`britt-roma`)
- **Pixel art (`gemini-nano-banana-3`, `--mode pixel-art` via AI Studio `GOOGLE_GENAI_API_KEY`)**: `1184×863`, generated with the uniform chunky pixel-grid *Coffee Talk / Eastward* prompt (no Bayer dithering, no photo bokeh blur, sel-out shading), delivering crisp likeness, weathered brick wall, bistro diners, glowing Aperol Spritz glass, and warm canopy string lights.
- **Native 2-layer decomposition (`gemini-nano-banana-3`, `--mode decompose`)**:
  - `1184×863` aligned layers (`2.45 / 255` mean unoccluded RGB drift):
    - `bistro_backdrop` (`bg_plate.jpg`): removed Britt cleanly and inpainted the brick wall plus wooden Roman bistro chairs and white tablecloths behind her; cleaned leftover foreground tablecloth corner seam with LaMa (`--dilate 6 --shadow-pad 0 --absorb-outline false`), `981` shoulder-rim sliver pixels removed in `pixel_art.jpg`, and aligned `bg_depth.png`.
    - `portrait_hero`: crisp foreground portrait alpha cutout with `d=1..7` inner mask feathering (`2054` px).
- **Build & QA**:
  - Grid: `456×336`, `255` palette colors, `215,067` voxels, `noSubjectHoles: 0`, `plateRepaired: 2`, `seamCleaned: 339`, `bgSeamJumpPixels: 23` (`bgSeamWarning: false`).
  - Grounding & Orbits: `floatingWarning: false`, `bgCrackPixels`: `130` (standard 9-view orbit sheet), `90` (hero zoom), `375` (`--hide-subject --highlight-cracks`), `258` (hard orbit).
  - Effects: `84` auto-detected bokeh string lights, `7` sparkles, floating motes, and `0.12s` blink (`#e29f79`).
