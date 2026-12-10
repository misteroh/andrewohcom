# Rincon Park Frenchie (v3 — Nano Banana 3)

## Pipeline Comparison vs Original (`lemon-rincon`)
- **Pixel art (`gemini-nano-banana-3`, `--mode pixel-art` via AI Studio `GOOGLE_GENAI_API_KEY`)**: `832×1248`, generated with the uniform chunky pixel-grid *Coffee Talk / Eastward* prompt (no Bayer dithering, no photo bokeh blur, sel-out shading), with sharp Cupid's Span arrow & bowstring, San Francisco skyline, palm trees, sunlit lawn, and Lemon's grin & mint-teal harness.
- **3-Layer Shadow Box (`gemini-nano-banana-3`, `--mode decompose`)**:
  - Upgraded from the original 2-layer scene to `3` aligned layers (`4.63 / 255` mean unoccluded RGB drift):
    - `park_backdrop` (`backdrop_plate.jpg`, `z: -2.6`): San Francisco skyline, palm trees, and sky (`mask_sky.png` with warm cream clouds).
    - `cupids_span` (`bg_plate.jpg`, `z: -0.95`): Cupid's Span arrow sculpture and park lawn isolated on its own midground parallax plane (grass cast shadow removed).
    - `frenchie` (`z: -0.15`): foreground Lemon cutout (`heroFlatten: 0.25`, outer ear rim depth alignment, `shadowZones` grass grounding).
- **Build & QA**:
  - Grid: `320×480`, `255` palette colors, `181,775` voxels (`extraBgVoxels: 25,099`), `noSubjectHoles: 0`, `shadowAttached: 3076`, `bgSeamJumpPixels: 0` (`bgSeamWarning: false`).
  - Grounding & Orbits: `floatingWarning: false` (`p20ContactDz: 0`, `medianContactDz: 0.617`), `bgCrackPixels`: `13` (standard 9-view orbit sheet), `35` (hero zoom), `26` (`--hide-subject --highlight-cracks`), `17` (hard orbit).
  - Effects: `cloudDrift` sky clouds (`mask_sky.png`), `4` sparkles, sunlit motes, and `0.12s` per-eye blinks (`#8b7156`, `#744a2b`).
