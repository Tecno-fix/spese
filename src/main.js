/* ===== Avvio ===== */
(async function boot() {
  applyTheme();
  const nav = h('nav', { class: 'nav', 'aria-label': 'Navigazione principale' }, h('div', { class: 'in' },
    ...[['home', 'Home', ICONS.home], ['tx', 'Movimenti', ICONS.list]].map(([k, l, i]) => h('button', { 'data-tab': k, onclick: () => go(k, R.tab === k && !R.stack.length ? false : true), html: `${i}<span>${l}</span>` })),
    h('button', { class: 'plus', 'aria-label': 'Nuovo movimento', onclick: () => { if (!S.accounts.length) return toast('Importa i dati o crea un conto prima'); openTxEditor(null); } }, '+'),
    ...[['report', 'Report', ICONS.chart], ['more', 'Altro', ICONS.more]].map(([k, l, i]) => h('button', { 'data-tab': k, onclick: () => go(k, R.tab === k && !R.stack.length ? false : true), html: `${i}<span>${l}</span>` }))));
  document.getElementById('app').append(h('main', { id: 'screen', tabindex: '-1' }), nav);
  try { await Store.load(); } catch (e) { screen().append(h('div', { class: 'card pad' }, h('b', null, 'Impossibile aprire l\'archivio locale.'), h('p', null, errMsg(e)), h('p', { class: 'muted small' }, 'Se stai usando la navigazione privata, riapri l\'app in una scheda normale.'))); return; }
  Store.on(() => { R.hay = new WeakMap(); render(); });
  try { await Store.applyDue(); } catch (e) { console.error(e); }
  render();
  if (S.transactions.length && navigator.storage && navigator.storage.persist) navigator.storage.persist();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) Store.applyDue().catch(console.error); });
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});
  window.__app = { S, Idx, Store, R, go, push, render };   // utile per i test
})();
