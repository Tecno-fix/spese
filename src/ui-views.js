/* ===== UI: schermate ===== */
const R = {
  tab: 'home', stack: [], hay: new WeakMap(),
  f: { q: '', acc: null, cat: null, kind: null, from: null, to: null, pending: false, limit: 100 },
  rep: { mode: 'month', anchor: Dt.startOfMonth(Date.now()), flow: 'out', node: null, onlyActive: false },
  catFlow: 'out', catOpen: new Set(), showArchived: false,
};
const screen = () => document.getElementById('screen');
let lastKey = '', scrollMem = {};
function go(tab, keep) { R.tab = tab; R.stack = []; if (!keep) scrollMem[tab] = 0; render(); }
function push(name, p) { R.stack.push({ name, p }); screen().scrollTop = 0; render(true); }
function pop() { R.stack.pop(); render(); }

function render(fresh) {
  const sc = screen(); const top = R.stack[R.stack.length - 1];
  const key = top ? top.name : R.tab;
  if (key === lastKey) scrollMem[key] = sc.scrollTop;
  const view = top ? SUB[top.name](top.p) : TABS[R.tab]();
  sc.replaceChildren(view);
  sc.scrollTop = key === lastKey && !fresh ? (scrollMem[key] || 0) : 0;
  lastKey = key;
  document.querySelectorAll('.nav button[data-tab]').forEach((b) => { b.classList.toggle('on', b.dataset.tab === R.tab); b.setAttribute('aria-current', b.dataset.tab === R.tab ? 'page' : 'false'); });
}
const topbar = (title, right) => h('div', { class: 'topbar' }, R.stack.length ? h('button', { class: 'back', onclick: pop, 'aria-label': 'Indietro' }, '‹ Indietro') : null, h('h1', null, title), right || null);
const isStandalone = () => window.navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);

/* ===== HOME ===== */
function viewHome() {
  const bal = Store.balances(); const now = Date.now();
  const v = h('div');
  if (!S.accounts.length) {
    v.append(topbar('Benvenuto'), h('div', { class: 'card pad' },
      h('p', { style: 'margin-top:0' }, 'Non ci sono ancora dati. Puoi importare lo storico da Money Pro oppure iniziare da zero.'),
      h('button', { class: 'btn primary block', onclick: () => push('backup') }, 'Importa da Money Pro / backup'),
      h('button', { class: 'btn block', style: 'margin-top:10px', onclick: async () => { const a = { id: uid(), name: 'Conto principale', kind: 'conto', currency: 'EUR', openingCents: 0, openingDate: Date.now(), archived: false, order: 0 }; await guard(() => Store.saveAccount(a)); } }, 'Inizia da zero')));
    return v;
  }
  const banners = [];
  if (!isStandalone() && /iPhone|iPad|iPod/.test(navigator.userAgent)) banners.push(['Su iPhone: tocca Condividi → «Aggiungi alla schermata Home» e usa l\'app da lì. I dati nell\'app installata sono separati da quelli di Safari.', null]);
  const pend = S.transactions.filter((t) => t.pending).length;
  if (pend) banners.push([`${pend} moviment${pend === 1 ? 'o' : 'i'} da rivedere`, () => { R.f = { ...R.f, pending: true, q: '', acc: null, cat: null, kind: null, from: null, to: null, limit: 100 }; go('tx'); }]);
  const lastB = S.meta.lastBackup || 0;
  if (S.transactions.length && now - lastB > 30 * 864e5) banners.push([lastB ? `Ultimo backup: ${Dt.full(lastB)}` : 'Non hai ancora fatto nessun backup', () => push('backup')]);
  for (const [txt, fn] of banners) v.append(h('div', { class: 'banner' }, h('span', { class: 'grow' }, txt), fn && h('button', { class: 'btn sm', onclick: fn }, 'Apri')));
  const nw = Calc.netWorth(S, bal);
  const eur = nw.EUR || 0;
  v.append(h('div', { class: 'muted small', style: 'margin:6px 2px 0' }, 'Patrimonio sui conti attivi'), h('div', { class: 'hero num' }, Money.fmt(eur)),
    h('div', { class: 'hero-sub' }, Object.entries(nw).filter(([c]) => c !== 'EUR').map(([c, x]) => Money.fmt(x, c)).join(' · ') || Dt.monthName(now)));
  // mese corrente
  const m0 = Dt.startOfMonth(now), m1 = Dt.addMonths(m0, 1);
  const sum = (flow) => { let s = 0; for (const x of Calc.ownByCategory(S, Idx.cats, { from: m0, to: m1, flow }).values()) s += x; return s; };
  const so = sum('out'), si = sum('in');
  v.append(h('h2', null, Dt.monthName(now)), h('div', { class: 'card' },
    h('button', { class: 'row', onclick: () => { R.rep = { ...R.rep, mode: 'month', anchor: m0, flow: 'out', node: null }; go('report'); } }, h('span', { class: 'grow' }, 'Spese'), h('span', { class: 'amt num' }, Money.fmt(so))),
    h('button', { class: 'row', onclick: () => { R.rep = { ...R.rep, mode: 'month', anchor: m0, flow: 'in', node: null }; go('report'); } }, h('span', { class: 'grow' }, 'Entrate'), h('span', { class: 'amt num pos' }, Money.fmt(si))),
    h('div', { class: 'row' }, h('span', { class: 'grow muted' }, 'Differenza'), h('span', { class: 'amt num' }, Money.fmt(si - so, 'EUR', { plus: true })))));
  // conti
  const act = S.accounts.filter((a) => !a.archived).sort((a, b) => a.order - b.order);
  v.append(h('h2', null, 'Conti'), h('div', { class: 'card' }, act.map((a) => h('button', { class: 'row', onclick: () => { R.f = { ...R.f, acc: a.id, q: '', cat: null, kind: null, from: null, to: null, pending: false, limit: 100 }; go('tx'); } },
    h('span', { class: 'grow' }, h('div', { class: 't' }, a.name), a.kind !== 'conto' && h('div', { class: 'sub' }, a.kind)), h('span', { class: 'amt num' }, Money.fmt(bal.get(a.id) || 0, a.currency))))));
  // prossime ricorrenze
  const nexts = S.recurring.map((r) => ({ r, n: Recur.nextDue(r) })).filter((x) => x.n).sort((a, b) => a.n - b.n).slice(0, 4);
  if (nexts.length) v.append(h('h2', null, 'Prossime ricorrenze'), h('div', { class: 'card' }, nexts.map(({ r, n }) => {
    const sp = r.splits && r.splits[0]; const nm = r.note || (sp && sp.categoryId ? Idx.cats.byId.get(sp.categoryId)?.name : 'Trasferimento') || 'Ricorrenza';
    return h('button', { class: 'row', onclick: () => push('recurring') }, h('div', { class: 'grow' }, h('div', { class: 't' }, nm), h('div', { class: 'sub' }, Dt.dayLabel(n))), h('div', { class: 'amt num ' + (r.kind === 'in' ? 'pos' : (r.kind === 'xfer' ? 'muted' : '')) }, Money.fmt(r.kind === 'out' ? -r.cents : r.cents, cur(r.accountId))));
  })));
  const rec = Store.sortedTx().slice(0, 6);
  v.append(h('h2', null, 'Ultimi movimenti'), h('div', { class: 'card' }, rec.map((t) => txRow(t, openTxEditor))), h('button', { class: 'btn block', style: 'margin-top:12px', onclick: () => go('tx') }, 'Tutti i movimenti'));
  return v;
}

