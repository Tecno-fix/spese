// Test del modulo Statements con estratti INVENTATI (nessun dato reale). Esegui: node test/statements.js
const assert = require('assert');
const { Statements: St } = require('../src/statements.js');
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

/* ---------- estratti finti ---------- */
const N26_JAN = `Estratto conto N. 01/2030
01.01.2030 fino al 31.01.2030
Descrizione Data Importo
Caffè Bar  05.01.2030 -2,50€
Mastercard • Bar & Ristoranti
Valuta 05.01.2030
Da Risparmi  10.01.2030 +100,00€
Valuta 10.01.2030
Stipendio Ditta Srl  15.01.2030 +1.500,00€
Entrate
IBAN: XX00 0000 0000 • BIC: TESTXXXX
Valuta 15.01.2030
A Arrotondamento  20.01.2030 -0,50€
Regola per arrotondare
Valuta 20.01.2030
Caffè Bar  21.01.2030 -2,50€
Mastercard • Bar & Ristoranti
Valuta 21.01.2030
Caffè Bar  21.01.2030 -2,50€
Mastercard • Bar & Ristoranti
Valuta 21.01.2030
1 / 3
Panoramica N. 01/2030
01.01.2030 fino al 31.01.2030
Descrizione
Saldo precedente +50,00€
Operazioni in uscita -8,00€
Operazioni in entrata +1.600,00€
Il tuo nuovo saldo +1.642,00€
2 / 3
Movimenti dello Spazio N. 01/2030
Spazio: Risparmi
01.01.2030 fino al 31.01.2030
Descrizione Data Importo
A Conto  10.01.2030 -100,00€
Valuta 10.01.2030
Panoramica di spaces N. 01/2030
Spazio: Risparmi
01.01.2030 fino al 31.01.2030
Descrizione
Saldo precedente +500,00€
Operazioni in uscita -100,00€
Operazioni in entrata 0,00€
Il tuo nuovo saldo +400,00€
Movimenti dello Spazio N. 01/2030
Spazio: Arrotondamento
01.01.2030 fino al 31.01.2030
Descrizione Data Importo
Da Conto  20.01.2030 +0,50€
Valuta 20.01.2030
Panoramica di spaces N. 01/2030
Spazio: Arrotondamento
01.01.2030 fino al 31.01.2030
Descrizione
Saldo precedente +10,00€
Operazioni in uscita 0,00€
Operazioni in entrata +0,50€
Il tuo nuovo saldo +10,50€`.split('\n');
// quadratura: saldo finale corretto = 50 -2,5 +100 +1500 -0,5 -2,5 -2,5 = 1642,00 ✓ ; entrate = 1600 ; uscite = -8,00

const BPER = `Modena, 20/01/2030
Conto Corrente:        11111                                   Saldo disponibile:     1.000,00 €
IBAN:                  IT00X0000000000000000000000             Saldo contabile:       900,00 €
Intestatario:          ROSSI MARIO
Periodo:                      Ultimi 12 mesi
Data       Data
Descrizione                      Entrate        Uscite      Note             Categorie
operazione valuta
19/01/2030                 o/c: BIANCHI LUCA ABI-CAB:      100,00€                 Da contabilizzare BONIFICO
                           00000-00000 a favore di
                           MARIO ROSSI Cosi 100,00 EUR
15/01/2030 15/01/2030      ADDEBITO SDD Luce Srl                      -50,00€ Contabilizzato   ADDEBITO
                           S.p.A. N: 1234
15/01/2030 15/01/2030      COMMISSIONI Luce Srl                       -0,25€ Contabilizzato   COMMISSIONI
10/01/2030 10/01/2030      STIPENDIO Ditta                 200,00€                Contabilizzato   BONIFICO
                           o/c: DITTA SRL
1
TOTALE                                                   300,00€   -50,25€`.split('\n');
// disponibile 1000 = contabile 900 + da contabilizzare 100 ✓ ; implicito prima del primo movimento: 900 - (200 -50 -0,25) = 750,25

