# Duke in the Kitchen (`duke-kitchen`) — Pipeline Notes

- **Subject & Framing**: Duke, a fawn-and-white English bulldog sitting squarely on a sunlit oak kitchen floor with one hind leg stretched out to the left side (`9:16` `576×1024` reference side-outpainted cleanly to `2:3` `832×1248`, compiled at `320×480`).
- **Layers (`scene-spec.json`)**:
  - `kitchen` (`L0`, `isHero: false`): dark stainless fridge, left wooden cabinet, teal-tiled wooden kitchen island with electrical outlet/plant/wicker basket, and sunlit oak plank floor.
  - `duke` (`L1`, `isHero: true, plateRemoved: true`): `sources/mask_hero.png` derived from `RMBG-1.4` (`mask_rmbg.png >= 100`, largest component, hole-filled) plus diff-guided dark outline absorption (`lum < 90`, `|pixel_art - bg_plate_raw| > 55`) while avoiding downward expansion onto the floor cast shadow (`152,883` px, `14.72%`).
  - `right_cabinet` (`L2`, `isHero: false, plateRemoved: true, cutout: false`): `sources/mask_right_cabinet.png` segmented via `SlimSAM` (`Xenova/slimsam-77-uniform`, IoU `0.989`), smoothed along its crisp vertical left edge (`x ~ 712`), and extended around the bottom-right dark baseboard molding (`12.85%`).
- **Background Plate & Cast Shadow (`sources/bg_plate.jpg`, `bgFill.shadowZones`)**:
  - Generated `bg_plate_raw.jpg` at `832×1248` removing Duke, his floor cast shadow, and the right foreground cabinet while preserving unoccluded areas 1:1 (`mean RGB diff: 3.04`).
  - Ran `inpaint_subject.mjs --keep-masks mask_right_cabinet.png --seed bg_plate_raw.jpg`, then preserved clean unshadowed `pixel_art.jpg` pixels right up to the floor cast shadow so `stable` shaded-wood rims stay intact alongside `shadowZones: [{ "rect": [0.05, 0.70, 0.75, 0.91], "maxPlateToRim": 8000 }]` (`4,904` shadow voxels attached cleanly across the diagonal sunbeam edge; `bgSeamJumpPixels: 0`).
- **Depth (`sources/depth.png`, `sources/bg_depth.png`)**:
  - Depth Anything V2 Small with `bg_depth.png` linear-aligned on unmasked pixels (`scale: 0.9979, offset: -16.62`, `exclude-mask: mask_bg_exclude.png`), `1,347` rim-bleed pixels outside masks clamped back to `bg_depth.png`, localized `GaussianBlur(5)` applied strictly inside the narrow `L0` kitchen-island left/top edge cliffs so `L0` stays watertight (`grounding.floatingWarning: false`, `medianContactDz: 0`), and the wall outlet region (`x: 414..506, y: 170..302`) flattened to a uniform depth level (`86` in `bg_depth.png`, `77` in `depth.png`) so no 1-level quantization contour cuts across the socket face.
- **Blinks**:
  - Tight eyeball rects `[0.4387, 0.4030, 0.4772, 0.4223]` (left, `lidSample: [0.4579, 0.3982]` -> `#814626`) and `[0.5673, 0.3990, 0.6118, 0.4207]` (right, `lidSample: [0.5889, 0.3966]` -> `#a05e3b`), `lashHex: "#18100c"`, `duration: 0.12`.
