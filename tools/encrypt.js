// Usage: node tools/encrypt.js <input.html> <output.html> "<password>"
// Encrypts a whole HTML page and wraps it in a password page that decrypts it in the browser.
// If <output.html> already exists, its salt is reused so devices that chose "Remember" stay unlocked.
const fs = require('fs');
const { ITER, deriveKey, encrypt, newSalt, saltFromPage } = require('./secretbox');

function encryptPage(inHtml, outFile, password, salt) {
  if (!salt && fs.existsSync(outFile)) salt = saltFromPage(fs.readFileSync(outFile, 'utf8'));
  salt = salt || newSalt();
  const { iv, ct } = encrypt(deriveKey(password, salt), inHtml);
  const tpl = fs.readFileSync(__dirname + '/locked-template.html', 'utf8');
  fs.writeFileSync(outFile, tpl.replace('__SALT__', salt).replace('__IV__', iv)
    .replace('__ITER__', String(ITER)).replace('__DATA__', ct));
  return salt;
}
module.exports = { encryptPage };

if (require.main === module) {
  const [, , inFile, outFile, password] = process.argv;
  if (!inFile || !outFile || !password) { console.error('usage: node tools/encrypt.js in.html out.html "password"'); process.exit(1); }
  encryptPage(fs.readFileSync(inFile, 'utf8'), outFile, password);
  console.log(`Wrote ${outFile} (${(fs.statSync(outFile).size / 1024).toFixed(1)} KB)`);
}
