# Tank Hill Overlook (`tank-hill-overlook`) — Pipeline Notes

- **Hero mask (`sources/mask_hero.png`)**:
  - `SlimSAM` mask covering the seated couple at the wooden fence (`u: 0.59..0.68, v: 0.66..0.74`).
- **Grounding**:
  - The couple's bottom contact edge in `depth.png` is aligned flush to `bg_depth.png` at the wooden fence/hillside so they stay planted when orbiting.
- **Inpainting (`inpaint_subject.mjs`)**:
  - Tiled LaMa with `--dilate 18 --no-composite`.
