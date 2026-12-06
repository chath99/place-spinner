# Place Spinner

A password-protected page that shows a list of places to eat on a map and spins a slot-machine reel
of their names to pick one at random.

`index.html` is encrypted (AES-256-GCM, key derived with PBKDF2-SHA256, 600,000 iterations). The list
can't be read without the password. The app source (`app/app.html`) and build tools (`tools/`) contain
no place data.

Rebuild from a shared Google Maps list (needs Node with Playwright, and Python 3):

```bash
PLACES_PASSWORD='your-password' tools/rebuild.sh 'https://maps.app.goo.gl/...'
```
