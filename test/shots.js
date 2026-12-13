const { chromium } = require('playwright'); const BACK = process.argv[2], SH = process.argv[3];
(async () => {
  const b = await chromium.launch();
  for (const scheme of ['light', 'dark']) {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'it-IT', timezoneId: 'Europe/Rome', colorScheme: scheme });
    const page = await ctx.newPage(); await page.goto('http://localhost:8765/'); await page.waitForSelector('#screen .card');
    await page.click('text=Importa da Money Pro / backup'); await page.locator('input[type=file]').first().setInputFiles(BACK);
    await page.waitForSelector('text=Anteprima importazione', { timeout: 60000 }); await page.click('text=Importa e sostituisci'); await page.waitForSelector('.hero'); await page.waitForTimeout(3200);
    const shot = async (n) => { await page.waitForTimeout(450); await page.screenshot({ path: `${SH}/${scheme}-${n}.png` }); };
    await shot('1-home');
    await page.click('.nav [data-tab=tx]'); await shot('2-movimenti');
    await page.click('.nav .plus'); await page.waitForSelector('.bigamt'); await page.fill('.bigamt', '23,40'); await shot('3-nuova-spesa');
    await page.locator('.pick').first().click(); await page.waitForSelector('input[type=search]');
    await page.locator('.sheet .tree-row .nm', { hasText: /^Moto$/ }).first().locator('xpath=following-sibling::button').click(); await shot('4-selettore');
    await page.keyboard.press('Escape'); await page.click('.sheet >> text=Chiudi'); await page.click('.sheet-h >> text=Annulla');
    await page.click('.nav [data-tab=more]'); await page.click('text=Categorie'); await page.waitForSelector('.tree-row'); await page.locator('.tree-row .nm', { hasText: /^Moto$/ }).first().locator('xpath=preceding-sibling::button').click(); await shot('5-categorie');
    await page.click('text=Riorganizza…'); await page.waitForSelector('.sheet input[type=checkbox]'); await shot('6-riorganizza');
    await page.click('.sheet-h >> text=Chiudi'); await page.click('.nav [data-tab=report]'); await page.waitForSelector('.hero');
    await page.click('.seg >> text=Anno'); await shot('7-report-anno');
    await ctx.close();
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