const mk = (id, name, order, opening, extra = {}) => ({ id, name, kind: 'conto', currency: 'EUR', openingCents: opening, openingDate: 0, archived: false, order, ext: {}, ...extra });
const day = (iso) => St.isoToMs(iso);
const tx = (o) => ({ kind: 'out', cents: 0, toAccountId: null, toCents: 0, splits: [], note: '', auto: false, planId: null, pending: false, atts: [], ext: {}, ...o, date: day(o.date) });
let uidN = 0; const uid = () => 'U' + (++uidN);

/* ---------- importi ---------- */
ok('importi in centesimi interi', () => {
  assert.strictEqual(St.cents('1.234,56'), 123456);
  assert.strictEqual(St.cents('-0,05'), -5);
  assert.strictEqual(St.cents('+12,00'), 1200);
  assert.strictEqual(St.cents('0,00'), 0);
  assert.throws(() => St.cents('12.5'));
  assert.throws(() => St.cents('1,234'));
  assert.throws(() => St.cents('abc'));
});

/* ---------- N26 ---------- */
const pN = St.parseLines(N26_JAN, 'gen.pdf');
ok('N26: periodo, sezioni e movimenti', () => {
  assert.strictEqual(pN.bank, 'n26'); assert.strictEqual(pN.from, '2030-01-01'); assert.strictEqual(pN.to, '2030-01-31');
  assert.deepStrictEqual(Object.keys(pN.sections).sort(), ['conto', 'spazio:Arrotondamento', 'spazio:Risparmi']);
  assert.strictEqual(pN.sections.conto.entries.length, 6);
  assert.strictEqual(pN.sections['spazio:Risparmi'].entries.length, 1);
});
ok('N26: quadratura con i saldi dichiarati', () => {
  for (const s of Object.values(pN.sections)) assert.ok(s.ok, s.key + ' non quadra');
  assert.strictEqual(pN.sections.conto.opening, 5000); assert.strictEqual(pN.sections.conto.closing, 164200);
  assert.strictEqual(pN.warnings.length, 0);
});
ok('N26: un saldo sbagliato viene segnalato', () => {
  const bad = N26_JAN.map((l) => l.replace('+1.642,00€', '+1.643,00€'));
  const p = St.parseLines(bad, 'x.pdf');
  assert.strictEqual(p.sections.conto.ok, false); assert.ok(p.warnings.length >= 1);
});
ok('N26: dettagli e importi con segno', () => {
  const e = pN.sections.conto.entries;
  assert.strictEqual(e[0].cents, -250); assert.strictEqual(e[0].det[0], 'Mastercard • Bar & Ristoranti');
  assert.strictEqual(e[2].cents, 150000); assert.strictEqual(e[1].cents, 10000);
});

/* ---------- Bper ---------- */
const pB = St.parseLines(BPER, 'bper.pdf');
ok('Bper: movimenti, stati e totali', () => {
  assert.strictEqual(pB.bank, 'bper');
  const e = pB.sections.main.entries;
  assert.strictEqual(e.length, 4);
  assert.deepStrictEqual(e.map((x) => x.cents), [20000, -5000, -25, 10000]);
  assert.strictEqual(e.filter((x) => x.status === 'pending').length, 1);
  assert.ok(pB.sections.main.ok, pB.warnings.join(';'));
  assert.strictEqual(pB.sections.main.closing, 100000); assert.strictEqual(pB.sections.main.closingBooked, 90000);
  assert.strictEqual(pB.sections.main.opening, 75025);
});
ok('Bper: totale diverso -> avviso', () => {
  const p = St.parseLines(BPER.map((l) => l.replace('300,00€', '301,00€')), 'b.pdf');
  assert.strictEqual(p.sections.main.ok, false); assert.ok(p.warnings.length);
});
ok('formato sconosciuto -> errore chiaro', () => { assert.throws(() => St.parseLines(['ciao', 'mondo'], 'a.pdf'), /non riconosciuto/); });
ok('Bper: testo dei movimenti', () => {
  const e = pB.sections.main.entries.map((x) => ({ ...x, bank: 'bper' }));
  assert.strictEqual(St.noteFor(e[1]), 'Luce Srl');                    // addebito SDD
  assert.strictEqual(St.noteFor(e[2]), 'Commissioni Luce Srl');        // commissione
  assert.strictEqual(St.noteFor(e[3]), 'BIANCHI LUCA');                // bonifico in entrata: chi ha pagato, non io
});

