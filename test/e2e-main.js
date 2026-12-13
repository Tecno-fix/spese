const { chromium } = require('playwright'); const fs = require('fs'), crypto = require('crypto');
const BACK = process.argv[2], SHOTS = process.argv[3], NODEDATA = process.argv[4];
let fails = 0; const ok = (c, msg, extra = '') => { console.log((c ? '  ✓ ' : '  ✗ FAIL ') + msg + (extra ? '  ' + extra : '')); if (!c) fails++; };
const canon = (d) => JSON.stringify(['accounts', 'categories', 'transactions', 'recurring'].map((k) => [...d[k]].sort((a, b) => (a.id < b.id ? -1 : 1))));
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'it-IT', timezoneId: 'Europe/Rome' });
  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  page.on('dialog', (d) => d.accept());
  await page.goto('http://localhost:8765/'); await page.waitForSelector('#screen .card');
  const ev = (fn, a) => page.evaluate(fn, a);

  console.log('\n[A] Importazione dal file reale tramite interfaccia');
  await page.click('text=Importa da Money Pro / backup'); await page.locator('input[type=file]').first().setInputFiles(BACK);
  await page.waitForSelector('text=Anteprima importazione', { timeout: 60000 }); await page.click('text=Importa e sostituisci'); await page.waitForSelector('.hero');
  const nodeData = JSON.parse(fs.readFileSync(NODEDATA, 'utf8'));
  const nodeHash = crypto.createHash('sha256').update(canon(nodeData)).digest('hex');
  const brHash = await ev(async () => { const { Store } = window.__app; const d = Store.dataOnly(); const c = (d) => JSON.stringify(['accounts', 'categories', 'transactions', 'recurring'].map((k) => [...d[k]].sort((a, b) => (a.id < b.id ? -1 : 1)))); const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(c(d))); return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join(''); });
  ok(brHash === nodeHash, 'dataset nel browser identico (hash) a quello letto da Node', brHash.slice(0, 12));

  console.log('\n[B] Foto degli scontrini');
  const att = await ev(async () => { const { S, Store } = window.__app; const t = S.transactions.filter((x) => x.atts.length); const out = []; for (const x of t) { const a = await Store.getAtt(x.atts[0]); out.push([x.note || '(senza nota)', a.blob.size, a.blob.type]); } return out; });
  ok(att.length === 5 && att.every((a) => a[1] > 100000), '5 foto salvate con dimensione corretta', JSON.stringify(att.map((a) => a[1])));
  const photoTx = await ev(() => window.__app.S.transactions.find((t) => t.note === 'Tuta casco guanti').id);
  await ev((id) => { const { Idx } = window.__app; openTxEditor(Idx.tx.get(id)); }, photoTx);
  await page.waitForSelector('.thumbs img'); await page.waitForTimeout(300);
  ok(await page.evaluate(() => { const i = document.querySelector('.thumbs img'); return i && i.complete && i.naturalWidth > 100; }), 'la foto si apre nell\'editor');
  await page.screenshot({ path: SHOTS + '/04-editor-foto.png' }); await page.click('.sheet-h >> text=Annulla');

  console.log('\n[C] Categorie a 3 livelli dall\'interfaccia (Moto › Livello2 › Livello3)');
  await page.click('.nav [data-tab=more]'); await page.click('text=Categorie'); await page.waitForSelector('.tree-row');
  await page.locator('.tree-row .nm', { hasText: /^Moto$/ }).first().click(); await page.click('text=+ Aggiungi sottocategoria');
  await page.fill('.sheet input', 'Yamaha Test'); await page.click('.sheet-h >> text=Crea'); await page.waitForTimeout(200);
  await page.locator('.tree-row .nm', { hasText: /^Yamaha Test$/ }).first().click(); await page.click('text=+ Aggiungi sottocategoria');
  await page.fill('.sheet input', 'Benzina Test'); await page.click('.sheet-h >> text=Crea'); await page.waitForTimeout(200);
  const depth = await ev(() => { const { S, Idx } = window.__app; const c = S.categories.find((x) => x.name === 'Benzina Test'); return [Idx.cats.depth(c.id), Idx.cats.path(c.id).join(' › ')]; });
  ok(depth[0] === 2 && depth[1] === 'Moto › Yamaha Test › Benzina Test', 'categoria al 3° livello creata', depth[1]);
  await page.screenshot({ path: SHOTS + '/05-categorie.png' });

  console.log('\n[D] Nuova spesa scegliendo la categoria di 3° livello dal selettore');
  const nav = await ev(() => document.querySelector('.nav .plus').click());
  await page.waitForSelector('.bigamt'); await page.fill('.bigamt', '12,5');
  await page.locator('.pick', { hasText: 'Senza categoria' }).click(); await page.waitForSelector('input[type=search]');
  await page.locator('.sheet .tree-row .nm', { hasText: /^Moto$/ }).first().locator('xpath=following-sibling::button').click();
  await page.locator('.sheet .tree-row .nm', { hasText: /^Yamaha Test$/ }).first().locator('xpath=following-sibling::button').click();
  await page.screenshot({ path: SHOTS + '/06-selettore.png' });
  await page.locator('.sheet .tree-row .nm', { hasText: /^Benzina Test$/ }).first().click(); await page.waitForTimeout(150);
  await page.click('.sheet-h >> text=Salva'); await page.waitForTimeout(400);
  const t1 = await ev(() => { const { S, Idx } = window.__app; const t = S.transactions.find((x) => (x.splits[0] || {}).categoryId && Idx.cats.byId.get(x.splits[0].categoryId).name === 'Benzina Test'); return t && { cents: t.cents, kind: t.kind, path: Idx.cats.path(t.splits[0].categoryId).join(' › '), splitSum: t.splits.reduce((a, s) => a + s.cents, 0) }; });
  ok(t1 && t1.cents === 1250 && t1.kind === 'out' && t1.splitSum === 1250, 'spesa 12,50 € salvata esatta (1250 centesimi) nel 3° livello', t1 && t1.path);

  console.log('\n[E] Report: drill-down fino al 3° livello');
  await page.click('.nav [data-tab=report]'); await page.waitForSelector('.hero');
  await page.locator('.row', { hasText: /^Moto/ }).first().click(); await page.waitForTimeout(100);
  await page.locator('.row', { hasText: /Yamaha Test/ }).first().click(); await page.waitForTimeout(100);
  const rep = await page.locator('#screen').innerText();
  ok(/Benzina Test/.test(rep) && /12,50/.test(rep), 'nel report compare Moto › Yamaha Test › Benzina Test = 12,50 €');
  await page.screenshot({ path: SHOTS + '/07-report.png', fullPage: false });

  console.log('\n[F] Riorganizzare le categorie NON deve cambiare nessun totale');
  const totals = () => ev(() => { const { S, Idx } = window.__app; const own = Calc.ownByCategory(S, Idx.cats, { flow: 'out' }); let all = 0, n = 0; for (const [k, v] of own) { all += v; } const moto = S.categories.find((c) => c.name === 'Moto' && !c.parentId); const tot = Calc.rollup(Idx.cats, own); return { all, moto: tot.get(moto.id), ntx: S.transactions.length, withCat: S.transactions.filter((t) => t.splits.length).length }; });
  const T0 = await totals();
  const groups = await ev(() => { const g = suggestGroups('out'); return g.map((x) => [x.parentName, x.isNew, x.members.length, x.members.slice(0, 2).map((m) => m.c.name + '→' + m.newName).join(', ')]); });
  console.log('    gruppi proposti:', groups.length); groups.slice(0, 12).forEach((g) => console.log('     ·', JSON.stringify(g)));
  ok(groups.some((g) => g[0].toLowerCase() === 'mt07') && groups.some((g) => g[0].toLowerCase() === 'giulia'), 'il suggeritore trova Mt07 e Giulia come gruppi');
  await page.click('.nav [data-tab=more]'); await page.click('text=Categorie'); await page.waitForSelector('.tree-row');
  await page.click('text=Riorganizza…'); await page.waitForSelector('text=Applica');
  await page.screenshot({ path: SHOTS + '/08-riorganizza.png' });
  const boxes = page.locator('.sheet input[type=checkbox]'); const nb = await boxes.count(); for (let i = 0; i < nb; i++) await boxes.nth(i).check();
  await page.click('.sheet >> text=/Applica \\d+ grupp/'); await page.waitForTimeout(600);
  const T1 = await totals();
  ok(T1.all === T0.all && T1.moto === T0.moto && T1.ntx === T0.ntx && T1.withCat === T0.withCat, 'dopo la riorganizzazione totali identici (spese totali, Moto, n° movimenti)', `${T0.all} = ${T1.all}; Moto ${T0.moto} = ${T1.moto}`);
  const after = await ev(() => { const { S, Idx } = window.__app; const m = S.categories.filter((c) => /^(MT07|Mt07)$/i.test(c.name)); return m.map((c) => [Idx.cats.path(c.id).join(' › '), (Idx.cats.kids.get(c.id) || []).map((k) => k.name).join(', ')]); });
  console.log('    Mt07 dopo:', JSON.stringify(after)); ok(after.some((a) => a[1].includes('Benzina')), 'Mt07 ora ha «Benzina» come sottocategoria');
  const maxDepth = await ev(() => { const { S, Idx } = window.__app; return Math.max(...S.categories.map((c) => Idx.cats.depth(c.id))); }); ok(maxDepth >= 2, 'profondità massima dell\'albero', String(maxDepth));
  await page.screenshot({ path: SHOTS + '/09-categorie-dopo.png' });

  console.log('\n[G] Unisci categorie: i movimenti seguono');
  const mg = await ev(async () => { const { S, Idx, Store } = window.__app; const a = S.categories.find((c) => c.name === 'Benzina Test'); const n0 = S.transactions.filter((t) => t.splits.some((s) => s.categoryId === a.id)).length; const into = S.categories.find((c) => c.name === 'Yamaha Test'); await Store.mergeCategory(a.id, into.id); const n1 = S.transactions.filter((t) => t.splits.some((s) => s.categoryId === into.id)).length; return { n0, n1, gone: !S.categories.some((c) => c.id === a.id) }; });
  ok(mg.n0 === 1 && mg.n1 === 1 && mg.gone, 'unione: il movimento passa alla categoria di destinazione', JSON.stringify(mg));
  const bad = await ev(async () => { const { S, Store } = window.__app; const moto = S.categories.find((c) => c.name === 'Moto' && !c.parentId); const y = S.categories.find((c) => c.name === 'Yamaha Test'); try { await Store.moveCategory(moto.id, y.id); return 'NESSUN ERRORE'; } catch (e) { return e.message; } });
  ok(/dentro sé stessa/.test(bad), 'spostare un genitore dentro un suo figlio è bloccato', bad);

  console.log('\n[H] Trasferimento con importo diverso + divisione in categorie: saldi esatti');
  const bal0 = await ev(() => Object.fromEntries(window.__app.S.accounts.filter((a) => !a.archived).map((a) => [a.name + a.order, window.__app.Store.balances().get(a.id)])));
  await ev(() => openTxEditor(null)); await page.waitForSelector('.bigamt');
  await page.click('.seg >> text=Trasferimento'); await page.fill('.bigamt', '100');
  const sels = page.locator('.sheet select'); await sels.nth(0).selectOption({ label: 'Bper' }); await sels.nth(1).selectOption({ label: 'Portafoglio' });
  await page.locator('text=Importo ricevuto diverso').click(); await page.fill('input[aria-label="Importo ricevuto"]', '99,50');
  await page.click('.sheet-h >> text=Salva'); await page.waitForTimeout(400);
  const bal1 = await ev(() => Object.fromEntries(window.__app.S.accounts.filter((a) => !a.archived).map((a) => [a.name + a.order, window.__app.Store.balances().get(a.id)])));
  ok(bal1.Bper6 === bal0.Bper6 - 10000 && bal1.Portafoglio4 === bal0.Portafoglio4 + 9950, 'Bper −100,00 e Portafoglio +99,50 esatti', `${bal0.Bper6}→${bal1.Bper6}; ${bal0.Portafoglio4}→${bal1.Portafoglio4}`);
  await ev(() => openTxEditor(null)); await page.waitForSelector('.bigamt'); await page.fill('.bigamt', '30');
  await page.click('text=Dividi in più categorie'); await page.waitForSelector('#remain');
  const rows = page.locator('input[aria-label^="Importo riga"]'); await rows.nth(1).fill('10,01'); await page.waitForTimeout(100);
  ok((await page.locator('#remain').innerText()).includes('superano'), 'indica che le righe superano il totale', await page.locator('#remain').innerText());
  await page.click('.sheet-h >> text=Salva'); await page.waitForTimeout(200);
  ok((await page.locator('.sheet [role=alert]').innerText()).length > 0, 'blocca il salvataggio se le righe non sommano al totale');
  await page.click('.sheet-h >> text=Annulla');

  console.log('\n[I] Ricorrenze: scadenze future generate una volta sola');
  const rec = await ev(async () => { const { S, Store } = window.__app; const before = S.transactions.length; const t = new Date('2027-01-12T10:00:00+01:00').getTime(); const n1 = await Store.applyDue(t); const n2 = await Store.applyDue(t); const gen = S.transactions.filter((x) => x.auto && x.date > new Date('2026-12-13').getTime()).sort((a, b) => a.date - b.date).map((x) => [new Date(x.date).toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' }), x.kind, x.cents]); return { n1, n2, gen }; });
  console.log('    generate:', JSON.stringify(rec.gen));
  ok(rec.n1 === 6 && rec.n2 === 0, 'al 12/01/2027 vengono create esattamente 6 scadenze, e 0 alla seconda chiamata', `n1=${rec.n1} n2=${rec.n2}`);
  const days = rec.gen.map((g) => g[0]).join(','); ok(days === '2026-12-22,2026-12-28,2026-12-29,2026-12-29,2027-01-03,2027-01-10', 'date corrette (22/12, 28/12, 29/12×2, 3/1, 10/1; le 2 con fine 29/12 si fermano lì)', days);

  console.log('\n[J] Backup completo → svuota → ripristina: identico');
  const rt = await ev(async () => { const { Store, S } = window.__app; const c = (d) => JSON.stringify(['accounts', 'categories', 'transactions', 'recurring'].map((k) => [...d[k]].sort((a, b) => (a.id < b.id ? -1 : 1)))); const h = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((x) => x.toString(16).padStart(2, '0')).join(''); const h0 = await h(c(Store.dataOnly())); const blob = await Store.exportJSON({ photos: true }); const text = await blob.text(); const data = Store.parseBackupJSON(text); await Store.replaceAll({ accounts: [], categories: [], transactions: [], recurring: [], attachments: [] }, 'test svuota'); const emptied = S.transactions.length; await Store.replaceAll(data, 'test ripristino'); const h1 = await h(c(Store.dataOnly())); const nAtt = (await Promise.all(S.transactions.filter((t) => t.atts.length).map((t) => Store.getAtt(t.atts[0])))).filter((a) => a && a.blob.size > 100000).length; return { same: h0 === h1, emptied, size: blob.size, nAtt, n: S.transactions.length }; });
  ok(rt.same && rt.emptied === 0 && rt.nAtt === 5, 'esporta → svuota → ripristina: dati identici (hash) e 5 foto', `file ${(rt.size / 1048576).toFixed(1)} MB, ${rt.n} movimenti`);
  const snaps = await ev(async () => (await window.__app.Store.listSnaps()).map((s) => s.reason + ':' + s.counts.movimenti)); ok(snaps.length >= 2, 'copie di sicurezza automatiche presenti', JSON.stringify(snaps));
  const restored = await ev(async () => { const { Store, S } = window.__app; const s = (await Store.listSnaps()).find((x) => x.counts.movimenti > 5000); await Store.restoreSnap(s.id); return S.transactions.length; }); ok(restored > 5000, 'ripristino da copia di sicurezza', String(restored));

  console.log('\n[K] Ricerca e persistenza');
  await page.click('.nav [data-tab=tx]'); await page.fill('input[type=search]', 'giulia carburante'); await page.waitForTimeout(500);
  const sres = await page.locator('#screen').innerText(); console.log('    ', sres.split('\n').slice(0, 6).join(' | '));
  const cnt = await ev(() => { const { S, Idx } = window.__app; return S.transactions.filter((t) => t.splits.some((s) => s.categoryId && /giulia carburante/i.test(Idx.cats.path(s.categoryId).join(' ')))).length; });
  ok(/^\s*Movimenti[\s\S]*?(\d+) moviment/.test(sres) && sres.includes(cnt + ' movimenti'), 'ricerca «giulia carburante» → conteggio coincide', `${cnt}`);
  await page.reload(); await page.waitForSelector('#screen .card'); const after2 = await ev(() => window.__app.S.transactions.length);
  ok(after2 > 5400, 'dopo il riavvio i dati sono ancora lì (IndexedDB)', String(after2));
  await page.screenshot({ path: SHOTS + '/10-movimenti.png' });

  console.log('\nERRORI JS:', errs.length ? errs : 'nessuno'); fails += errs.length;
  console.log(fails ? `\n❌ ${fails} PROBLEMI` : '\n✅ TUTTI I CONTROLLI SUPERATI');
  await b.close(); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
