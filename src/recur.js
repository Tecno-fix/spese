/* ===== Ricorrenze ===== */
const Recur = (() => {
  const daysIn = (y, m) => new Date(y, m + 1, 0).getDate();
  // data successiva a `ms`, mantenendo il giorno ancora (es. il 29 -> 28 a febbraio) e l'ora locale
  function addPeriod(ms, freq, every, anchorDay) {
    const d = new Date(ms);
    const hh = d.getHours(), mm = d.getMinutes(), ss = d.getSeconds();
    if (freq === 'D') return new Date(d.getFullYear(), d.getMonth(), d.getDate() + every, hh, mm, ss).getTime();
    if (freq === 'W') return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * every, hh, mm, ss).getTime();
    if (freq === 'M') {
      const t = d.getFullYear() * 12 + d.getMonth() + every, y = Math.floor(t / 12), m = t % 12;
      return new Date(y, m, Math.min(anchorDay, daysIn(y, m)), hh, mm, ss).getTime();
    }
    if (freq === 'Y') {
      const y = d.getFullYear() + every, m = d.getMonth();
      const a = new Date(ms); // ancora = giorno/mese dell'inizio
      return new Date(y, m, Math.min(anchorDay, daysIn(y, m)), hh, mm, ss).getTime();
    }
    throw new Error('frequenza sconosciuta: ' + freq);
  }
  // prossima scadenza di una ricorrenza (ms) oppure null se finita/sospesa
  function nextDue(r) {
    if (!r.active) return null;
    const anchor = new Date(r.start).getDate();
    const n = r.last ? addPeriod(r.last, r.freq, r.every, anchor) : r.start;
    if (r.end && n > r.end) return null;
    return n;
  }
  // genera le transazioni scadute fino a `now`; ritorna { txs, recs } da salvare
  function generateDue(recs, now, mkId) {
    const txs = [], touched = [];
    for (const r of recs) {
      let guard = 0, n;
      while ((n = nextDue(r)) != null && n <= now && guard++ < 120) {
        txs.push({
          id: mkId(), kind: r.kind, date: n, accountId: r.accountId, cents: r.cents,
          toAccountId: r.toAccountId || null, toCents: r.toCents || 0,
          splits: (r.splits || []).map((s) => ({ ...s })), note: r.note || '',
          planId: r.id, auto: true, pending: false, atts: [],
        });
        r.last = n;
        if (!touched.includes(r)) touched.push(r);
      }
    }
    return { txs, recs: touched };
  }
  const FREQ = { D: 'giorno', W: 'settimana', M: 'mese', Y: 'anno' };
  const label = (r) => r.every === 1 ? ({ D: 'ogni giorno', W: 'ogni settimana', M: 'ogni mese', Y: 'ogni anno' })[r.freq] : `ogni ${r.every} ${({ D: 'giorni', W: 'settimane', M: 'mesi', Y: 'anni' })[r.freq]}`;
  return { addPeriod, nextDue, generateDue, label, FREQ };
})();