/* ---------- unione + giri interni ---------- */
const set = St.combine([pN]);
ok('combine: abbina i giri interni e salta i doppioni', () => {
  assert.strictEqual(set.stats.pairs, 2); // Risparmi + Arrotondamento
  const solo = set.entries.filter((e) => !e.paired);
  assert.strictEqual(solo.length, 4);
  // due caffè identici lo stesso giorno hanno id diversi
  const ids = set.entries.map((e) => e.id); assert.strictEqual(new Set(ids).size, ids.length);
  const again = St.combine([pN, pN]); assert.strictEqual(again.entries.length, set.entries.length);
});
ok('combine: estratti non consecutivi -> avviso', () => {
  const feb = N26_JAN.join('\n').replace(/01\.2030/g, '03.2030').replace(/\.01\.2030/g, '.03.2030').split('\n');
  const s2 = St.combine([pN, St.parseLines(feb, 'mar.pdf')]);
  assert.ok(s2.warnings.some((w) => /manca|mancano|non coincide/.test(w)));
});

/* ---------- piano ---------- */
const base = () => ({
  accounts: [mk('N', 'N26', 0, 0), mk('R', 'Risparmi', 1, 0), mk('P', 'Portafoglio', 2, 0)],
  categories: [{ id: 'C1', name: 'Bar', parentId: null, flow: 'out', archived: false, order: 0 }, { id: 'C2', name: 'Stipendio', parentId: null, flow: 'in', archived: false, order: 1 }],
  transactions: [],
});
const mapping = { 'n26|conto': 'N', 'n26|spazio:Risparmi': 'R', 'n26|spazio:Arrotondamento': 'new' };
ok('piano: tutto nuovo, giri come trasferimenti, conto nuovo con apertura giusta', () => {
  const d = base();
  const P = St.plan(set, d, { map: mapping, start: { 'n26|conto': '2030-01-01', 'n26|spazio:Risparmi': '2030-01-01', 'n26|spazio:Arrotondamento': '2030-01-01' } }, uid);
  assert.strictEqual(P.add.length, 6); // 4 singoli + 2 giri
  assert.strictEqual(P.add.filter((x) => x.tx.kind === 'xfer').length, 2);
  assert.strictEqual(P.newAccounts.length, 1); assert.strictEqual(P.newAccounts[0].openingCents, 1000);
  // al centesimo: il saldo atteso coincide con la banca per ogni sezione
  // (i saldi del conto N26 partono da 0 nell'app finta, quindi la differenza è proprio il saldo iniziale 50,00)
  const bn = P.balances.find((b) => b.key === 'n26|conto'); assert.strictEqual(bn.diff, 5000);
  const br = P.balances.find((b) => b.key === 'n26|spazio:Arrotondamento'); assert.strictEqual(br.diff, 0);
  for (const x of P.add) { assert.ok(Number.isInteger(x.tx.cents) && x.tx.cents > 0); if (x.tx.kind === 'xfer') assert.strictEqual(x.tx.pending, false); else assert.strictEqual(x.tx.pending, true); }
});
ok('piano: rispetta la data di inizio e non tocca prima', () => {
  const P = St.plan(set, base(), { map: mapping, start: { 'n26|conto': '2030-01-16', 'n26|spazio:Risparmi': '2030-01-16', 'n26|spazio:Arrotondamento': '2030-01-16' } }, uid);
  assert.strictEqual(P.add.filter((x) => x.tx.kind === 'out').length, 2); // i due caffè del 21/1 (il round-up del 20/1 è un giro)
  assert.strictEqual(P.add.filter((x) => x.tx.kind === 'xfer').length, 1);
  assert.ok(P.add.every((x) => x.tx.date >= day('2030-01-16')));
  assert.strictEqual(P.newAccounts[0].openingCents, 1000); // saldo del 15/1 = quello iniziale (nessun movimento prima)
});
ok('piano: non duplica ciò che è già registrato a mano (importo uguale, ±4 giorni)', () => {
  const d = base();
  d.transactions.push(tx({ id: 'M1', kind: 'out', date: '2030-01-06', accountId: 'N', cents: 250, splits: [{ categoryId: 'C1', cents: 250 }] }));
  const P = St.plan(set, d, { map: mapping, start: { 'n26|conto': '2030-01-01', 'n26|spazio:Risparmi': '2030-01-01', 'n26|spazio:Arrotondamento': '2030-01-01' } }, uid);
  assert.strictEqual(P.present.length, 1); assert.strictEqual(P.add.length, 5);
  // lo stesso movimento manuale non può coprire due righe dell'estratto
  assert.strictEqual(P.add.filter((x) => x.tx.kind === 'out' && x.tx.cents === 250).length, 2);
});
ok('piano: il previsto delle ricorrenze viene sostituito dal reale e eredita la categoria', () => {
  const d = base();
  d.transactions.push(tx({ id: 'A1', kind: 'in', date: '2030-01-14', accountId: 'N', cents: 150100, auto: true, splits: [{ categoryId: 'C2', cents: 150100 }], note: 'Stipendio' }));
  const P = St.plan(set, d, { map: mapping, start: { 'n26|conto': '2030-01-01', 'n26|spazio:Risparmi': '2030-01-01', 'n26|spazio:Arrotondamento': '2030-01-01' } }, uid);
  assert.deepStrictEqual(P.remove, ['A1']);
  const sal = P.add.find((x) => x.tx.kind === 'in').tx;
  assert.strictEqual(sal.cents, 150000); assert.strictEqual(sal.splits[0].categoryId, 'C2'); assert.strictEqual(sal.splits[0].cents, 150000); assert.strictEqual(sal.note, 'Stipendio');
});
ok('piano: previsti non confermati dalla banca vengono proposti per l\'eliminazione', () => {
  const d = base();
  d.transactions.push(tx({ id: 'A2', kind: 'out', date: '2030-01-25', accountId: 'N', cents: 999, auto: true }));
  const P = St.plan(set, d, { map: mapping, start: { 'n26|conto': '2030-01-01', 'n26|spazio:Risparmi': '2030-01-01', 'n26|spazio:Arrotondamento': '2030-01-01' } }, uid);
  assert.strictEqual(P.leftover.length, 1); assert.strictEqual(P.leftover[0].id, 'A2');
});
ok('piano: rimportare lo stesso estratto non aggiunge nulla (idempotente)', () => {
  const d = base();
  const cfg = { map: mapping, start: { 'n26|conto': '2030-01-01', 'n26|spazio:Risparmi': '2030-01-01', 'n26|spazio:Arrotondamento': '2030-01-01' } };
  const P1 = St.plan(set, d, cfg, uid);
  d.accounts.push(...P1.newAccounts); d.transactions.push(...P1.add.map((x) => x.tx));
  const map2 = { ...mapping, 'n26|spazio:Arrotondamento': P1.newAccounts[0].id };
  const P2 = St.plan(set, d, { map: map2, start: cfg.start }, uid);
  assert.strictEqual(P2.add.length, 0); assert.strictEqual(P2.newAccounts.length, 0);
});
ok('piano: dopo la rettifica il saldo coincide al centesimo con la banca', () => {
  const d = base();
  const cfg = { map: mapping, start: { 'n26|conto': '2030-01-01', 'n26|spazio:Risparmi': '2030-01-01', 'n26|spazio:Arrotondamento': '2030-01-01' } };
  const P = St.plan(set, d, cfg, uid);
  const adj = P.balances.filter((b) => b.diff !== 0 && !b.isNew).map((b) => St.adjustTx(b, uid));
  const after = { accounts: [...d.accounts, ...P.newAccounts], transactions: [...d.transactions, ...P.add.map((x) => x.tx), ...adj] };
  for (const b of P.balances) assert.strictEqual(St.balanceAt(after, b.accountId, b.to), b.bank, b.label);
});
ok('piano: due conti collegati allo stesso modo non creano importi con virgola mobile', () => {
  const P = St.plan(set, base(), { map: mapping, start: { 'n26|conto': '2030-01-01', 'n26|spazio:Risparmi': '2030-01-01', 'n26|spazio:Arrotondamento': '2030-01-01' } }, uid);
  for (const x of P.add) for (const k of ['cents', 'toCents']) assert.ok(Number.isSafeInteger(x.tx[k]));
});

