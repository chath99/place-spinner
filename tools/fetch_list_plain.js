// Fetch a shared Google Maps list with plain HTTP requests (no browser).
//
// CLI:    node tools/fetch_list_plain.js <share-link> [out-file]
// Module: const { listIdFromLink, fetchList, fetchCategories } = require('./fetch_list_plain')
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
// A place's Google categories, e.g. ["Cafe", "Coffee shop"], from the place-details request the Maps
// page makes when you open a place. The list data has no categories. Returns [] if Google has none,
// throws on any other failure ("blocked by Google" if it asks for a CAPTCHA).
async function fetchCategories(cid) {
  const hex = BigInt.asUintN(64, BigInt(cid)).toString(16);
  const pb = `!1m14!1s0x0:0x${hex}!3m12!1m3!1d2.6E7!2d-95.677068!3d37.0625!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1`;
  const r = await fetch(`https://www.google.com/maps/preview/place?authuser=0&hl=en&gl=us&pb=${encodeURIComponent(pb)}`,
    { redirect: 'manual', headers });
  const text = await r.text(), loc = r.headers.get('location') || '';
  if (r.status !== 200 || !text.startsWith(")]}'")) throw new Error(loc.includes('/sorry') || r.status === 429 ? 'blocked by Google' : `no place data (HTTP ${r.status})`);
  const cats = JSON.parse(text.slice(text.indexOf('\n') + 1))?.[6]?.[13];
  return Array.isArray(cats) ? cats.filter(c => typeof c === 'string') : [];
}
module.exports = { isMapsLink, idFromUrl, listIdFromLink, fetchList, fetchCategories };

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
