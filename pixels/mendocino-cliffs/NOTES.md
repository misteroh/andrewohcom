# Mendocino Cliffs (`mendocino-cliffs`) — Pipeline Notes

- **Art (`1264×848`, 3:2)**: Generated from full-resolution `reference.jpg` via `gemini-nano-banana-2.1` (`generate_assets.mjs --mode pixel-art --aspect 3:2`) with warm golden late-afternoon cliff lighting, lacy turquoise/white surf, and subtle sel-out edges.
- **Hero mask (`sources/mask_hero.png`)**: Three-person SlimSAM union (`Xenova/slimsam-77-uniform`, IoU `0.93–0.96`, `7.43%` coverage) isolating ONLY the three friends so the foreground cliff rocks stay on the continuous `sea` backdrop and all six shoes stay planted solidly on the rocks (`floatingWarning: false`).
- **Background plate (`sources/bg_plate.jpg`)**: Generated via `generate_assets.mjs --mode bg-plate` (`bg_plate_raw.jpg`) and composited strictly inside the dilated `mask_bg_exclude.png` hole so all unoccluded cliff, ocean, sea stack, and headland pixels remain 1:1 identical to `pixel_art.jpg`.
- **Depth (`sources/depth.png`, `sources/bg_depth.png`)**: Depth Anything V2 Small with `bg_depth.png` linear-aligned on unmasked background pixels (`scale: 1.0252, offset: 5.61`), `heroFlatten: 0.5`.
- **Water motion (`sources/mask_water.png`)**: Connected turquoise/surf ocean component below `v = 0.076` (excluding sky, headland, sea stacks, foreground cliffs, and trio) driving `effects.waveMotion`.
