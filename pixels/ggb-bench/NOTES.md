# Golden Gate Bench

Fresh pipeline from `to process/AYO04800.jpg`. This replaced an earlier build of the same photo. The failure modes below are what that first build did, kept here so the pipeline does not repeat them.

## What this run did differently

- Saved `sources/pixel_art_raw.jpg` before inpaint and always fed that file to LaMa, so a bad plate cannot overwrite the subjects and then get re-segmented.
- SlimSAM: exactly four points, `maskIndex` 0. No box (SlimSAM drops `input_boxes` once point count makes the input list longer than 4).
- Mask cleanup before inpaint: fill a row only when that row is already mostly occupied (no min-to-max fill across sparse specks), drop columns whose vertical run is a thin streak, drop components under 4000 px.
- `heroFlatten` left near the Dolores default. Depth maps are the raw model output, not a hand-flattened slab.

## Failure modes from the first build

1. **Porous slats.** SAM left holes between bench slats. Taking the largest connected component kept only the left fragment, so the hero layer and the depth map became a left-side shard. Orbit showed the city through the backrest, then a nonsense depth blob.
2. **Re-segmenting a damaged `pixel_art.jpg`.** After a plate composite wiped the torsos, the next SAM run only saw the empty bench, so the subjects stayed off the hero layer in the normal view.
3. **LaMa on a leaky mask.** The local inpaint left the four people in `bg_plate.jpg`. A later redrawn plate was then composited back over the art using a mask that no longer matched the people.
4. **Row-span across the full width.** Filling every SAM row from its leftmost to rightmost white pixel painted long streaks into the city when SAM had specks on the horizon.
5. **Manual depth smash.** Forcing hero depth to a median after the mask was already wrong locked the bad silhouette into the voxels. `heroFlatten` was also pushed around (0.72, then 0.48) to compensate.

## Plate

LaMa (`inpaint_subject.mjs --tiled`) removed the bench but left the heads. `bg_plate.jpg` is a redrawn empty overlook, copied only inside `mask_hero.png`. Every other pixel is `pixel_art_raw.jpg`. `pixel_art.jpg` is that raw file, not a LaMa composite.

Near-depth pixels just outside the mask (hat rim, socks) were pulled into `mask_hero.png`. `bg_depth.png` spikes in the tree band were clamped, then the map was blurred (radius 10) so the rock-to-tree step does not open a ridge crack on the top orbit row. Backdrop thickness is `1.8`, `zFar` is `-1.9`. After that, hide-subject orbit cracks were 41 pixels and the zoomed hero sheet was 27, with `floatingWarning` false.

## This scene

Four people, backs to camera, on one bench. No blinks. Breathing amplitude 0. Hero is the group plus the bench they sit on. Backdrop is one layer (sky, bridge, city, hill).
