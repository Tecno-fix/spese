/* ===== Utilità: denaro (interi in centesimi), date, DOM ===== */
const Money = (() => {
  const decimals = (cur) => (cur === 'JPY' ? 0 : 2);
  const SYM = { EUR: '€', USD: '$', GBP: '£', JPY: '¥', CHF: 'CHF' };
  // 1234567 -> "12.345,67"
  function plain(c, cur = 'EUR') {
    const a = Math.abs(c);
    const whole = Math.floor(a / 100), frac = a % 100;
    let s = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    if (decimals(cur) || frac) s += ',' + String(frac).padStart(2, '0');
    return s;
  }
  function fmt(c, cur = 'EUR', o = {}) {
    const sym = SYM[cur] || cur;
    const sign = c < 0 ? '−' : (o.plus && c > 0 ? '+' : '');
    return `${sign}${plain(c, cur)} ${sym}`;
  }
  // "12,5" "12.50" "1.234,56" "-3" -> centesimi interi, oppure null se non valido
  function parse(str) {
    if (str == null) return null;
    let s = String(str).trim().replace(/[€$£\s' ]/g, '');
    if (!s) return null;
    let neg = false;
    if (s[0] === '-' || s[0] === '−') { neg = true; s = s.slice(1); } else if (s[0] === '+') s = s.slice(1);
    if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
    const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
    let sep = null;
    if (lc >= 0 && ld >= 0) sep = lc > ld ? ',' : '.';
    else if (lc >= 0) { if (s.indexOf(',') !== lc) return null; sep = ','; }
    else if (ld >= 0) { const p = s.split('.'); if (p.length === 2 && p[1].length <= 2) sep = '.'; }
    let ip = s, fp = '';
    if (sep) { const i = s.lastIndexOf(sep); ip = s.slice(0, i); fp = s.slice(i + 1); }
    ip = ip.replace(/[.,]/g, '');
    if (fp.length > 2 || /[.,]/.test(fp)) return null;
    if (ip === '' && fp === '') return null;
    const c = Number(ip || '0') * 100 + Number((fp + '00').slice(0, 2));
    if (!Number.isSafeInteger(c)) return null;
    return neg ? -c : c;
  }
  // float del vecchio db -> centesimi; segnala se non era un multiplo di 0,01
  function fromFloat(x) {
    const c = Math.round(x * 100);
    return { c, exact: Math.abs(x * 100 - c) < 1e-6 };
  }
  // testo da mettere in un campo importo (modificabile)
  const toInput = (c) => (c === 0 ? '' : (c < 0 ? '-' : '') + plain(c).replace(/\./g, ''));
  return { fmt, plain, parse, fromFloat, toInput, decimals };
})();

const Dt = (() => {
  const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
  const GIORNI = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
  const p2 = (n) => String(n).padStart(2, '0');
  const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
  const monthKey = (ms) => dayKey(ms).slice(0, 7);
  const startOfMonth = (ms) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); };
  const addMonths = (ms, n) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth() + n, 1).getTime(); };
  const startOfYear = (y) => new Date(y, 0, 1).getTime();
  function dayLabel(ms, now = Date.now()) {
    const d = new Date(ms), t = new Date(now);
    const k = dayKey(ms);
    if (k === dayKey(now)) return 'Oggi';
    if (k === dayKey(now - 864e5)) return 'Ieri';
    const y = d.getFullYear() !== t.getFullYear() ? ` ${d.getFullYear()}` : '';
    return `${GIORNI[d.getDay()]} ${d.getDate()} ${MESI[d.getMonth()].slice(0, 3)}${y}`;
  }
  const full = (ms) => { const d = new Date(ms); return `${d.getDate()} ${MESI[d.getMonth()]} ${d.getFullYear()}`; };
  const monthName = (ms) => { const d = new Date(ms); return `${MESI[d.getMonth()]} ${d.getFullYear()}`; };
  const monthShort = (ms) => MESI[new Date(ms).getMonth()].slice(0, 3);
  const time = (ms) => { const d = new Date(ms); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
  // valore per <input type="datetime-local"> e ritorno (ora locale)
  const toInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`; };
  const fromInput = (s) => { const t = new Date(s).getTime(); return Number.isFinite(t) ? t : null; };
  return { MESI, dayKey, monthKey, startOfMonth, addMonths, startOfYear, dayLabel, full, monthName, monthShort, time, toInput, fromInput };
})();

// DOM minimale
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}
// append() ignora null/false/undefined e accetta array (evita scritte "null" a schermo)
if (typeof Element !== 'undefined') (() => { const _a = Element.prototype.append; Element.prototype.append = function (...k) { return _a.apply(this, k.flat(Infinity).filter((x) => x != null && x !== false)); }; })();
const uid = () => (crypto.randomUUID ? crypto.randomUUID().toUpperCase() : 'X' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
