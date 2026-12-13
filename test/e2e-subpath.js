const { chromium } = require('playwright'); const BACK = process.argv[2];
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'it-IT', timezoneId: 'Europe/Rome' });
  const page = await ctx.newPage(); const errs = []; const bad = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('response', (r) => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.url()); });
  await page.goto('http://localhost:8766/spese/'); await page.waitForSelector('#screen .card');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  const sw = await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return r && r.scope; });
  console.log('service worker scope:', sw);
  const man = await page.evaluate(async () => { const l = document.querySelector('link[rel=manifest]').href; const j = await (await fetch(l)).json(); const ic = await Promise.all(j.icons.map(async (i) => (await fetch(new URL(i.src, l))).status)); return { l, start: j.start_url, ic }; });
  console.log('manifest:', JSON.stringify(man));
  // importa e ricarica OFFLINE: deve funzionare dalla cache
  await page.click('text=Importa da Money Pro / backup'); await page.locator('input[type=file]').first().setInputFiles(BACK);
  await page.waitForSelector('text=Anteprima importazione', { timeout: 60000 }); await page.click('text=Importa e sostituisci'); await page.waitForSelector('.hero');
  await ctx.setOffline(true); await page.reload(); await page.waitForSelector('.hero', { timeout: 15000 });
  const n = await page.evaluate(() => window.__app.S.transactions.length);
  console.log('OFFLINE: app riaperta senza rete, movimenti:', n);
  console.log('risposte >=400:', bad.length ? bad : 'nessuna'); console.log('errori JS:', errs.length ? errs : 'nessuno');
  await b.close(); process.exit(n === 5441 && !errs.length && !bad.length ? 0 : 1);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
