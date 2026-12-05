# Bistro Twilight (`britt-roma`) — Pipeline Notes

- **Hero mask (`sources/mask_hero.png`)**:
  - `RMBG-1.4` (`mask_rmbg.png`) also segments two background restaurant diners on the right (`u > 0.65`). Keep `mask_hero.png` restricted to Britt's single connected component (`u <= 0.655`) so background diners stay on `L0` (`bistro_backdrop`).
  - Include Britt's lower-left bare shoulder/arm (`u <= 0.36, v >= 0.725`) and under-chin neck shadow (`u: 0.22..0.36, v: 0.50..0.88`), and close the two narrow black dress-strap slits near the bottom.
- **Inpainting (`inpaint_subject.mjs`)**:
  - Use `--seed sources/bg_plate_raw.jpg --dilate 24` plus a `--remove-only-masks` patch over the blurred orange background artifact in front of her chin (`u: 0.505..0.575, v: 0.585..0.735`).
- **Depth (`scene-spec.json`)**:
  - Do **not** set `heroFlatten` here; Britt should sit naturally next to the receding brick wall.
- **Effects (`scene-spec.json`)**:
  - Keep strong warm `bokehLights` across the upper-right string lights/restaurant lights (`autoDetectRect: [0.48, 0, 1, 0.42]`, `baseScale: 0.95`, `opacity: 0.48`) and `sparkles` on both Britt's jewelry and the background Aperol Spritz (`u: 0.77..0.80, v: 0.57..0.63, z: -1.1`).
- **Background**:
  - The warm/tan specks in the dark upper-right background near her forehead (`u: 0.42..0.55, v: 0.14..0.28`) are hanging vine leaves on `L0`, not a hero rim artifact.
