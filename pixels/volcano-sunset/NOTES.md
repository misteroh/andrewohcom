# Volcano Sunset (`volcano-sunset`) — Pipeline Notes

- **Hero mask (`sources/mask_hero.png`)**:
  - Must cover Britt, her dark coat, and the entire wine glass (bowl, wine, rim, stem, base).
- **Inpainting (`inpaint_subject.mjs`)**:
  - Run pure LaMa (`--dilate 24`) **without** `bg_plate_raw.jpg` (which is from an earlier pre-redraw composition). `inpaint_subject.mjs` keeps `pixel_art.jpg` crisp outside the tight `contourFringe` while giving `bg_plate.jpg` a full `24px`-dilated hole.
- **Depth & Cloud Drift (`scene-spec.json`)**:
  - Keep `depthMap.heroFlatten: 0.82` and `breathing.amplitude: 0` so the depth model does not swell her dark coat into a round volume and her profile stays crisp when orbiting.
  - `mask_volcano_ridge.png` separates the stationary volcano cone, foreground bushes/twigs, and top-right hanging tree (`volcano_ridge`) from the sunset clouds (`sunset_sky`), allowing `effects.cloudDrift` to drift the actual pixel-art sunset clouds seamlessly behind the volcano without disturbing the ridge.
