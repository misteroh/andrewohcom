# Balcony Lemon (v3 — Nano Banana 3)

## Pipeline Comparison vs Original (`lemon-balcony`)
- **Pixel art (`gemini-nano-banana-3`, `--mode pixel-art` via AI Studio `GOOGLE_GENAI_API_KEY`)**: `1056×939`, generated with the uniform chunky pixel-grid *Coffee Talk / Eastward* prompt (no Bayer dithering, no photo bokeh blur, sel-out shading), preserving crisp wooden deck slats, red folding bistro chair, wicker furniture, Sutro Tower, and hillside neighborhood.
- **Native 4-layer decomposition (`gemini-nano-banana-3`, `--mode decompose`)**:
  - `1056×939` aligned layers (`2.35 / 255` mean unoccluded RGB drift):
    - `scenic_backdrop` (`backdrop_plate.jpg`): San Francisco hillside, twin peaks / Sutro Tower, and sky cleanly separated from foreground balcony geometry.
    - `balcony_midground` (`bg_plate.jpg`): wooden railing slats, top rail, string-light wires, and shadow-free wooden deck floor (`bg_depth.png` plane-smoothed `60,651` px and extended cleanly behind the left door edge).
    - `lemon_and_chairs`: Lemon on the ottoman, red bistro chair + table, and wicker armchair (`plateRemoved: true`, hero-zone `shadowZones` attached cleanly onto the deck).
    - `door_frame`: far-left cream door/wall frame (`z: +0.24`, `u <= 0.021`).
- **Build & QA**:
  - Grid: `416×368`, `255` palette colors, `253,709` voxels (`extraBgVoxels: 100,621`), `noSubjectHoles: 0`, `plateRepaired: 344`, `seamCleaned: 1808`, `shadowAttached: 528`, `bgSeamJumpPixels: 0` (`bgSeamWarning: false`).
  - Grounding & Orbits: `floatingWarning: false` (`p20ContactDz: 0.069`, `medianContactDz: 0.308`), `bgCrackPixels`: `2869` (standard 9-view orbit sheet), `1594` (hero zoom), `4153` (`--hide-subject --highlight-cracks`), `4276` (hard orbit).
  - Effects: `cloudDrift` sky clouds (`mask_sky.png`), `4` sparkles, sunlit motes, and `0.12s` per-eye blinks (`#cda080`, `#ebc2aa`).
