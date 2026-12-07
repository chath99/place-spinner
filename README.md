# Place Spinner

A password-protected page that shows places from Google Maps lists on a map and spins a reel of their
names to pick one at random. New lists can be added from the page; all lists refresh nightly.

Everything with readable data is encrypted: `index.html` (the page) and `data/lists.enc` (the lists),
with AES-256-GCM and a key derived from the password (PBKDF2-SHA256, 600,000 iterations). The app source
(`app/app.html`) and tools (`tools/`) contain no place data.

The GitHub Actions workflow `update-lists.yml` fetches lists, rebuilds the encrypted page and deploys it
to GitHub Pages. It needs the repo secrets `PLACES_PASSWORD` and `DISPATCH_TOKEN`.

Full project notes (architecture, setup, decisions, limitations): [docs/PROJECT.md](docs/PROJECT.md).
