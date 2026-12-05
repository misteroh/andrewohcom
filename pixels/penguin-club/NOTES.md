# Penguin Club

Nightclub photo, 3:2. The hero is only the person in the penguin onesie. The crowd stays on the backdrop.

- RMBG grabs the whole crowd. The hero mask is a SlimSAM point prompt, largest component, clipped at `u > 0.785` above the hips so the denim jacket on the right is not part of the suit.
- The background plate is a generated crowd continuation (`bg_plate_raw.jpg`) seeded into LaMa, because a plain inpaint of the dark suit turns into a black hole.
- A small hand under the black shirt in the plate can remain if it sits outside the mask. Extend the mask through that skin before re-inpainting.
- Do not treat the gaps in the crowd as a fence. `absorbOutline` will eat dark clothes next to the suit; the seeded plate is what fills that.
- Keep `breathing.amplitude` at 0. The feet stand in the crowd.
