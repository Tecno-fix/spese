/* ===== UI: componenti condivisi ===== */
const { S, Idx } = Store;
const $ = (sel, el = document) => el.querySelector(sel);
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const catPathStr = (id) => (id ? Idx.cats.path(id).join(' › ') : 'Senza categoria');
const accName = (id) => (Idx.acc.get(id) || { name: '?' }).name;
const cur = (accId) => (Idx.acc.get(accId) || { currency: 'EUR' }).currency;
const ICONS = {
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/></svg>',
  chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  more: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/></svg>',
};

/* ---- toast ---- */
let toastT;
function toast(msg, ms = 2600) {
  document.querySelectorAll('.toast').forEach((e) => e.remove());
  const t = h('div', { class: 'toast', role: 'status' }, msg); document.body.append(t);
  clearTimeout(toastT); toastT = setTimeout(() => t.remove(), ms);
}
const errMsg = (e) => (e && e.message) || String(e);
async function guard(fn) { try { return await fn(); } catch (e) { console.error(e); toast('⚠️ ' + errMsg(e), 5000); return undefined; } }

/* ---- sheet (finestra dal basso) ---- */
function sheet({ title, left, right, tall = false, onClose }) {
  const body = h('div', { class: 'sheet-b' });
  const bg = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === bg) close(); } });
  const hd = h('div', { class: 'sheet-h' });
  const sh = h('div', { class: 'sheet' + (tall ? ' tall' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title || '' }, hd, body);
  const close = () => { bg.remove(); if (!document.querySelector('.sheet-bg')) document.body.style.overflow = ''; onClose && onClose(); };
  const mk = (cfg, def) => { if (cfg === false) return h('span', { style: 'min-width:64px' }); const c = cfg || def; return h('button', { onclick: () => (c.fn ? c.fn(close) : close()), class: c.danger ? 'danger' : '' }, c.label); };
  hd.append(mk(left, { label: 'Annulla' }), h('h3', null, title || ''), mk(right === undefined ? false : right, { label: '' }));
  bg.append(sh); document.body.append(bg); document.body.style.overflow = 'hidden';
  return { body, close, el: sh, header: hd };
}
function confirmBox(msg, okLabel = 'Conferma', danger = false) {
  return new Promise((res) => {
    const s = sheet({ title: '', left: { label: 'Annulla', fn: (c) => { c(); res(false); } }, right: false, onClose: () => res(false) });
    s.body.append(h('p', { style: 'margin:4px 0 16px;font-size:17px' }, msg),
      h('button', { class: 'btn block ' + (danger ? 'danger' : 'primary'), onclick: () => { s.close(); res(true); } }, okLabel));
  });
}
function promptBox({ title, label, value = '', ok = 'Salva', placeholder = '' }) {
  return new Promise((res) => {
    let done = false;
    const inp = h('input', { value, placeholder, autocapitalize: 'sentences', 'aria-label': label || title });
    const fin = (v, close) => { done = true; close && close(); res(v); };
    const s = sheet({ title, left: { label: 'Annulla', fn: (c) => fin(null, c) }, right: { label: ok, fn: (c) => { const v = inp.value.trim(); if (v) fin(v, c); } }, onClose: () => { if (!done) res(null); } });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const v = inp.value.trim(); if (v) fin(v, s.close); } });
    s.body.append(h('div', { class: 'field' }, label && h('label', null, label), inp));
    setTimeout(() => inp.focus(), 60);
  });
}
function actionSheet(title, actions) {
  const s = sheet({ title, left: false, right: { label: 'Chiudi' } });
  const c = h('div', { class: 'card' });
  for (const a of actions) if (a) c.append(h('button', { class: 'row' + (a.danger ? ' danger' : ''), onclick: () => { s.close(); a.fn(); } }, h('span', { class: 'grow' }, a.label)));
  s.body.append(c);
}
function selectEl(opts, value, onchange, attrs = {}) {
  const el = h('select', { ...attrs, onchange: (e) => onchange && onchange(e.target.value) });
  for (const [v, l] of opts) { const o = h('option', { value: v }, l); if (v === value) o.selected = true; el.append(o); }
  return el;
}

