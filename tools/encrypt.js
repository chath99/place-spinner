// Usage: node tools/encrypt.js <input.html> <output.html> "<password>"
// Encrypts a whole HTML page (AES-256-GCM, key = PBKDF2-SHA256(password, 600k iterations))
// and wraps it in a small password page that decrypts it in the browser.
const fs = require('fs'), crypto = require('crypto');
const [, , inFile, outFile, password] = process.argv;
if (!inFile || !outFile || !password) { console.error('usage: node encrypt.js in.html out.html "password"'); process.exit(1); }
const ITER = 600000;
const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
const key = crypto.pbkdf2Sync(password, salt, ITER, 32, 'sha256');
const c = crypto.createCipheriv('aes-256-gcm', key, iv);
const ct = Buffer.concat([c.update(fs.readFileSync(inFile)), c.final(), c.getAuthTag()]);
const b64 = b => b.toString('base64');
const tpl = fs.readFileSync(__dirname + '/locked-template.html', 'utf8');
fs.writeFileSync(outFile, tpl
  .replace('__SALT__', b64(salt)).replace('__IV__', b64(iv))
  .replace('__ITER__', String(ITER)).replace('__DATA__', b64(ct)));
console.log(`Wrote ${outFile} (${(fs.statSync(outFile).size / 1024).toFixed(1)} KB)`);
