// Add a Google Maps list, or refresh all lists, then rebuild the encrypted index.html.
//
// Usage:
//   node tools/update_lists.js add       # link from ADD_PAYLOAD (encrypted by the site) or ADD_LINK (plain)
//   node tools/update_lists.js refresh   # re-fetch every list; rebuild only if something changed
//   node tools/update_lists.js remove    # list id from REMOVE_PAYLOAD (encrypted by the site) or REMOVE_ID (plain)
//   node tools/update_lists.js rebuild   # rebuild from the stored lists without fetching
//
// Env:  PLACES_PASSWORD (required)  page password; also encrypts data/lists.enc
//       DISPATCH_TOKEN  (optional)  GitHub token baked into the encrypted page so the site can add lists
//       ADD_PAYLOAD / ADD_LINK      the list to add
//       REMOVE_PAYLOAD / REMOVE_ID  the list to remove
//       CATEGORY_LOOKUPS (optional)  most category lookups in this run (default: add 150, refresh 500)
//       GITHUB_OUTPUT   (optional)  set by GitHub Actions; receives result=..., changed=...
//
// State lives in data/lists.enc: {"lists":[{"id","link","title","places":[[name,address,lat,lng,cid,category],...]}]},
// where category is Google's categories joined with ", " ("" if it has none; missing if not looked up yet).
// build.py leaves out places whose category isn't food or drink.
// encrypted with the page key. Logs never contain links, titles or place names (the repo is public).
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const { deriveKey, encrypt, decrypt, newSalt, saltFromPage } = require('./secretbox');
const { isMapsLink, listIdFromLink, fetchList, fetchCategories } = require('./fetch_list_plain');
const { encryptPage } = require('./encrypt');

const ROOT = path.join(__dirname, '..');
const STATE = path.join(ROOT, 'data', 'lists.enc');
const PAGE = path.join(ROOT, 'index.html');
const BUILD = path.join(ROOT, 'build');

function output(vars) {
  for (const [k, v] of Object.entries(vars)) {
    console.log(`${k}=${v}`);
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);
  }
}