/* ---- selettore categoria ad albero (profondità illimitata) ---- */
function pickCategory({ flow = 'out', current = null, title = 'Categoria', onPick, none = true, exclude = null, allowCreate = true, allowRoot = false }) {
  let node = current && Idx.cats.byId.get(current) ? (Idx.cats.byId.get(current).parentId || null) : null;
  let q = '';
  const s = sheet({ title, tall: true, right: { label: 'Chiudi' }, left: false });
  const list = h('div');
  const search = h('input', { type: 'search', placeholder: 'Cerca categoria…', 'aria-label': 'Cerca categoria', oninput: (e) => { q = e.target.value; draw(); } });
  s.body.append(h('div', { class: 'field' }, search), list);
  const ok = (c) => c.flow === flow && !c.archived && !(exclude && exclude.has(c.id));
  const pick = (id) => { s.close(); onPick(id); };
  function draw() {
    list.innerHTML = '';
    const card = h('div', { class: 'card' });
    if (q.trim()) {
      const toks = fold(q).split(/\s+/).filter(Boolean);
      const res = S.categories.filter((c) => ok(c) && toks.every((t) => fold(Idx.cats.path(c.id).join(' ')).includes(t))).slice(0, 80);
      for (const c of res) {
        const p = Idx.cats.path(c.id);
        card.append(h('button', { class: 'row', onclick: () => pick(c.id) }, h('div', { class: 'grow' }, h('div', { class: 't' }, c.name), p.length > 1 && h('div', { class: 'sub' }, p.slice(0, -1).join(' › ')))));
      }
      if (!res.length) card.append(h('div', { class: 'row muted' }, 'Nessuna categoria trovata'));
      list.append(card); return;
    }
    // briciole
    const crumbs = h('div', { class: 'chips' }, h('button', { class: 'chip' + (node == null ? ' on' : ''), onclick: () => { node = null; draw(); } }, flow === 'out' ? 'Spese' : 'Entrate'));
    if (node) { const chain = Idx.cats.ancestors(node).reverse().concat(node); for (const id of chain) crumbs.append(h('button', { class: 'chip' + (id === node ? ' on' : ''), onclick: () => { node = id; draw(); } }, Idx.cats.byId.get(id).name)); }
    list.append(crumbs);
    if (none && node == null) card.append(h('button', { class: 'row', onclick: () => pick(null) }, h('span', { class: 'grow muted' }, 'Senza categoria')));
    if (node) card.append(h('button', { class: 'row', onclick: () => pick(node) }, h('span', { class: 'grow' }, `Usa «${Idx.cats.byId.get(node).name}»`), h('span', { class: 'tag' }, 'questa')));
    if (allowRoot && node == null) card.append(h('button', { class: 'row', onclick: () => pick('__root__') }, h('span', { class: 'grow' }, 'Livello principale')));
    const kids = (Idx.cats.kids.get(node) || []).filter(ok);
    for (const c of kids) {
      const has = (Idx.cats.kids.get(c.id) || []).some(ok);
      card.append(h('div', { class: 'tree-row' },
        h('button', { class: 'nm', style: 'padding-left:14px', onclick: () => (c.id === current ? pick(c.id) : pick(c.id)) }, h('span', { class: 't' }, c.name)),
        has && h('button', { class: 'chev', style: 'width:54px;height:46px', 'aria-label': 'Apri sottocategorie di ' + c.name, onclick: () => { node = c.id; draw(); } }, '›')));
    }
    if (!kids.length && !node) card.append(h('div', { class: 'row muted' }, 'Nessuna categoria'));
    list.append(card);
    if (allowCreate) list.append(h('button', { class: 'btn block', style: 'margin-top:12px', onclick: async () => {
      const name = await promptBox({ title: node ? `Nuova in «${Idx.cats.byId.get(node).name}»` : 'Nuova categoria', label: 'Nome', ok: 'Crea' });
      if (!name) return;
      await guard(async () => { const c = await createCategory(name, node, flow); pick(c.id); });
    } }, '+ Nuova categoria qui'));
  }
  draw();
}
async function createCategory(name, parentId, flow) {
  const sibs = Idx.cats.kids.get(parentId || null) || [];
  if (sibs.some((k) => fold(k.name) === fold(name))) throw new Error(`Esiste già «${name}» in questa posizione`);
  const c = { id: uid(), name: name.trim(), parentId: parentId || null, flow, archived: false, order: sibs.length ? Math.max(...sibs.map((k) => k.order)) + 1 : 0 };
  await Store.saveCategory(c); return c;
}

