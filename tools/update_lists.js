// Add a Google Maps list, or refresh all lists, then rebuild the encrypted index.html.
//
// Usage:
//   node tools/update_lists.js add       # link from ADD_PAYLOAD (encrypted by the site) or ADD_LINK (plain)
//   node tools/update_lists.js refresh   # re-fetch every list; rebuild only if something changed
//   node tools/update_lists.js remove    # list id from REMOVE_PAYLOAD (encrypted by the site) or REMOVE_ID (plain)
//   node tools/update_lists.js rebuild   # rebuild from the stored lists without fetching
//   node tools/update_lists.js edit      # save swipe-review changes from EDIT_PAYLOAD (encrypted by the site)
//
// Env:  PLACES_PASSWORD (required)  page password; also encrypts data/lists.enc
//       DISPATCH_TOKEN  (optional)  GitHub token baked into the encrypted page so the site can add lists
//       ADD_PAYLOAD / ADD_LINK      the list to add
//       REMOVE_PAYLOAD / REMOVE_ID  the list to remove
//       EDIT_PAYLOAD / EDIT_JSON    a batch of review changes: {add:[edit], undo:[id], synced:[id], kept:[[listId, key]]}
//       CATEGORY_LOOKUPS (optional)  most category lookups in this run (default: add 150, refresh 500)
//       GITHUB_OUTPUT   (optional)  set by GitHub Actions; receives result=..., changed=...
//
// State lives in data/lists.enc: {"lists":[{"id","link","title","places":[[name,address,lat,lng,cid,category],...]}]},
// where category is Google's categories joined with ", " ("" if it has none; missing if not looked up yet).
// It also holds the changes made in the app's swipe review, which the app applies on top of Google's lists
// until Google's lists match them (see reconcile()):
//   "edits": [{id, key, from, to, at, status: "pending"|"synced", place}]  (no "to" = remove from "from")
//   "kept":  {listId: [key, ...]}   places reviewed and kept, so a review resumes where it stopped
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

// A place's key, as tools/build.py makes it: the unsigned cid, or name|lat|lng when there is none.
const unsignedCid = c => (c && c[0] === '-') ? (BigInt(c) + (1n << 64n)).toString() : (c || '');
const r4 = x => String(Math.round(x * 1e4) / 1e4);   // same digits as Python's str(round(x, 4))
const placeKey = ([name, , lat, lng, cid]) => unsignedCid(cid) || `${name.trim().toLowerCase()}|${r4(lat)}|${r4(lng)}`;

// Apply a batch of review changes sent by the site. Every part is idempotent, so a batch sent twice is harmless.
function applyEdits(state, batch) {
  const lists = new Map(state.lists.map(l => [l.id, l]));
  const counts = { added: 0, undone: 0, synced: 0, kept: 0, skipped: 0 };
  for (const id of batch.undo || []) {   // only changes not yet synced to Google can be undone
    const n = state.edits.length;
    state.edits = state.edits.filter(e => !(e.id === id && e.status === 'pending'));
    counts.undone += n - state.edits.length;
  }
  for (const e of batch.add || []) {
    const from = lists.get(e.from), place = from?.places.find(p => placeKey(p) === e.key);
    if (!e.id || !place || (e.to && (!lists.has(e.to) || e.to === e.from))) { counts.skipped++; continue; }
    // a new decision about the same place in the same list replaces an unsynced one
    state.edits = state.edits.filter(x => x.id !== e.id && !(x.key === e.key && x.from === e.from && x.status === 'pending'));
    state.edits.push({ id: String(e.id), key: e.key, from: e.from, ...(e.to ? { to: e.to } : {}),
                       at: new Date().toISOString(), status: 'pending', place });
    if (state.kept[e.from]) state.kept[e.from] = state.kept[e.from].filter(k => k !== e.key);
    counts.added++;
  }
  for (const id of batch.synced || []) {
    const e = state.edits.find(x => x.id === id && x.status === 'pending');
    if (e) { e.status = 'synced'; e.syncedAt = new Date().toISOString(); counts.synced++; }
  }
  for (const [listId, key] of batch.kept || []) {
    if (!lists.get(listId)?.places.some(p => placeKey(p) === key)) { counts.skipped++; continue; }
    const k = state.kept[listId] = state.kept[listId] || [];
    if (!k.includes(key)) { k.push(key); counts.kept++; }
  }
  return counts;
}

