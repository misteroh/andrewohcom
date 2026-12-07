# Bistro Twilight v2 (`britt-roma-v2`) — Build Notes

- **Art style**: 16-bit SNES RPG pixel art with cohesive hue-shifted dithering and soft selective outlining (sel-out), generated from full-resolution `reference.jpg` via `gemini-nano-banana-2.1` (4:3, `1200×896`).
- **Hero segmentation**: `briaai/RMBG-1.4` (Britt component only, excluding right-side diners) unioned with `Xenova/slimsam-77-uniform` on the bare lower-left shoulder/arm (`u <= 0.36, v >= 0.70`), internal holes filled, bottom border snapped, and narrow dress-strap slits closed.
- **Background plate**: Seeded `bg_plate_raw.jpg` from `gemini-nano-banana-2.1` blended via local LaMa ONNX (`--dilate 24 --absorb-outline false`).
- **Depth & effects**: `onnx-community/depth-anything-v2-small` on `pixel_art.jpg` and aligned `bg_depth.png` (`scale=0.4319, offset=-2.51`). No `heroFlatten` so the face/chin/hands keep 3D relief. Subtle breathing (`amplitude: 0.016`), 181 auto-detected bokeh lights, 1 tuned eye blink, jewelry sparkles, and 4 Aperol Spritz glass sparkles (`z: -1.1`).
- **QA**: Grid `456×336`, `noSubjectHoles: 0`, `floatingWarning: false`, verified across all 3 9-angle orbit contact sheets (`orbit_std`, `orbit_zoom`, `orbit_bg`).