/* ---- riga movimento ---- */
function txView(t) {
  const acc = Idx.acc.get(t.accountId) || { name: '?', currency: 'EUR' };
  const to = t.toAccountId ? Idx.acc.get(t.toAccountId) : null;
  const sp = t.splits || [];
  let title, sub;
  const catLine = () => {
    if (sp.length > 1) return { title: `Diviso in ${sp.length}`, anc: sp.map((s) => (s.categoryId ? Idx.cats.byId.get(s.categoryId)?.name : 'Senza categoria')).join(', ') };
    if (sp.length === 1 && sp[0].categoryId) { const p = Idx.cats.path(sp[0].categoryId); return { title: p[p.length - 1], anc: p.slice(0, -1).join(' › ') }; }
    return { title: t.kind === 'adj' ? 'Rettifica saldo' : 'Senza categoria', anc: '' };
  };
  let amt, cls = '';
  if (t.kind === 'xfer') {
    const c = sp.length ? catLine() : null;
    title = c ? c.title : 'Trasferimento'; sub = [c && c.anc, `${acc.name} → ${to ? to.name : '?'}`].filter(Boolean).join(' · ');
    amt = Money.fmt(t.cents, acc.currency); cls = 'muted';
    if (to && (to.currency !== acc.currency || t.toCents !== t.cents)) amt += ` → ${Money.fmt(t.toCents, to.currency)}`;
  } else {
    const c = catLine(); title = c.title; sub = [c.anc, acc.name].filter(Boolean).join(' · ');
    if (t.kind === 'out') amt = Money.fmt(-t.cents, acc.currency);
    else if (t.kind === 'in') { amt = Money.fmt(t.cents, acc.currency, { plus: true }); cls = 'pos'; }
    else amt = Money.fmt(t.cents, acc.currency, { plus: true });
  }
  return { title, sub, amt, cls };
}
function txRow(t, onclick) {
  const v = txView(t);
  return h('button', { class: 'row', onclick: () => onclick(t) },
    h('div', { class: 'grow' },
      h('div', { class: 't' }, v.title, t.note && h('span', { class: 'muted' }, ' · ' + t.note.split('\n')[0]), t.pending && h('span', { class: 'tag' }, 'da rivedere'), t.auto && h('span', { class: 'tag', title: 'Generata da una ricorrenza' }, '↻'), (t.atts || []).length > 0 && ' 📎'),
      h('div', { class: 'sub' }, v.sub)),
    h('div', { class: 'amt ' + v.cls }, v.amt));
}

