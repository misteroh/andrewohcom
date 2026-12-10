# Rincon Park Frenchie (v3 — Nano Banana 3)

## Pipeline Comparison vs Original (`lemon-rincon`)
- **Pixel art (`gemini-nano-banana-3`, `--mode pixel-art --aspect 2:3`)**: `832×1248`, sharp Cupid's Span arrow & bowstring, San Francisco skyline (including Salesforce Tower), palm trees, sunlit grass, and Lemon's grin & mint-teal harness.
- **Native 2-layer decomposition (`gemini-nano-banana-3`, `--mode decompose`)**:
  - Returned pixel-exact (`832×1248`) aligned layers in one call:
    - `layer_0_bg.jpg`: cleanly removed Lemon **and** her cast shadow on the grass, extended the base of Cupid's Span arrow shaft cleanly into the hedge, and filled the lawn with continuous sunlit grass (`3.17 / 255` raw unoccluded RGB drift).
    - `layer_1.png`: crisp RGBA cutout of Lemon and her harness with no grass or shadow attached.
- **Build & QA**:
  - Grid: `320×480`, `255` colors, `166,518` voxels, `noSubjectHoles: 0`, `floatingWarning: false` (`p20ContactDz: 0.034` after tuning `heroFlatten: 0.25`), `bgCrackPixels: 62` on hero zoom.
  - Sky `cloudDrift`, sunlit motes, and `0.12s` per-eye blinks (`#c9b29c`, `#b69c88`).
