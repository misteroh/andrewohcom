# Penguin Club

Nightclub photo, 3:2. The hero is only the person in the penguin onesie. The crowd stays on the backdrop.

- RMBG grabs the whole crowd. The hero mask is a SlimSAM point prompt, largest component, clipped at `u > 0.785` above the hips so the denim jacket on the right is not part of the suit.
- The penguin-logo eyes are an enclosed hole in `mask_hero.png`. Fill that hole before building, or orbiting leaves those pixels on the far crowd plane and the eye breaks apart.
- `bg_depth.png` along the hero rim was far darker than `depth.png`, so Justin's arm next to the sleeve jumped backward. The rim (about 6px) keeps the nearer `depth.png` value where it is more than 12 levels closer.
- Keep `depthMap.heroFlatten` high (`0.9`). The depth model bowls the eyes and the arm into steps, and those steps shear apart as soon as the camera orbits. A near-flat hero keeps the eye and the arm in one surface.
- The background plate is a generated crowd continuation (`bg_plate_raw.jpg`) seeded into LaMa, because a plain inpaint of the dark suit turns into a black hole.
- A small hand under the black shirt in the plate can remain if it sits outside the mask. Extend the mask through that skin before re-inpainting.
- Do not treat the gaps in the crowd as a fence. `absorbOutline` will eat dark clothes next to the suit; the seeded plate is what fills that.
- Keep `breathing.amplitude` at 0. The feet stand in the crowd.
