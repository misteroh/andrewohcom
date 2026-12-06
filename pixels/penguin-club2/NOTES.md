# Penguin Club 2

Built via the temporary 640px-long-edge reference resize experiment (`sources/reference_640.jpg` resized from untouched `sources/reference.jpg`).

- Hero mask is a SlimSAM point prompt on the penguin onesie (`mask_hero.png`), clipped cleanly above `v < 0.475` (`u < 0.585` / `u > 0.742`) and on the denim-jacket shoulder (`u > 0.77, v < 0.56`), largest connected component only.
- Background plate (`bg_plate.jpg`) uses generated crowd continuation `bg_plate_raw.jpg` seeded into `inpaint_subject.mjs` with `--absorb-outline false`.
- Keep `breathing.amplitude` at `0` so the hero stays grounded in the crowd.
