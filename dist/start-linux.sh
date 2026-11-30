#!/bin/sh
cd "$(dirname "$0")"
(sleep 1; xdg-open "http://localhost:8642/TripReel.html") &
python3 -m http.server 8642 --bind 127.0.0.1
