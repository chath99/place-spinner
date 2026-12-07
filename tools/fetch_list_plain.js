// Fetch a shared Google Maps list with plain HTTP requests (no browser).
//
// Usage: node tools/fetch_list_plain.js <share-link> [out-file]
// Resolves the short link, finds the list id, then calls the list-data URL the Google Maps page
// itself uses. Prints only HTTP statuses and the place count. Exits 0 on success, 2 if blocked.
const fs = require('fs');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const headers = { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' };

(async () => {
  const [, , link, out] = process.argv;
  if (!link) { console.error('usage: node tools/fetch_list_plain.js <share-link> [out-file]'); process.exit(1); }
  let mapsUrl = link;
  if (/^https:\/\/maps\.app\.goo\.gl\//.test(link)) {
    const r = await fetch(link, { redirect: 'manual', headers });
    mapsUrl = r.headers.get('location') || '';
    console.log(`resolve short link: HTTP ${r.status}`);
  }
  const id = (mapsUrl.match(/!2s([A-Za-z0-9_-]{16,})/) || mapsUrl.match(/placelists\/list\/([A-Za-z0-9_-]+)/) || [])[1];
  console.log(`find list id: ${id ? 'found' : 'NOT found'}`);
  if (!id) process.exit(2);
  const api = `https://www.google.com/maps/preview/entitylist/getlist?authuser=0&hl=en&gl=us&pb=!1m4!1s${id}!2e1!3m1!1e1!2e2!3e2!4i500!16b1`;
  const r = await fetch(api, { redirect: 'manual', headers });
  const text = await r.text();
  const loc = r.headers.get('location') || '';
  console.log(`fetch list: HTTP ${r.status}${loc ? ' -> ' + new URL(loc).pathname : ''}`);
  if (r.status !== 200 || !text.startsWith(")]}'")) { console.log('RESULT: blocked / no list data'); process.exit(2); }
  const data = JSON.parse(text.slice(text.indexOf('\n') + 1));
  console.log(`RESULT: ok, ${(data[0][8] || []).length} places`);
  if (out) fs.writeFileSync(out, text);
})().catch(e => { console.error('error:', e.message); process.exit(3); });
