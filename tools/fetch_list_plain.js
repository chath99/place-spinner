// Fetch a shared Google Maps list with plain HTTP requests (no browser).
//
// CLI:    node tools/fetch_list_plain.js <share-link> [out-file]
// Module: const { listIdFromLink, fetchList } = require('./fetch_list_plain')
//
// Resolves a maps.app.goo.gl short link, finds the list id, then calls the list-data URL the
// Google Maps page itself uses. Logs only HTTP statuses and counts (never names).
const fs = require('fs');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const headers = { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' };

const isMapsLink = s => /^https:\/\/(maps\.app\.goo\.gl\/|(www\.)?google\.[a-z.]+\/maps)/.test(s || '');
const idFromUrl = u => (u.match(/!2s([A-Za-z0-9_-]{16,})/) || u.match(/placelists\/list\/([A-Za-z0-9_-]{16,})/) || [])[1] || null;

async function listIdFromLink(link) {
  if (!isMapsLink(link)) throw new Error('not a Google Maps link');
  let url = link;
  if (/^https:\/\/maps\.app\.goo\.gl\//.test(link)) {
    const r = await fetch(link, { redirect: 'manual', headers });
    console.log(`resolve short link: HTTP ${r.status}`);
    url = r.headers.get('location') || '';
  }
  const id = idFromUrl(url);
  if (!id) throw new Error('no list id in link (is it a shared list, not a single place?)');
  return id;
}

async function fetchList(id) {   // -> raw response text (starts with )]}')
  const api = `https://www.google.com/maps/preview/entitylist/getlist?authuser=0&hl=en&gl=us&pb=!1m4!1s${id}!2e1!3m1!1e1!2e2!3e2!4i500!16b1`;
  const r = await fetch(api, { redirect: 'manual', headers });
  const text = await r.text();
  const loc = r.headers.get('location');
  console.log(`fetch list: HTTP ${r.status}${loc ? ' -> ' + new URL(loc).pathname : ''}`);
  if (r.status !== 200 || !text.startsWith(")]}'")) throw new Error(loc && loc.includes('/sorry') ? 'blocked by Google' : `no list data (HTTP ${r.status})`);
  return text;
}
module.exports = { isMapsLink, idFromUrl, listIdFromLink, fetchList };

if (require.main === module) {
  (async () => {
    const [, , link, out] = process.argv;
    if (!link) { console.error('usage: node tools/fetch_list_plain.js <share-link> [out-file]'); process.exit(1); }
    const text = await fetchList(await listIdFromLink(link));
    const data = JSON.parse(text.slice(text.indexOf('\n') + 1));
    console.log(`RESULT: ok, ${(data[0][8] || []).length} places`);
    if (out) fs.writeFileSync(out, text);
  })().catch(e => { console.error('error:', e.message); process.exit(2); });
}
