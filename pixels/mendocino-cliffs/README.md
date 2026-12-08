# Sandro, Henry, Alex at Mendocino Cliffs

An interactive Three.js `1792 × 1200` (2,150,400-pixel) 3D pixel-voxel diorama.

## Features

- **High-resolution `1792 × 1200` 3D voxel diorama** with a 255-color palette and 2 semantic depth layers.
- **Generative multi-layer background fill & 3D shadow-box framing** behind foreground and midground layers so orbiting or tilting in 3D reveals clean depth with zero dark gaps or jagged borders.
- **Interactive camera & effects**: breathing motion, animated blinks/sparkles/bokeh lights (when configured), `OrbitControls`, phone tilt **Motion** mode, and retro **Pixel Mode**.

## How to Run

Open `index.html` directly in a modern WebGL-capable browser (internet access is required to load Three.js `0.170.0` from jsDelivr), or serve the folder locally:

```bash
python3 -m http.server 8000
```

Then visit `http://localhost:8000`.

## Controls

- **Drag**: Orbit camera around the 3D pixel-voxel layers
- **Motion** (mobile): Tilt your phone to orbit the diorama (gyroscope / accelerometer)
- **Scroll**: Zoom in / out
- **Scene / 3D Tilt / Wide**: Camera angle presets
- **Auto-Sway**: Gentle continuous camera drift
- **Pixel Mode**: Switch between crisp 3D voxels and a 2× CRT scanline overlay
- **Hide UI (`H`)**: Toggle the HUD overlay for clean viewing
