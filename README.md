# Trip Reel

Turn a Google Timeline export into a travel video, entirely in the browser. No server, no account, and your location data never leaves your computer.

## Example

[![Trip Reel example: a month of travel around Japan and a flight to China, rendered from a Google Timeline export](docs/example.webp)](docs/example.mp4)

*November 2026: 28 days and 11,888 km in a 30-second, 1080p video, using the Topographic (Esri) map. The preview above plays at double speed; [watch the full video](docs/example.mp4).*

**Use it:** download `dist/TripReel.html`, open it in Chrome or Edge, and drop in your `Timeline.json`. See [`dist/README.txt`](dist/README.txt) for the full guide.

## Features
- Reads every Google Timeline format: on-device export (Android/iOS), `semanticSegments`, Takeout `Records.json` and Semantic Location History
- Smart pacing: flights get a fixed few seconds, and local travel gets time based on how long you were moving, not how far
- Camera styles: follow up close, frame each place, or fixed map
- Landscape or portrait, preset or custom aspect ratios (9:16, 4:5, 21:9, 2.39:1…), 720p to 4K, 24–60 fps, any length
- Photos from a zip appear on the map at the time and place they were taken (EXIF time and GPS, HEIC supported)
- Studio: places list, per-place pace and skip, multi-track timeline, music per section (audio files; YouTube in the preview only)
- Route fixing: automatic removal of contradicted GPS points, plus an editor to remove or drag points and change transport modes
- Privacy zones hide the route near home and keep the camera zoomed out there
- Frame-accurate MP4 export via WebCodecs, with H.264 video and AAC or Opus audio

Maps: Esri basemaps work without a key, and CARTO styles take a free key.

## Development
```
npm install        # fetches the 4 browser libraries that get inlined
python3 build.py   # writes dist/TripReel.html (single self-contained file)
```
Source lives in `src/`: parsing → track model → pacing and camera → renderer → studio UI → exporter.
