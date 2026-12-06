// Fetch a shared Google Maps list and save Google's raw list data.
//
// Usage: node tools/fetch_list.js <share-link> <out-file>
//   e.g. node tools/fetch_list.js https://maps.app.goo.gl/XXXX build/raw_list.txt
//
// Opens the share link in headless Chromium (Playwright) and saves the response of the
// "entitylist/getlist" request the Google Maps page itself makes. That response holds every
// place in the list with its name, address, coordinates and Google place IDs.
// Requires Playwright with Chromium (`npm i playwright && npx playwright install chromium`).
const { chromium } = require('playwright');
const fs = require('fs');

(async () => {
  const [, , link, out] = process.argv;
  if (!link || !out) { console.error('usage: node tools/fetch_list.js <share-link> <out-file>'); process.exit(1); }
  const browser = await chromium.launch();
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1300, height: 900 } });
  let best = '';
  page.on('response', async r => {
    if (!/entitylist\/getlist/.test(r.url())) return;
    try { const t = await r.text(); if (t.length > best.length) best = t; } catch {}
  });
  await page.goto(link, { waitUntil: 'domcontentloaded', timeout: 60000 });
  for (let i = 0; i < 30 && !best; i++) await page.waitForTimeout(500);
  await page.waitForTimeout(3000);   // let any larger follow-up response arrive
  console.log('Page:', await page.title());
  await browser.close();
  if (!best) { console.error('No list data captured. Is the link a shared list (not a single place)?'); process.exit(2); }
  fs.mkdirSync(require('path').dirname(out), { recursive: true });
  fs.writeFileSync(out, best);
  console.log(`Saved ${best.length} bytes to ${out}`);
})();
