# Place Spinner: project notes

State of the project at the end of the MVP (December 2026), with the decisions behind it, so future
work can pick up without re-deriving anything. `CLAUDE.md` holds the short working rules; this file
holds the full picture.

> The repo is public. This file must never contain the page password, share links, list ids, the
> GitHub token or any place data. Ask the owner for those when needed.

## What it is

A private web page that picks a random place to eat from the owner's Google Maps saved lists.

- **Live at:** https://chath99.github.io/place-spinner/ (GitHub Pages, repo `chath99/place-spinner`).
- **Password-protected:** the whole page, data included, is encrypted. Visitors see only a password box.
- **Features:**
  - Several Google Maps lists, each ticked on or off for the spin. A place in several lists appears once.
  - Add a list by pasting its share link on the page; delete a list with its ✕ button. Both go
    through a GitHub Actions workflow and take about a minute.
  - Every list is re-fetched from Google nightly.
  - Only food and drink places are shown. Each place's Google category is looked up, and places that
    aren't restaurants, cafés, bars, bakeries and the like are left out of the page when it's built.
  - A slot-machine reel of place names that slows to a stop on the winner, in a diner-style cabinet
    whose marquee bulbs chase while it spins. A win sets off confetti from the reel and a short buzz on phones.
  - A greyscale OpenStreetMap map with a marker per place. The winner is highlighted and its popup opened.
  - A result card with the address and an "Open in Google Maps" button: new tab on desktop, same tab
    on touch devices so the Maps app takes over.
  - A places list: untick, delete or move (📍) individual places; All / None / Reset.
  - **Swipe review** (December 2026): a list's **Review** button shows its places one card at a time. Swipe right
    (or →) to keep, left (←) to remove from that list, up (↑) to move to another list; Z undoes. Changes show at once,
    are saved through the workflow (`edit`), and can then be **synced to the real Google Maps lists** by a bookmarklet
    helper in the owner's own signed-in browser (see "Swipe review and Google sync" below).
  - Options: "Only places in map view" and "Untick after pick".
  - "Remember on this device" on the password page.
  - Phone layout: one scrolling column (title, reel, map, places, lists).
  - Dark mode, following the device setting (map tiles inverted, markers recoloured).

## Architecture

```
Browser (index.html, encrypted)                    GitHub
┌───────────────────────────────┐                  ┌───────────────────────────────────────┐
│ password page ─decrypt─► app  │                  │ Actions: update-lists.yml             │
│                               │ workflow_dispatch│  add / remove / refresh / rebuild     │
│ Add/Delete list ──────────────┼─────────────────►│  1. decrypt data/lists.enc            │
│  (payload encrypted with the  │  token baked     │  2. fetch lists from Google           │
│   page key)                   │  into the page   │  3. build app/app.html + data         │
│ poll run status ◄─────────────┼──────────────────│  4. encrypt → index.html              │
│ reload ?v=<time>              │                  │  5. commit index.html + lists.enc     │
└───────────────────────────────┘                  │  6. deploy index.html to Pages        │
                                                   │ schedule: nightly refresh             │
                                                   └───────────────────────────────────────┘
```

There is no server. GitHub Pages serves one static file, and GitHub Actions is the "backend".

### Files

