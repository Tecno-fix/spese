/* ===== UI: importazione, backup, controllo dati ===== */
let sqlP;
function loadSql() {
  return sqlP || (sqlP = (async () => {
    const el = document.getElementById('wasm-b64'); if (!el || typeof initSqlJs !== 'function') throw new Error('Motore SQLite non disponibile');
    const bin = Uint8Array.from(atob(el.textContent.trim()), (c) => c.charCodeAt(0));
    return initSqlJs({ wasmBinary: bin });
  })());
}
async function saveBlob(blob, name) {
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return 'shared'; } catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
  }
  const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000); return 'downloaded';
}
const fileStamp = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; };

function balanceTable(data) {
  const bal = Calc.balances(data);
  const act = data.accounts.filter((a) => !a.archived).sort((a, b) => a.order - b.order);
  return h('table', { class: 'tbl' }, h('tr', null, h('th', null, 'Conto'), h('th', null, 'Saldo calcolato')), act.map((a) => h('tr', null, h('td', null, a.name), h('td', null, Money.fmt(bal.get(a.id) || 0, a.currency)))));
}
function previewImport({ data, report, label }) {
  const c = report ? report.counts : { movimenti: data.transactions.length, categorie: data.categories.length, conti: data.accounts.length, ricorrenze: data.recurring.length, foto: (data.attachments || []).length };
  const s = sheet({ title: 'Anteprima importazione', tall: true, left: { label: 'Annulla' }, right: false });
  const warns = report ? report.warnings : [];
  s.body.append(
    h('div', { class: 'card pad' },
      h('div', { class: 'kv' }, h('span', null, 'Origine'), h('b', null, label)),
      h('div', { class: 'kv' }, h('span', null, 'Movimenti'), h('b', { class: 'num' }, c.movimenti)),
      report && h('div', { class: 'kv' }, h('span', null, 'Periodo'), h('b', null, `${Dt.full(report.primo)} – ${Dt.full(report.ultimo)}`)),
      h('div', { class: 'kv' }, h('span', null, 'Categorie'), h('b', { class: 'num' }, c.categorie)),
      h('div', { class: 'kv' }, h('span', null, 'Conti'), h('b', null, `${c.conti}${c.contiAttivi != null ? ` (${c.contiAttivi} attivi)` : ''}`)),
      h('div', { class: 'kv' }, h('span', null, 'Ricorrenze'), h('b', { class: 'num' }, c.ricorrenze)),
      h('div', { class: 'kv' }, h('span', null, 'Foto'), h('b', { class: 'num' }, c.foto))),
    h('h2', null, 'Controlla i saldi'), h('div', { class: 'card pad' }, balanceTable(data), h('p', { class: 'small muted', style: 'margin:8px 0 0' }, 'Confrontali con quelli che vedi ora in Money Pro: devono essere identici.')),
    warns.length ? h('div', { class: 'banner', style: 'margin-top:12px;display:block' }, h('b', null, `${warns.length} avvis${warns.length === 1 ? 'o' : 'i'}`), warns.slice(0, 8).map((w) => h('div', { class: 'small' }, '• ' + w))) : h('div', { class: 'small pos', style: 'margin:10px 2px' }, '✓ Nessun avviso: tutti i dati sono stati letti senza correzioni.'),
    S.transactions.length ? h('p', { class: 'small', style: 'margin:12px 2px' }, `Questa operazione sostituisce i ${S.transactions.length} movimenti attuali. Prima viene salvata una copia di sicurezza.`) : null,
    h('button', { class: 'btn primary block', style: 'margin-top:8px', onclick: (e) => { e.target.disabled = true; guard(async () => {
      await Store.replaceAll(data, 'prima dell\'importazione');
      if (report) await Store.setMeta('importReport', { at: Date.now(), counts: report.counts, warnings: report.warnings, tipi: report.tipiMoneyPro });
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
      const n = await Store.applyDue();
      s.close(); R.stack = []; go('home'); toast(`Importati ${c.movimenti} movimenti` + (n ? ` · ${n} ricorrenze registrate` : ''));
    }).finally(() => { e.target.disabled = false; }); } }, 'Importa e sostituisci'));
}
async function handleFile(file) {
  if (!file) return;
  toast('Lettura del file…', 8000);
  await guard(async () => {
    const buf = new Uint8Array(await file.arrayBuffer());
    const i = buf[0] === 0xef ? 3 : 0;
    if (buf[i] === 0x7b) { // JSON
      const data = Store.parseBackupJSON(new TextDecoder().decode(buf));
      document.querySelectorAll('.toast').forEach((e) => e.remove());
      previewImport({ data, label: 'Backup di quest\'app' + (data.createdAt ? ' del ' + Dt.full(data.createdAt) : '') });
    } else {
      const files = Importer.parseBack(buf); const SQL = await loadSql();
      const { data, report } = Importer.fromBack(SQL, files);
      const errs = Importer.validate(data); if (errs.length) throw new Error('I dati letti non sono coerenti: ' + errs.slice(0, 2).join('; '));
      document.querySelectorAll('.toast').forEach((e) => e.remove());
      previewImport({ data, report, label: 'Money Pro (.back)' });
    }
  });
}
function filePicker(label, cls, fn) {
  const inp = h('input', { type: 'file', style: 'display:none', onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; fn(f); } });
  return h('span', null, inp, h('button', { class: cls, onclick: () => inp.click() }, label));
}
function viewBackup() {
  const v = h('div'); v.append(topbar('Backup e importazione'));
  v.append(h('h2', null, 'Importa'), h('div', { class: 'card pad' },
    h('p', { style: 'margin:0 0 10px' }, 'Scegli il file di backup di Money Pro (.back) o un backup di quest\'app (.json).'),
    h('div', { class: 'block' }, filePicker('Scegli file…', 'btn primary block', handleFile))));
  const last = S.meta.lastBackup;
  v.append(h('h2', null, 'Esporta'), h('div', { class: 'card pad' },
    h('p', { style: 'margin:0 0 10px' }, last ? 'Ultimo backup: ' + Dt.full(last) : 'Non hai ancora fatto nessun backup.'),
    h('button', { class: 'btn primary block', onclick: () => guard(async () => { const blob = await Store.exportJSON({ photos: true }); const r = await saveBlob(blob, `spese-backup-${fileStamp()}.json`); if (r !== 'cancelled') { await Store.setMeta('lastBackup', Date.now()); toast('Backup creato'); render(); } }) }, 'Esporta backup completo'),
    h('p', { class: 'small muted', style: 'margin:10px 0 0' }, 'Salvalo in «File» / iCloud Drive: è l\'unica copia fuori dal telefono. Contiene tutto, foto comprese.')));
  const snaps = h('div'); v.append(h('h2', null, 'Copie di sicurezza automatiche'), snaps);
  Store.listSnaps().then((list) => {
    snaps.append(h('div', { class: 'card' }, list.length ? list.map((x) => h('button', { class: 'row', onclick: async () => { if (await confirmBox(`Ripristinare la copia del ${Dt.full(x.at)} ${Dt.time(x.at)} (${x.counts.movimenti} movimenti)? I dati attuali verranno prima salvati in una nuova copia.`, 'Ripristina', true)) guard(async () => { await Store.restoreSnap(x.id); toast('Ripristinato'); render(); }); } },
      h('div', { class: 'grow' }, h('div', { class: 't' }, `${Dt.full(x.at)} ${Dt.time(x.at)}`), h('div', { class: 'sub' }, `${x.reason} · ${x.counts.movimenti} movimenti`)), h('span', { class: 'chev' }, '›'))) : h('div', { class: 'row muted' }, 'Nessuna copia: vengono create prima di importazioni, unioni e spostamenti.')));
  });
  return v;
}
function viewCheck() {
  const v = h('div'); v.append(topbar('Controllo dati'));
  const d = Store.dataOnly(); const errs = Importer.validate(d); const bal = Store.balances();
  v.append(h('div', { class: 'card pad' },
    h('div', { class: 'kv' }, h('span', null, 'Movimenti'), h('b', { class: 'num' }, S.transactions.length)),
    h('div', { class: 'kv' }, h('span', null, 'Categorie'), h('b', { class: 'num' }, S.categories.length)),
    h('div', { class: 'kv' }, h('span', null, 'Conti'), h('b', { class: 'num' }, S.accounts.length)),
    h('div', { class: 'kv' }, h('span', null, 'Ricorrenze'), h('b', { class: 'num' }, S.recurring.length)),
    S.transactions.length ? h('div', { class: 'kv' }, h('span', null, 'Primo movimento'), h('b', null, Dt.full(Math.min(...S.transactions.map((t) => t.date))))) : null,
    h('div', { class: 'kv' }, h('span', null, 'Integrità'), errs.length ? h('b', { class: 'danger' }, `${errs.length} problemi`) : h('b', { class: 'pos' }, '✓ nessun problema'))));
  if (errs.length) v.append(h('div', { class: 'card pad small', style: 'margin-top:10px' }, errs.slice(0, 30).map((e) => h('div', null, '• ' + e))));
  v.append(h('h2', null, 'Saldi: iniziale + movimenti'), h('div', { class: 'card pad' }, h('table', { class: 'tbl' }, h('tr', null, h('th', null, 'Conto'), h('th', null, 'Iniziale'), h('th', null, 'Attuale')), S.accounts.filter((a) => !a.archived).sort((a, b) => a.order - b.order).map((a) => h('tr', null, h('td', null, a.name), h('td', null, Money.plain(a.openingCents || 0, a.currency)), h('td', null, Money.fmt(bal.get(a.id) || 0, a.currency)))))));
  const rep = S.meta.importReport;
  if (rep) v.append(h('h2', null, 'Ultima importazione'), h('div', { class: 'card pad small' }, h('div', null, Dt.full(rep.at) + ' ' + Dt.time(rep.at)), h('div', null, Object.entries(rep.counts).map(([k, x]) => `${k}: ${x}`).join(' · ')), h('div', { class: rep.warnings.length ? 'danger' : 'pos' }, rep.warnings.length ? rep.warnings.length + ' avvisi' : '✓ nessun avviso')));
  const st = h('div', { class: 'card pad small' }, 'Verifica archiviazione…'); v.append(h('h2', null, 'Archiviazione'), st);
  (async () => {
    const per = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null;
    const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null;
    st.textContent = `Persistente: ${per === null ? 'n/d' : per ? 'sì' : 'no (usa l\'app dalla schermata Home e fai backup)'}${est ? ` · usati ${(est.usage / 1048576).toFixed(1)} MB` : ''}`;
  })();
  return v;
}
