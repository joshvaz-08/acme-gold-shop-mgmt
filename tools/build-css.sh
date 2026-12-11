#!/usr/bin/env bash
# Rebuilds web/tailwind.css from the classes used in web/app.js (needs network once for npx).
cd "$(dirname "$0")" && npx --yes tailwindcss@3.4.17 -c tailwind.config.js -i in.css -o ../web/tailwind.css --minify && ../scripts/sync.sh
