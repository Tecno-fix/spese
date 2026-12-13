/* ===== Importazione da Money Pro (.back) e validazione ===== */
const Importer = (() => {
  const td = new TextDecoder('utf-8');

  // Il .back è una sequenza di record:  nome\n  dimensione\n  <dimensione byte>
  function parseBack(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    const files = new Map();
    let i = 0;
    const line = () => {
      const j = u8.indexOf(10, i);
      if (j < 0) throw new Error('File .back non valido (intestazione troncata)');
      const s = td.decode(u8.subarray(i, j)); i = j + 1; return s;
    };
    while (i < u8.length) {
      const name = line();
      const size = Number(line());
      if (!Number.isInteger(size) || size < 0 || i + size > u8.length) throw new Error(`File .back non valido (dimensione errata per "${name}")`);
      files.set(name.replace(/^\/+/, ''), u8.subarray(i, i + size));
      i += size;
    }
    if (!files.size) throw new Error('File .back vuoto');
    return files;
  }

  function rows(db, sql, params = []) {
    const st = db.prepare(sql); st.bind(params);
    const out = [];
    while (st.step()) out.push(st.getAsObject());
    st.free();
    return out;
  }

  const KIND_ACC = { 0: 'conto', 1: 'carta', 2: 'investimento', 3: 'debito' };
  const FREQ = { 1: 'D', 2: 'W', 4: 'M', 5: 'Y' };
  const AUTO_NOTE = /transazione generata automatica(mente)?/gi;

  function cleanNote(s) {
    const raw = (s || '').replace(/\r/g, '\n');
    const auto = AUTO_NOTE.test(raw); AUTO_NOTE.lastIndex = 0;
    const note = raw.replace(AUTO_NOTE, '').split('\n').map((x) => x.trim()).filter(Boolean).join('\n');
    return { note, auto };
  }

  /** SQL = modulo sql.js già inizializzato. Ritorna { data, report } */
  function fromBack(SQL, files) {
    let dbKey = null;
    for (const k of files.keys()) if (/(^|\/)database\.sql$/.test(k)) dbKey = k;
    if (!dbKey) throw new Error('Nel backup non c\'è database.sql: non è un backup di Money Pro?');
    const db = new SQL.Database(files.get(dbKey));
    const W = [];                           // avvisi
    const warn = (m) => W.push(m);
    try {
      const ic = rows(db, 'pragma integrity_check')[0];
      if (Object.values(ic)[0] !== 'ok') throw new Error('Il database nel backup è danneggiato');

      /* --- categorie --- */
      const catRows = rows(db, 'select * from category where isDeleted=0');
      const catIds = new Set(catRows.map((r) => r.primaryKey));
      const usedCat = new Set(rows(db, `select distinct s.categoryPrimaryKey k from splitTransaction s join transactions t on t.primaryKey=s.transactionsPrimaryKey where t.isDeleted=0`).map((r) => r.k));
      const categories = [];
      for (const r of catRows) {
        const sys = /^Category(Income|Outcome)Import$/.test(r.name);
        if (sys && !usedCat.has(r.primaryKey)) continue;           // categorie tecniche mai usate
        let parent = r.parentPrimaryKey || null;
        if (parent && !catIds.has(parent)) { warn(`Categoria "${r.name}": genitore mancante, spostata al primo livello`); parent = null; }
        categories.push({ id: r.primaryKey, name: r.name, parentId: parent, flow: r.flowType === 1 ? 'in' : 'out', archived: !!r.hidden, order: r.indexNumber || 0 });
      }
      const catSet = new Set(categories.map((c) => c.id));
      for (const c of categories) if (c.parentId && !catSet.has(c.parentId)) c.parentId = null;

      /* --- movimenti (reali) --- */
      const txRows = rows(db, 'select * from transactions where isDeleted=0 and transactionClassType=0');
      const tplRows = rows(db, 'select * from transactions where isDeleted=0 and transactionClassType=2');
      const splitsBy = new Map();
      for (const s of rows(db, 'select * from splitTransaction order by "index"')) {
        if (!splitsBy.has(s.transactionsPrimaryKey)) splitsBy.set(s.transactionsPrimaryKey, []);
        splitsBy.get(s.transactionsPrimaryKey).push(s);
      }
      let inexact = 0;
      const cents = (x, what) => { const r = Money.fromFloat(x || 0); if (!r.exact) { inexact++; if (inexact <= 5) warn(`Importo non multiplo di 0,01 (${x}) in ${what}`); } return r.c; };
      const mkSplits = (pk) => (splitsBy.get(pk) || []).map((s) => {
        if (!s.categoryPrimaryKey || !catSet.has(s.categoryPrimaryKey)) { warn(`Split senza categoria valida nel movimento ${pk.slice(0, 8)}`); return { categoryId: null, cents: cents(s.sum, 'split') }; }
        return { categoryId: s.categoryPrimaryKey, cents: cents(s.sum, 'split') };
      });

      /* --- conti --- */
      const accRows = rows(db, 'select * from balance');
      const opening = new Map();        // tipo 7 = saldo iniziale
      const adjTypes = new Set([7]);
      for (const t of txRows) if (t.transactionType === 7) {
        const o = opening.get(t.cashFlowPrimaryKey);
        if (o) { warn(`Conto con più di un saldo iniziale: ${t.cashFlowPrimaryKey.slice(0, 8)} (sommati)`); o.cents += cents(t.sum, 'saldo iniziale'); o.date = Math.min(o.date, Math.round(t.date * 1000)); }
        else opening.set(t.cashFlowPrimaryKey, { cents: cents(t.sum, 'saldo iniziale'), date: Math.round(t.date * 1000) });
      }
      const accounts = accRows.map((r) => {
        const o = opening.get(r.primaryKey);
        return {
          id: r.primaryKey, name: r.name, kind: KIND_ACC[r.balanceType] || 'conto', currency: r.currencyKey || 'EUR',
          openingCents: o ? o.cents : 0, openingDate: o ? o.date : 0, archived: !!(r.isDeleted || r.isHidden), order: r.indexNumber || 0,
          ext: { mpSnapshotSum: r.sum, balanceType: r.balanceType },
        };
      });
      const accSet = new Set(accounts.map((a) => a.id));

      const transactions = [];
      const typeCount = {};
      const planLast = new Map();
      for (const t of txRows) {
        typeCount[t.transactionType] = (typeCount[t.transactionType] || 0) + 1;
        if (t.transactionType === 7) continue;
        const { note, auto } = cleanNote(t.description);
        const base = {
          id: t.primaryKey, date: Math.round(t.date * 1000), accountId: t.cashFlowPrimaryKey, cents: cents(t.sum, 'movimento'),
          toAccountId: null, toCents: 0, splits: [], note, auto, planId: t.planPrimaryKey || null, pending: false, atts: [],
          ext: { mpType: t.transactionType },
        };
        if (!accSet.has(base.accountId)) { warn(`Movimento ${t.primaryKey.slice(0, 8)}: conto inesistente, scartato`); continue; }
        switch (t.transactionType) {
          case 0: base.kind = 'out'; base.splits = mkSplits(t.primaryKey); break;
          case 1: base.kind = 'in'; base.splits = mkSplits(t.primaryKey); break;
          case 2: base.kind = 'xfer'; base.toAccountId = t.secondCashFlowPrimaryKey; base.toCents = cents(t.secondSum, 'trasferimento'); break;
          case 3: base.kind = 'xfer'; base.toAccountId = t.assetsPrimaryKey; base.toCents = base.cents; base.splits = mkSplits(t.primaryKey); break;
          case 6: base.kind = 'out'; base.splits = mkSplits(t.primaryKey);
            base.ext.loan = { liabilityId: t.liabilitiesPrimaryKey, principal: cents(t.principal, 'prestito'), interest: cents(t.interest, 'prestito'), extra: cents(t.extraPayment, 'prestito') }; break;
          case 8: base.kind = 'adj'; break;
          default: warn(`Tipo di movimento sconosciuto (${t.transactionType}) in ${t.primaryKey.slice(0, 8)}: scartato`); continue;
        }
        if (base.kind === 'xfer' && !accSet.has(base.toAccountId)) { warn(`Trasferimento ${t.primaryKey.slice(0, 8)}: conto di destinazione inesistente, scartato`); continue; }
        if (base.planId) planLast.set(base.planId, Math.max(planLast.get(base.planId) || 0, base.date));
        transactions.push(base);
      }
      const txSet = new Set(transactions.map((t) => t.id));

      /* --- ricorrenze --- */
      const recurring = [];
      for (const t of tplRows) {
        const per = rows(db, 'select * from periodicity where primaryKey=?', [t.periodicityPrimaryKey])[0];
        const freq = per && FREQ[per.periodicityType];
        if (!freq) { warn(`Ricorrenza ${t.primaryKey.slice(0, 8)} con periodicità non gestita (${per ? per.periodicityType : '?'}): NON importata`); continue; }
        const kind = t.transactionType === 1 ? 'in' : (t.transactionType === 2 || t.transactionType === 3) ? 'xfer' : 'out';
        const { note } = cleanNote(t.description);
        recurring.push({
          id: t.primaryKey, kind, accountId: t.cashFlowPrimaryKey,
          toAccountId: t.transactionType === 2 ? t.secondCashFlowPrimaryKey : t.transactionType === 3 ? t.assetsPrimaryKey : null,
          cents: cents(t.sum, 'ricorrenza'), toCents: t.transactionType === 2 ? cents(t.secondSum, 'ricorrenza') : t.transactionType === 3 ? cents(t.sum, 'ricorrenza') : 0,
          splits: t.transactionType === 2 ? [] : mkSplits(t.primaryKey), note, start: Math.round(t.date * 1000),
          freq, every: Math.max(1, per.count || 1), end: per.endDate ? Math.round(per.endDate * 1000) : 0,
          last: planLast.get(t.primaryKey) || 0, active: true,
        });
      }
      const recSet = new Set(recurring.map((r) => r.id));
      for (const t of transactions) if (t.planId && !recSet.has(t.planId)) t.planId = null;

      /* --- allegati (foto) --- */
      const attachments = [];
      for (const [name, bytes] of files) {
        const m = name.match(/(?:^|\/)ObjectsData\/([^/]+)\/images\/([^/]+)$/);
        if (!m) continue;
        const tx = transactions.find((t) => t.id === m[1]);
        if (!tx) { warn(`Foto ${m[2]} collegata a un movimento che non esiste più: ignorata`); continue; }
        const id = `${m[1]}/${m[2]}`;
        const type = /\.png$/i.test(m[2]) ? 'image/png' : 'image/jpeg';
        attachments.push({ id, name: m[2], type, bytes });
        tx.atts.push(id);
      }

      const report = {
        source: 'Money Pro', counts: {
          conti: accounts.length, contiAttivi: accounts.filter((a) => !a.archived).length, categorie: categories.length,
          movimenti: transactions.length, ricorrenze: recurring.length, foto: attachments.length,
          spese: transactions.filter((t) => t.kind === 'out').length, entrate: transactions.filter((t) => t.kind === 'in').length,
          trasferimenti: transactions.filter((t) => t.kind === 'xfer').length, rettifiche: transactions.filter((t) => t.kind === 'adj').length,
        },
        tipiMoneyPro: typeCount, importiNonEsatti: inexact, warnings: W,
        primo: Math.min(...transactions.map((t) => t.date)), ultimo: Math.max(...transactions.map((t) => t.date)),
      };
      return { data: { accounts, categories, transactions, recurring, attachments }, report };
    } finally { db.close(); }
  }

  /* ===== Validazione di un dataset (usata da import, ripristino e "Controllo dati") ===== */
  function validate(d) {
    const errs = [];
    const dup = (arr, what) => { const s = new Set(); for (const x of arr) { if (s.has(x.id)) errs.push(`${what}: id duplicato ${x.id}`); s.add(x.id); } return s; };
    const acc = dup(d.accounts, 'conti'), cat = dup(d.categories, 'categorie'), tx = dup(d.transactions, 'movimenti'), rec = dup(d.recurring, 'ricorrenze');
    const byCat = new Map(d.categories.map((c) => [c.id, c]));
    for (const c of d.categories) {
      if (c.parentId && !cat.has(c.parentId)) errs.push(`categoria "${c.name}": genitore inesistente`);
      let p = c, n = 0; while (p && p.parentId && n++ < 100) p = byCat.get(p.parentId);
      if (n >= 100) errs.push(`categoria "${c.name}": ciclo nella gerarchia`);
    }
    for (const t of d.transactions) {
      const tag = `movimento ${String(t.id).slice(0, 8)}`;
      if (!Number.isInteger(t.cents)) errs.push(`${tag}: importo non intero`);
      if (!acc.has(t.accountId)) errs.push(`${tag}: conto inesistente`);
      if (t.kind === 'xfer' && !acc.has(t.toAccountId)) errs.push(`${tag}: conto destinazione inesistente`);
      if (t.kind === 'xfer' && !Number.isInteger(t.toCents)) errs.push(`${tag}: importo di destinazione non intero`);
      for (const s of t.splits || []) if (s.categoryId && !cat.has(s.categoryId)) errs.push(`${tag}: categoria inesistente`);
      if ((t.kind === 'out' || t.kind === 'in') && t.splits.length && t.splits.reduce((a, s) => a + s.cents, 0) !== t.cents) errs.push(`${tag}: le categorie non sommano al totale`);
      if (t.planId && !rec.has(t.planId)) errs.push(`${tag}: ricorrenza inesistente`);
    }
    for (const r of d.recurring) if (!acc.has(r.accountId)) errs.push(`ricorrenza ${String(r.id).slice(0, 8)}: conto inesistente`);
    return errs;
  }

  return { parseBack, fromBack, validate };
})();
if (typeof module !== 'undefined') module.exports = { Importer };
