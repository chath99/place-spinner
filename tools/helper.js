// Place Spinner sync helper. tools/build.py turns this file into a javascript: bookmarklet (comment lines and
// indentation are dropped; keep one statement per line safe without them). It runs on google.com/maps in the
// owner's own signed-in browser and applies the changes saved in Place Spinner to their Google Maps lists, using
// the same requests the Maps page makes when you tick or untick a list in its Save dialog (found by recording them,
// December 2026; unofficial, so Google may change them):
//   GET /maps/preview/entitylist/getlist     read a list (to find a place's two-part id, and to check results)
//   GET /maps/preview/entitylist/createitem  add a place to a list
//   GET /maps/preview/entitylist/deleteitem  remove a place from a list
// It reads the changes as a PSYNC1: code from the clipboard (Place Spinner's "Sync to Google Maps" copies it; pasting
// is the fallback), syncs them at once, and reports the ones that worked by turning this tab back into Place Spinner
// with #psdone=<ids>, or as a PSDONE1: code. (Google Maps cuts the
// window.opener link, so the tabs can't message each other.) Nothing is sent anywhere else. No data is stored here.
(() => {
  const APP = /^(https:\/\/chath99\.github\.io|http:\/\/localhost(:\d+)?)\/[^#?]*$/;
  if (!/^www\.google\.[a-z.]+$/.test(location.hostname) || !location.pathname.startsWith('/maps')) {
    alert('Place Spinner sync works on Google Maps. Open https://www.google.com/maps and click the bookmark there.');
    return;
  }
  if (window.__placeSpinnerSync) { window.__placeSpinnerSync.style.display = ''; return; }

  // ---- Talking to Google (same-origin requests, with the signed-in session's cookies) ----
  const G = window.__placeSpinnerGoogle || (() => {
    const parse = t => JSON.parse(t.replace(/^\)\]\}'\n?/, ''));
    const pbStr = s => String(s).replace(/\*/g, '*2A').replace(/!/g, '*21');
    const get = async (op, pb) => {
      const r = await fetch(`/maps/preview/entitylist/${op}?authuser=0&hl=en&gl=us&pb=${encodeURIComponent(pb)}`, { credentials: 'include' });
      const t = await r.text();
      if (r.status === 429 || /\/sorry\//.test(r.url) || /unusual traffic/i.test(t)) throw Object.assign(new Error('Google asked for a CAPTCHA'), { stop: true });
      if (r.status === 401 || r.status === 403) throw Object.assign(new Error('not signed in to Google, or no access to this list'), { stop: true });
      if (!r.ok) throw new Error(`Google said HTTP ${r.status}`);
      return t;
    };
    const item = (list, p) => `!1m4!1s${list}!2e1!3m1!1e1!2m14!2m6!6m2!3d${p.lat}!4d${p.lng}!7m2!1y${p.hi}!2y${p.lo}!3s${pbStr(p.name)}` +
      `!9m5!1m1!1e1!2m2!1y${p.hi}!2y${p.lo}!3m3!1s${(window.google && google.kEI) || ''}!7e81!28e2`;
    // Each edit carries one of the tokens Maps puts in the page when it loads (a different one for adding and for
    // removing). Which is which isn't labelled, so try them in turn: Google answers HTTP 400 to a wrong one.
    // The one that works is remembered for the rest of the run.
    const tokens = [...new Set(document.documentElement.outerHTML.match(/AMAbH[A-Za-z0-9_-]{10,}:\d{13}/g) || [])];
    const good = {};
    const edit = async (op, list, p) => {
      const order = good[op] ? [good[op], ...tokens.filter(t => t !== good[op])] : tokens;
      for (const t of order) {
        try { const r = await get(op, `${item(list, p)}!4s${t}`); good[op] = t; return r; }
        catch (e) { if (e.stop || !/HTTP 400/.test(e.message)) throw e; }
      }
      throw Object.assign(new Error('Google refused the request. Reload Google Maps and try again'), { stop: true });
    };
    return {
      async read(list) {   // -> [{name, lat, lng, hi, lo}]
        const d = parse(await get('getlist', `!1m4!1s${list}!2e1!3m1!1e1!2e2!3e2!4i500!16b1`));
        if (!d?.[0]) throw new Error('could not read the list');
        return (d[0][8] || []).map(e => ({ name: e[2], lat: e[1][5][2], lng: e[1][5][3], hi: e[1][6][0], lo: e[1][6][1] }));
      },
      add: (list, p) => edit('createitem', list, p),
      remove: (list, p) => edit('deleteitem', list, p),
    };
  })();

  // Google stores the second half of the id (the cid) signed; Place Spinner uses it unsigned.
  const unsigned = c => (c && String(c)[0] === '-') ? (BigInt(c) + (1n << 64n)).toString() : String(c || '');
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const lists = new Map();   // list id -> its places, read fresh before each change
  const find = async (list, cid) => {
    lists.set(list, await G.read(list));
    return lists.get(list).find(p => unsigned(p.lo) === cid);
  };
  // Apply one change, then read the lists again to check it really happened. Doing it twice is harmless.
  async function apply(c) {
    let place = await find(c.from.id, c.cid);
    if (c.to) {
      let there = await find(c.to.id, c.cid);
      if (!there) {
        if (!place) throw new Error(`it isn't in ${c.from.title} or ${c.to.title} any more`);
        await G.add(c.to.id, place); await sleep(700);
        there = await find(c.to.id, c.cid);
        if (!there) throw new Error(`Google didn't add it to ${c.to.title}`);
      }
    }
    if (place) {
      await G.remove(c.from.id, place); await sleep(700);
      if (await find(c.from.id, c.cid)) throw new Error(`Google didn't remove it from ${c.from.title}`);
    }
  }

  // ---- Panel (built with DOM calls only: Google's pages can refuse innerHTML) ----
  const host = document.createElement('div');
  window.__placeSpinnerSync = host;
  Object.assign(host.style, { position: 'fixed', zIndex: 2147483647, top: '12px', right: '12px' });
  const root = host.attachShadow({ mode: 'open' });
  const css = new CSSStyleSheet();
  css.replaceSync(`
    .p { width: 380px; max-height: calc(100vh - 24px); display: flex; flex-direction: column; font: 14px/1.4 system-ui, sans-serif;
         color: #1c1614; background: #fff; border-radius: 16px; box-shadow: 0 10px 40px rgba(0,0,0,.3); overflow: hidden; }
    .h { background: #e23d2b; color: #fff; padding: 12px 16px; font-weight: 800; display: flex; justify-content: space-between; }
    .h button { background: none; border: 0; color: #fff; font-size: 18px; cursor: pointer; }
    .b { padding: 12px 16px; overflow-y: auto; }
    ul { list-style: none; margin: 8px 0; padding: 0; }
    li { padding: 6px 0; border-bottom: 1px solid #ebe4de; display: flex; gap: 8px; }
    li .i { width: 18px; flex: none; text-align: center; }
    li .w { color: #6f6560; font-size: 12px; } li .e { color: #b23a1d; font-size: 12px; }
    .go { width: 100%; padding: 11px; border: 0; border-radius: 10px; background: #ffc21a; font-weight: 800; font-size: 15px; cursor: pointer; }
    .go:disabled { opacity: .5; cursor: default; }
    .m { color: #6f6560; font-size: 13px; margin: 6px 0; }
    textarea { width: 100%; box-sizing: border-box; height: 64px; font: 12px monospace; }
    .s { margin-top: 8px; font-size: 13px; }`);
  root.adoptedStyleSheets = [css];
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const body = el('div', { className: 'b' });
  const close = el('button', { textContent: '✕', title: 'Close', onclick: () => { host.style.display = 'none'; } });
  root.append(el('div', { className: 'p' }, el('div', { className: 'h' }, el('span', { textContent: 'Place Spinner sync' }), close), body));
  document.body.appendChild(host);

  let items = [], back = '', running = false;
  const what = c => c.to ? `Move from ${c.from.title} to ${c.to.title}` : `Remove from ${c.from.title}`;

  function show() {
    const rows = items.map(c => {
      c.row = el('li', {}, c.icon = el('span', { className: 'i', textContent: '•' }),
        el('span', {}, el('b', { textContent: c.name }), el('br'), el('span', { className: 'w', textContent: what(c) }),
          c.err = el('div', { className: 'e' })));
      return c.row;
    });
    const go = el('button', { className: 'go', textContent: `Sync ${items.length} change${items.length === 1 ? '' : 's'}` });
    const status = el('div', { className: 's' });
    go.onclick = () => run(go, status);
    body.replaceChildren(el('p', { className: 'm', textContent: 'These changes will be made to your Google Maps lists:' }),
      el('ul', {}, ...rows), go, status);
    if (!items.length) { go.disabled = true; status.textContent = 'Nothing to sync.'; }
    return () => run(go, status);
  }
  async function run(go, status) {
    if (running) return;
    running = true; go.disabled = true;
    const ok = [];
    let failed = 0, stopped = null;
    for (const [n, c] of items.entries()) {
      if (c.done) continue;
      c.icon.textContent = '…'; status.textContent = `Syncing ${n + 1} of ${items.length}…`;
      try {
        await apply(c);
        c.done = true; c.icon.textContent = '✓'; c.err.textContent = ''; ok.push(c.id);
      } catch (e) {
        c.icon.textContent = '✗'; c.err.textContent = e.message;
        if (e.stop) { stopped = e.message; break; }
        failed++;
      }
      await sleep(1000);
    }
    running = false;
    const left = items.filter(c => !c.done).length;
    status.replaceChildren(el('div', { textContent: stopped ? `Stopped: ${stopped}. ${left} left; try again later.`
      : `${ok.length} synced${failed ? `, ${failed} failed (they stay in Place Spinner to try again)` : ''}.` }));
    if (left) { go.disabled = false; go.textContent = `Try the ${left} left again`; }
    const done = items.filter(c => c.done).map(c => c.id);
    if (!done.length) return;
    // Report back: open Place Spinner with the ids of the changes that worked, so it saves them as synced
    const code = btoa(JSON.stringify(done));
    const home = `${back}#psdone=${encodeURIComponent(code)}`;
    if (APP.test(back)) {
      status.append(el('button', { className: 'go', textContent: 'Back to Place Spinner', onclick: () => { location.href = home; } }));
      // Everything worked: go back by itself (this tab becomes Place Spinner, which saves the result)
      if (!left) { status.append(el('p', { className: 'm', textContent: 'All done. Taking you back to Place Spinner…' }));
        setTimeout(() => { location.href = home; }, 1500); }
    }
    status.append(el('p', { className: 'm', textContent: 'Or paste this code into Place Spinner (How syncing works → Use code):' }),
      el('textarea', { value: 'PSDONE1:' + code, readOnly: true, onfocus: e => e.target.select() }));
  }
  function usePasted(text, start) {
    const m = text.trim().match(/^PSYNC1:(\S+)$/);
    if (!m) return false;
    let data;
    try { data = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(m[1]), c => c.charCodeAt(0)))); } catch { return false; }
    if (!Array.isArray(data?.items)) return false;
    items = data.items.map(c => ({ ...c, cid: String(c.cid) }));
    back = String(data.back || '');
    const go = show();
    if (start && items.length) go();
    return true;
  }
  function askToPaste() {   // fallback when the clipboard can't be read (permission refused, or another browser)
    const ta = el('textarea', { placeholder: 'Paste here (Ctrl+V or ⌘V)' });
    const err = el('div', { className: 'e' });
    const btn = el('button', { className: 'go', textContent: 'Use these changes' });
    btn.onclick = () => { if (!usePasted(ta.value, false)) err.textContent = 'That isn’t a Place Spinner code. In Place Spinner, press “Sync to Google Maps” to copy one.'; };
    ta.addEventListener('paste', () => setTimeout(() => btn.onclick(), 0));
    body.replaceChildren(el('p', { className: 'm', textContent: 'Paste the changes that Place Spinner copied when you pressed “Sync to Google Maps”:' }), ta, btn, err);
    ta.focus();
  }
  // "Sync to Google Maps" in Place Spinner copied the changes, so read them from the clipboard and start straight
  // away (Chrome asks once whether google.com may read the clipboard). Clicking the bookmark is the go-ahead.
  body.replaceChildren(el('p', { className: 'm', textContent: 'Reading your changes from the clipboard…' }));
  (navigator.clipboard?.readText ? navigator.clipboard.readText() : Promise.reject())
    .then(t => { if (!usePasted(t, true)) askToPaste(); }, askToPaste);
})();