| Path | Role |
|---|---|
| `app/app.html` | App source (HTML/CSS/JS, Leaflet from unpkg, Archivo and Inter from Google Fonts). Placeholder data only: `/*__LISTS__*/`, `/*__UPDATED__*/`, `/*__GH_TOKEN__*/`. |
| `index.html` | The published page: the built app encrypted inside `tools/locked-template.html`. |
| `data/lists.enc` | Encrypted state, the source of truth: `{"lists":[{"id","link","title","places":[[name,address,lat,lng,cid,category],...]}], "edits":[...], "kept":{...}}` (edits and kept: see "Swipe review and Google sync"). `category` is Google's categories joined with `", "` (`""` if none; missing if not looked up yet). Every place is kept here, food or not. Stored as JSON `{salt, iv, ct}`. |
| `.github/workflows/update-lists.yml` | The only workflow. Inputs `action` (`refresh`, `rebuild`, `add`, `remove`, `edit`) and `payload` (encrypted). Nightly cron `23 16 * * *` UTC (about 3:23 am Melbourne). |
| `tools/update_lists.js` | Orchestrator that the workflow runs: decrypt state → add/remove/refresh → look up missing categories → build → encrypt → write. Writes `result=` and `changed=` to `GITHUB_OUTPUT`. |
| `tools/fetch_list_plain.js` | Resolve a `maps.app.goo.gl` link to a list id; fetch the list data, and a place's categories, with plain HTTP. |
| `tools/fetch_list.js` | The same with headless Chromium (Playwright). Fallback only, not used by the workflow. |
| `tools/extract_places.py` | Raw Google response → `{title, places}`. Converts signed cids to unsigned. |
| `tools/helper.js` | The Google sync helper. `build.py` turns it into a `javascript:` bookmarklet link (`HELPER`) in the page. Holds no data. |
| `tools/build.py` | Leaves out places that aren't food or drink (`is_food`), then injects lists, update time and `DISPATCH_TOKEN` into `app/app.html`. Output is plaintext and must stay in `build/`. |
| `tools/secretbox.js`, `tools/encrypt.js`, `tools/locked-template.html` | Encryption helpers and the password page. |
| `tools/rebuild.sh` | Runs the orchestrator locally. |
| `build/`, `_site/` | Git-ignored scratch output. Never commit them. |

### How Google list data is fetched

Google has no API for saved lists, so the app uses the same internal endpoint the Google Maps web page uses:

1. A share link `https://maps.app.goo.gl/<code>` 302-redirects to
   `https://www.google.com/maps/@/data=...!2s<LIST_ID>!3e3...`. The list id is the `!2s` value.
2. `GET https://www.google.com/maps/preview/entitylist/getlist?authuser=0&hl=en&gl=us&pb=!1m4!1s<LIST_ID>!2e1!3m1!1e1!2e2!3e2!4i500!16b1`
   returns `)]}'` followed by JSON. No cookies or login are needed for a shared list.
3. In that JSON, `data[0][4]` is the list title and `data[0][8]` the entries. For each entry `e`:
   - name: `e[2]`
   - address: `e[1][4]`; some entries have none, and then `e[1][2]` (`"Name, address"`) is used
   - coordinates: lat `e[1][5][2]`, lng `e[1][5][3]`
   - Google place id (cid): `e[1][6][1]`
4. **cid gotcha:** Google stores the cid as a *signed* 64-bit number, and about half are negative. Links
   (`https://maps.google.com/?cid=<cid>`) need the unsigned value (`cid + 2^64`). The extractor
   converts them, and the app converts again for safety.
5. `!4i500` is most likely a page size, so a list with more than 500 places probably comes back
   truncated. This is untested.

### Place categories (food and drink filter)

The list data has **no categories** (checked: each entry is name, address, coordinates, cid, the date it was
saved and who saved it). They come from a second request per place, the one the Maps page makes when you
open a place:

1. `GET https://www.google.com/maps/preview/place?authuser=0&hl=en&gl=us&pb=!1m14!1s0x0:0x<CID_HEX>!3m12!1m3!1d2.6E7!2d-95.677068!3d37.0625!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1`
   where `<CID_HEX>` is the unsigned cid in hex. It returns `)]}'` + JSON; no cookies needed.
   (Found by recording the requests headless Chromium makes for `maps?cid=...`; a shorter `pb` gives HTTP 400.)
2. `data[6][13]` is the category list, e.g. `["Cafe","Breakfast restaurant","Coffee shop","Store"]`.
   It's missing for some places (stored as `""`).
3. `update_lists.js` reuses categories already stored for a cid (across all lists), and looks up only
   places without one: at most 150 per `add` (the site waits up to 8 minutes) and 500 per `refresh`,
   500 ms apart. Leftovers are looked up on later refreshes. A CAPTCHA stops lookups for that run.
   `CATEGORY_LOOKUPS` overrides the cap.
