// Importa il backup reale e scrive un riepilogo JSON per il confronto indipendente (Python)
const fs = require('fs');
const load = require('./load');
const initSqlJs = require(process.env.SQLJS || '/tmp/claude-0/s/906193249773/scratchpad/npm/x/package/dist/sql-wasm.js');
(async () => {
  const { Importer, Calc, Recur, Money } = load();
  const SQL = await initSqlJs();
  const files = Importer.parseBack(fs.readFileSync(process.argv[2]));
  const { data, report } = Importer.fromBack(SQL, files);
  const errs = Importer.validate(data);
  const bal = Calc.balances(data);
  const cats = Calc.tree(data.categories);
  const out = {
    report: { ...report, warnings: report.warnings }, validateErrors: errs,
    balances: Object.fromEntries(data.accounts.map((a) => [a.id, { name: a.name, archived: a.archived, cents: bal.get(a.id), opening: a.openingCents }])),
    byCategoryAll: {}, byYear: {}, recurring: data.recurring.map((r) => ({ id: r.id, kind: r.kind, cents: r.cents, freq: r.freq, last: r.last, next: Recur.nextDue(r), end: r.end })),
    sumOut: 0, sumIn: 0,
  };
  const own = Calc.ownByCategory(data, cats, { flow: 'out' }), ownIn = Calc.ownByCategory(data, cats, { flow: 'in' });
  for (const [k, v] of own) out.byCategoryAll['out:' + k] = v;
  for (const [k, v] of ownIn) out.byCategoryAll['in:' + k] = v;
  for (const y of [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]) {
    const f = Date.UTC(y, 0, 1) - 36e5 * 2, t = Date.UTC(y + 1, 0, 1) - 36e5 * 2; // confini approssimati: usa Python con le stesse date
    out.byYear[y] = { from: f, to: t };
  }
  fs.writeFileSync(process.argv[3], JSON.stringify(out, null, 1));
  fs.writeFileSync(process.argv[3].replace('.json', '-data.json'), JSON.stringify(data, (k, v) => (v instanceof Uint8Array ? undefined : v)));
  console.log(JSON.stringify(report.counts), '\nwarnings:', report.warnings, '\nvalidate:', errs.length ? errs.slice(0, 10) : 'OK');
  console.log('\nSaldi attuali (conti attivi):');
  for (const a of data.accounts.filter((x) => !x.archived)) console.log(' ', a.name.padEnd(12), Money.fmt(bal.get(a.id)));
  console.log('Patrimonio attivo:', JSON.stringify(Calc.netWorth(data, bal)));
  console.log('Prossime scadenze:');
  for (const r of data.recurring) console.log(' ', r.note || '(senza nota)', Money.fmt(r.cents), Recur.label(r), '→', Recur.nextDue(r) ? new Date(Recur.nextDue(r)).toISOString() : 'finita', '| ultima gen.', new Date(r.last).toISOString().slice(0, 10));
})().catch((e) => { console.error('ERRORE', e); process.exit(1); });
