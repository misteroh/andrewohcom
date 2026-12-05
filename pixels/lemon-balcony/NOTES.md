# Balcony Lemon (`lemon-balcony`) — Pipeline Notes

- **Layering (`scene-spec.json`)**:
  - Keep the wooden balcony railing slats on `L0` (`scenic_backdrop`) at the same depth as the Victorian buildings behind them—splitting 22 thin vertical slats onto a separate `L1` layer is too brittle.
  - Keep `L1`/`L2` for the grounded balcony deck/furniture (`lemon_and_chairs`: Lemon, wicker ottoman, red folding chair with `--max-hole-px 240`, left side table including front-left leg `u: 0.034..0.076, v: 0.68..0.842`, right dark wicker lounge chair) and `door_frame` (far-left white doorway trim only `u <= 0.024`, excluding red chair backrest).
- **Inpainting (`inpaint_subject.mjs`)**:
  - Foreground pass: `--mask mask_hero.png --keep-masks mask_door.png --seed bg_plate_raw.jpg --max-hole-px 240`.
- **Blinks**:
  - Sample `lidSample` / `shadowSample` on the dark brown eyelid fur right above each eye (`[0.4712, 0.4348]` and `[0.5168, 0.4402]`), **not** the cream muzzle fur.