4. `build.py` keeps a place if **any** of its categories matches the `FOOD` pattern and not `NOT_FOOD`
   (supermarkets, grocers, bottle shops, suppliers…). Places with no category are kept, so a failed
   lookup never hides a restaurant. To change what counts as food, edit those two patterns and run `rebuild`:
   no re-fetching is needed, because every place and its category stays in `data/lists.enc`.

### Swipe review and Google sync

The app can't write to Google from GitHub (that would need the owner's Google cookies in a secret: rejected).
Instead changes live in the app first, and a helper in the owner's own browser applies them to Google on demand.

1. **Review.** `openReview()` deals the list's places (skipping ones already kept) as cards. Each decision goes into
   the *outbox* in `localStorage['placeSpinner.outbox.v1']` = `{add:[{id,key,from,to?,p}], undo:[id], synced:[id], kept:[[listId,key]]}`.
   `applyChanges()` applies saved `EDITS` plus the outbox on top of `PLACES`, so changes show straight away
   (list counts and overlap are recomputed in the browser).
2. **Save.** The outbox goes to the workflow as `action: edit` (encrypted payload, like add/remove).
   `update_lists.js` `applyEdits()` stores it in the state: `edits: [{id, key, from, to?, at, status: pending|synced, place}]`
   and `kept: {listId: [key]}`. Every part is idempotent. The site clears the outbox once the run succeeds.
   `key` = unsigned cid, or `name|lat|lng` (rounded to 4 places) when there's no cid; `build.py place_key()` and
   `update_lists.js placeKey()` must agree.
3. **Sync (computer only).** "Sync to Google Maps" copies a `PSYNC1:<base64 JSON>` code (`{back, items:[{id,cid,name,from,to}]}`)
   and opens google.com/maps. The owner clicks the **Place Spinner sync** bookmarklet there; it reads the code from the
   clipboard (Chrome asks once; pasting is the fallback) and starts at once. For each change the
   helper reads the list(s) with `getlist`, finds the place's two-part id, calls `createitem` (moves: add first) and/or
   `deleteitem`, then reads the list again to check. A place already in the right state counts as done. A CAPTCHA or
   sign-in problem stops the run; other failures are marked ✗ and stay pending. When all worked, the Maps tab turns
   into the app (`location.href`) with `#psdone=<base64 ids>`; otherwise "Back to Place Spinner" does it, or a
   `PSDONE1:` code can be pasted. The app saves them as `synced`. Rejected: a Tampermonkey userscript for true one click
   (owner preferred nothing to install).
   Google Maps sends `Cross-Origin-Opener-Policy: same-origin-allow-popups`, so `window.opener`/postMessage between the
   tabs doesn't work; that's why codes are used.
4. **Refresh.** `reconcile()`: for each list fetched, a `pending` change is dropped once Google already matches it,
   a `synced` one at the first refresh after the sync, and `kept` marks for places no longer in the list are dropped.

**Google's list-edit requests** (recorded from the Maps web page with a HAR, December 2026; unofficial):
- `GET /maps/preview/entitylist/createitem` and `.../deleteitem` on www.google.com, same-origin with the session cookies,
  `pb=!1m4!1s<LIST_ID>!2e1!3m1!1e1!2m14!2m6!6m2!3d<lat>!4d<lng>!7m2!1y<id1>!2y<id2>!3s<name>!9m5!1m1!1e1!2m2!1y<id1>!2y<id2>!3m3!1s<google.kEI>!7e81!28e2!4s<token>`.
  `<id1>`/`<id2>` are `e[1][6][0]`/`e[1][6][1]` of the `getlist` entry (id2 is the signed cid). The list id is the same one the share link resolves to.
- `<token>` (`AMAbH…:<13-digit time>`) is required: without it, or with the wrong one, Google answers HTTP 400.
  The Maps page HTML holds about 12 such tokens; one works for `deleteitem`, another for `createitem` (5th and 7th on
  the day it was tested), unlabelled. The helper tries them in turn and keeps the one that gets HTTP 200.

### Encryption

- The key is PBKDF2-SHA256 of the password with a random 16-byte salt, 600,000 iterations, 32 bytes;
  data is encrypted with AES-256-GCM. Node (`secretbox.js`) and the browser (WebCrypto) use the same scheme.
