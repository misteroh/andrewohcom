# Dolores Park v2

Built from full-resolution `sources/reference.jpg` using the updated vibrant re-illustration pixel-art prompt in `generate_assets.mjs`.

- Hero mask (`mask_hero.png`): SlimSAM segmentation of the two people sitting in the lower-right foreground (`28,561` px single component).
- Inpainting (`inpaint_subject.mjs`): `--dilate 6 --absorb-outline false`, preserving the grass hill and flower bed cleanly.
- Grounding: aligned the bottom contact edge of the sitting couple in `depth.png` flush to `bg_depth.png` (+2 raw levels) with `breathing.amplitude: 0` (`floatingWarning: false`).
