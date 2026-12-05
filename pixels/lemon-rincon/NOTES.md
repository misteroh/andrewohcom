# Rincon Park Frenchie (`lemon-rincon`) — Pipeline Notes

- **Hero mask (`sources/mask_hero.png`)**:
  - Keep `mask_hero.png` restricted to **Lemon only** (`v: 0.50..0.85`). Do **not** use raw `mask_rmbg.png` directly, as it merges Cupid's Span (the giant red/silver arrow) onto Lemon's head.
  - The shaft between the ears is background. If those blue-gray pixels stay in the mask, flattening the face pulls the arrow forward onto the skull. Punch that shaft out of the mask (`u: 0.546..0.601, v: 0.495..0.543`), strip cool silver/sky rim pixels along the ear perimeter (`v < 0.548`), and keep only the largest connected component before building.
  - `depth.png` still smears Lemon's near depth onto the arrow pixels beside/between the ears. Outside the mask in `u: 0.42..0.68, v: 0.47..0.60`, where `depth.png > bg_depth.png + 12`, clamp back to `bg_depth.png` so no sliver of the shaft renders on the ear.
  - The opposite also happens: the outer pixels of the ears are far behind the skull in `depth.png`. Orbiting shows that rim as a sliver on the arrow. Lift mask pixels within 6px of the edge up to the nearby interior depth before building.
- **Inpainting (`inpaint_subject.mjs`)**:
  - Use `--seed sources/bg_plate_raw.jpg` with a `--remove-only-masks` patch over the chopped dark grass blob on the left (`u: 0.08..0.235, v: 0.645..0.725`).
- **Face depth**: `depthMap.heroFlatten` is `0.78`. Without it the muzzle sits far in front of the ears, and the face-colored voxels extrude back into the buildings and the arrow.
- **Shadows & Grounding**:
  - Keep `bgFill.shadowZones` (`rect: [0.10, 0.76, 0.58, 0.91]`) so Lemon's cast grass shadow attaches cleanly and disappears in `?hideSubject=1`.
  - Keep `breathing.amplitude: 0` so Lemon's paws stay planted on the lawn.
- **Blinks**:
  - Sample `lidSample` / `shadowSample` on the dark brown/charcoal eyelid fur (`[0.5281, 0.5667]` / `[0.5344, 0.5771]` and `[0.5875, 0.5792]`), **not** the bright cream/tan muzzle fur.
- **Cloud Drift (`effects.cloudDrift`)**:
  - `sources/mask_sky.png` isolates the sky & clouds on `park_backdrop` (keeping Cupid's Span arrow, cables, and all SF skyline buildings as 3D voxels), with `topFadeV: [0.09, 0.14]` so the sun at the top stays stationary while clouds drift below.
