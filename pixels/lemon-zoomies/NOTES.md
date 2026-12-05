# Park Zoomies Lemon (`lemon-zoomies`) — Pipeline Notes

- **Hero mask (`sources/mask_hero.png`)**:
  - Derived from `RMBG-1.4` (`mask_rmbg.png > 160`, largest connected component) covering Lemon only (excluding her cast shadow on the grass and the black dog in the top-left).
- **Shadows & Grounding**:
  - `bgFill.shadowZones` covers `[0.10, 0.65, 0.56, 0.89]` so Lemon's cast grass shadow attaches cleanly and disappears in `?hideSubject=1`.
  - Lemon's paw contact columns in `depth.png` are aligned flush to `bg_depth.png`, and `breathing.amplitude` is `0`.
- **Inpainting (`inpaint_subject.mjs`)**:
  - Tiled LaMa with `--dilate 18 --no-composite`.
