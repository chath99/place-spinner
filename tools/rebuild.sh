#!/usr/bin/env bash
# Rebuild index.html from a shared Google Maps list.
#
# Usage: PLACES_PASSWORD='...' tools/rebuild.sh <share-link>
#        PLACES_PASSWORD='...' tools/rebuild.sh            # reuse build/raw_list.txt
#
# Everything with readable place data goes to build/ (git-ignored); only the encrypted
# index.html is written to the repo root.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${PLACES_PASSWORD:?set PLACES_PASSWORD to the page password}"
mkdir -p build
if [ $# -ge 1 ]; then node tools/fetch_list.js "$1" build/raw_list.txt; fi
python3 tools/extract_places.py build/raw_list.txt build/places.json
python3 tools/build.py build/places.json build/place-spinner.html
node tools/encrypt.js build/place-spinner.html index.html "$PLACES_PASSWORD"
