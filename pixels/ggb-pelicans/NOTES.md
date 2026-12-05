# Golden Gate Pelicans (`ggb-pelicans`) — Pipeline Notes

- **Hero mask (`sources/mask_hero.png`)**:
  - Isolates the silhouetted flying pelicans in the sky/bridge zone (`v < 0.62`, excluding Marin Headlands and bridge cables) so the flock floats in front of the bridge tower and sky.
- **Inpainting (`inpaint_subject.mjs`)**:
  - Run with `--dilate 10 --tiled --no-composite` so vertical suspender cables near the birds stay crisp on `bg_plate.jpg`.
- **Depth (`depth.png`)**:
  - Smeared near-depth pixels outside `mask_hero.png` are clamped back to `bg_depth.png`, and `heroFlatten: 0.85` + `breathing.amplitude: 0` keep the bird silhouettes crisp.
