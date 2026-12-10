# Balcony Lemon (v3 — Nano Banana 3)

## Pipeline Comparison vs Original (`lemon-balcony`)
- **Pixel art (`gemini-nano-banana-3`, `--mode pixel-art`)**: `1056×939`, sharper wicker weave on the ottoman & armchair, crisp folding red bistro chair, and clean San Francisco hillside + wooden slats.
- **Native 4-layer decomposition (`gemini-nano-banana-3`, `--mode decompose`)**:
  - In a single API call (`~22s`), Nano Banana 3 returned 4 pixel-exact (`1056×939`) aligned layers:
    - `layer_0_bg.jpg`: complete San Francisco hillside + neighborhood houses with the entire balcony railing, deck floor, furniture, dog, and left door frame cleanly removed and inpainted (`1.54 / 255` raw unoccluded RGB drift).
    - `layer_1.png`: every vertical wooden railing slat, top rail, string-light wire, and the full wooden deck floor (including under the ottoman and chairs) on native RGBA transparency.
    - `layer_2.png`: Lemon on the ottoman, red folding bistro chair + wooden side table (with transparent leg gaps), and brown wicker armchair on native RGBA transparency.
    - `layer_3.png`: far-left cream vertical door/wall frame on native RGBA transparency.
  - Replaced the entire manual slat-masking + multi-pass LaMa inpainting workflow of the original `lemon-balcony`.
- **Build & QA**:
  - Grid: `416×368`, `255` colors, `253,202` voxels (`extraBgVoxels: 100,114`), `noSubjectHoles: 0`, `bgSeamWarning: false`, `floatingWarning: false` (`p20ContactDz: 0.034`).
  - Clamped upper-left pine tree depth in `backdrop_depth.png` (`max = 95`) to reduce sky-boundary cracks during orbit.
  - Fast per-eye blinks (`duration: 0.12s`) with sampled matte eyelid colors (`#c89f82`, `#dcc3a8`).