function extract(raw, tag) {   // raw Google response -> { title, places } via extract_places.py
  const rawFile = path.join(BUILD, `raw_${tag}.txt`), outFile = path.join(BUILD, `places_${tag}.json`);
  fs.writeFileSync(rawFile, raw);
  execFileSync('python3', [path.join(__dirname, 'extract_places.py'), rawFile, outFile], { stdio: ['ignore', 'ignore', 'inherit'] });
  return JSON.parse(fs.readFileSync(outFile, 'utf8'));
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
// Most category lookups per run (one request each, so this bounds the run time and the load on Google).
// An add stays well inside the site's 8-minute wait; places left over are looked up on later refreshes.
const LOOKUPS = { add: 150, refresh: 500 };

// Give every place a category: reuse one already known for its cid, otherwise ask Google (up to `max`).
async function addCategories(lists, known, max) {
  const missing = new Map();   // cid -> places waiting for it
  for (const p of lists.flatMap(l => l.places)) {
    if (p.length > 5) continue;
    if (known.has(p[4])) p.push(known.get(p[4]));
    else if (p[4]) missing.set(p[4], [...(missing.get(p[4]) || []), p]);
  }
  let looked = 0, failed = 0;
  for (const [cid, places] of missing) {
    if (looked >= max) break;
    looked++;
    try {
      const cat = (await fetchCategories(cid)).join(', ');
      known.set(cid, cat);
      for (const p of places) p.push(cat);
    } catch (e) {
      failed++;
      if (/blocked/.test(e.message)) { console.log('category lookups: blocked by Google; stopping for this run'); break; }
    }
    await sleep(500);
  }
  const left = lists.flatMap(l => l.places).filter(p => p.length < 6).length;
  console.log(`category lookups: ${looked} made, ${failed} failed; ${left} places still without a category`);
}

async function main() {
  const action = process.argv[2];
  const password = process.env.PLACES_PASSWORD;
  if (!['add', 'remove', 'refresh', 'rebuild'].includes(action)) throw new Error('usage: update_lists.js add|remove|refresh|rebuild');
  if (!password) throw new Error('PLACES_PASSWORD is not set');
  fs.mkdirSync(BUILD, { recursive: true });

  // One key for everything: the salt comes from the current page (or state file) so it never changes.
  const stateBox = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : null;
  const salt = (fs.existsSync(PAGE) && saltFromPage(fs.readFileSync(PAGE, 'utf8'))) || stateBox?.salt || newSalt();
  const key = deriveKey(password, salt);
  let state = { lists: [] };
  if (stateBox) {
    try { state = JSON.parse(decrypt(stateBox.salt === salt ? key : deriveKey(password, stateBox.salt), stateBox)); }
    catch { throw new Error('could not decrypt data/lists.enc: wrong PLACES_PASSWORD?'); }
  }
  const before = JSON.stringify(state.lists);
  const known = new Map(state.lists.flatMap(l => l.places).filter(p => p.length > 5).map(p => [p[4], p[5]]));

  if (action === 'add') {
    let link = process.env.ADD_LINK;
    if (!link && process.env.ADD_PAYLOAD) {
      try { link = decrypt(key, JSON.parse(process.env.ADD_PAYLOAD)).trim(); }
      catch { output({ result: 'bad-payload' }); throw new Error('could not decrypt the link sent by the site'); }
    }
    if (!isMapsLink(link)) { output({ result: 'invalid-link' }); throw new Error('not a Google Maps link'); }
    const id = await listIdFromLink(link);
    const existing = state.lists.find(l => l.id === id);
    if (existing) { console.log('list is already added; nothing to do'); output({ result: 'duplicate', changed: false }); return; }
    let raw;
    try { raw = await fetchList(id); }
    catch (e) { output({ result: /blocked/.test(e.message) ? 'blocked' : 'fetch-failed', changed: false }); throw e; }
    const { title, places } = extract(raw, 'new');
    const unsigned = c => (c && c[0] === '-') ? (BigInt(c) + (1n << 64n)).toString() : (c || '');
    const key = ([name, , lat, lng, cid]) => unsigned(cid) || `${name.trim().toLowerCase()}|${lat.toFixed(4)}|${lng.toFixed(4)}`;
    const have = new Set(state.lists.flatMap(l => l.places.map(key)));
    const dupes = places.filter(p => have.has(key(p))).length;
    state.lists.push({ id, link, title, places });
    console.log(`added a list with ${places.length} places, ${dupes} already in other lists (${state.lists.length} lists total)`);
  }

  if (action === 'remove') {
    let id = process.env.REMOVE_ID;
    if (!id && process.env.REMOVE_PAYLOAD) {
      try { id = decrypt(key, JSON.parse(process.env.REMOVE_PAYLOAD)).trim(); }
      catch { output({ result: 'bad-payload' }); throw new Error('could not decrypt the list id sent by the site'); }
    }
    const i = state.lists.findIndex(l => l.id === id);
    if (i < 0) { console.log('no such list; nothing to do'); output({ result: 'not-found', changed: false }); return; }
    state.lists.splice(i, 1);
    console.log(`removed a list (${state.lists.length} lists left)`);
  }

  if (action === 'refresh') {
    let failed = 0;
    for (const [i, l] of state.lists.entries()) {
      try {
        const { title, places } = extract(await fetchList(l.id), i);
        Object.assign(l, { title, places });
        console.log(`list ${i + 1}: ${places.length} places`);
      } catch (e) { failed++; console.log(`list ${i + 1}: kept previous data (${e.message})`); }
    }
    if (failed === state.lists.length && failed) { output({ result: 'fetch-failed', changed: false }); throw new Error('could not fetch any list'); }
  }

  if (LOOKUPS[action]) await addCategories(state.lists, known, Number(process.env.CATEGORY_LOOKUPS) || LOOKUPS[action]);

  const changed = JSON.stringify(state.lists) !== before;
  if (action === 'refresh' && !changed) { output({ result: 'unchanged', changed: false }); return; }

  // Build the page and encrypt it, plus the state file, with the same key.
  const buildInput = path.join(BUILD, 'lists.json');
  fs.writeFileSync(buildInput, JSON.stringify({ lists: state.lists, updated: new Date().toISOString() }));
  execFileSync('python3', [path.join(__dirname, 'build.py'), buildInput, path.join(BUILD, 'place-spinner.html')], { stdio: 'inherit' });
  encryptPage(fs.readFileSync(path.join(BUILD, 'place-spinner.html'), 'utf8'), PAGE, password, salt);
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  fs.writeFileSync(STATE, JSON.stringify({ salt, ...encrypt(key, JSON.stringify(state)) }) + '\n');
  output({ result: { add: 'added', remove: 'removed', refresh: 'refreshed', rebuild: 'rebuilt' }[action], changed: true });
}

main().catch(e => { console.error('error:', e.message); process.exit(1); });