/* ===== MOVIMENTI ===== */
function periodLabel(f) { if (f.from == null && f.to == null) return null; return `${f.from != null ? Dt.full(f.from) : '…'} – ${f.to != null ? Dt.full(f.to - 1) : '…'}`; }
function hay(t) {
  let x = R.hay.get(t); if (x != null) return x;
  const parts = [t.note, accName(t.accountId), t.toAccountId ? accName(t.toAccountId) : '', Money.plain(t.cents), Money.plain(t.toCents || 0)];
  for (const s of t.splits || []) parts.push(s.categoryId ? Idx.cats.path(s.categoryId).join(' ') : 'senza categoria');
  x = fold(parts.join(' ')); R.hay.set(t, x); return x;
}
function filterTx(f) {
  const toks = fold(f.q).split(/\s+/).filter(Boolean);
  const cats = f.cat ? Idx.cats.descendants(f.cat) : null;
  return Store.sortedTx().filter((t) => {
    if (f.acc && t.accountId !== f.acc && t.toAccountId !== f.acc) return false;
    if (f.kind && t.kind !== f.kind) return false;
    if (f.pending && !t.pending) return false;
    if (f.from != null && t.date < f.from) return false;
    if (f.to != null && t.date >= f.to) return false;
    if (cats && !(t.splits || []).some((s) => cats.has(s.categoryId))) return false;
    if (toks.length) { const hh = hay(t); for (const k of toks) if (!hh.includes(k)) return false; }
    return true;
  });
}
function periodSheet(f, done) {
  const now = Date.now(), y = new Date(now).getFullYear(), m0 = Dt.startOfMonth(now);
  const opts = [['Tutto il periodo', null, null], ['Questo mese', m0, Dt.addMonths(m0, 1)], ['Mese scorso', Dt.addMonths(m0, -1), m0], ['Ultimi 30 giorni', now - 30 * 864e5, now + 1], ['Quest\'anno', Dt.startOfYear(y), Dt.startOfYear(y + 1)], ['Anno scorso', Dt.startOfYear(y - 1), Dt.startOfYear(y)]];
  const s = sheet({ title: 'Periodo', left: false, right: { label: 'Chiudi' } });
  const c = h('div', { class: 'card' });
  for (const [l, a, b] of opts) c.append(h('button', { class: 'row', onclick: () => { s.close(); done(a, b); } }, h('span', { class: 'grow' }, l)));
  const di = (v) => (v == null ? '' : Dt.toInput(v).slice(0, 10)); let a = f.from, b = f.to;
  s.body.append(c, h('h2', null, 'Personalizzato'), h('div', { style: 'display:flex;gap:8px' },
    h('input', { type: 'date', value: di(a), 'aria-label': 'Dal', onchange: (e) => { a = e.target.value ? new Date(e.target.value + 'T00:00:00').getTime() : null; } }),
    h('input', { type: 'date', value: b == null ? '' : di(b - 1), 'aria-label': 'Al', onchange: (e) => { b = e.target.value ? new Date(e.target.value + 'T00:00:00').getTime() + 864e5 : null; } })),
    h('button', { class: 'btn primary block', style: 'margin-top:12px', onclick: () => { s.close(); done(a, b); } }, 'Applica'));
}
function viewTx() {
  const f = R.f, v = h('div');
  v.append(topbar('Movimenti', h('button', { class: 'btn sm primary', onclick: () => openTxEditor(null, f.acc ? { accountId: f.acc } : {}) }, '+ Nuovo')));
  v.append(h('div', { class: 'field search' }, h('input', { type: 'search', placeholder: 'Cerca nota, categoria, importo…', value: f.q, 'aria-label': 'Cerca movimenti', oninput: (e) => { f.q = e.target.value; f.limit = 100; clearTimeout(viewTx.t); viewTx.t = setTimeout(() => { const y = screen().scrollTop; const p = e.target.selectionStart; render(); const i = $('input[type=search]'); i.focus(); i.setSelectionRange(p, p); screen().scrollTop = y; }, 250); } })));
  const chips = h('div', { class: 'chips' });
  const chip = (label, on, fn) => chips.append(h('button', { class: 'chip' + (on ? ' on' : ''), onclick: fn }, label));
  chip(f.acc ? 'Conto: ' + accName(f.acc) : 'Conto', !!f.acc, () => { const s = sheet({ title: 'Conto', left: false, right: { label: 'Chiudi' } }); const c = h('div', { class: 'card' }, h('button', { class: 'row', onclick: () => { s.close(); f.acc = null; render(); } }, 'Tutti i conti')); for (const a of S.accounts.slice().sort((x, y) => (x.archived - y.archived) || (x.order - y.order))) c.append(h('button', { class: 'row', onclick: () => { s.close(); f.acc = a.id; f.limit = 100; render(); } }, h('span', { class: 'grow' }, a.name + (a.archived ? ' (archiviato)' : '')))); s.body.append(c); });
  chip(f.cat ? 'Cat.: ' + Idx.cats.path(f.cat).slice(-2).join(' › ') : 'Categoria', !!f.cat, () => { if (f.cat) { f.cat = null; render(); return; } actionSheet('Tipo di categoria', [{ label: 'Spese', fn: () => pickCategory({ flow: 'out', none: false, allowCreate: false, onPick: (id) => { f.cat = id; f.limit = 100; render(); } }) }, { label: 'Entrate', fn: () => pickCategory({ flow: 'in', none: false, allowCreate: false, onPick: (id) => { f.cat = id; f.limit = 100; render(); } }) }]); });
  chip(periodLabel(f) || 'Periodo', f.from != null || f.to != null, () => periodSheet(f, (a, b) => { f.from = a; f.to = b; f.limit = 100; render(); }));
  chip(f.kind ? ({ out: 'Spese', in: 'Entrate', xfer: 'Trasferimenti', adj: 'Rettifiche' })[f.kind] : 'Tipo', !!f.kind, () => actionSheet('Tipo', [{ label: 'Tutti', fn: () => { f.kind = null; render(); } }, { label: 'Spese', fn: () => { f.kind = 'out'; render(); } }, { label: 'Entrate', fn: () => { f.kind = 'in'; render(); } }, { label: 'Trasferimenti', fn: () => { f.kind = 'xfer'; render(); } }, { label: 'Rettifiche', fn: () => { f.kind = 'adj'; render(); } }]));
  chip('Da rivedere', f.pending, () => { f.pending = !f.pending; render(); });
  v.append(chips);
  const list = filterTx(f);
  let so = 0, si = 0; for (const t of list) { if (t.kind === 'out') so += t.cents; else if (t.kind === 'in') si += t.cents; }
  v.append(h('div', { class: 'small muted', style: 'margin:0 4px 6px' }, `${list.length} moviment${list.length === 1 ? 'o' : 'i'}`, (so || si) ? ` · spese ${Money.fmt(so)} · entrate ${Money.fmt(si)}` : ''));
  if (!list.length) { v.append(h('div', { class: 'card pad muted' }, 'Nessun movimento corrisponde ai filtri.')); return v; }
  let day = '', card = null;
  for (const t of list.slice(0, f.limit)) {
    const k = Dt.dayKey(t.date);
    if (k !== day) { day = k; v.append(h('div', { class: 'daytitle' }, h('span', null, Dt.dayLabel(t.date))), card = h('div', { class: 'card' })); }
    card.append(txRow(t, openTxEditor));
  }
  if (list.length > f.limit) v.append(h('button', { class: 'btn block', style: 'margin-top:14px', onclick: () => { f.limit += 150; render(); } }, `Mostra altri (${list.length - f.limit})`));
  return v;
}

