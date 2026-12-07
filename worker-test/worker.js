// Test Worker: can Cloudflare's network fetch a shared Google Maps list?
// GET /test?link=<shared list link>  ->  JSON report of each step.
// Returns only the list title, place count and the first 3 names.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HEADERS = { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' };

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname !== '/test') return new Response('Usage: /test?link=<shared Google Maps list link>\n', { status: 404 });
    const link = url.searchParams.get('link') || '';
    const report = { colo: request.cf?.colo, country: request.cf?.country, steps: [] };
    try {
      let mapsUrl = link;
      if (/^https:\/\/maps\.app\.goo\.gl\//.test(link)) {
        const r = await fetch(link, { redirect: 'manual', headers: HEADERS });
        mapsUrl = r.headers.get('location') || '';
        report.steps.push({ step: 'resolve short link', status: r.status, redirectsTo: mapsUrl.slice(0, 60) + '…' });
      } else if (!/^https:\/\/(www\.)?google\.[a-z.]+\/maps/.test(link)) {
        return json({ ok: false, error: 'Not a Google Maps link' }, 400);
      }
      const id = (mapsUrl.match(/!2s([A-Za-z0-9_-]{16,})/) || mapsUrl.match(/placelists\/list\/([A-Za-z0-9_-]+)/) || [])[1];
      report.steps.push({ step: 'find list id', found: !!id });
      if (!id) return json({ ok: false, ...report, error: 'No list id in the link' });

      const api = `https://www.google.com/maps/preview/entitylist/getlist?authuser=0&hl=en&gl=us&pb=!1m4!1s${id}!2e1!3m1!1e1!2e2!3e2!4i500!16b1`;
      for (const attempt of ['plain', 'with consent cookie']) {
        const headers = { ...HEADERS, ...(attempt === 'plain' ? {} : { Cookie: 'SOCS=CAI; CONSENT=PENDING+987' }) };
        const r = await fetch(api, { headers, redirect: 'manual' });
        const text = await r.text();
        const step = { step: `fetch list (${attempt})`, status: r.status, contentType: r.headers.get('content-type'), bytes: text.length };
        report.steps.push(step);
        if (r.status === 200 && text.startsWith(")]}'")) {
          const data = JSON.parse(text.slice(text.indexOf('\n') + 1));
          const items = data[0][8] || [];
          return json({ ok: true, ...report, title: data[0][4], places: items.length,
            sample: items.slice(0, 3).map(e => ({ name: e[2], hasCoords: !!(e[1]?.[5]?.[2]) })) });
        }
        step.location = r.headers.get('location')?.slice(0, 120);
        step.snippet = text.slice(0, 300);
      }
      return json({ ok: false, ...report, error: 'Google did not return list data' });
    } catch (e) {
      return json({ ok: false, ...report, error: String(e) }, 500);
    }
  },
};
const json = (o, status = 200) => new Response(JSON.stringify(o, null, 2), { status, headers: { 'content-type': 'application/json' } });
