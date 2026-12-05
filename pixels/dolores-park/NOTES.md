# Dolores Park

Dusk skyline from the hill, 3:2. The hero is the two people sitting in the lower right (tan jacket and black bucket hat, dark green jacket). Palms, the red swing, picnickers, and the skyline stay on the backdrop.

- SlimSAM with points on both torsos and the hat. Drop bright-green pixels, then keep the component centered near `u 0.78`. A plain grass-color flood from the mask eats the lawn and the flower bed.
- LaMa with `--dilate 6` fills the lawn. A larger dilation, or a nearest-grass stamp, leaves a tan smear or a green silhouette.
- No blinks. Both people face away from the camera.
- Keep `breathing.amplitude` at 0. They are sitting on the grass.