/* ===== REPORT ===== */
function repRange() {
  const r = R.rep;
  if (r.mode === 'month') return { from: r.anchor, to: Dt.addMonths(r.anchor, 1), label: Dt.monthName(r.anchor) };
  if (r.mode === 'year') { const y = new Date(r.anchor).getFullYear(); return { from: Dt.startOfYear(y), to: Dt.startOfYear(y + 1), label: String(y) }; }
  return { from: -Infinity, to: Infinity, label: 'Tutto il periodo' };
}
function niceMax(x) { if (x <= 0) return 100; const p = Math.pow(10, Math.floor(Math.log10(x))); for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= x) return m * p; return 10 * p; }
const compact = (c) => { const e = c / 100; if (e >= 1e6) return (e / 1e6).toFixed(1).replace('.', ',') + ' mln'; if (e >= 10000) return Math.round(e / 1000) + ' K'; return String(Math.round(e)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); };
function chartMonths(series, selFrom) {
  const W = 360, H = 170, L = 38, T = 8, B = 22, pw = W - L - 4, ph = H - T - B;
  const max = niceMax(Math.max(1, ...series.flatMap((m) => [m.out, m.in])) / 100) * 100;
  const gw = pw / series.length, bw = Math.min(11, gw / 2 - 2);
  const y = (c) => T + ph - (Math.max(0, c) / max) * ph;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Spese ed entrate per mese'); svg.style.cssText = 'width:100%;height:auto;display:block';
  const el = (n, a, txt) => { const e = document.createElementNS(NS, n); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); if (txt != null) e.textContent = txt; svg.append(e); return e; };
  for (const g of [0, 0.5, 1]) { const yy = T + ph - g * ph; el('line', { x1: L, x2: W - 4, y1: yy, y2: yy, stroke: 'var(--grid)', 'stroke-width': 1 }); el('text', { x: L - 5, y: yy + 4, 'text-anchor': 'end', 'font-size': 10, fill: 'var(--muted)' }, compact(max * g)); }
  const bar = (x, c, col) => { if (c <= 0) return; const top = y(c), hgt = T + ph - top, r = Math.min(4, hgt); el('path', { d: `M${x},${T + ph} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${T + ph} Z`, style: `fill:${col}` }); };
  const tip = h('div', { class: 'tooltip', style: 'display:none' });
  series.forEach((m, i) => {
    const cx = L + gw * i + gw / 2;
    bar(cx - bw - 1, m.out, 'var(--s1)'); bar(cx + 1, m.in, 'var(--s2)');
    el('text', { x: cx, y: H - 7, 'text-anchor': 'middle', 'font-size': 10, fill: 'var(--muted)', 'font-weight': m.from === selFrom ? 700 : 400 }, Dt.monthShort(m.from));
    const hit = el('rect', { x: L + gw * i, y: T, width: gw, height: ph + B, fill: 'transparent', tabindex: 0, role: 'button', 'aria-label': `${Dt.monthName(m.from)}: spese ${Money.fmt(m.out)}, entrate ${Money.fmt(m.in)}` });
    const show = () => { tip.style.display = 'block'; tip.innerHTML = ''; tip.append(h('b', null, Dt.monthName(m.from)), h('div', null, 'Spese ' + Money.fmt(m.out)), h('div', null, 'Entrate ' + Money.fmt(m.in))); const frac = (cx / W); tip.style.left = Math.min(Math.max(frac * 100, 20), 80) + '%'; tip.style.transform = 'translateX(-50%)'; tip.style.top = '-6px'; };
    hit.addEventListener('pointerenter', show); hit.addEventListener('focus', show); hit.addEventListener('click', show); hit.addEventListener('pointerleave', () => { tip.style.display = 'none'; });
  });
  return h('div', { style: 'position:relative;margin-top:10px' }, svg, tip);
}
function viewReport() {
  const r = R.rep, rg = repRange(), v = h('div');
  v.append(topbar('Report'));
  v.append(h('div', { class: 'seg', style: 'margin-bottom:10px' }, [['month', 'Mese'], ['year', 'Anno'], ['all', 'Tutto']].map(([k, l]) => h('button', { class: r.mode === k ? 'on' : '', onclick: () => { r.mode = k; r.node = null; render(); } }, l))));
  if (r.mode !== 'all') v.append(h('div', { style: 'display:flex;align-items:center;justify-content:space-between;margin:2px 0 10px' },
    h('button', { class: 'btn sm', 'aria-label': 'Periodo precedente', onclick: () => { r.anchor = r.mode === 'month' ? Dt.addMonths(r.anchor, -1) : new Date(new Date(r.anchor).getFullYear() - 1, 0, 1).getTime(); r.node = null; render(); } }, '‹'),
    h('b', { style: 'font-size:18px;text-transform:capitalize' }, rg.label),
    h('button', { class: 'btn sm', 'aria-label': 'Periodo successivo', onclick: () => { r.anchor = r.mode === 'month' ? Dt.addMonths(r.anchor, 1) : new Date(new Date(r.anchor).getFullYear() + 1, 0, 1).getTime(); r.node = null; render(); } }, '›')));
  v.append(h('div', { class: 'seg', style: 'margin-bottom:10px' }, [['out', 'Spese'], ['in', 'Entrate']].map(([k, l]) => h('button', { class: r.flow === k ? 'on' : '', onclick: () => { r.flow = k; r.node = null; render(); } }, l))));
  const activeSet = r.onlyActive ? new Set(S.accounts.filter((a) => !a.archived).map((a) => a.id)) : null;
  const own = Calc.ownByCategory(S, Idx.cats, { from: rg.from, to: rg.to, flow: r.flow, accountIds: activeSet });
  const total = Calc.rollup(Idx.cats, own);
  let nodeTotal = 0; if (r.node) nodeTotal = total.get(r.node) || 0; else for (const x of own.values()) nodeTotal += x;
  v.append(h('div', { class: 'hero num', style: 'font-size:38px' }, Money.fmt(nodeTotal)));
  // briciole
  const crumbs = h('div', { class: 'chips', style: 'margin-top:6px' }, h('button', { class: 'chip' + (!r.node ? ' on' : ''), onclick: () => { r.node = null; render(); } }, r.flow === 'out' ? 'Tutte le spese' : 'Tutte le entrate'));
  if (r.node) for (const id of Idx.cats.ancestors(r.node).reverse().concat(r.node)) crumbs.append(h('button', { class: 'chip' + (id === r.node ? ' on' : ''), onclick: () => { r.node = id; render(); } }, Idx.cats.byId.get(id).name));
  v.append(crumbs);
  const kids = (Idx.cats.kids.get(r.node || null) || []).filter((c) => c.flow === r.flow && (total.get(c.id) || own.get(c.id)));
  const rows = kids.map((c) => ({ id: c.id, name: c.name, v: total.get(c.id) || 0, deep: (Idx.cats.kids.get(c.id) || []).some((k) => total.get(k.id)) }));
  if (r.node && own.get(r.node)) rows.push({ id: r.node, name: `Direttamente in «${Idx.cats.byId.get(r.node).name}»`, v: own.get(r.node), deep: false, self: true });
  if (!r.node && own.get(null)) rows.push({ id: null, name: 'Senza categoria', v: own.get(null), deep: false });
  rows.sort((a, b) => b.v - a.v);
  const mx = Math.max(1, ...rows.map((x) => Math.abs(x.v)));
  const openTx = (id) => { R.f = { q: '', acc: null, cat: id, kind: null, from: rg.from === -Infinity ? null : rg.from, to: rg.to === Infinity ? null : rg.to, pending: false, limit: 100 }; go('tx'); };
  const card = h('div', { class: 'card' });
  for (const x of rows) card.append(h('button', { class: 'row', style: 'align-items:stretch;flex-direction:column;gap:0', onclick: () => { if (x.deep) { r.node = x.id; render(); } else if (x.id) openTx(x.id); else { R.f = { q: '', acc: null, cat: null, kind: r.flow, from: rg.from === -Infinity ? null : rg.from, to: rg.to === Infinity ? null : rg.to, pending: false, limit: 100 }; go('tx'); } } },
    h('div', { style: 'display:flex;align-items:center;gap:8px' }, h('span', { class: 'grow t' }, x.name), h('span', { class: 'amt num' }, Money.fmt(x.v)), h('span', { class: 'muted small num', style: 'width:42px;text-align:right' }, nodeTotal ? Math.round(x.v / nodeTotal * 100) + '%' : ''), x.deep ? h('span', { class: 'chev' }, '›') : h('span', { style: 'width:8px' })),
    h('div', { class: 'bar' }, h('i', { style: `width:${Math.max(1, Math.round(Math.abs(x.v) / mx * 100))}%` }))));
  if (!rows.length) card.append(h('div', { class: 'row muted' }, 'Nessun dato in questo periodo'));
  v.append(card);
  if (r.node) v.append(h('button', { class: 'btn block', style: 'margin-top:10px', onclick: () => openTx(r.node) }, 'Vedi i movimenti di «' + Idx.cats.byId.get(r.node).name + '»'));
  // andamento
  const endMs = r.mode === 'year' ? new Date(new Date(r.anchor).getFullYear(), 11, 1).getTime() : (r.mode === 'month' ? r.anchor : Date.now());
  const series = Calc.monthly(S, Idx.cats, endMs, 12, activeSet);
  v.append(h('h2', null, 'Ultimi 12 mesi'), h('div', { class: 'card pad' }, chartMonths(series, r.mode === 'month' ? r.anchor : -1),
    h('div', { class: 'legend' }, h('span', { style: '--c:var(--s1)' }, 'Spese'), h('span', { style: '--c:var(--s2)' }, 'Entrate')),
    h('details', null, h('summary', null, 'Mostra tabella'), h('table', { class: 'tbl' }, h('tr', null, h('th', null, 'Mese'), h('th', null, 'Spese'), h('th', null, 'Entrate')), series.map((m) => h('tr', null, h('td', null, Dt.monthName(m.from)), h('td', null, Money.plain(m.out)), h('td', null, Money.plain(m.in))))))));
  v.append(h('label', { class: 'row', style: 'border:0;margin-top:6px' }, h('input', { type: 'checkbox', style: 'width:22px;min-height:22px', checked: r.onlyActive, onchange: (e) => { r.onlyActive = e.target.checked; render(); } }), h('span', { class: 'grow' }, 'Solo conti attivi', h('div', { class: 'sub' }, 'Escludi i conti archiviati dai totali'))));
  return v;
}

