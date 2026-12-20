/* ===== UI: importazione estratti conto (PDF) ===== */
let pdfP;
function loadPdfJs() {
  return pdfP || (pdfP = new Promise((res, rej) => {
    if (window.pdfjsLib) { res(window.pdfjsLib); return; }
    const s = document.createElement('script');
    s.src = new URL('pdf.min.js', document.baseURI).href;
    s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.js', document.baseURI).href; res(window.pdfjsLib); };
    s.onerror = () => { pdfP = null; rej(new Error('Lettore PDF non disponibile: collegati a internet una volta e riprova')); };
    document.head.append(s);
  }));
}

function openStatementImport() {
  const s = sheet({ title: 'Estratti conto', tall: true, left: { label: 'Chiudi' }, right: false });
  const view = (...kids) => { const y = s.body.scrollTop; s.body.replaceChildren(...kids.flat(Infinity).filter((x) => x != null && x !== false)); return y; };
  const data = () => ({ accounts: S.accounts, categories: S.categories, transactions: S.transactions });
  const signed = (c) => (c > 0 ? '+' : '') + Money.fmt(c, 'EUR');

  function stepPick(errors = []) {
    const inp = h('input', { type: 'file', multiple: true, accept: 'application/pdf,.pdf', style: 'display:none', onchange: (e) => { const fl = [...e.target.files]; e.target.value = ''; if (fl.length) readFiles(fl); } });
    view(
      h('div', { class: 'card pad' },
        h('p', { style: 'margin:0 0 8px' }, 'Scegli i PDF degli estratti conto: puoi sceglierne più di uno insieme (per esempio tutti i mesi di N26).'),
        h('p', { class: 'small muted', style: 'margin:0 0 12px' }, 'Li leggo direttamente sul telefono: nessun file esce dal dispositivo. Per ora riconosco gli estratti N26 (mensili) e Bper (elenco movimenti).'),
        inp, h('button', { class: 'btn primary block', onclick: () => inp.click() }, 'Scegli i PDF…')),
      errors.length ? h('div', { class: 'banner', style: 'display:block;margin-top:12px' }, errors.map((x) => h('div', { class: 'small' }, '• ' + x))) : null);
  }

  async function readFiles(files) {
    const note = h('div', { class: 'card pad' }, 'Lettura dei file…');
    view(note);
    const parsed = [], errors = [];
    let pdfjs;
    try { pdfjs = await loadPdfJs(); } catch (e) { stepPick([errMsg(e)]); return; }
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      note.textContent = `Lettura ${i + 1} di ${files.length}: ${f.name}`;
      try {
        if (f.size > 40 * 1048576) throw new Error('file troppo grande');
        const lines = await Statements.pdfToLines(await f.arrayBuffer(), pdfjs);
        parsed.push(Statements.parseLines(lines, f.name));
      } catch (e) {
        console.error(e);
        const m = e && e.name === 'InvalidPDFException' ? 'non è un PDF valido' : e && e.name === 'PasswordException' ? 'il PDF è protetto da password' : errMsg(e);
        errors.push(`${f.name}: ${m}`);
      }
    }
    if (!parsed.length) { stepPick(errors); return; }
    let set;
    try { set = Statements.combine(parsed); } catch (e) { console.error(e); stepPick([errMsg(e)]); return; }
    stepReview(parsed, set, errors);
  }

  function stepReview(parsedIn, set, errors) {
    const parsed = [...parsedIn].sort((a, b) => (a.bank < b.bank ? -1 : a.bank > b.bank ? 1 : a.from < b.from ? -1 : 1));
    const map = Statements.suggestMapping(set, data());
    const cfg = { map, start: Statements.suggestStart(set, data(), map), newName: {}, round: Statements.suggestRound(set), keepLeftover: new Set(), adjustOff: new Set() };
    const secs = Object.values(set.sections).sort((a, b) => (a.bank < b.bank ? -1 : a.bank > b.bank ? 1 : a.sec === 'conto' ? -1 : b.sec === 'conto' ? 1 : a.sec < b.sec ? -1 : 1));
    const accOptions = () => [...S.accounts].sort((a, b) => (a.archived - b.archived) || (a.order - b.order)).map((a) => [a.id, `${a.name}${a.archived ? ' (archiviato)' : ''} · ${Money.fmt(Store.balances().get(a.id) || 0, a.currency)}`]);
    const recalcStart = (key) => { // cambiato il collegamento: proponi di nuovo la data di inizio
      cfg.start = { ...cfg.start, [key]: Statements.suggestStart(set, data(), cfg.map)[key] };
    };

    function draw() {
      const P = Statements.plan(set, data(), { ...cfg }, uid);
      const keepSet = cfg.keepLeftover;
      // saldi dopo l'importazione, tenendo conto di quali "previsti" restano
      const after = { accounts: [...S.accounts, ...P.newAccounts], transactions: [...S.transactions.filter((t) => !P.remove.includes(t.id) && (!P.leftover.includes(t) || keepSet.has(t.id))), ...P.add.map((x) => x.tx)] };
      const calc = (aft) => P.balances.map((b) => { const app = Statements.balanceAt(aft, b.accountId, b.to); return { ...b, app, diff: b.bank - app }; });
      let bal = calc(after);
      // giro mancante: differenze uguali e opposte tra due conti -> si registra il giro invece di due rettifiche
      const fixSug = Statements.suggestFix(bal);
      let fixTx = null;
      if (fixSug && !cfg.fixOff) {
        const startIso = [fixSug.fromKey, fixSug.toKey].map((k) => cfg.start[k]).sort()[0];
        fixTx = Statements.fixTx(fixSug, Statements.msToIso(Statements.isoToMs(startIso) - 864e5), uid);
        after.transactions = [...after.transactions, fixTx]; bal = calc(after);
      }
      const adj = bal.filter((b) => b.diff !== 0 && !b.isNew && !cfg.adjustOff.has(b.key));
      const nImport = P.add.length + adj.length + (fixTx ? 1 : 0);
      const upd = () => setTimeout(draw, 0);

      const warn = [...errors, ...set.warnings];
      const build = () => [
        h('h2', { style: 'margin-top:0' }, 'Estratti letti'),
        h('div', { class: 'card' }, parsed.map((p) => {
          const bad = Object.values(p.sections).some((x) => !x.ok);
          const n = Object.values(p.sections).reduce((a, x) => a + x.entries.length, 0);
          return h('div', { class: 'row' }, h('div', { class: 'grow' }, h('div', { class: 't' }, (p.bank === 'n26' ? 'N26' : 'Bper') + ' · ' + Statements.fmtIso(p.from) + ' – ' + Statements.fmtIso(p.to) + (p.preliminary ? ' (preliminare)' : '')), h('div', { class: 'sub' }, `${n} movimenti · ${bad ? '⚠️ non quadra con i saldi' : '✓ quadra con i saldi dell\'estratto'}`)));
        })),
        warn.length ? h('div', { class: 'banner', style: 'display:block;margin-top:12px' }, warn.map((x) => h('div', { class: 'small' }, '• ' + x))) : null,

        h('h2', null, 'A quale conto va ogni parte'),
        h('div', { class: 'card pad' }, secs.map((S2) => {
          const sel = h('select', { 'aria-label': S2.label, onchange: (e) => { const v = e.target.value; cfg.map = { ...cfg.map, [S2.key]: v === '' ? null : v }; recalcStart(S2.key); upd(); } },
            h('option', { value: '' }, 'Non importare'), h('option', { value: 'new', selected: cfg.map[S2.key] === 'new' }, '＋ Crea un nuovo conto'),
            accOptions().map(([id, l]) => h('option', { value: id, selected: cfg.map[S2.key] === id }, l)));
          const date = h('input', { type: 'date', value: cfg.start[S2.key] || '', min: S2.from, max: S2.to, 'aria-label': 'Importa dal', onchange: (e) => { if (e.target.value) { cfg.start = { ...cfg.start, [S2.key]: e.target.value }; upd(); } } });
          return h('div', { style: 'padding:8px 0;border-bottom:1px solid var(--line)' },
            h('div', { class: 't', style: 'font-weight:600' }, S2.label),
            h('div', { class: 'small muted', style: 'margin:2px 0 6px' }, `${S2.entries.length} movimenti dal ${Statements.fmtIso(S2.from)} al ${Statements.fmtIso(S2.to)} · saldo banca ${S2.closing == null ? 'n/d' : Money.fmt(S2.closing, 'EUR')}`),
            h('div', { class: 'field', style: 'margin:0 0 6px' }, sel),
            cfg.map[S2.key] ? h('div', { style: 'display:flex;align-items:center;gap:8px' }, h('span', { class: 'small' }, 'Importa dal'), date) : null,
            cfg.map[S2.key] && (S2.bank === 'bper' || S2.sec === 'conto') ? h('label', { class: 'small', style: 'display:flex;gap:8px;align-items:center;margin-top:8px' },
              h('input', { type: 'checkbox', style: 'width:22px;min-height:22px', checked: !!cfg.round[S2.key], onchange: (e) => { cfg.round = { ...cfg.round, [S2.key]: e.target.checked }; upd(); } }),
              h('span', null, 'Arrotonda le spese all\'euro per eccesso (6,99 → 7 · 3,11 → 4)')) : null);
        })),
        h('p', { class: 'small muted', style: 'margin:6px 2px 0' }, 'La data di inizio proposta è il giorno dopo l\'ultimo movimento che hai registrato a mano su quel conto: quello che c\'è già non viene toccato né duplicato.'),

        h('h2', null, 'Cosa succede'),
        h('div', { class: 'card pad' },
          h('div', { class: 'kv' }, h('span', null, 'Movimenti nuovi'), h('b', { class: 'num' }, P.add.length)),
          h('div', { class: 'kv' }, h('span', null, '  di cui giri tra i tuoi conti'), h('b', { class: 'num' }, P.counts.xfers)),
          h('div', { class: 'kv' }, h('span', null, 'Già presenti (non duplicati)'), h('b', { class: 'num' }, P.present.length)),
          h('div', { class: 'kv' }, h('span', null, 'Prima della data scelta (ignorati)'), h('b', { class: 'num' }, P.skipped.length)),
          h('div', { class: 'kv' }, h('span', null, 'Previsti dell\'app sostituiti dal movimento reale'), h('b', { class: 'num' }, P.counts.replaced)),
          P.rounding ? h('div', { class: 'kv' }, h('span', null, 'Arrotondamento delle spese all\'euro'), h('b', { class: 'num' }, signed(-P.rounding))) : null,
          P.roundups.n ? h('div', { class: 'kv' }, h('span', null, `Arrotondamenti N26 (${P.roundups.n} da pochi cent) non importati`), h('b', { class: 'num' }, signed(P.roundups.sum))) : null,
          P.newAccounts.length ? h('div', { class: 'kv' }, h('span', null, 'Conti nuovi'), h('b', null, P.newAccounts.map((a) => a.name).join(', '))) : null,
          h('p', { class: 'small muted', style: 'margin:8px 0 0' }, 'I movimenti nuovi entrano come «da rivedere», con la categoria suggerita dalle tue spese passate quando è sicura. I giri tra conti no.')),

        P.leftover.length ? [
          h('h2', null, 'Previsti dall\'app che la banca non conferma'),
          h('div', { class: 'card' }, P.leftover.map((t) => h('label', { class: 'row', style: 'gap:10px' },
            h('input', { type: 'checkbox', style: 'width:22px;min-height:22px', checked: !keepSet.has(t.id), onchange: (e) => { if (e.target.checked) keepSet.delete(t.id); else keepSet.add(t.id); upd(); } }),
            h('div', { class: 'grow' }, h('div', { class: 't' }, `${Dt.full(t.date)} · ${t.note || (t.splits && t.splits[0] && t.splits[0].categoryId ? Idx.cats.path(t.splits[0].categoryId).join(' › ') : t.kind === 'xfer' ? 'Giro tra conti' : 'Senza nota')}`), h('div', { class: 'sub' }, `${(Idx.acc.get(t.accountId) || {}).name || ''} · ${Money.fmt(t.cents, 'EUR')} · generato da una ricorrenza`)),
            h('span', { class: 'small muted' }, 'elimina'))))] : null,

        fixSug ? h('div', { class: 'banner', style: 'display:block;margin-top:12px' },
          h('label', { style: 'display:flex;gap:10px;align-items:flex-start' },
            h('input', { type: 'checkbox', style: 'width:22px;min-height:22px;flex:none', checked: !cfg.fixOff, onchange: (e) => { cfg.fixOff = !e.target.checked; upd(); } }),
            h('span', null, h('b', null, `Giro mancante di ${Money.fmt(fixSug.cents, 'EUR')}`), ` da ${fixSug.fromLabel.replace(/^(N26|Bper) · /, '$1 ')} a ${fixSug.toLabel.replace(/^(N26|Bper) · /, '$1 ')}. Le due differenze sono uguali e opposte: un giro tra i due conti non è stato registrato. Lo aggiungo al 31 ottobre invece delle rettifiche.`))) : null,
        h('h2', null, 'Controllo saldi a fine estratto'),
        h('div', { class: 'card pad' },
          bal.length ? h('table', { class: 'tbl' }, h('tr', null, h('th', null, 'Conto'), h('th', null, 'App'), h('th', null, 'Banca'), h('th', null, 'Diff.')),
            bal.map((b) => h('tr', null, h('td', null, b.label.replace('N26 · ', 'N26 ').replace('Bper · ', 'Bper ')), h('td', null, Money.fmt(b.app, 'EUR').replace(' €', '')), h('td', null, Money.fmt(b.bank, 'EUR').replace(' €', '')), h('td', { class: b.diff === 0 ? 'pos' : 'danger' }, b.diff === 0 ? '✓' : signed(b.diff).replace(' €', ''))))) : h('div', { class: 'muted' }, 'Nessun conto collegato'),
          bal.some((b) => b.diff !== 0 && !b.isNew) ? h('div', { style: 'margin-top:12px' },
            h('p', { class: 'small', style: 'margin:0 0 6px' }, 'Dove c\'è differenza: una parte sono gli arrotondamenti all\'euro (qui sopra), il resto movimenti vecchi non registrati o registrati con importo diverso. Puoi aggiungere una rettifica che allinea al centesimo:'),
            bal.filter((b) => b.diff !== 0 && !b.isNew).map((b) => h('label', { class: 'row', style: 'gap:10px;border:0;padding:6px 0' },
              h('input', { type: 'checkbox', style: 'width:22px;min-height:22px', checked: !cfg.adjustOff.has(b.key), onchange: (e) => { if (e.target.checked) cfg.adjustOff.delete(b.key); else cfg.adjustOff.add(b.key); upd(); } }),
              h('span', null, `Rettifica ${signed(b.diff)} su ${b.label.replace(/^(N26|Bper) · /, '$1 ')}`)))) : null),

        h('button', { class: 'btn primary block', style: 'margin-top:14px', disabled: nImport === 0 || undefined, onclick: (e) => doImport(e.target, P, adj, fixTx) }, nImport ? `Importa ${nImport} movimenti` : 'Niente da importare'),
        h('p', { class: 'small muted', style: 'margin:8px 2px 24px' }, 'Prima di importare salvo una copia di sicurezza automatica: la ritrovi in Altro → Backup → Copie di sicurezza.'),
      ];

      function doImport(btn, Pl, adjList, fixT) {
        btn.disabled = true;
        guard(async () => {
          const tx = [...Pl.add.map((x) => x.tx), ...adjList.map((b) => Statements.adjustTx(b, uid)), ...(fixT ? [fixT] : [])];
          const del = [...Pl.remove, ...Pl.leftover.filter((t) => !keepSet.has(t.id)).map((t) => t.id)];
          await Store.applyImport({ accounts: Pl.newAccounts, tx, del, reason: 'prima dell\'importazione degli estratti conto' });
          const n = tx.length, nRepl = Pl.replaced.length, nGone = del.length - nRepl;
          s.close();
          R.f = { q: '', acc: null, cat: null, kind: null, from: null, to: null, pending: true, limit: 100 };
          R.stack = []; go('tx');
          toast(`Importati ${n} movimenti` + (nRepl ? ` · ${nRepl} previsti sostituiti dal reale` : '') + (nGone ? ` · ${nGone} previsti eliminati` : ''), 5000);
        }).finally(() => { btn.disabled = false; });
      }
      const y = s.body.scrollTop; view(build()); s.body.scrollTop = y;
    }
    draw();
  }
  stepPick();
}