/* ---------- arrotondamento all'euro, nessun conto nuovo ---------- */
ok('arrotondamento: spese per eccesso (2,50→3), entrate esatte, round-up N26 ignorati senza conto', () => {
  const m = { 'n26|conto': 'N', 'n26|spazio:Risparmi': 'R', 'n26|spazio:Arrotondamento': null };
  const st = { 'n26|conto': '2030-01-01', 'n26|spazio:Risparmi': '2030-01-01' };
  const P = St.plan(set, base(), { map: m, start: st, round: { 'n26|conto': true } }, uid);
  assert.strictEqual(P.newAccounts.length, 0);
  const outs = P.add.filter((x) => x.tx.kind === 'out').map((x) => x.tx.cents);
  assert.deepStrictEqual(outs, [300, 300, 300]);                       // 3 caffè da 2,50
  assert.strictEqual(P.add.find((x) => x.tx.kind === 'in').tx.cents, 150000); // stipendio esatto
  assert.strictEqual(P.rounding, 150); assert.strictEqual(P.roundups.n, 1); assert.strictEqual(P.roundups.sum, -50);
  assert.strictEqual(St.suggestRound(set)['n26|conto'], true);
  // senza arrotondamento gli importi restano esatti
  const P0 = St.plan(set, base(), { map: m, start: st, round: {} }, uid);
  assert.deepStrictEqual(P0.add.filter((x) => x.tx.kind === 'out').map((x) => x.tx.cents), [250, 250, 250]);
});
ok('arrotondamento: 6,99→7 e 3,11→4 e un movimento a mano già arrotondato non si duplica', () => {
  const lines = N26_JAN.map((l) => l.replace('Caffè Bar  05.01.2030 -2,50€', 'Phone Co  05.01.2030 -6,99€').replace(/Caffè Bar  21\.01\.2030 -2,50€/g, 'Shop  21.01.2030 -3,11€').replace('Operazioni in uscita -8,00€', 'Operazioni in uscita -13,60€').replace('+1.642,00€', '+1.636,40€').replace('Il tuo nuovo saldo +1.636,40€', 'Il tuo nuovo saldo +1.636,40€'));
  // saldo: 50 -6,99 +100 +1500 -0,50 -3,11 -3,11 = 1636,29  (corretto sotto)
  const fixed = lines.map((l) => l.replace('+1.636,40€', '+1.636,29€').replace('-13,60€', '-13,71€'));
  const p = St.parseLines(fixed, 'x.pdf'); assert.ok(p.sections.conto.ok, p.warnings.join(';'));
  const s2 = St.combine([p]);
  const d = base(); d.transactions.push(tx({ id: 'M7', kind: 'out', date: '2030-01-05', accountId: 'N', cents: 700 }));
  const m = { 'n26|conto': 'N', 'n26|spazio:Risparmi': 'R', 'n26|spazio:Arrotondamento': null };
  const st = { 'n26|conto': '2030-01-01', 'n26|spazio:Risparmi': '2030-01-01' };
  const P = St.plan(s2, d, { map: m, start: st, round: { 'n26|conto': true } }, uid);
  assert.strictEqual(P.present.length, 1);                              // il 7,00 a mano = 6,99 della banca
  assert.deepStrictEqual(P.add.filter((x) => x.tx.kind === 'out').map((x) => x.tx.cents), [400, 400]); // 3,11→4 due volte
  assert.strictEqual(P.rounding, 89 + 89);
});

