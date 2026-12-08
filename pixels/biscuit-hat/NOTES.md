# Biscuit in a Starry Hat (`biscuit-hat`) — Pipeline Notes

- **Subject**: Biscuit, a black-and-tan long-haired dachshund sitting on a living room rug wearing a tiny black starry witch hat (`3:4` portrait, `896×1200`).
- **Hero mask (`sources/mask_hero.png`)**: Clean `RMBG-1.4` portrait matte (`mask_rmbg.png`, `17.5%` coverage) with largest-component filtering and light-grey rug rim stripping so Biscuit's feathered ears, pointed hat, paws, and tail separate cleanly from the rug and plush toys.
- **Background plate (`sources/bg_plate.jpg`)**: Generated via `generate_assets.mjs --mode bg-plate` (`bg_plate_raw.jpg`) and composited strictly inside the dilated `mask_bg_exclude.png` hole (`MaxFilter(25)`).
- **Depth (`sources/depth.png`, `sources/bg_depth.png`)**: Depth Anything V2 Small with `bg_depth.png` linear-aligned on unmasked background pixels and Biscuit's front paws grounded flush onto the rug/oak floor (`heroFlatten: 0`).
- **Effects**: Tight dark-fur eye blinks (`lidSample: [0.435, 0.285]`, `#0d0906`) and three subtle sparkles on the white stars of her hat.