// After a refresh: Google's lists are the truth again for every list that was fetched.
// A pending change is dropped once Google already matches it (synced by the helper, or done by hand in Maps);
// a synced change is dropped at the first refresh after the sync, whatever Google shows (you may have changed
// it again in Maps since). Kept marks for places no longer in the list are dropped too.
function reconcile(state, fetched) {
  const has = (listId, key) => state.lists.find(l => l.id === listId)?.places.some(p => placeKey(p) === key);
  const before = state.edits.length;
  state.edits = state.edits.filter(e => {
    if (!fetched.has(e.from) || (e.to && !fetched.has(e.to))) return true;
    if (e.status === 'synced') return false;
    return has(e.from, e.key) || (e.to && !has(e.to, e.key));
  });
  for (const id of Object.keys(state.kept)) {
    if (!fetched.has(id)) continue;
    state.kept[id] = state.kept[id].filter(k => has(id, k));
    if (!state.kept[id].length) delete state.kept[id];
  }
  if (before) console.log(`review changes: ${before - state.edits.length} of ${before} now match Google and were cleared`);
}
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
  if (!['add', 'remove', 'refresh', 'rebuild', 'edit'].includes(action)) throw new Error('usage: update_lists.js add|remove|refresh|rebuild|edit');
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
  state.edits = state.edits || []; state.kept = state.kept || {};
  const before = JSON.stringify([state.lists, state.edits, state.kept]);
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
    state.edits = state.edits.filter(e => e.from !== id && e.to !== id);
    delete state.kept[id];
    console.log(`removed a list (${state.lists.length} lists left)`);
  }

  if (action === 'edit') {
    let batch;
    try { batch = JSON.parse(process.env.EDIT_JSON || decrypt(key, JSON.parse(process.env.EDIT_PAYLOAD || 'null'))); }
    catch { output({ result: 'bad-payload' }); throw new Error('could not read the changes sent by the site'); }
    const c = applyEdits(state, batch);
    console.log(`review changes: ${c.added} new, ${c.undone} undone, ${c.synced} marked synced, ${c.kept} kept, ${c.skipped} skipped; ` +
                `${state.edits.filter(e => e.status === 'pending').length} waiting to sync`);
  }

  if (action === 'refresh') {
    let failed = 0; const fetched = new Set();
    for (const [i, l] of state.lists.entries()) {
      try {
        const { title, places } = extract(await fetchList(l.id), i);
        Object.assign(l, { title, places });
        fetched.add(l.id);
        console.log(`list ${i + 1}: ${places.length} places`);
      } catch (e) { failed++; console.log(`list ${i + 1}: kept previous data (${e.message})`); }
    }
    if (failed === state.lists.length && failed) { output({ result: 'fetch-failed', changed: false }); throw new Error('could not fetch any list'); }
    reconcile(state, fetched);
  }

  if (LOOKUPS[action]) await addCategories(state.lists, known, Number(process.env.CATEGORY_LOOKUPS) || LOOKUPS[action]);

  const changed = JSON.stringify([state.lists, state.edits, state.kept]) !== before;
  if (action === 'edit' && !changed) { output({ result: 'unchanged', changed: false }); return; }
  if (action === 'refresh' && !changed) { output({ result: 'unchanged', changed: false }); return; }

  // Build the page and encrypt it, plus the state file, with the same key.
  const buildInput = path.join(BUILD, 'lists.json');
  fs.writeFileSync(buildInput, JSON.stringify({ lists: state.lists, edits: state.edits, kept: state.kept, updated: new Date().toISOString() }));
  execFileSync('python3', [path.join(__dirname, 'build.py'), buildInput, path.join(BUILD, 'place-spinner.html')], { stdio: 'inherit' });
  encryptPage(fs.readFileSync(path.join(BUILD, 'place-spinner.html'), 'utf8'), PAGE, password, salt);
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  fs.writeFileSync(STATE, JSON.stringify({ salt, ...encrypt(key, JSON.stringify(state)) }) + '\n');
  output({ result: { add: 'added', remove: 'removed', refresh: 'refreshed', rebuild: 'rebuilt', edit: 'saved' }[action], changed: true });
}

if (require.main === module) main().catch(e => { console.error('error:', e.message); process.exit(1); });
module.exports = { placeKey, applyEdits, reconcile };