/* ===== ALTRO ===== */
function viewMore() {
  const v = h('div'); v.append(topbar('Altro'));
  const item = (label, sub, fn) => h('button', { class: 'row', onclick: fn }, h('div', { class: 'grow' }, h('div', { class: 't' }, label), sub && h('div', { class: 'sub' }, sub)), h('span', { class: 'chev' }, '›'));
  const nCats = S.categories.length, nRec = S.recurring.filter((r) => r.active).length;
  v.append(h('div', { class: 'card' },
    item('Categorie', `${nCats} categorie, sottocategorie a più livelli`, () => push('categories')),
    item('Conti', `${S.accounts.filter((a) => !a.archived).length} attivi, ${S.accounts.filter((a) => a.archived).length} archiviati`, () => push('accounts')),
    item('Ricorrenze', `${nRec} attive`, () => push('recurring'))));
  v.append(h('h2', null, 'Dati'), h('div', { class: 'card' },
    item('Importa da estratto conto (PDF)', 'N26 e Bper: aggiunge i movimenti mancanti', () => openStatementImport()),
    item('Backup, ripristino e importazione', S.meta.lastBackup ? 'Ultimo backup: ' + Dt.full(S.meta.lastBackup) : 'Importa da Money Pro, esporta una copia', () => push('backup')),
    item('Controllo dati', 'Verifica l\'integrità e i totali', () => push('check'))));
  v.append(h('h2', null, 'Aspetto'), h('div', { class: 'card pad' }, selectEl([['auto', 'Automatico (come il telefono)'], ['light', 'Chiaro'], ['dark', 'Scuro']], localStorage.getItem('theme') || 'auto', (x) => { localStorage.setItem('theme', x); applyTheme(); }, { 'aria-label': 'Tema' })));
  v.append(h('div', { class: 'muted small', style: 'text-align:center;margin-top:22px' }, 'Spese · dati salvati solo su questo dispositivo'));
  return v;
}
function applyTheme() { const t = localStorage.getItem('theme') || 'auto'; if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = t; }

