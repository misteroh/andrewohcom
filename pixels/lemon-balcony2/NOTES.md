# Balcony Lemon 2 (`lemon-balcony2`) — Pipeline Notes

Built via the temporary 640px-long-edge reference resize experiment (`sources/reference_640.jpg` resized from untouched `sources/reference.jpg`).

- Hero mask (`mask_hero.png`): SlimSAM multi-group prompt covering Lemon + wicker ottoman, red folding chair + side table, and right dark wicker lounge chair (`--max-hole-px 240` preserves open-frame gaps).
- Sky drift (`effects.cloudDrift`): `sources/mask_sky.png` isolates sky and misty clouds above the hillside/trees/railing.
- Background plate (`bg_plate.jpg`): seeded from `bg_plate_raw.jpg` with Lemon and furniture cleanly removed.
