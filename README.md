# Trip Reel

Turn a Google Timeline export into a travel video, entirely in the browser. No server, no account, and your location data never leaves your computer.

**Use it:** download `dist/TripReel.html`, open it in Chrome or Edge, and drop in your `Timeline.json`. See [`dist/README.txt`](dist/README.txt) for the full guide.

## Features
- Reads every Google Timeline format: on-device export (Android/iOS), `semanticSegments`, Takeout `Records.json` and Semantic Location History
- Smart pacing: flights get a fixed few seconds, and local travel gets time based on how long you were moving, not how far
- Camera styles: follow up close, frame each place, or fixed map
- Resolution up to 4K, vertical 9:16, 24–60 fps, any length
- Photos from a zip appear on the map at the time and place they were taken (EXIF time and GPS, HEIC supported)
- Studio: places list, per-place pace and skip, multi-track timeline, music per section (audio files; YouTube in the preview only)
- Privacy zones hide the route near home and keep the camera zoomed out there
- Frame-accurate MP4 export via WebCodecs, with H.264 video and AAC or Opus audio

Maps: Esri basemaps work without a key, and CARTO styles take a free key.

## Development
```
npm install        # fetches the 4 browser libraries that get inlined
python3 build.py   # writes dist/TripReel.html (single self-contained file)
```
Source lives in `src/`: parsing → track model → pacing and camera → renderer → studio UI → exporter.
