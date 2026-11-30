#!/bin/bash
# Serves Trip Reel on http://localhost:8642 so YouTube previews work. Close this window to stop.
cd "$(dirname "$0")"
PORT=8642
URL="http://localhost:$PORT/TripReel.html"
if xcode-select -p >/dev/null 2>&1 && command -v python3 >/dev/null 2>&1; then
  (sleep 1; open "$URL") &
  echo "Trip Reel is running at $URL  (close this window to stop)"
  python3 -m http.server $PORT --bind 127.0.0.1
elif command -v ruby >/dev/null 2>&1; then
  (sleep 1; open "$URL") &
  echo "Trip Reel is running at $URL  (close this window to stop)"
  ruby -run -e httpd . -p $PORT -b 127.0.0.1
else
  echo "No local web server available; opening the file directly (YouTube previews won't play)."
  open TripReel.html
fi
