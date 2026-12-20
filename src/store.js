/* ===== Archivio locale (IndexedDB) + stato in memoria ===== */
const Store = (() => {
  const STORES = ['accounts', 'categories', 'transactions', 'recurring', 'meta', 'att', 'snaps'];
  let db;
  const S = { accounts: [], categories: [], transactions: [], recurring: [], meta: {}, ready: false };
  const listeners = new Set();
  const Idx = { acc: new Map(), cats: null, tx: new Map(), rec: new Map() };

  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  function open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('spese', 1);
      r.onupgradeneeded = () => { for (const s of STORES) r.result.createObjectStore(s, { keyPath: s === 'meta' ? 'key' : 'id' }); };
      r.onsuccess = () => { db = r.result; res(); };
      r.onerror = () => rej(r.error);
      r.onblocked = () => rej(new Error('Database bloccato da un\'altra scheda'));
    });
  }
  // tutte le scritture di una operazione in UNA transazione: o tutto o niente
  function commit(ops) {
    return new Promise((res, rej) => {
      const names = [...new Set(ops.map((o) => o.store))];
      const t = db.transaction(names, 'readwrite');
      for (const o of ops) {
        const st = t.objectStore(o.store);
        if (o.clear) st.clear();
        for (const x of o.put || []) st.put(x);
        for (const k of o.del || []) st.delete(k);
      }
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('Salvataggio annullato'));
    });
  }
  const getAll = (s) => req(db.transaction(s).objectStore(s).getAll());
  const getOne = (s, k) => req(db.transaction(s).objectStore(s).get(k));

  function reindex() {
    Idx.acc = new Map(S.accounts.map((a) => [a.id, a]));
    Idx.tx = new Map(S.transactions.map((t) => [t.id, t]));
    Idx.rec = new Map(S.recurring.map((r) => [r.id, r]));
    Idx.cats = Calc.tree(S.categories);
    Idx.sorted = null; Idx.bal = null;
  }
  const sortedTx = () => Idx.sorted || (Idx.sorted = [...S.transactions].sort((a, b) => b.date - a.date || (a.id < b.id ? 1 : -1)));
  const balances = () => Idx.bal || (Idx.bal = Calc.balances(S));
  const emit = () => { reindex(); for (const f of listeners) f(); };
  const on = (f) => { listeners.add(f); return () => listeners.delete(f); };

  async function load() {
    await open();
    const [a, c, t, r, m] = await Promise.all(['accounts', 'categories', 'transactions', 'recurring', 'meta'].map(getAll));
    S.accounts = a; S.categories = c; S.transactions = t; S.recurring = r;
    S.meta = Object.fromEntries(m.map((x) => [x.key, x.value]));
    S.ready = true; reindex();
  }
  const setMeta = async (key, value) => { S.meta[key] = value; await commit([{ store: 'meta', put: [{ key, value }] }]); };

  /* ---- upsert helper su array in memoria ---- */
  const upsert = (arr, obj) => { const i = arr.findIndex((x) => x.id === obj.id); if (i >= 0) arr[i] = obj; else arr.push(obj); };

  async function saveTx(t, { newRec } = {}) {
    const ops = [{ store: 'transactions', put: [t] }];
    upsert(S.transactions, t);
    if (newRec) { upsert(S.recurring, newRec); ops.push({ store: 'recurring', put: [newRec] }); }
    await commit(ops); emit();
  }
  async function deleteTx(id) {
    const t = Idx.tx.get(id); if (!t) return;
    S.transactions = S.transactions.filter((x) => x.id !== id);
    await commit([{ store: 'transactions', del: [id] }, { store: 'att', del: t.atts || [] }]); emit();
  }
  async function saveAccount(a) { upsert(S.accounts, a); await commit([{ store: 'accounts', put: [a] }]); emit(); }
  async function deleteAccount(id) {
    if (S.transactions.some((t) => t.accountId === id || t.toAccountId === id) || S.recurring.some((r) => r.accountId === id || r.toAccountId === id)) throw new Error('Il conto ha movimenti: puoi solo archiviarlo');
    S.accounts = S.accounts.filter((a) => a.id !== id); await commit([{ store: 'accounts', del: [id] }]); emit();
  }
  async function saveCategory(c) { upsert(S.categories, c); await commit([{ store: 'categories', put: [c] }]); emit(); }
  async function saveCategories(list) { for (const c of list) upsert(S.categories, c); await commit([{ store: 'categories', put: list }]); emit(); }

  const catUsage = (id) => { let n = 0; for (const t of S.transactions) for (const s of t.splits || []) if (s.categoryId === id) { n++; break; } for (const r of S.recurring) for (const s of r.splits || []) if (s.categoryId === id) { n++; break; } return n; };

  // sposta una categoria sotto un'altra (qualsiasi profondità); nessun movimento viene toccato
  async function moveCategory(id, newParentId) {
    const c = Idx.cats.byId.get(id); if (!c) throw new Error('Categoria inesistente');
    if (newParentId) {
      if (Idx.cats.descendants(id).has(newParentId)) throw new Error('Non puoi spostare una categoria dentro sé stessa');
      const p = Idx.cats.byId.get(newParentId); if (!p) throw new Error('Destinazione inesistente');
      if (p.flow !== c.flow) throw new Error('Spese ed entrate non si possono mescolare');
    }
    const kids = Idx.cats.kids.get(newParentId || null) || [];
    if (kids.some((k) => k.id !== id && k.name.trim().toLowerCase() === c.name.trim().toLowerCase())) throw new Error(`Esiste già "${c.name}" in quella posizione`);
    await snapshot('prima di spostare una categoria');
    await saveCategory({ ...c, parentId: newParentId || null, order: kids.length ? Math.max(...kids.map((k) => k.order)) + 1 : 0 });
  }
  // unisce `from` dentro `into`: i movimenti passano a `into`, i figli di `from` diventano figli di `into`
  async function mergeCategory(fromId, intoId) {
    const from = Idx.cats.byId.get(fromId), into = Idx.cats.byId.get(intoId);
    if (!from || !into || fromId === intoId) throw new Error('Unione non valida');
    if (Idx.cats.descendants(fromId).has(intoId)) throw new Error('Non puoi unire una categoria con una sua sottocategoria');
    if (from.flow !== into.flow) throw new Error('Spese ed entrate non si possono mescolare');
    await snapshot('prima di unire due categorie');
    const tx = [], rec = [], cats = [];
    for (const t of S.transactions) if ((t.splits || []).some((s) => s.categoryId === fromId)) { t.splits = t.splits.map((s) => s.categoryId === fromId ? { ...s, categoryId: intoId } : s); tx.push(t); }
    for (const r of S.recurring) if ((r.splits || []).some((s) => s.categoryId === fromId)) { r.splits = r.splits.map((s) => s.categoryId === fromId ? { ...s, categoryId: intoId } : s); rec.push(r); }
    for (const k of Idx.cats.kids.get(fromId) || []) cats.push({ ...k, parentId: intoId });
    S.categories = S.categories.filter((c) => c.id !== fromId).map((c) => cats.find((x) => x.id === c.id) || c);
    await commit([{ store: 'transactions', put: tx }, { store: 'recurring', put: rec }, { store: 'categories', put: cats, del: [fromId] }]); emit();
  }
  async function deleteCategory(id) {
    if ((Idx.cats.kids.get(id) || []).length) throw new Error('Ha sottocategorie: spostale o eliminale prima');
    if (catUsage(id)) throw new Error('È usata da dei movimenti: usa "Unisci" per spostarli in un\'altra categoria');
    S.categories = S.categories.filter((c) => c.id !== id); await commit([{ store: 'categories', del: [id] }]); emit();
  }

  async function saveRecurring(r) { upsert(S.recurring, r); await commit([{ store: 'recurring', put: [r] }]); emit(); }
  async function deleteRecurring(id) {
    const tx = S.transactions.filter((t) => t.planId === id).map((t) => ({ ...t, planId: null }));
    for (const t of tx) upsert(S.transactions, t);
    S.recurring = S.recurring.filter((r) => r.id !== id);
    await commit([{ store: 'recurring', del: [id] }, { store: 'transactions', put: tx }]); emit();
  }
  // genera le ricorrenze scadute (idempotente: avanza r.last)
  async function applyDue(now = Date.now()) {
    const { txs, recs } = Recur.generateDue(S.recurring, now, uid);
    if (!txs.length) return 0;
    S.transactions.push(...txs);
    await commit([{ store: 'transactions', put: txs }, { store: 'recurring', put: recs }]); emit();
    return txs.length;
  }

  /* ---- allegati ---- */
  const putAtt = (a) => commit([{ store: 'att', put: [a] }]);
  const getAtt = (id) => getOne('att', id);
  const delAtt = (id) => commit([{ store: 'att', del: [id] }]);

  /* ---- snapshot di sicurezza (ultimi 3) ---- */
  const dataOnly = () => ({ accounts: S.accounts, categories: S.categories, transactions: S.transactions, recurring: S.recurring });
  async function snapshot(reason) {
    if (!S.transactions.length && !S.accounts.length) return;
    const all = (await getAll('snaps')).sort((a, b) => b.at - a.at);
    const s = { id: 'S' + Date.now(), at: Date.now(), reason, counts: { movimenti: S.transactions.length, categorie: S.categories.length }, json: JSON.stringify(dataOnly()) };
    await commit([{ store: 'snaps', put: [s], del: all.slice(2).map((x) => x.id) }]);
  }
  const listSnaps = async () => (await getAll('snaps')).sort((a, b) => b.at - a.at).map(({ json, ...m }) => m);
  async function restoreSnap(id) {
    const s = await getOne('snaps', id); if (!s) throw new Error('Copia non trovata');
    await replaceAll({ ...JSON.parse(s.json), attachments: null }, 'prima del ripristino', { keepAtt: true });
  }

  /* ---- aggiunte/eliminazioni in blocco (importazione estratti conto): tutto o niente, con copia di sicurezza ---- */
  async function applyImport({ accounts = [], tx = [], del = [], reason }) {
    const gone = new Set(del);
    const accs = [...S.accounts.filter((a) => !accounts.some((n) => n.id === a.id)), ...accounts];
    const nextTx = [...S.transactions.filter((t) => !gone.has(t.id)), ...tx];
    const errs = Importer.validate({ accounts: accs, categories: S.categories, transactions: nextTx, recurring: S.recurring });
    if (errs.length) throw new Error('Importazione annullata, dati non coerenti: ' + errs.slice(0, 2).join('; '));
    await snapshot(reason || 'prima di importare');
    const attIds = S.transactions.filter((t) => gone.has(t.id)).flatMap((t) => t.atts || []);
    await commit([{ store: 'accounts', put: accounts }, { store: 'transactions', put: tx, del }, { store: 'att', del: attIds }]);
    S.accounts = accs; S.transactions = nextTx;
    emit();
  }

  /* ---- sostituzione totale (import / ripristino) ---- */
  async function replaceAll(data, reason, { keepAtt = false } = {}) {
    const errs = Importer.validate(data);
    if (errs.length) throw new Error('Dati non validi: ' + errs.slice(0, 3).join('; '));
    await snapshot(reason || 'prima di sostituire i dati');
    const ops = [
      { store: 'accounts', clear: true, put: data.accounts }, { store: 'categories', clear: true, put: data.categories },
      { store: 'transactions', clear: true, put: data.transactions }, { store: 'recurring', clear: true, put: data.recurring },
    ];
    if (!keepAtt) ops.push({ store: 'att', clear: true, put: (data.attachments || []).map((a) => ({ id: a.id, name: a.name, type: a.type, blob: new Blob([a.bytes], { type: a.type }) })) });
    await commit(ops);
    S.accounts = data.accounts; S.categories = data.categories; S.transactions = data.transactions; S.recurring = data.recurring;
    emit();
  }

  /* ---- export / import JSON ---- */
  const b64 = (buf) => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  async function exportJSON({ photos = true } = {}) {
    const atts = photos ? await getAll('att') : [];
    const out = { format: 'spese-backup', version: 1, createdAt: Date.now(), data: dataOnly(), attachments: [] };
    for (const a of atts) out.attachments.push({ id: a.id, name: a.name, type: a.type, b64: b64(await a.blob.arrayBuffer()) });
    return new Blob([JSON.stringify(out)], { type: 'application/json' });
  }
  function parseBackupJSON(text) {
    let o; try { o = JSON.parse(text); } catch { throw new Error('Il file non è un backup valido (JSON illeggibile)'); }
    if (o.format !== 'spese-backup' || !o.data) throw new Error('Il file non è un backup di quest\'app');
    const d = o.data;
    for (const k of ['accounts', 'categories', 'transactions', 'recurring']) if (!Array.isArray(d[k])) throw new Error('Backup incompleto: manca ' + k);
    return { ...d, attachments: (o.attachments || []).map((a) => ({ id: a.id, name: a.name, type: a.type, bytes: unb64(a.b64) })), createdAt: o.createdAt };
  }

  return { S, Idx, load, on, emit, sortedTx, balances, setMeta, saveTx, deleteTx, saveAccount, deleteAccount, saveCategory, saveCategories, catUsage, moveCategory, mergeCategory, deleteCategory, saveRecurring, deleteRecurring, applyDue, applyImport, putAtt, getAtt, delAtt, snapshot, listSnaps, restoreSnap, replaceAll, exportJSON, parseBackupJSON, dataOnly };
})();