/* ---- editor movimento ---- */
function openTxEditor(tx, defaults = {}) {
  const isNew = !tx;
  const base = tx || { kind: 'out', date: Date.now(), accountId: defaults.accountId || lastAccount(), cents: 0, toAccountId: null, toCents: 0, splits: [], note: '', atts: [], pending: false, ...defaults };
  const acc0 = Idx.acc.get(base.accountId);
  const d = {
    kind: base.kind === 'adj' ? 'adj' : base.kind, accountId: base.accountId, toAccountId: base.toAccountId || null,
    amount: base.cents ? Money.toInput(base.kind === 'out' || base.kind === 'in' ? base.cents : base.cents) : (defaults.amountStr || ''),
    toAmount: base.toCents ? Money.toInput(base.toCents) : '', diff: !!(base.kind === 'xfer' && base.toCents && base.toCents !== base.cents),
    splits: (base.splits || []).map((s) => ({ categoryId: s.categoryId, amount: Money.toInput(s.cents) })),
    multi: (base.splits || []).length > 1, date: base.date, note: base.note || '', pending: !!base.pending,
    atts: (base.atts || []).map((id) => ({ id, existing: true })), removed: [],
    repeat: { on: false, freq: 'M', every: 1, end: '' },
  };
  if (!d.splits.length) d.splits = [{ categoryId: null, amount: '' }];
  const active = S.accounts.filter((a) => !a.archived);
  const accOpts = (sel) => (active.concat(S.accounts.filter((a) => a.archived && a.id === sel))).map((a) => [a.id, a.name + (a.archived ? ' (archiviato)' : '')]);

  const s = sheet({ title: isNew ? 'Nuovo movimento' : 'Movimento', tall: true,
    left: { label: 'Annulla' }, right: { label: 'Salva', fn: () => save() } });
  const root = h('div'); s.body.append(root);
  const err = h('div', { class: 'danger small', style: 'margin:4px 2px 10px;min-height:0', role: 'alert' });

  function flowOf() { return d.kind === 'in' ? 'in' : 'out'; }
  function totalCents() { return Money.parse(d.amount); }
  function draw() {
    root.innerHTML = '';
    if (d.kind === 'adj') root.append(h('div', { class: 'banner' }, 'Rettifica di saldo (importata da Money Pro). Puoi cambiarne importo e data.'));
    else root.append(h('div', { class: 'seg', style: 'margin-bottom:14px' },
      [['out', 'Spesa'], ['in', 'Entrata'], ['xfer', 'Trasferimento']].map(([k, l]) => h('button', { class: d.kind === k ? 'on' : '', onclick: () => { d.kind = k; if (k !== 'xfer') d.splits.forEach((x) => { x.categoryId = null; }); draw(); } }, l))));
    const amt = h('input', { class: 'bigamt', inputmode: 'decimal', placeholder: '0,00', value: d.amount, 'aria-label': 'Importo', oninput: (e) => { d.amount = e.target.value; hint(); } });
    const hintEl = h('div', { class: 'small muted', style: 'text-align:center;min-height:20px;margin-bottom:12px' });
    function hint() { const c = totalCents(); hintEl.textContent = d.amount.trim() === '' ? '' : (c == null ? 'Importo non valido' : Money.fmt(c, cur(d.accountId))); hintEl.className = 'small ' + (d.amount.trim() && c == null ? 'danger' : 'muted'); if (d.multi) drawRemain(); }
    root.append(h('div', { class: 'field' }, amt), hintEl);
    root.append(h('div', { class: 'field' }, h('label', null, d.kind === 'xfer' ? 'Da conto' : 'Conto'), selectEl(accOpts(d.accountId), d.accountId, (v) => { d.accountId = v; draw(); }, { 'aria-label': 'Conto' })));
    if (d.kind === 'xfer') {
      root.append(h('div', { class: 'field' }, h('label', null, 'A conto'), selectEl([['', 'Scegli…'], ...accOpts(d.toAccountId).filter(([id]) => id !== d.accountId)], d.toAccountId || '', (v) => { d.toAccountId = v || null; draw(); }, { 'aria-label': 'Conto di destinazione' })));
      const toAcc = d.toAccountId && Idx.acc.get(d.toAccountId);
      const needDiff = toAcc && toAcc.currency !== cur(d.accountId);
      if (needDiff) d.diff = true;
      if (!needDiff) root.append(h('label', { class: 'row', style: 'padding:6px 2px;border:0;min-height:40px' }, h('input', { type: 'checkbox', style: 'width:22px;min-height:22px', checked: d.diff, onchange: (e) => { d.diff = e.target.checked; draw(); } }), h('span', null, 'Importo ricevuto diverso (commissioni)')));
      if (d.diff) root.append(h('div', { class: 'field' }, h('label', null, 'Importo ricevuto' + (toAcc ? ` (${toAcc.currency})` : '')), h('input', { inputmode: 'decimal', value: d.toAmount, placeholder: '0,00', 'aria-label': 'Importo ricevuto', oninput: (e) => { d.toAmount = e.target.value; } })));
    }
    if (d.kind === 'out' || d.kind === 'in' || (d.kind === 'xfer' && d.splits.some((x) => x.categoryId))) drawCategories();
    else if (d.kind === 'xfer') root.append(h('button', { class: 'btn sm', style: 'margin-bottom:12px', onclick: () => pickCategory({ flow: 'out', onPick: (id) => { d.splits = [{ categoryId: id, amount: '' }]; draw(); } }) }, '+ Assegna una categoria (es. investimento)'));
    root.append(h('div', { class: 'field' }, h('label', null, 'Data e ora'), h('input', { type: 'datetime-local', value: Dt.toInput(d.date), 'aria-label': 'Data e ora', onchange: (e) => { const t = Dt.fromInput(e.target.value); if (t) d.date = t; } })));
    root.append(h('div', { class: 'field' }, h('label', null, 'Nota'), h('textarea', { 'aria-label': 'Nota', oninput: (e) => { d.note = e.target.value; } }, d.note)));
    drawPhotos();
    if (isNew && d.kind !== 'adj') drawRepeat();
    if (!isNew && base.pending) root.append(h('label', { class: 'row', style: 'border:0;padding:6px 2px' }, h('input', { type: 'checkbox', style: 'width:22px;min-height:22px', checked: d.pending, onchange: (e) => { d.pending = e.target.checked; } }), h('span', null, 'Da rivedere')));
    root.append(err);
    if (!isNew) root.append(h('div', { style: 'display:flex;gap:10px;margin-top:6px' },
      h('button', { class: 'btn', style: 'flex:1', onclick: () => { s.close(); openTxEditor(null, { ...base, id: undefined, date: Date.now(), atts: [], planId: null, auto: false, pending: false, accountId: base.accountId, cents: base.cents, toCents: base.toCents }); } }, 'Duplica'),
      h('button', { class: 'btn danger', style: 'flex:1', onclick: async () => { if (await confirmBox('Eliminare questo movimento?', 'Elimina', true)) { await guard(() => Store.deleteTx(base.id)); s.close(); toast('Movimento eliminato'); } } }, 'Elimina')));
    hint();
  }
  function drawCategories() {
    const fl = flowOf();
    const box = h('div', { class: 'field' });
    box.append(h('label', null, d.multi ? 'Categorie (diviso)' : 'Categoria'));
    if (!d.multi) {
      const sp = d.splits[0];
      box.append(h('button', { class: 'pick', onclick: () => pickCategory({ flow: fl, current: sp.categoryId, onPick: (id) => { sp.categoryId = id; draw(); } }) }, h('span', { class: 'v' }, catPathStr(sp.categoryId)), h('span', { class: 'chev' }, '›')));
      if (d.kind !== 'xfer') box.append(h('button', { class: 'btn sm', style: 'margin-top:8px', onclick: () => { d.multi = true; const t = totalCents(); d.splits[0].amount = t ? Money.toInput(t) : ''; d.splits.push({ categoryId: null, amount: '' }); draw(); } }, 'Dividi in più categorie'));
      else box.append(h('button', { class: 'btn sm', style: 'margin-top:8px', onclick: () => { d.splits = [{ categoryId: null, amount: '' }]; draw(); } }, 'Rimuovi categoria'));
    } else {
      d.splits.forEach((sp, i) => box.append(h('div', { style: 'display:flex;gap:8px;margin-bottom:8px' },
        h('button', { class: 'pick', style: 'flex:1;min-width:0', onclick: () => pickCategory({ flow: fl, current: sp.categoryId, onPick: (id) => { sp.categoryId = id; draw(); } }) }, h('span', { class: 'v' }, catPathStr(sp.categoryId))),
        h('input', { style: 'width:96px', inputmode: 'decimal', placeholder: '0,00', value: sp.amount, 'aria-label': 'Importo riga ' + (i + 1), oninput: (e) => { sp.amount = e.target.value; drawRemain(); } }),
        d.splits.length > 2 && h('button', { 'aria-label': 'Rimuovi riga', class: 'chev', style: 'width:32px', onclick: () => { d.splits.splice(i, 1); draw(); } }, '✕'))));
      box.append(h('div', { id: 'remain', class: 'small', style: 'margin:2px 2px 8px' }),
        h('div', { style: 'display:flex;gap:8px' },
          h('button', { class: 'btn sm', onclick: () => { d.splits.push({ categoryId: null, amount: '' }); draw(); } }, '+ Riga'),
          h('button', { class: 'btn sm', onclick: () => { d.multi = false; d.splits = [{ categoryId: d.splits[0].categoryId, amount: '' }]; draw(); } }, 'Una sola categoria')));
    }
    root.append(box);
    if (d.multi) setTimeout(drawRemain, 0);
  }
  function drawRemain() {
    const el = $('#remain', root); if (!el) return;
    const t = totalCents(); const used = d.splits.reduce((a, x) => a + (Money.parse(x.amount) || 0), 0);
    if (t == null) { el.textContent = ''; return; }
    const rest = t - used; el.className = 'small ' + (rest === 0 ? 'pos' : 'danger');
    el.textContent = rest === 0 ? 'Le righe sommano al totale ✓' : rest > 0 ? `Restano ${Money.fmt(rest, cur(d.accountId))} da assegnare` : `Le righe superano il totale di ${Money.fmt(-rest, cur(d.accountId))}`;
  }
  function drawPhotos() {
    const box = h('div', { class: 'field' }, h('label', null, 'Foto / scontrino'));
    const th = h('div', { class: 'thumbs' }); box.append(th);
    d.atts.forEach((a, i) => {
      if (!a.url) { if (a.existing) Store.getAtt(a.id).then((r) => { if (r) { a.url = URL.createObjectURL(r.blob); draw2(); } }); }
      const im = a.url ? h('img', { src: a.url, alt: 'Allegato ' + (i + 1) }) : h('div', { class: 'muted small' }, '…');
      th.append(h('div', { style: 'position:relative' }, im, h('button', { 'aria-label': 'Rimuovi foto', style: 'position:absolute;top:-6px;right:-6px;background:var(--surface);border:1px solid var(--line);border-radius:12px;width:24px;height:24px', onclick: () => { const [r] = d.atts.splice(i, 1); if (r.existing) d.removed.push(r.id); draw(); } }, '✕')));
    });
    const fi = h('input', { type: 'file', accept: 'image/*', style: 'display:none', onchange: (e) => { const f = e.target.files[0]; if (!f) return; d.atts.push({ id: uid() + '/' + (f.name || 'foto.jpg'), name: f.name || 'foto.jpg', type: f.type || 'image/jpeg', blob: f, url: URL.createObjectURL(f) }); draw(); } });
    box.append(fi, h('button', { class: 'btn sm', style: 'margin-top:8px', onclick: () => fi.click() }, '+ Aggiungi foto'));
    root.append(box);
    function draw2() { const y = s.body.scrollTop; draw(); s.body.scrollTop = y; }
  }
  function drawRepeat() {
    const r = d.repeat;
    const box = h('div', { class: 'field' });
    box.append(h('label', { class: 'row', style: 'border:0;padding:6px 2px;min-height:40px' }, h('input', { type: 'checkbox', style: 'width:22px;min-height:22px', checked: r.on, onchange: (e) => { r.on = e.target.checked; draw(); } }), h('span', null, 'Ripeti automaticamente')));
    if (r.on) box.append(h('div', { style: 'display:flex;gap:8px' }, selectEl([['D', 'ogni giorno'], ['W', 'ogni settimana'], ['M', 'ogni mese'], ['Y', 'ogni anno']], r.freq, (v) => { r.freq = v; }, { 'aria-label': 'Frequenza' }), h('input', { type: 'date', value: r.end, 'aria-label': 'Fino al (facoltativo)', onchange: (e) => { r.end = e.target.value; } })), h('div', { class: 'small muted', style: 'margin:4px 2px' }, 'Facoltativo: data di fine'));
    root.append(box);
  }
  async function save() {
    err.textContent = '';
    const fail = (m) => { err.textContent = m; s.body.scrollTo({ top: s.body.scrollHeight, behavior: 'smooth' }); };
    let cents = totalCents();
    if (cents == null || cents === 0) return fail('Inserisci un importo valido');
    if (d.kind !== 'adj' && cents < 0 && d.kind === 'xfer') return fail('L\'importo di un trasferimento deve essere positivo');
    if (!Idx.acc.get(d.accountId)) return fail('Scegli un conto');
    const t = { ...(tx || {}), id: tx ? tx.id : uid(), kind: d.kind, date: d.date, accountId: d.accountId, cents, toAccountId: null, toCents: 0, splits: [], note: d.note.trim(), pending: d.pending, planId: tx ? tx.planId : null, auto: tx ? tx.auto : false, ext: tx ? tx.ext : { src: 'app' } };
    if (d.kind === 'xfer') {
      if (!d.toAccountId) return fail('Scegli il conto di destinazione');
      if (d.toAccountId === d.accountId) return fail('I due conti devono essere diversi');
      t.toAccountId = d.toAccountId;
      if (d.diff) { const tc = Money.parse(d.toAmount); if (tc == null || tc <= 0) return fail('Inserisci l\'importo ricevuto'); t.toCents = tc; } else t.toCents = cents;
      const sp = d.splits[0]; if (sp && sp.categoryId) t.splits = [{ categoryId: sp.categoryId, cents }];
    } else if (d.kind === 'out' || d.kind === 'in') {
      if (d.multi) {
        const parts = d.splits.map((x) => ({ categoryId: x.categoryId, cents: Money.parse(x.amount) }));
        if (parts.some((x) => x.cents == null || x.cents === 0)) return fail('Ogni riga deve avere un importo');
        if (parts.reduce((a, x) => a + x.cents, 0) !== cents) return fail('Le righe devono sommare esattamente al totale');
        t.splits = parts;
      } else if (d.splits[0].categoryId) t.splits = [{ categoryId: d.splits[0].categoryId, cents }];
    } else t.splits = [];
    // foto
    const atts = [];
    for (const a of d.atts) { if (!a.existing) await Store.putAtt({ id: a.id, name: a.name, type: a.type, blob: a.blob }); atts.push(a.id); }
    for (const id of d.removed) await Store.delAtt(id);
    t.atts = atts;
    let newRec;
    if (isNew && d.repeat.on) {
      let end = 0; if (d.repeat.end) { const e = new Date(d.repeat.end + 'T23:59:59').getTime(); if (Number.isFinite(e)) end = e; }
      newRec = { id: uid(), kind: t.kind, accountId: t.accountId, toAccountId: t.toAccountId, cents: t.cents, toCents: t.toCents, splits: t.splits.map((x) => ({ ...x })), note: t.note, start: t.date, freq: d.repeat.freq, every: 1, end, last: t.date, active: true };
      t.planId = newRec.id;
    }
    await guard(async () => { await Store.saveTx(t, { newRec }); if (isNew) Store.setMeta('lastAccount', t.accountId); s.close(); toast(isNew ? 'Movimento salvato' : 'Modifiche salvate'); });
  }
  draw();
  if (isNew) setTimeout(() => { const el = $('.bigamt', root); el && el.focus(); }, 80);
  return s;
}
function lastAccount() {
  const id = S.meta.lastAccount; if (id && Idx.acc.get(id) && !Idx.acc.get(id).archived) return id;
  const a = S.accounts.filter((x) => !x.archived).sort((x, y) => x.order - y.order)[0]; return a ? a.id : null;
}
