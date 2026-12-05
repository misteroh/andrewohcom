# Calle Linares, La Paz

Sunny 3:2 street scene under the hanging rainbow umbrella canopy in La Paz, Bolivia (`DSCF4700.jpg`).

- **Hero mask (`mask_hero.png`)**: SlimSAM segments the 5 foreground/midground pedestrians (man on far left, woman from behind in center-left foreground, woman in blue jeans walking uphill, and the two women on the lower right). Overhead umbrellas, storefronts, signs, bollards, and cobblestones remain on the continuous Depth Anything V2 `street` layer.
- **LaMa inpainting**: Run with `--dilate 14 --shadow-pad 12 --absorb-outline false`. On this busy textile/cobblestone background, `--absorb-outline` creates hundreds of tiny 1px disconnected specks in `hole` that slow down crop-per-component inference; disabling it keeps 3 clean components and produces a seamless cobblestone/bollard fill in `bg_plate.jpg`.
- **Grounded subjects**: Keep `breathing.amplitude` at `0` so all pedestrians remain planted on the cobblestone street.
- **No blinks**: Main foreground subjects are facing away, wearing sunglasses, or looking down.
