# Dolores Park v2 (`dolores-park-v2`) — Build Notes

- **Art style**: 16-bit SNES RPG pixel art with cohesive hue-shifted dithering and soft selective outlining (sel-out), generated from full-resolution `reference.jpg` via `gemini-nano-banana-2.1` (3:2, `1264×848`).
- **Hero segmentation & plate**: `Xenova/slimsam-77-uniform` targeting the sitting couple in the lower right (largest component + hole fill), removed cleanly via pure local LaMa ONNX (`--dilate 6 --absorb-outline false`, zero external bg API call).
- **Depth & grounding**: `onnx-community/depth-anything-v2-small` on `pixel_art.jpg` and aligned `bg_depth.png` (`scale=0.9224, offset=-3.55`). Blended the couple's bottom contact edge flush to `bg_depth.png + 2` tapering upward over 28 px with smoothstep + `heroFlatten: 0.5` (`p20ContactDz: 0.18`, `medianContactDz: 0.216`, `floatingWarning: false`). Kept `bokehLights` and dusk `motes`, zero eye blinks.
- **QA**: Grid `480×320`, `noSubjectHoles: 0`, `floatingWarning: false`, verified across `orbit_std`, `orbit_zoom`, and `orbit_bg`.