/* ----- Categorie (gestione ad albero) ----- */
function viewCategories() {
  const v = h('div'); const fl = R.catFlow;
  v.append(topbar('Categorie'));
  v.append(h('div', { class: 'seg', style: 'margin-bottom:10px' }, [['out', 'Spese'], ['in', 'Entrate']].map(([k, l]) => h('button', { class: fl === k ? 'on' : '', onclick: () => { R.catFlow = k; render(); } }, l))));
  v.append(h('div', { style: 'display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap' },
    h('button', { class: 'btn sm primary', onclick: async () => { const n = await promptBox({ title: 'Nuova categoria principale', label: 'Nome', ok: 'Crea' }); if (n) guard(async () => { await createCategory(n, null, fl); toast('Categoria creata'); }); } }, '+ Nuova'),
    h('button', { class: 'btn sm', onclick: () => groupSheet(fl) }, 'Riorganizza…'),
    h('button', { class: 'btn sm', onclick: () => { const all = S.categories.filter((c) => c.flow === fl && (Idx.cats.kids.get(c.id) || []).length).map((c) => c.id); if (all.every((id) => R.catOpen.has(id))) R.catOpen.clear(); else all.forEach((id) => R.catOpen.add(id)); render(); } }, 'Espandi tutto')));
  const counts = new Map(); for (const t of S.transactions) for (const s of t.splits || []) counts.set(s.categoryId, (counts.get(s.categoryId) || 0) + 1);
  const card = h('div', { class: 'card' });
  const draw = (pid, depth) => {
    for (const c of (Idx.cats.kids.get(pid) || []).filter((x) => x.flow === fl)) {
      const kids = (Idx.cats.kids.get(c.id) || []).filter((x) => x.flow === fl); const open = R.catOpen.has(c.id);
      card.append(h('div', { class: 'tree-row', style: `padding-left:${depth * 18}px` },
        kids.length ? h('button', { class: 'tg', 'aria-label': (open ? 'Chiudi ' : 'Apri ') + c.name, 'aria-expanded': String(open), onclick: () => { open ? R.catOpen.delete(c.id) : R.catOpen.add(c.id); render(); } }, open ? '▾' : '▸') : h('span', { class: 'tg' }),
        h('button', { class: 'nm', onclick: () => catActions(c) }, h('span', { class: 't', style: c.archived ? 'opacity:.5' : '' }, c.name), counts.get(c.id) ? h('span', { class: 'muted small' }, counts.get(c.id)) : null, c.archived && h('span', { class: 'tag' }, 'archiviata')),
        h('button', { class: 'chev', style: 'width:40px;height:46px', 'aria-label': 'Azioni per ' + c.name, onclick: () => catActions(c) }, '⋯')));
      if (open) draw(c.id, depth + 1);
    }
  };
  draw(null, 0); v.append(card);
  v.append(h('p', { class: 'muted small', style: 'margin:10px 4px' }, 'Tocca una categoria per aggiungere sottocategorie (a qualsiasi livello), rinominarla, spostarla o unirla a un\'altra. I movimenti restano sempre collegati.'));
  return v;
}
function catActions(c) {
  const fl = c.flow;
  actionSheet(Idx.cats.path(c.id).join(' › '), [
    { label: '+ Aggiungi sottocategoria', fn: async () => { const n = await promptBox({ title: `Nuova in «${c.name}»`, label: 'Nome', ok: 'Crea' }); if (n) guard(async () => { await createCategory(n, c.id, fl); R.catOpen.add(c.id); render(); toast('Sottocategoria creata'); }); } },
    { label: 'Rinomina', fn: async () => { const n = await promptBox({ title: 'Rinomina', label: 'Nome', value: c.name }); if (n && n !== c.name) guard(async () => { const sibs = Idx.cats.kids.get(c.parentId || null) || []; if (sibs.some((k) => k.id !== c.id && fold(k.name) === fold(n))) throw new Error('Esiste già una categoria con questo nome qui'); await Store.saveCategory({ ...c, name: n }); }); } },
    { label: 'Sposta in…', fn: () => pickCategory({ flow: fl, none: false, allowRoot: true, allowCreate: false, exclude: Idx.cats.descendants(c.id), title: `Sposta «${c.name}» in…`, onPick: (id) => guard(async () => { await Store.moveCategory(c.id, id === '__root__' ? null : id); if (id && id !== '__root__') R.catOpen.add(id); toast('Spostata'); }) }) },
    { label: 'Unisci con un\'altra categoria…', fn: () => pickCategory({ flow: fl, none: false, allowCreate: false, exclude: Idx.cats.descendants(c.id), title: `Unisci «${c.name}» in…`, onPick: async (id) => { if (!id || id === '__root__') return; const n = Store.catUsage(c.id); if (await confirmBox(`Unire «${c.name}» in «${catPathStr(id)}»? ${n ? 'I movimenti verranno spostati' : 'Non ha movimenti'}; le sue sottocategorie passeranno alla destinazione. Una copia di sicurezza viene salvata prima.`, 'Unisci', true)) guard(async () => { await Store.mergeCategory(c.id, id); toast('Categorie unite'); }); } }) },
    { label: c.archived ? 'Ripristina (rendi di nuovo scegliibile)' : 'Archivia (nascondi dalla scelta)', fn: () => guard(() => Store.saveCategory({ ...c, archived: !c.archived })) },
    { label: 'Elimina', danger: true, fn: async () => { if (await confirmBox(`Eliminare «${c.name}»?`, 'Elimina', true)) guard(async () => { await Store.deleteCategory(c.id); toast('Categoria eliminata'); }); } },
  ]);
}
const normKey = (s) => fold(s).replace(/[^a-z0-9]/g, '');
function suggestGroups(fl) {
  const groups = [];
  for (const [pid, kids] of Idx.cats.kids) {
    const sibs = kids.filter((c) => c.flow === fl && !c.archived); if (sibs.length < 2) continue;
    const byNorm = new Map(); for (const c of sibs) if (!byNorm.has(normKey(c.name))) byNorm.set(normKey(c.name), c);
    const used = new Set(), gm = new Map();
    for (const x of sibs) {
      const tok = x.name.trim().split(/\s+/);
      for (let k = tok.length - 1; k >= 1; k--) {
        const p = byNorm.get(normKey(tok.slice(0, k).join(' '))), rest = tok.slice(k).join(' ');
        if (p && p.id !== x.id && rest) { if (!gm.has(p.id)) gm.set(p.id, { parent: p, parentName: p.name, isNew: false, under: pid, members: [] }); gm.get(p.id).members.push({ c: x, newName: rest }); used.add(x.id); break; }
      }
    }
    const asParent = new Set(gm.keys()); const cand = new Map();
    for (const x of sibs) {
      if (used.has(x.id) || asParent.has(x.id)) continue;
      const tok = x.name.trim().split(/\s+/); if (tok.length < 2) continue;
      const key = normKey(tok[0]); if (key.length < 2) continue;
      if (!cand.has(key)) cand.set(key, []); cand.get(key).push({ c: x, newName: tok.slice(1).join(' '), first: tok[0] });
    }
    for (const [key, ms] of cand) if (ms.length >= 3 && !byNorm.has(key)) gm.set('new:' + pid + key, { parent: null, parentName: ms[0].first, isNew: true, under: pid, members: ms });
    for (const g of gm.values()) groups.push(g);
  }
  return groups.sort((a, b) => b.members.length - a.members.length);
}
function groupSheet(fl) {
  const groups = suggestGroups(fl);
  const s = sheet({ title: 'Riorganizza per prefisso', tall: true, left: { label: 'Chiudi' }, right: false });
  if (!groups.length) { s.body.append(h('p', { class: 'muted' }, 'Non trovo gruppi di categorie con lo stesso prefisso.')); return; }
  const chosen = new Set();
  s.body.append(h('p', { class: 'small muted', style: 'margin-top:0' }, 'Es. «Mt07 Benzina», «Mt07 Gomme» diventano «Mt07 › Benzina», «Mt07 › Gomme». Scegli i gruppi da applicare: i movimenti non vengono toccati e puoi sempre annullare spostando le categorie.'));
  const box = h('div'); s.body.append(box);
  const apply = h('button', { class: 'btn primary block', style: 'margin-top:12px', disabled: true }, 'Applica');
  const sync = () => { apply.disabled = !chosen.size; apply.textContent = chosen.size ? `Applica ${chosen.size} grupp${chosen.size === 1 ? 'o' : 'i'}` : 'Applica'; };
  groups.forEach((g, i) => {
    const where = g.under ? Idx.cats.byId.get(g.under).name : (fl === 'out' ? 'Spese' : 'Entrate');
    box.append(h('label', { class: 'card', style: 'display:block;margin-bottom:10px;padding:12px 14px' },
      h('div', { style: 'display:flex;gap:10px;align-items:center' }, h('input', { type: 'checkbox', style: 'width:22px;min-height:22px', 'aria-label': `Applica gruppo ${g.parentName}`, onchange: (e) => { e.target.checked ? chosen.add(i) : chosen.delete(i); sync(); } }), h('div', { class: 'grow' }, h('b', null, g.parentName), g.isNew ? h('span', { class: 'tag' }, 'nuova') : h('span', { class: 'tag' }, 'esistente'), h('div', { class: 'small muted' }, 'in ' + where))),
      h('div', { class: 'small', style: 'margin:6px 0 0 32px' }, g.members.map((m) => h('div', { class: 'muted' }, `${m.c.name} → ${m.newName}`)))));
  });
  apply.onclick = () => guard(async () => {
    await Store.snapshot('prima di riorganizzare le categorie');
    const upd = []; const skipped = [];
    for (const i of chosen) {
      const g = groups[i]; let pid;
      if (g.isNew) { const sibs = Idx.cats.kids.get(g.under || null) || []; const np = { id: uid(), name: g.parentName, parentId: g.under || null, flow: fl, archived: false, order: sibs.length ? Math.max(...sibs.map((k) => k.order)) + 1 : 0 }; upd.push(np); pid = np.id; } else pid = g.parent.id;
      const taken = new Set((Idx.cats.kids.get(pid) || []).map((k) => fold(k.name)));
      for (const m of g.members) { if (taken.has(fold(m.newName))) { skipped.push(m.c.name); continue; } taken.add(fold(m.newName)); upd.push({ ...m.c, parentId: pid, name: m.newName }); }
    }
    await Store.saveCategories(upd); s.close(); toast(skipped.length ? `Fatto. Saltate ${skipped.length} per nome già presente` : 'Categorie riorganizzate');
  });
  s.body.append(apply);
}

