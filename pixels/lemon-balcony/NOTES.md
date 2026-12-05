# Balcony Lemon (`lemon-balcony`) — Pipeline Notes

- **4-Layer Shadow Box (`scene-spec.json`)**:
  - `L0` (`scenic_backdrop`): uses `plateImage: "backdrop_plate.jpg"` and `depthImage: "backdrop_depth.png"` so the Victorian houses behind the 22 railing slats are continuous and unmirrored.
  - `L1` (`balcony_midground`): segmented from `bg_plate.jpg` + `bg_depth.png` (`mask_midground.png`) covering the top rail, string lights, all 22 vertical slats, and the sloped terracotta deck.
  - `L2` (`lemon_and_chairs`): Lemon, wicker ottoman, red folding chair (keep open-frame gaps transparent via `--max-hole-px 240`), left side table (including front-left leg `u: 0.034..0.076, v: 0.68..0.842`), and right dark wicker lounge chair.
  - `L3` (`door_frame`): far-left white doorway trim only (`u <= 0.024`, excluding red chair backrest).
- **Inpainting (`inpaint_subject.mjs`)**:
  - Foreground pass: `--mask mask_hero.png --keep-masks mask_door.png --seed bg_plate_raw.jpg --max-hole-px 240`.
  - Railing-only backdrop pass (`backdrop_plate.jpg`): mask **only** the railing slats above `deckLineV` (never include the solid deck), and run with `--dilate 4 --shadow-pad 0 --max-hole-px 0 --absorb-outline false --tiled --no-composite`.
- **Blinks**:
  - Sample `lidSample` / `shadowSample` on the dark brown eyelid fur right above each eye (`[0.4712, 0.4348]` and `[0.5168, 0.4402]`), **not** the cream muzzle fur.
- **Cloud Drift (`effects.cloudDrift`)**:
  - `sources/mask_sky.png` isolates the sky & clouds on `scenic_backdrop` (keeping Sutro Tower, Twin Peaks, trees, and houses as 3D voxels in front of the drifting sky plane).
