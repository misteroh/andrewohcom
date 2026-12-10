# Bistro Twilight (v3 — Nano Banana 3)

## Pipeline Comparison vs Original (`britt-roma`)
- **Pixel art (`gemini-nano-banana-3`, `--mode pixel-art`)**: `1184×863`, high-fidelity portrait likeness with crisp hair strands, gold earrings, sapphire ring, pearl necklace, weathered brick wall, warm bokeh string lights, and glowing Aperol Spritz glass.
- **Native 2-layer decomposition (`gemini-nano-banana-3`, `--mode decompose`)**:
  - Returned pixel-exact (`1184×863`) aligned layers in one call:
    - `layer_0_bg.jpg`: removed Britt completely and inpainted a clean brick wall plus an authentic Roman bistro wooden chair and white tablecloth behind her (`2.47 / 255` raw unoccluded RGB drift).
    - `layer_1.png`: crisp foreground portrait alpha cutout including fine hair strands and shoulder straps with zero background bleed.
- **Build & QA**:
  - Grid: `456×336`, `255` colors, `214,503` voxels, `noSubjectHoles: 0`, `floatingWarning: false`, `bgCrackPixels: 23` across the 9-view orbit sheet.
  - `145` auto-detected bokeh string lights, jewelry & Aperol Spritz sparkles, floating motes, and `0.12s` blink (`lidHex: #d69981`).
