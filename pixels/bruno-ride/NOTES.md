# Bruno's Car Ride (`bruno-ride`) — Pipeline Notes

- **Subject**: Bruno, a black-and-tan long-haired dachshund sitting on the passenger leather car seat with a petting hand reaching in from the bottom-right (`3:4` portrait, `896×1200`).
- **Hero mask (`sources/mask_hero.png`)**: Combined `RMBG-1.4` portrait matting (`mask_rmbg.png`) with the 1:1 aligned `bg_plate_raw.jpg` color-difference matte plus dark-fur ear wisp capture and a 1px rim dilation so zero dark ear wisps stay stuck to the background when orbiting.
- **Background plate (`sources/bg_plate.jpg`)**: Generated via `generate_assets.mjs --mode bg-plate` (`bg_plate_raw.jpg`) and composited strictly inside the dilated `mask_bg_exclude.png` hole (`MaxFilter(25)`).
- **Depth (`sources/depth.png`, `sources/bg_depth.png`)**: Depth Anything V2 Small with `bg_depth.png` linear-aligned on unmasked background pixels, Bruno's front paws grounded flush onto the car seat (`floatingWarning: false`), and Bruno's right hip/hand kept cleanly in front of the adjacent seat backrest so the backrest never pokes through when orbiting.
- **Blinks**: Tight rects covering only Bruno's glossy eyes (`[0.422, 0.489, 0.468, 0.517]` and `[0.588, 0.480, 0.635, 0.508]`) sampling his dark charcoal eyelid fur (`[0.610, 0.476]` / `[0.610, 0.514]`, not the lighter grey sheen above his left eye).
