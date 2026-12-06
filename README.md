# Place Spinner

A password-protected page that shows a list of places to eat on a map and spins a wheel to pick one at random.

`index.html` is encrypted (AES-256-GCM, key derived with PBKDF2-SHA256, 600,000 iterations). The list can't be read without the password.
