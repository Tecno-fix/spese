/* ===== Calcoli puri sul dataset { accounts, categories, transactions, recurring } ===== */
const Calc = (() => {
  // saldo = saldo iniziale + movimenti (in centesimi interi, nessun decimale)
  function balances(d) {
    const b = new Map(d.accounts.map((a) => [a.id, a.openingCents || 0]));
    const add = (id, c) => b.set(id, (b.get(id) || 0) + c);
    for (const t of d.transactions) {
      if (t.kind === 'out') add(t.accountId, -t.cents);
      else if (t.kind === 'in') add(t.accountId, t.cents);
      else if (t.kind === 'xfer') { add(t.accountId, -t.cents); add(t.toAccountId, t.toCents); }
      else if (t.kind === 'adj') add(t.accountId, t.cents);
    }
    return b;
  }

  function tree(categories) {
    const byId = new Map(categories.map((c) => [c.id, c]));
    const kids = new Map();
    for (const c of categories) {
      const p = c.parentId && byId.has(c.parentId) ? c.parentId : null;
      if (!kids.has(p)) kids.set(p, []);
      kids.get(p).push(c);
    }
    const cmp = (a, b) => (a.order - b.order) || a.name.localeCompare(b.name, 'it');
    for (const arr of kids.values()) arr.sort(cmp);
    const path = (id) => { const out = []; let c = byId.get(id), n = 0; while (c && n++ < 100) { out.unshift(c.name); c = c.parentId ? byId.get(c.parentId) : null; } return out; };
    const depth = (id) => path(id).length - 1;
    const descendants = (id) => { const s = new Set([id]); const st = [id]; while (st.length) for (const k of kids.get(st.pop()) || []) { s.add(k.id); st.push(k.id); } return s; };
    const ancestors = (id) => { const out = []; let c = byId.get(id), n = 0; while (c && c.parentId && n++ < 100) { c = byId.get(c.parentId); if (c) out.push(c.id); } return out; };
    return { byId, kids, path, depth, descendants, ancestors };
  }

  // totale "proprio" per categoria (senza figli) nel periodo [from, to) per il flusso 'out' o 'in'
  // chiave null = senza categoria. opts.accountIds: Set opzionale; opts.cats: oggetto tree()
  function ownByCategory(d, cats, { from = -Infinity, to = Infinity, flow = 'out', accountIds = null }) {
    const own = new Map();
    const add = (k, c) => own.set(k, (own.get(k) || 0) + c);
    for (const t of d.transactions) {
      if (t.date < from || t.date >= to) continue;
      if (accountIds && !accountIds.has(t.accountId)) continue;
      if (t.kind === 'adj') continue;
      if (t.splits && t.splits.length) {
        for (const s of t.splits) {
          const c = s.categoryId ? cats.byId.get(s.categoryId) : null;
          const f = c ? c.flow : (t.kind === 'in' ? 'in' : 'out');
          if (f === flow) add(s.categoryId || null, s.cents);
        }
      } else if ((t.kind === 'out' && flow === 'out') || (t.kind === 'in' && flow === 'in')) add(null, t.cents);
    }
    return own;
  }
  // somma propria + discendenti, per ogni categoria che ha qualcosa (propria o sotto)
  function rollup(cats, own) {
    const total = new Map();
    for (const [k, v] of own) {
      if (k == null) continue;
      total.set(k, (total.get(k) || 0) + v);
      for (const a of cats.ancestors(k)) total.set(a, (total.get(a) || 0) + v);
    }
    return total;
  }

  // serie mensile spese/entrate: ultimi n mesi che finiscono nel mese di `endMs`
  function monthly(d, cats, endMs, n, accountIds = null) {
    const end = Dt.startOfMonth(endMs), out = [];
    for (let i = n - 1; i >= 0; i--) {
      const from = Dt.addMonths(end, -i), to = Dt.addMonths(end, -i + 1);
      const sum = (flow) => { let s = 0; for (const v of ownByCategory(d, cats, { from, to, flow, accountIds }).values()) s += v; return s; };
      out.push({ from, to, out: sum('out'), in: sum('in') });
    }
    return out;
  }

  const netWorth = (d, bal, { onlyActive = true } = {}) => {
    const per = {};
    for (const a of d.accounts) { if (onlyActive && a.archived) continue; per[a.currency] = (per[a.currency] || 0) + (bal.get(a.id) || 0); }
    return per;
  };

  return { balances, tree, ownByCategory, rollup, monthly, netWorth };
})();
if (typeof module !== 'undefined') module.exports = { Calc };
