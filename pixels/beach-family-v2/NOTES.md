# Beach at Dusk v2

Built from full-resolution `sources/reference.jpg` using the updated vibrant re-illustration pixel-art prompt in `generate_assets.mjs`.

- Hero mask (`mask_hero.png`): Multi-group SlimSAM prompt covering the family, legs, sand bucket, blanket, and dark bag on the sand bank (`11,003` px).
- Inpainting (`inpaint_subject.mjs`): `--dilate 12 --absorb-outline false`, cleanly continuing the wet sand, surf, and sand bank.
- Grounded subject (`breathing.amplitude: 0`, `floatingWarning: false`).