ok('giro mancante: differenze uguali e opposte -> un giro invece di due rettifiche', () => {
  const f = St.suggestFix([{ key: 'a', accountId: 'N', diff: 20001, isNew: false, label: 'N26' }, { key: 'b', accountId: 'M', diff: -20000, isNew: false, label: 'Musina' }, { key: 'c', accountId: 'B', diff: 0, isNew: false, label: 'Bper' }]);
  assert.strictEqual(f.from, 'M'); assert.strictEqual(f.to, 'N'); assert.strictEqual(f.cents, 20000);
  const t = St.fixTx(f, '2030-01-31', uid); assert.strictEqual(t.kind, 'xfer'); assert.strictEqual(t.cents, t.toCents);
  // dopo il giro resta solo 1 cent su N26
  const after = { accounts: [mk('N', 'N', 0, 0), mk('M', 'M', 1, 20000)], transactions: [t] };
  assert.strictEqual(St.balanceAt(after, 'M', '2030-12-31'), 0); assert.strictEqual(St.balanceAt(after, 'N', '2030-12-31'), 20000);
  assert.strictEqual(St.suggestFix([{ key: 'a', accountId: 'N', diff: 5000, isNew: false }, { key: 'b', accountId: 'M', diff: -20000, isNew: false }]), null); // non opposte
  assert.strictEqual(St.suggestFix([{ key: 'a', accountId: 'N', diff: 1, isNew: false }, { key: 'b', accountId: 'M', diff: -1, isNew: false }]), null);      // sotto 1 euro
});

