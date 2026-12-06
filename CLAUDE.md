# Place Spinner

A password-protected static page (GitHub Pages) that shows a Google Maps list on a map and spins a
slot-machine reel of place names to pick one at random.

## Layout
- `app/app.html` — the app source, with placeholder data only (`/*__LIST_TITLE__*/`, `/*__PLACES__*/`).
- `index.html` — the published page: the built app, encrypted (AES-256-GCM, PBKDF2-SHA256 600k). Only this file holds the list.
- `tools/fetch_list.js` — opens a shared Google Maps list link in headless Chromium and saves the page's `entitylist/getlist` response.
- `tools/extract_places.py` — raw response → `{"title", "places": [[name, address, lat, lng, cid], ...]}`.
- `tools/build.py` — injects places.json into `app/app.html` (unencrypted output).
- `tools/encrypt.js` + `tools/locked-template.html` — wrap a page in the password prompt.
- `tools/rebuild.sh` — runs all of the above.

## Rebuild after the list or the app changes
```bash
PLACES_PASSWORD='<password>' tools/rebuild.sh '<share link>'   # fetch fresh list
PLACES_PASSWORD='<password>' tools/rebuild.sh                  # reuse build/raw_list.txt
```
Ask the user for the share link and password; neither is stored in the repo.
Fetching the link needs network access to maps.app.goo.gl and www.google.com.

## Rules
- The repo is public. Never commit anything with readable place data: `build/`, places.json, the
  unencrypted page, the share link, or the password. Only the encrypted `index.html`.
- Before committing, check: `git diff --cached | grep -c '<a place name>'` should be 0 outside `index.html` ciphertext.
- Test a change by unlocking `index.html` in headless Chromium (serve it at an http://localhost URL so WebCrypto works).
