# Interactive 3D Pixel Dioramas

This directory (`pixels/`) is a self-contained workspace for generating and publishing interactive Three.js 3D pixel-voxel dioramas.

## Skill Location & Discovery

- Canonical skill: `.agents/skills/pixel-diorama/SKILL.md` (symlinked at `.claude/skills/pixel-diorama` for Claude Code).
- Read `.agents/skills/pixel-diorama/SKILL.md` and `.agents/skills/pixel-diorama/references/spec-guide.md` before building or editing any diorama.

## Bundled Scripts (Zero External npm Packages)

- `.agents/skills/pixel-diorama/scripts/generate_assets.mjs` — Standalone image-generation CLI (`GEMINI_API_KEY` / `GOOGLE_API_KEY` or `OPENAI_API_KEY`) for `--mode pixel-art`, `--mode bg-plate`, and `--mode bg-patch`.
- `.agents/skills/pixel-diorama/scripts/build_diorama_data.mjs` — Quantization, depth segmentation, behind-hero/multi-layer fill, previews, and RLE payload packing.
- `.agents/skills/pixel-diorama/scripts/render_html.mjs` — Injects the payload into `.agents/skills/pixel-diorama/resources/template.html` and validates JS syntax via `node --check`.

## Project Conventions

- **Layer cap (3–4 max)**: Constrain every diorama to 3–4 depth layers max (`L0` far backdrop, 1–2 midground planes, unified hero subject, optional foreground frame) — enforced by `build_diorama_data.mjs`. Keep `scroll` disabled; use `--bg-image` for cutout matting and layer-classified behind-subject fill, never behind unremoved midground layers (which use eroded-interior continuation), and always pass the subject-removed QA check (`preview_no_subject.png` + live `?hideSubject=1`).
- **Per-diorama bundles (`<slug>/`)**: Each scene contains `index.html`, `README.md`, and `<slug>/sources/` (`reference.jpg`, `pixel_art.jpg`, `bg_plate.jpg`, `scene-spec.json`) so any diorama can be re-iterated cleanly on any machine or paired with future reference-photo comparison views.
- **Grid resolution**: Build at `480 × 320` for 3:2, `320 × 480` for 2:3, and `384 × 384` for 1:1 (about 153,600 pixels). Do not drop back to `240 × 160`.
- **Gallery (`index.html` + `assets/thumbs/<slug>.png`)**: Generate `480×320` (`320×480` for portrait) nearest-neighbor thumbnails from `preview_quantized.png` and add a matching card to `index.html`.