/* ---------- Bper nel piano ---------- */
ok('piano Bper: saldo disponibile = contabile + da contabilizzare, importi esatti', () => {
  const s = St.combine([pB]);
  const d = { accounts: [mk('B', 'Bper', 0, 75025)], categories: [], transactions: [] };
  const P = St.plan(s, d, { map: { 'bper|main': 'B' }, start: { 'bper|main': '2030-01-10' } }, uid);
  assert.strictEqual(P.add.length, 4);
  assert.strictEqual(P.balances[0].diff, 0); assert.strictEqual(P.balances[0].bank, 100000);
  const pend = P.add.find((x) => x.e.status === 'pending'); assert.ok(/da contabilizzare/.test(pend.tx.note));
});

/* ---------- suggerimento categoria ---------- */
ok('suggerimento: usa solo storico ripetuto e coerente', () => {
  const d = base(); d.transactions = [];
  for (let i = 0; i < 4; i++) d.transactions.push(tx({ id: 'H' + i, kind: 'out', date: `2029-0${i + 1}-10`, accountId: 'N', cents: 250, note: 'Caffè Bar', splits: [{ categoryId: 'C1', cents: 250 }] }));
  const sg = St.makeSuggester(d);
  assert.strictEqual(sg('out', 'N', 100, 'Caffè Bar'), 'C1');        // stesso locale, già visto 4 volte
  assert.strictEqual(sg('out', 'N', 250, 'Altro Posto'), 'C1');      // stessa cifra in 4 mesi diversi
  assert.strictEqual(sg('out', 'N', 777, 'Sconosciuto Srl'), null);
});

console.log(`\n${n} test statements OK`);