/* ----- Conti ----- */
function viewAccounts() {
  const v = h('div'); const bal = Store.balances();
  v.append(topbar('Conti', h('button', { class: 'btn sm primary', onclick: () => accountEditor(null) }, '+ Nuovo')));
  const mk = (list) => h('div', { class: 'card' }, list.map((a) => h('button', { class: 'row', onclick: () => accountEditor(a) }, h('div', { class: 'grow' }, h('div', { class: 't', style: a.archived ? 'opacity:.6' : '' }, a.name), h('div', { class: 'sub' }, a.kind + ' · ' + a.currency)), h('span', { class: 'amt num' }, Money.fmt(bal.get(a.id) || 0, a.currency)), h('span', { class: 'chev' }, '›'))));
  const act = S.accounts.filter((a) => !a.archived).sort((a, b) => a.order - b.order), arc = S.accounts.filter((a) => a.archived).sort((a, b) => a.order - b.order);
  v.append(mk(act));
  if (arc.length) v.append(h('h2', null, `Archiviati (${arc.length})`), h('p', { class: 'small muted', style: 'margin:0 4px 8px' }, 'Conti chiusi: restano nello storico e nei report ma non nel patrimonio.'), mk(arc));
  return v;
}
function accountEditor(a) {
  const isNew = !a; const d = a ? { ...a } : { id: uid(), name: '', kind: 'conto', currency: 'EUR', openingCents: 0, openingDate: Date.now(), archived: false, order: S.accounts.length, ext: {} };
  let op = Money.toInput(d.openingCents);
  const s = sheet({ title: isNew ? 'Nuovo conto' : 'Conto', tall: true, right: { label: 'Salva', fn: () => save() } });
  const err = h('div', { class: 'danger small', role: 'alert' });
  const bal = (Store.balances().get(d.id) || 0);
  s.body.append(
    h('div', { class: 'field' }, h('label', null, 'Nome'), h('input', { value: d.name, 'aria-label': 'Nome', oninput: (e) => { d.name = e.target.value; } })),
    h('div', { class: 'field' }, h('label', null, 'Tipo'), selectEl([['conto', 'Conto / contanti'], ['carta', 'Carta di credito'], ['investimento', 'Investimento'], ['debito', 'Debito / prestito']], d.kind, (x) => { d.kind = x; }, { 'aria-label': 'Tipo' })),
    h('div', { class: 'field' }, h('label', null, 'Valuta'), selectEl(['EUR', 'USD', 'GBP', 'CHF', 'JPY'].map((c) => [c, c]), d.currency, (x) => { d.currency = x; }, { 'aria-label': 'Valuta', disabled: !isNew && S.transactions.some((t) => t.accountId === d.id || t.toAccountId === d.id) })),
    h('div', { class: 'field' }, h('label', null, 'Saldo iniziale'), h('input', { inputmode: 'decimal', value: op, placeholder: '0,00', 'aria-label': 'Saldo iniziale', oninput: (e) => { op = e.target.value; } })),
    !isNew && h('div', { class: 'kv' }, h('span', { class: 'muted' }, 'Saldo attuale'), h('b', { class: 'num' }, Money.fmt(bal, d.currency))),
    h('label', { class: 'row', style: 'border:0;padding:8px 2px' }, h('input', { type: 'checkbox', style: 'width:22px;min-height:22px', checked: d.archived, onchange: (e) => { d.archived = e.target.checked; } }), h('span', null, 'Archiviato (conto chiuso)')), err);
  if (!isNew) s.body.append(h('button', { class: 'btn danger block', style: 'margin-top:10px', onclick: async () => { if (await confirmBox('Eliminare il conto? Si può solo se non ha movimenti.', 'Elimina', true)) guard(async () => { await Store.deleteAccount(d.id); s.close(); toast('Conto eliminato'); }); } }, 'Elimina conto'));
  async function save() {
    const c = Money.parse(op || '0'); if (!d.name.trim()) { err.textContent = 'Inserisci un nome'; return; } if (c == null) { err.textContent = 'Saldo iniziale non valido'; return; }
    await guard(async () => { await Store.saveAccount({ ...d, name: d.name.trim(), openingCents: c }); s.close(); toast('Conto salvato'); });
  }
}