- The salt never changes between rebuilds: `encrypt.js` and `update_lists.js` reuse the salt from the
  existing `index.html`. That keeps "Remember on this device" working, because the device stores the
  derived key, and the key only stays valid while the salt does.
- `data/lists.enc` uses the same salt and key.
- On unlock, the password page puts the derived key in `sessionStorage['locked-page-session']`. The app
  uses it to encrypt the link (for `add`) or the list id (for `remove`) that it sends as the workflow
  `payload`. The workflow decrypts it with the `PLACES_PASSWORD` secret. This keeps links out of
  workflow inputs, which can be seen in a public repo.
- "Remember on this device" stores the derived key in `localStorage`. Visiting `#lock` clears it.
- Auto-unlock waits for the password page's `load` event before `document.write`. Without that, the
  app was merged into the half-loaded page and rendered blank (bug fixed in the MVP).

### The site ↔ workflow contract

- The site calls `POST /repos/chath99/place-spinner/actions/workflows/update-lists.yml/dispatches` with
  `return_run_details: true`, which returns `workflow_run_id`. If that's missing, it finds the newest
  `workflow_dispatch` run instead.
- It polls `GET /actions/runs/{id}` every 4 s, then reads `GET /actions/runs/{id}/jobs` and checks
  which steps **succeeded**:
  - `Result: already added`: the list was already there (warn, don't reload)
  - `Result: not found`: deleting a list that is already gone (reload)
  - `Result: blocked`: Google blocked the fetch (error)
  - **Renaming these steps breaks the site's messages.**
- On success it reloads `location.pathname + '?v=' + Date.now()` to bypass Pages' about 10-minute cache.
  The session key auto-unlocks the reloaded page.
- Duplicate lists are caught twice: in the browser (same link, or the same id in a full URL) and in the
  workflow (a different short link that resolves to an existing list id).

### Settings kept in the browser

`localStorage['placeSpinner.prefs.v2']` = `{off, removed, pins, offLists}`, keyed by place id
(unsigned cid, or name) and list id. It is kept separate from the data, so rebuilds with new places
show up. The app also accepts old signed-cid keys.

## Setup from scratch

1. Repo public. GitHub Pages on a free plan needs it, and Actions minutes are free for public repos.
2. Repo secrets (Settings → Secrets and variables → Actions):
   - `PLACES_PASSWORD`: the page password. It also encrypts `data/lists.enc`.
   - `DISPATCH_TOKEN`: a fine-grained personal access token for **this repo only**, with
     **Actions: Read and write** (Metadata read-only is added automatically). It's baked into the
     encrypted page.
3. Settings → Pages → Source: **GitHub Actions**. "Deploy from a branch" also works, but it serves the
     whole repo and deploys twice.
4. Actions → Update lists → Run workflow → `rebuild`.

## Operating it

| Task | How |
|---|---|
| Add or delete a list | From the page. |
| Refresh now | Actions → Update lists → `refresh`. It rebuilds only if something changed. |
| Deploy an app change | Push `app/app.html`, then run `rebuild`. Don't commit a locally built `index.html`: it would lack the token. |
| Rotate the token | Create a new token, update the `DISPATCH_TOKEN` secret, run `rebuild`. |
| Change the password | **Not supported yet.** `data/lists.enc` is encrypted with the old password, so the workflow would fail to decrypt it. Needs a rekey step (backlog). Changing it also logs out every remembered device. |
| Local work | `PLACES_PASSWORD=... tools/rebuild.sh rebuild` (add/remove take `ADD_LINK` / `REMOVE_ID`). Needs Node 22 and Python 3. Fetching needs network access to `maps.app.goo.gl` and `www.google.com`. |

## Decisions and why

1. **Static page plus GitHub Actions; no server.** The owner wanted it free and without a backend.
   Pages serves the file; Actions runs the Node/Python tools on demand and nightly.
2. **Encrypt the page instead of keeping the repo private.** Free Pages needs a public repo. The whole
   built page is encrypted client-side, in the spirit of StatiCrypt. Accepted trade-off: anyone can
   download the ciphertext and guess passwords offline, so the password's strength is the real protection.
3. **Fetch lists via Google's internal `getlist` endpoint.** There's no official API.
   - Google Takeout works, but it's manual, and its CSVs have no coordinates.
   - Geocoding names via Nominatim was tried first and was inaccurate.
   - The endpoint is unofficial and could change or be blocked at any time.
4. **GitHub Actions does the fetching, not Cloudflare.**
   - Tested from a Cloudflare Worker: Google answered with its `/sorry/` CAPTCHA (from Cloudflare's IAD
     data centre), even with consent cookies. Cloudflare's IP ranges appear heavily flagged.
   - Tested from a GitHub-hosted runner (Azure, Chicago): plain HTTP and headless Chromium both returned
     the full list.
   - We chose not to try to get around Google's CAPTCHA.
   - Other options considered: a poller on a home computer, a bookmarklet, a manual rebuild.
5. **The token lives inside the encrypted page, not in a proxy.** The owner explicitly preferred this to
   a Cloudflare Worker holding the token.
   - Risk: anyone who unlocks the page can read the token. Its scope is only starting workflows on this
     repo, so the worst case is unwanted rebuilds or list changes.
   - The token is set to never expire, by the owner's choice.
6. **Links and ids are encrypted before going to the workflow,** because workflow inputs and logs are
   visible in a public repo. The logs print counts only.
7. **The salt is stable across rebuilds,** so remembered devices stay unlocked after every nightly refresh.
8. **Each place appears once at display time;** the stored data keeps each list's full contents.
   - Deleting a list therefore never loses places that another list also has.
   - The page (not the stored data) holds each place once: `build.py` `merge()` injects `LISTS`
     (`{id, link, title, count, dupes}`) and `PLACES` (`[name, address, lat, lng, cid, [list indexes]]`).
     The Lists section shows each list's overlap ("48 places · 12 already in other lists"), and adding a
     list reports how many places were new. First dropped, then merged into main as PR #2 (December 2026).
     Counts are after the food filter.
9. **A reel instead of a wheel.** The owner wanted to see the names spinning. A wheel with 200+ slices
   can't show labels. The reel uses a quartic ease-out over about 5 s, and the winner is chosen first
   with `crypto.getRandomValues`.
10. **Greyscale OSM via CSS** (`.leaflet-tile-pane { filter: grayscale(1) }`). OSM's own servers have no
    grey style. The filter applies only to tiles, so markers keep their colours. CARTO basemaps and the
    layer switcher were removed at the owner's request.
    - Note: OSM tiles need a `Referer` header, so they don't load from a `file://` page, only over http(s).
11. **Same-tab links on touch devices** (`pointer: coarse`), so iOS and Android hand Google Maps links
    to the app. Auto-opening when the reel stops was rejected: browsers block navigation that isn't
    directly triggered by a tap, and the spin takes about 5 s.
12. **The import UI was removed.** Lists come only from share links through the workflow.
13. **Food and drink only, decided at build time (December 2026).** The owner wanted non-food places
    gone for good rather than behind a toggle. They're dropped by `build.py`, not deleted from the state,
    so the rule can be changed without re-fetching. Included: restaurants, cafés, bars and pubs, wineries
    and breweries, bakeries, dessert and ice cream shops, food courts. Excluded: supermarkets and grocers.
    Categories are Google's own; OpenStreetMap matching (by name and coordinates) was the fallback idea
    and wasn't needed.
14. **Look (December 2026):** a diner slot machine. Tomato red cabinet with marquee bulbs, names on a
    light reel drum with drum shading, a mustard arcade Spin button, Archivo (expanded, heavy) for the
    wordmark, reel and winner, Inter for text. All colours are CSS variables in `:root`, with a
    `prefers-color-scheme: dark` set; map markers read them, and re-render when the scheme changes.
    No theme switch, by design: it follows the device. Confetti is a canvas drawn for 2.6 s; it and the
    bulb animations are off under `prefers-reduced-motion`. The password page (`tools/locked-template.html`)
    shares the colours but stays neutral (no name, no web fonts), since anyone can see it.
15. **Phone layout:** `#side { display: contents }` with flex `order`, so the reel and Spin come first and
    the page scrolls as one column. The winner is scrolled into view inside the places list only;
    `scrollIntoView` used to scroll the whole page.

## Known limitations and risks

- **Google may block GitHub's runners.** Nightly refreshes keep the old data for any list that fails to
  fetch. Adding a list fails with "Google blocked the request".
- **GitHub disables scheduled workflows after 60 days with no repo activity.** Refreshes commit only
  when data changes, so this can happen. GitHub emails a warning; re-enable the workflow under Actions.
- **A list with more than 500 places** is probably truncated (see `!4i500` above).
- **Category lookups add one request per new place.** That's more traffic to Google than before, so a
  block is somewhat more likely; lookups stop for the run if Google asks for a CAPTCHA, and the places
  stay visible as "unknown". Places with categories that match nothing in `FOOD` (an unusual cuisine
  name, say) are dropped: check `FOOD` if a known restaurant goes missing.
- **Places without a cid** are keyed by name, so two different places with the same name would merge.
- **The page is about 70 KB** and grows about 100 bytes per place. Fine for thousands of places.
- **The owner chose a weak password.** Offline guessing is slowed only by the 600k PBKDF2 iterations.
- **OSM tile usage policy:** personal, low traffic is fine. Heavy use should switch to a tile provider
  with a key.
- **Workflow runs and their (encrypted) inputs are public.** Logs contain no readable data.
- **Google sync uses unofficial, undocumented requests** and page tokens. Google can change or block them at any time;
  the helper then fails safely (nothing is marked synced). Only lists the owner owns or can edit can be changed.
  If it breaks: record a new HAR of saving/unsaving a place in Maps and compare with "Swipe review and Google sync".
- **Two saves at once:** the workflow's concurrency group keeps one run waiting and cancels an older waiting one,
  so a third quick save could be dropped. The site keeps the outbox until a save succeeds, so pressing Save again recovers it.

## Testing approach

There is no automated test suite yet. Changes were checked with Playwright scripts (Chromium is
preinstalled in Claude Code cloud sessions):

- Build a test page from a two-list fixture with `DISPATCH_TOKEN=test-token`, encrypt it, and serve it
  with `page.route()` at an `http://localhost` URL (WebCrypto needs a secure context).
- Route unpkg to a local `leaflet@1.9.4` from npm, and replace OSM tiles with a generated PNG.
- Mock `api.github.com` to cover the add, duplicate, delete and failure flows. Check that the payload
  decrypts with `secretbox.js`.
- Check that the name in the reel's highlight bar matches the announced winner.
- Emulate `devices['iPhone 13']` and `devices['Pixel 7']` for the phone layout and link targets.
- Before committing: `git diff --cached` must contain no place names, links, list ids, password or token.
- Swipe review (December 2026): an end-to-end script (fixture state with 3 lists; the GitHub mock really runs
  `update_lists.js edit`) drives keys, mouse swipes, the move sheet, undo, saving, the sync code, the helper with a fake
  Google, and `#psdone`; a second script runs the helper's real request code against a mocked google.com (token
  discovery, signed ids, verify, CAPTCHA stop); `applyEdits`/`reconcile` are exported for unit checks.

## Backlog ideas

- A `rekey` action to change the password (decrypt with the old one, re-encrypt with the new one).
- Turn the Playwright checks into a committed test suite that runs on pull requests.
- History of past picks, and avoid repeating recent picks.
- Filters by Google category in the app (cafe, bar…). Categories are now stored in `data/lists.enc`;
  `build.py` strips them before injecting, so they'd need to be passed through.
- "Near me" using browser geolocation.
- Handle lists with more than 500 places (paging in `getlist`).

## Housekeeping left from the MVP

- The branch `claude/list-overlap-1796627081` (the overlap change, now merged as PR #2) still exists on
  GitHub. Delete it at github.com/chath99/place-spinner/branches.
- A Cloudflare API token was created for the abandoned Worker test. Revoke it in Cloudflare, and remove
  the copy saved in the Claude Code cloud environment's network secrets.
- The `place-spinner` cloud environment allows `maps.app.goo.gl`, `www.google.com` and `plany.ae`.
  The last one was only for reading an article and can be removed.
