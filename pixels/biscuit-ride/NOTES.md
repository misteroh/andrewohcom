# Biscuit's Car Ride (`biscuit-ride`) — Pipeline Notes

- **Subject**: Biscuit, a black-and-tan long-haired dachshund sitting on the passenger leather car seat with a petting hand reaching in from the bottom-right (`3:4` portrait, `896×1200`).
- **Hero mask (`sources/mask_hero.png`)**: Combined `RMBG-1.4` portrait matting (`mask_rmbg.png`) with the 1:1 aligned `bg_plate_raw.jpg` color-difference matte (`25.0%` coverage) to cleanly isolate Biscuit's feathered ears, paws, and the petting hand/sleeve without grabbing the left car seat cushion.
- **Background plate (`sources/bg_plate.jpg`)**: Generated via `generate_assets.mjs --mode bg-plate` (`bg_plate_raw.jpg`) and composited strictly inside the dilated `mask_bg_exclude.png` hole so the car door, dashboard, truck sticker, mirror, and outer seat pixels remain 1:1 identical to `pixel_art.jpg`.
- **Depth (`sources/depth.png`, `sources/bg_depth.png`)**: Depth Anything V2 Small with `bg_depth.png` linear-aligned on unmasked background pixels (`scale: 0.6987, offset: 6.31`), `heroFlatten: 0.45`.
- **Blinks**: Covers Biscuit's two glossy dark-brown eyes (`[0.415, 0.484, 0.474, 0.524]` and `[0.584, 0.476, 0.646, 0.514]`) sampling dark fur eyelids above each eye.