/* ----- Ricorrenze ----- */
function viewRecurring() {
  const v = h('div'); v.append(topbar('Ricorrenze'));
  const list = S.recurring.slice().sort((a, b) => (Recur.nextDue(a) || Infinity) - (Recur.nextDue(b) || Infinity));
  if (!list.length) v.append(h('div', { class: 'card pad muted' }, 'Nessuna ricorrenza. Quando crei un movimento attiva «Ripeti automaticamente».'));
  v.append(h('div', { class: 'card' }, list.map((r) => {
    const sp = r.splits && r.splits[0]; const nm = r.note || (sp && sp.categoryId ? Idx.cats.byId.get(sp.categoryId)?.name : null) || (r.kind === 'xfer' ? `${accName(r.accountId)} → ${accName(r.toAccountId)}` : 'Ricorrenza');
    const n = Recur.nextDue(r);
    return h('button', { class: 'row', onclick: () => recEditor(r) }, h('div', { class: 'grow' }, h('div', { class: 't' }, nm, !r.active && h('span', { class: 'tag' }, 'in pausa')), h('div', { class: 'sub' }, `${Recur.label(r)} · ${n ? 'prossima ' + Dt.full(n) : (r.active ? 'terminata' : 'sospesa')} · ${accName(r.accountId)}`)), h('span', { class: 'amt num' }, Money.fmt(r.cents, cur(r.accountId))), h('span', { class: 'chev' }, '›'));
  })));
  v.append(h('p', { class: 'muted small', style: 'margin:10px 4px' }, 'Le scadenze vengono registrate da sole all\'apertura dell\'app, anche quelle arretrate se non la apri per giorni.'));
  return v;
}
function recEditor(r) {
  const d = { ...r }; let amt = Money.toInput(r.cents), end = r.end ? Dt.toInput(r.end).slice(0, 10) : '';
  const s = sheet({ title: 'Ricorrenza', tall: true, right: { label: 'Salva', fn: () => save() } });
  const err = h('div', { class: 'danger small', role: 'alert' }); const multi = (r.splits || []).length > 1;
  s.body.append(
    h('div', { class: 'field' }, h('label', null, 'Importo'), h('input', { inputmode: 'decimal', value: amt, disabled: multi, 'aria-label': 'Importo', oninput: (e) => { amt = e.target.value; } })),
    h('div', { class: 'field' }, h('label', null, 'Nota'), h('input', { value: d.note, 'aria-label': 'Nota', oninput: (e) => { d.note = e.target.value; } })),
    h('div', { class: 'field' }, h('label', null, 'Frequenza'), h('div', { style: 'display:flex;gap:8px' }, h('input', { type: 'number', min: 1, value: d.every, style: 'width:80px', 'aria-label': 'Ogni', oninput: (e) => { d.every = Math.max(1, parseInt(e.target.value) || 1); } }), selectEl([['D', 'giorni'], ['W', 'settimane'], ['M', 'mesi'], ['Y', 'anni']], d.freq, (x) => { d.freq = x; }, { 'aria-label': 'Unità' }))),
    h('div', { class: 'field' }, h('label', null, 'Ultima registrata'), h('div', null, d.last ? Dt.full(d.last) : '—')),
    h('div', { class: 'field' }, h('label', null, 'Termina il (facoltativo)'), h('input', { type: 'date', value: end, 'aria-label': 'Data di fine', onchange: (e) => { end = e.target.value; } })),
    h('label', { class: 'row', style: 'border:0;padding:8px 2px' }, h('input', { type: 'checkbox', style: 'width:22px;min-height:22px', checked: d.active, onchange: (e) => { d.active = e.target.checked; } }), h('span', null, 'Attiva')), err,
    h('button', { class: 'btn danger block', style: 'margin-top:10px', onclick: async () => { if (await confirmBox('Eliminare la ricorrenza? I movimenti già registrati restano.', 'Elimina', true)) guard(async () => { await Store.deleteRecurring(r.id); s.close(); toast('Ricorrenza eliminata'); }); } }, 'Elimina ricorrenza'));
  async function save() {
    const c = multi ? r.cents : Money.parse(amt); if (c == null || c <= 0) { err.textContent = 'Importo non valido'; return; }
    d.end = end ? new Date(end + 'T23:59:59').getTime() : 0;
    const nd = { ...d, cents: c };
    if (!multi && nd.splits && nd.splits.length === 1) nd.splits = [{ ...nd.splits[0], cents: c }];
    if (nd.kind === 'xfer' && (!r.toCents || r.toCents === r.cents)) nd.toCents = c;
    await guard(async () => { await Store.saveRecurring(nd); s.close(); toast('Salvata'); });
  }
}

const SUB = { categories: viewCategories, accounts: viewAccounts, recurring: viewRecurring, backup: () => viewBackup(), check: () => viewCheck() };
const TABS = { home: viewHome, tx: viewTx, report: viewReport, more: viewMore };
