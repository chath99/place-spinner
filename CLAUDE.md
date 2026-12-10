# Place Spinner

A password-protected static page (GitHub Pages) that shows places from one or more Google Maps lists
on a map and spins a slot-machine reel of their names to pick one at random. Lists can be added from
the site itself, and every list is re-fetched nightly. Only food and drink places are shown: each place's
Google category is looked up and `tools/build.py` leaves the rest out (they stay in `data/lists.enc`).
A swipe review keeps/removes/moves places per list; changes are saved in the state and synced to the real Google lists
by a bookmarklet (`tools/helper.js`) in the owner's own browser.

**Read `docs/PROJECT.md` first**: architecture, the Google list endpoint, the site ↔ workflow contract,
setup, decisions (with rejected alternatives), known limitations and the backlog. Keep it updated
when something changes.

## How it fits together
- `app/app.html` — the app source, with placeholder data only (`/*__LISTS__*/`, `/*__PLACES__*/`, `/*__EDITS__*/`, `/*__KEPT__*/`,
  `/*__HELPER__*/`, `/*__UPDATED__*/`, `/*__GH_TOKEN__*/`).
- `index.html` — the published page: the built app, encrypted (AES-256-GCM, PBKDF2-SHA256 600k). It holds the
  lists and the GitHub token. Its salt never changes between rebuilds, so "Remember on this device" keeps working.
- `data/lists.enc` — encrypted state: every list's link, id, title and places (with Google categories), plus review
  `edits` and `kept`. The source of truth for rebuilds.
- `.github/workflows/update-lists.yml` — `add` (started by the site with an encrypted link), `remove` (started by
  the site with an encrypted list id), `edit` (started by the site with encrypted review changes), `refresh`
  (nightly at 16:23 UTC, and manual), `rebuild` (no fetching). Commits `index.html` + `data/lists.enc`, then
  deploys only `index.html` to Pages. The site reads the step names `Result: already added` / `Result: not found` / `Result: blocked`.
- Repo secrets: `PLACES_PASSWORD` (page password) and `DISPATCH_TOKEN` (fine-grained PAT, this repo only,
  Actions: read & write — baked into the encrypted page so the site can start the workflow).

## Tools
- `tools/update_lists.js add|remove|refresh|rebuild|edit` — the orchestrator (the workflow runs this).
- `tools/helper.js` — the Google sync bookmarklet (built into the page as `HELPER`; never put data in it).
- `tools/fetch_list_plain.js` — resolve a share link and fetch Google's list data, and place categories, with plain HTTP.
- `tools/fetch_list.js` — the same with headless Chromium (fallback; not used by the workflow).
- `tools/extract_places.py` — raw response → `{"title", "places": [[name, address, lat, lng, cid], ...]}`.
- `tools/build.py` — drops non-food places (`FOOD` / `NOT_FOOD` patterns), injects lists (+ `DISPATCH_TOKEN`)
  into `app/app.html` (unencrypted output, build/ only).
- `tools/secretbox.js`, `tools/encrypt.js`, `tools/locked-template.html` — encryption and the password page.
- `tools/rebuild.sh` — run the orchestrator locally.

## Running it
Normally from the site or GitHub (Actions → Update lists → Run workflow). Locally:
```bash
PLACES_PASSWORD='<password>' tools/rebuild.sh rebuild            # page without the "Add list" token
PLACES_PASSWORD='<password>' ADD_LINK='<share link>' tools/rebuild.sh add
PLACES_PASSWORD='<password>' REMOVE_ID='<list id>' tools/rebuild.sh remove
```
Ask the user for the password; it is not stored in the repo. A local build has no `DISPATCH_TOKEN`
unless the user provides it, so prefer running the workflow (`gh api .../actions/workflows/update-lists.yml/dispatches`).
Google blocks Cloudflare's network; GitHub's runners work.

## Rules
- The repo is public. Never commit anything readable: `build/`, `_site/`, links, list ids, titles, place
  names, the password or the token. Only the encrypted `index.html` and `data/lists.enc`.
- Workflow logs are public too: never print links, titles or place names (counts only).
- Before committing, check `git diff --cached` for place names, list ids and share links (expect none).
- Test changes by unlocking a build in headless Chromium at an http://localhost URL (WebCrypto needs it),
  with api.github.com mocked for the add and delete flows.
- After changing `app/app.html`, run the workflow with `rebuild` so the live page picks it up (only the
  workflow has `DISPATCH_TOKEN`; don't commit a locally built `index.html`, it would lack the token).
