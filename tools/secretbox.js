// Shared encryption helpers: AES-256-GCM with a key from PBKDF2-SHA256(password, salt, 600k).
// The browser side (tools/locked-template.html, app/app.html) uses the same scheme via WebCrypto.
const crypto = require('crypto');
const ITER = 600000;

const b64 = buf => Buffer.from(buf).toString('base64');
const unb64 = s => Buffer.from(s, 'base64');
const newSalt = () => b64(crypto.randomBytes(16));
const deriveKey = (password, saltB64) => crypto.pbkdf2Sync(password, unb64(saltB64), ITER, 32, 'sha256');

function encrypt(key, plaintext) {               // -> { iv, ct } (ct includes the GCM tag, as WebCrypto expects)
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(Buffer.from(plaintext)), c.final(), c.getAuthTag()]);
  return { iv: b64(iv), ct: b64(ct) };
}
function decrypt(key, { iv, ct }) {
  const buf = unb64(ct), tag = buf.subarray(buf.length - 16), body = buf.subarray(0, buf.length - 16);
  const d = crypto.createDecipheriv('aes-256-gcm', key, unb64(iv));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]).toString('utf8');
}
// Salt of an existing encrypted page, so rebuilds keep the same key (remembered devices stay unlocked).
function saltFromPage(html) { return (html.match(/const SALT = '([A-Za-z0-9+/=]+)'/) || [])[1] || null; }

module.exports = { ITER, b64, unb64, newSalt, deriveKey, encrypt, decrypt, saltFromPage };
