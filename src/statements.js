/* ===== Estratti conto (PDF): lettura, controlli di quadratura, piano di importazione =====
   Funzioni pure (niente DOM): girano sia nel browser sia in Node per i test.
   Formati letti: N26 (estratto mensile, con Spazi) e Bper (elenco movimenti "ultimi 12 mesi"). */
const Statements = (() => {
  const p2 = (n) => String(n).padStart(2, '0');
  const MAX_CENTS = 9e11; // limite di sicurezza (9 miliardi di euro)

  /* ---------- importi e date ---------- */
  // "1.234,56" / "-1.234,56" / "+12,00" -> centesimi interi (solo stringhe già validate dalle regex)
  function cents(s) {
    const m = /^([+-]?)(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})$/.exec(String(s).trim());
    if (!m) throw new Error('Importo non valido: ' + s);
    const v = parseInt(m[2].replace(/\./g, ''), 10) * 100 + parseInt(m[3], 10);
    if (v > MAX_CENTS) throw new Error('Importo fuori misura: ' + s);
    return m[1] === '-' ? -v : v;
  }
  const dmy = (d, m, y) => `${y}-${m}-${d}`; // 'YYYY-MM-DD' (ordinabile come testo)
  const isoToMs = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d, 12, 0, 0).getTime(); }; // mezzogiorno locale
  const msToIso = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
  const dayDiff = (a, b) => Math.round((Date.UTC(...a.split('-').map((x, i) => (i === 1 ? x - 1 : +x))) - Date.UTC(...b.split('-').map((x, i) => (i === 1 ? x - 1 : +x)))) / 864e5);
  const fmtIso = (iso) => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };

  /* ---------- PDF -> righe di testo ---------- */
  // items: elementi di getTextContent() di pdf.js. Restituisce le righe in ordine di lettura,
  // con celle distanti separate da due spazi (come "pdftotext -layout").
  function itemsToLines(items) {
    const its = items.filter((i) => i.str !== '').map((i) => ({ x: i.transform[4], y: i.transform[5], w: i.width, s: i.str }));
    its.sort((a, b) => b.y - a.y || a.x - b.x);
    const rows = [];
    for (const it of its) {
      const r = rows.find((q) => Math.abs(q.y - it.y) <= 2.5);
      if (r) r.items.push(it); else rows.push({ y: it.y, items: [it] });
    }
    rows.sort((a, b) => b.y - a.y);
    return rows.map((r) => {
      r.items.sort((a, b) => a.x - b.x);
      let line = '', endx = null;
      for (const it of r.items) {
        if (endx === null) line = it.s;
        else { const gap = it.x - endx; line += (gap > 3.2 ? '  ' : gap > 0.6 ? ' ' : '') + it.s; }
        endx = it.x + it.w;
      }
      return line.replace(/\s+$/, '');
    });
  }
  async function pdfToLines(buf, pdfjs) {
    const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true, useSystemFonts: true }).promise;
    if (doc.numPages > 400) throw new Error('PDF troppo lungo');
    const out = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      out.push(...itemsToLines(tc.items), '\f');
    }
    try { await doc.destroy(); } catch (e) { /* ok */ }
    return out;
  }

  /* ---------- riconoscimento ---------- */
  function detect(lines) {
    const head = lines.slice(0, 60).join('\n');
    if (/Estratto conto/i.test(head) && /Descrizione\s+Data\s+Importo/.test(lines.slice(0, 80).join('\n'))) return 'n26';
    if (/Conto Corrente:/.test(head) && /Saldo contabile/.test(head)) return 'bper';
    return null;
  }

  /* ---------- N26 ---------- */
  const N26_ENTRY = /^(.+?)\s+(\d{2})\.(\d{2})\.(\d{4})\s+([+-]?\d{1,3}(?:\.\d{3})*,\d{2}|[+-]?\d+,\d{2})€\s*$/;
  const N26_SUMM = /^(Saldo precedente|Operazioni in uscita|Operazioni in entrata|Il tuo nuovo saldo)\s+([+-]?[\d.]+,\d{2})€/;
  const N26_STOP = /^(\f|Estratto conto|Panoramica|Movimenti dello Spazio|Spazio:|Descrizione|\d+ \/ \d+$)/;

  function parseN26(lines, fileName) {
    let sec = 'conto', mode = 'entries', from = null, to = null, preliminary = false, holder = '';
    const summ = {}, entries = [], warnings = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i].trim();
      if (!l) continue;
      let m;
      if (/^Estratto conto/.test(l)) { sec = /dello spazio/i.test(l) ? null : 'conto'; mode = 'entries'; if (/preliminare/i.test(l)) preliminary = true; continue; }
      if (/^Panoramica di spaces/.test(l)) { sec = null; mode = 'summary'; continue; }
      if (/^Panoramica\b/.test(l)) { sec = 'conto'; mode = 'summary'; continue; }
      if (/^Movimenti dello Spazio/.test(l)) { sec = null; mode = 'entries'; continue; }
      if ((m = /^Spazio:\s*(.+)$/.exec(l))) { sec = 'spazio:' + m[1].trim(); continue; }
      if ((m = /^(\d{2})\.(\d{2})\.(\d{4}) fino al (\d{2})\.(\d{2})\.(\d{4})$/.exec(l))) { from = dmy(m[1], m[2], m[3]); to = dmy(m[4], m[5], m[6]); continue; }
      if ((m = /^(.+?)\s+Emesso in data/.exec(l)) && !holder) { holder = m[1].trim(); continue; }
      if (mode === 'summary' && (m = N26_SUMM.exec(l))) { if (sec) (summ[sec] = summ[sec] || {})[m[1]] = cents(m[2]); continue; }
      if (mode !== 'entries' || !sec) continue;
      if ((m = N26_ENTRY.exec(l)) && !N26_SUMM.test(l)) {
        const det = [];
        let valuta = null;
        for (let j = i + 1; j < lines.length; j++) {
          const t = lines[j].trim();
          if (!t || N26_ENTRY.test(t) || N26_STOP.test(t) || /Emesso in data/.test(t)) break;
          const v = /^Valuta\s+(\d{2})\.(\d{2})\.(\d{4})/.exec(t);
          if (v) { valuta = dmy(v[1], v[2], v[3]); break; }
          det.push(t);
        }
        entries.push({ section: sec, date: dmy(m[2], m[3], m[4]), cents: cents(m[5]), desc: m[1].trim(), det, valuta });
      }
    }
    if (!from || !to) throw new Error('Periodo dell\'estratto non trovato' + (fileName ? ' in ' + fileName : ''));
    // sezioni: ognuna con saldo iniziale/finale dichiarati e controllo di quadratura
    const keys = new Set([...Object.keys(summ), ...entries.map((e) => e.section)]);
    const sections = {};
    for (const k of keys) {
      const s = summ[k], es = entries.filter((e) => e.section === k);
      const sum = es.reduce((a, e) => a + e.cents, 0);
      const sec2 = { key: k, entries: es, opening: s ? s['Saldo precedente'] : null, closing: s ? s['Il tuo nuovo saldo'] : null, declaredIn: s ? s['Operazioni in entrata'] : null, declaredOut: s ? s['Operazioni in uscita'] : null, sum };
      sec2.ok = !!s && sec2.opening + sum === sec2.closing
        && sec2.declaredIn === es.filter((e) => e.cents > 0).reduce((a, e) => a + e.cents, 0)
        && sec2.declaredOut === es.filter((e) => e.cents < 0).reduce((a, e) => a + e.cents, 0);
      if (!s) warnings.push(`${k}: riepilogo saldi non trovato`);
      else if (!sec2.ok) warnings.push(`${k}: i movimenti letti non quadrano con i saldi dell'estratto`);
      sections[k] = sec2;
    }
    if (!sections.conto) warnings.push('Conto principale non trovato');
    return { bank: 'n26', file: fileName || '', from, to, preliminary, holder, sections, warnings };
  }

  /* ---------- Bper ---------- */
  const BPER_START = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2})\/(\d{2})\/(\d{4}))?\s+(.*)$/;
  const BPER_AMT = /(-?\d{1,3}(?:\.\d{3})*,\d{2}|-?\d+,\d{2})\s*€/;
  const BPER_SKIP = /^(\f|Data\s+Data|operazione\s+valuta|Descrizione\s+Entrate|Modena,|\d+$)/;

  function parseBper(lines, fileName) {
    const text = lines.join('\n');
    let m;
    const avail = (m = /Saldo disponibile:\s*(-?[\d.]+,\d{2})\s*€/.exec(text)) ? cents(m[1]) : null;
    const booked = (m = /Saldo contabile:\s*(-?[\d.]+,\d{2})\s*€/.exec(text)) ? cents(m[1]) : null;
    const acct = (m = /Conto Corrente:\s*(\S+)/.exec(text)) ? m[1] : '';
    const holder = (m = /Intestatario:\s*(.+)/.exec(text)) ? m[1].trim() : '';
    const dateM = /(?:^|\n)\s*[A-Za-zÀ-ú ]+,\s*(\d{2})\/(\d{2})\/(\d{4})/.exec(text);
    const to = dateM ? dmy(dateM[1], dateM[2], dateM[3]) : null;
    // blocchi: una riga che inizia con una data apre un movimento
    const blocks = [];
    let cur = null, totals = null;
    for (const raw of lines) {
      const l = raw.trim();
      if (!l) continue;
      const tm = /^TOTALE\s+(-?[\d.]+,\d{2})\s*€\s+(-?[\d.]+,\d{2})\s*€/.exec(l);
      if (tm) { if (cur) blocks.push(cur); cur = null; totals = { in: cents(tm[1]), out: cents(tm[2]) }; continue; }
      if (BPER_SKIP.test(l) && !BPER_START.test(l)) continue;
      const sm = BPER_START.exec(l);
      if (sm) { if (cur) blocks.push(cur); cur = { date: dmy(sm[1], sm[2], sm[3]), valuta: sm[4] ? dmy(sm[4], sm[5], sm[6]) : null, lines: [sm[7]] }; }
      else if (cur) cur.lines.push(l);
    }
    if (cur) blocks.push(cur);
    const warnings = [], entries = [];
    for (const b of blocks) {
      const full = b.lines.join(' ');
      const am = BPER_AMT.exec(b.lines[0]) || BPER_AMT.exec(full);
      if (!am) { warnings.push(`Movimento del ${fmtIso(b.date)} senza importo, ignorato`); continue; }
      const status = /Da contabilizzare/.test(full) ? 'pending' : /Contabilizzato/.test(full) ? 'booked' : null;
      if (!status) { warnings.push(`Movimento del ${fmtIso(b.date)}: stato non riconosciuto`); continue; }
      const first = b.lines[0];
      const desc = first.slice(0, first.indexOf(am[0])).trim();
      const cat = ((/(?:Da contabilizzare|Contabilizzato)\s+(.*)$/.exec(first) || [])[1] || '').trim();
      entries.push({ section: 'main', date: b.date, valuta: b.valuta, cents: cents(am[1]), desc, det: [], status, bankCat: cat, text: full });
    }
    const sum = entries.reduce((a, e) => a + e.cents, 0);
    const sIn = entries.filter((e) => e.cents > 0).reduce((a, e) => a + e.cents, 0), sOut = entries.filter((e) => e.cents < 0).reduce((a, e) => a + e.cents, 0);
    const pend = entries.filter((e) => e.status === 'pending').reduce((a, e) => a + e.cents, 0);
    const okTot = !!totals && totals.in === sIn && totals.out === sOut;
    if (!totals) warnings.push('Riga TOTALE non trovata: il file potrebbe essere incompleto');
    else if (!okTot) warnings.push('I movimenti letti non quadrano con la riga TOTALE');
    const bookedSum = sum - pend;
    // il saldo contabile finale deve essere coerente con il disponibile (che include i movimenti da contabilizzare)
    const okPend = avail != null && booked != null ? avail - booked === pend : false;
    if (avail != null && booked != null && !okPend) warnings.push('Il saldo disponibile non quadra con i movimenti da contabilizzare');
    entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const from = entries.length ? entries[0].date : to;
    const dates = entries.map((e) => e.date);
    // saldo "implicito" prima del primo movimento elencato (l'elenco può non coprire tutto il periodo dichiarato)
    const impliedOpening = booked != null ? booked - bookedSum : null;
    return {
      bank: 'bper', file: fileName || '', from, to: !to || (dates.length && to < dates[dates.length - 1]) ? dates[dates.length - 1] : to, preliminary: false, holder, account: acct,
      sections: { main: { key: 'main', entries, opening: impliedOpening, closing: avail, closingBooked: booked, pendingSum: pend, sum, ok: okTot && okPend, declaredIn: totals && totals.in, declaredOut: totals && totals.out } },
      warnings,
    };
  }

  function parseLines(lines, fileName) {
    const t = detect(lines);
    if (t === 'n26') return parseN26(lines, fileName);
    if (t === 'bper') return parseBper(lines, fileName);
    throw new Error('Formato non riconosciuto' + (fileName ? ': ' + fileName : '') + '. Per ora leggo gli estratti PDF di N26 e di Bper.');
  }

  /* ---------- unione di più file, abbinamento giri interni ---------- */
  const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const nameTokens = (s) => norm(s).split(/[^a-zà-ú]+/).filter((x) => x.length >= 3);

  // statements: array di risultati di parseLines. Restituisce un "set" coerente.
  function combine(statements) {
    const warnings = statements.flatMap((s) => s.warnings.map((w) => `${s.file || s.bank}: ${w}`));
    const set = { banks: {}, sections: {}, entries: [], warnings, holder: [] };
    const used = [];
    // elimina estratti contenuti in altri (stesso periodo caricato due volte / preliminare + definitivo)
    const sorted = [...statements].sort((a, b) => (a.bank < b.bank ? -1 : a.bank > b.bank ? 1 : a.from < b.from ? -1 : a.from > b.from ? 1 : a.to > b.to ? -1 : a.to < b.to ? 1 : 0));
    for (const s of sorted) {
      const cover = used.find((u) => u.bank === s.bank && u.from <= s.from && u.to >= s.to);
      if (cover) { warnings.push(`${s.file || s.bank}: periodo già coperto da un altro file, ignorato`); continue; }
      const part = used.filter((u) => u.bank === s.bank && u.to >= s.from);
      let cut = null; for (const u of part) if (cut == null || u.to > cut) cut = u.to;
      used.push({ ...s, cut });
    }
    for (const s of used) {
      for (const [k, sec] of Object.entries(s.sections)) {
        const key = s.bank + '|' + k;
        const es = sec.entries.filter((e) => !s.cut || e.date > s.cut);
        let S = set.sections[key];
        if (!S) S = set.sections[key] = { key, bank: s.bank, sec: k, label: label(s.bank, k), parts: [], entries: [], from: s.from, to: s.to, opening: sec.opening, closing: sec.closing, closingBooked: sec.closingBooked, ok: true, holder: s.holder, account: s.account };
        S.parts.push({ from: s.from, to: s.to, opening: sec.opening, closing: sec.closing, ok: sec.ok, file: s.file });
        S.entries.push(...es);
        S.from = S.from < s.from ? S.from : s.from;
        if (s.to >= S.to) { S.to = s.to; S.closing = sec.closing; S.closingBooked = sec.closingBooked; }
        if (s.from <= S.from) S.opening = sec.opening;
        if (!sec.ok) S.ok = false;
      }
    }
    // continuità dei saldi tra un estratto e il successivo (N26: il saldo finale di un mese è l'iniziale del seguente)
    for (const S of Object.values(set.sections)) {
      if (S.bank !== 'n26') continue;
      S.parts.sort((a, b) => (a.from < b.from ? -1 : 1));
      for (let i = 1; i < S.parts.length; i++) {
        const a = S.parts[i - 1], b = S.parts[i];
        if (a.closing != null && b.opening != null && a.closing !== b.opening) { S.ok = false; warnings.push(`${S.label}: il saldo finale del ${fmtIso(a.to)} non coincide con l'iniziale del ${fmtIso(b.from)} (manca un mese?)`); }
        else if (dayDiff(b.from, a.to) > 1) { S.ok = false; warnings.push(`${S.label}: mancano i giorni tra il ${fmtIso(a.to)} e il ${fmtIso(b.from)}`); }
      }
    }
    // id stabili: banca|sezione|data|importo|descrizione|n-esimo uguale
    for (const S of Object.values(set.sections)) {
      S.entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      const seen = new Map();
      for (const e of S.entries) {
        const base = [S.bank, S.sec, e.date, e.cents, norm(e.desc).slice(0, 40)].join('|');
        const n = (seen.get(base) || 0) + 1; seen.set(base, n);
        e.id = base + '|' + n; e.sectionKey = S.key; e.bank = S.bank;
      }
      set.entries.push(...S.entries);
    }
    set.holder = [...new Set(used.flatMap((s) => nameTokens(s.holder)))];
    pairInternal(set);
    return set;
  }

  function label(bank, sec) {
    if (bank === 'bper') return 'Bper · conto corrente';
    if (sec === 'conto') return 'N26 · conto principale';
    return 'N26 · Spazio ' + sec.replace(/^spazio:/, '');
  }

  // Abbina le due metà di un giro interno (N26: conto <-> Spazio, Spazio <-> Spazio; Bper <-> N26 a nome proprio)
  function pairInternal(set) {
    const n26 = set.entries.filter((e) => e.bank === 'n26');
    const spaces = new Set(Object.values(set.sections).filter((s) => s.bank === 'n26' && s.sec.startsWith('spazio:')).map((s) => s.sec.slice(7)));
    const spaceOf = (e) => e.section.startsWith('spazio:') ? e.section.slice(7) : null;
    for (const e of n26) {
      const m = /^(Da|A) (.+)$/.exec(e.desc);
      e.link = null;
      if (!m) continue;
      const other = m[2].trim();
      if (other === 'Conto' ? spaceOf(e) : spaces.has(other)) e.link = { dir: m[1] === 'Da' ? 'in' : 'out', other };
    }
    let pairs = 0, orphans = 0;
    const pool = n26.filter((e) => e.link);
    for (const e of pool) {
      if (e.paired) continue;
      const mySpace = spaceOf(e);
      // controparte: sezione indicata dalla descrizione, importo opposto, stessa data (±1 giorno), che punta a me
      const cs = e.link.other === 'Conto' ? 'conto' : 'spazio:' + e.link.other;
      const c = pool.find((x) => !x.paired && x !== e && x.section === cs && x.cents === -e.cents && Math.abs(dayDiff(x.date, e.date)) <= 1
        && (mySpace ? x.link.other === mySpace : x.link.other === 'Conto'));
      if (!c) { orphans++; continue; }
      e.paired = c; c.paired = e; pairs++;
    }
    for (const e of pool) if (!e.paired) e.link.orphan = true;
    set.stats = { pairs, orphans };
    // Bper <-> N26: bonifici a nome proprio, stesso importo opposto, entro 3 giorni
    const bper = set.entries.filter((e) => e.bank === 'bper'), conto = n26.filter((e) => e.section === 'conto' && !e.link);
    const own = (txt) => { const t = nameTokens(txt); return set.holder.length >= 2 && set.holder.every((x) => t.includes(x)); };
    let cross = 0;
    for (const b of bper) {
      if (b.paired || !/BONIFICO|VERSAMENTO|TRASFERIMENTO/i.test(b.bankCat + ' ' + b.desc)) continue;
      const c = conto.find((x) => !x.paired && x.cents === -b.cents && Math.abs(dayDiff(x.date, b.date)) <= 3 && (own(x.desc) || own(b.text)));
      if (c) { b.paired = c; c.paired = b; cross++; }
    }
    set.stats.cross = cross;
  }

  /* ---------- testo breve per il movimento ---------- */
  const title = (s) => s.replace(/\s+/g, ' ').trim();
  function noteFor(e) {
    if (e.bank === 'bper') {
      const t = e.text || e.desc;
      let m;
      if ((m = /^ADDEBITO SDD\s+(.+?)(?:\s+(?:S\.a\.r\.l\.|S\.p\.A\.|S\.r\.l\.).*)?$/i.exec(e.desc))) return title(m[1]);
      if (/^COMMISSIONI\s+(.+)$/i.test(e.desc)) return 'Commissioni ' + title(/^COMMISSIONI\s+(.+)$/i.exec(e.desc)[1]);
      if (e.cents > 0 && (m = /o\/c:\s*(.+?)(?:\s+(?:ABI-CAB|Num\.|a favore|Cosi|Ordinante)(?=[\s:]|$)|$)/i.exec(t))) return title(m[1]);
      if ((m = /a favore di (.+?)\s+(?:D\.I\.\s+)?EUR\b/i.exec(t))) return title(m[1]);
      if (/^IMPOSTA DI BOLLO/i.test(e.desc)) return 'Imposta di bollo';
      return title(e.desc);
    }
    return title(e.desc);
  }

  /* ---------- suggerimento categoria dallo storico ---------- */
  const STOP = new Set(['spa', 'srl', 'sarl', 'europe', 'italia', 'italy', 'com', 'www', 'the', 'and', 'bill', 'sdd', 'addebito', 'commissioni', 'pagamento', 'bonifico', 'carta', 'mastercard']);
  const toks = (s) => norm(s).replace(/[^a-zà-ú ]+/g, ' ').split(' ').filter((x) => x.length >= 4 && !STOP.has(x));
  function makeSuggester(data) {
    const byTok = new Map(), byAmt = new Map(), months = new Map(), byAny = new Map(), monthsAny = new Map();
    const bump = (m, k, cat) => { let o = m.get(k); if (!o) m.set(k, o = new Map()); o.set(cat, (o.get(cat) || 0) + 1); };
    for (const t of data.transactions) {
      if ((t.kind !== 'out' && t.kind !== 'in') || !t.splits || t.splits.length !== 1 || !t.splits[0].categoryId) continue;
      const cat = t.splits[0].categoryId;
      for (const k of new Set(toks(t.note))) bump(byTok, t.kind + '|' + k, cat);
      const ak = t.kind + '|' + t.accountId + '|' + t.cents;
      bump(byAmt, ak, cat);
      if (!months.has(ak)) months.set(ak, new Set());
      months.get(ak).add(msToIso(t.date).slice(0, 7));
      const ay = t.kind + '|' + t.cents;
      bump(byAny, ay, cat);
      if (!monthsAny.has(ay)) monthsAny.set(ay, new Set());
      monthsAny.get(ay).add(msToIso(t.date).slice(0, 7));
    }
    const best = (o, minN, minShare) => {
      if (!o) return null;
      let tot = 0, top = null, topN = 0;
      for (const [c, n] of o) { tot += n; if (n > topN) { top = c; topN = n; } }
      return topN >= minN && topN / tot >= minShare ? top : null;
    };
    // ritorna categoryId o null
    return (kind, accountId, centsAbs, text) => {
      for (const k of toks(text)) { const c = best(byTok.get(kind + '|' + k), 3, 0.8); if (c) return c; }
      const ak = kind + '|' + accountId + '|' + centsAbs;
      // stesso importo ripetuto in almeno 3 mesi diversi (abbonamenti, bollette) e sempre nella stessa categoria
      const c1 = months.has(ak) && months.get(ak).size >= 3 ? best(byAmt.get(ak), 4, 0.9) : null;
      if (c1) return c1;
      // stessa cifra su un altro conto (es. abbonamento passato da un conto all'altro): serve più prova
      const ay = kind + '|' + centsAbs;
      return monthsAny.has(ay) && monthsAny.get(ay).size >= 6 ? best(byAny.get(ay), 8, 0.95) : null;
    };
  }

  /* ---------- collegamento ai conti dell'app ---------- */
  const eff = (t, id) => {
    if (t.kind === 'out') return t.accountId === id ? -t.cents : 0;
    if (t.kind === 'in' || t.kind === 'adj') return t.accountId === id ? t.cents : 0;
    if (t.kind === 'xfer') return (t.accountId === id ? -t.cents : 0) + (t.toAccountId === id ? t.toCents : 0);
    return 0;
  };
  function balanceAt(data, id, isoDay) { // saldo a fine giornata isoDay (null = oggi, tutto)
    const a = data.accounts.find((x) => x.id === id);
    let b = a ? a.openingCents || 0 : 0;
    for (const t of data.transactions) if (!isoDay || msToIso(t.date) <= isoDay) b += eff(t, id);
    return b;
  }
  // proposta di collegamento: nome contenente quello della sezione; se più candidati, vince quello il cui saldo
  // all'inizio del periodo coincide al centesimo con il saldo iniziale dell'estratto
  function suggestMapping(set, data) {
    const out = {};
    for (const S of Object.values(set.sections)) {
      const want = S.bank === 'bper' ? 'bper' : S.sec === 'conto' ? 'n26' : S.sec.replace(/^spazio:/, '').toLowerCase();
      const cands = data.accounts.filter((a) => norm(a.name).includes(want) && !(S.bank === 'n26' && S.sec !== 'conto' && norm(a.name) === 'n26'));
      // punteggio = quante volte il saldo dell'app coincide al centesimo con quello dell'estratto (inizio periodo e fine di ogni mese)
      const dayBefore = msToIso(isoToMs(S.from) - 864e5);
      const score = (a) => (S.opening != null && balanceAt(data, a.id, dayBefore) === S.opening ? 1 : 0)
        + S.parts.filter((q) => q.closing != null && balanceAt(data, a.id, q.to) === q.closing).length;
      let pick = null, top = 0;
      for (const a of cands) { const sc = score(a) * 2 + (a.archived ? 0 : 1) / 2; if (score(a) > 0 && sc > top) { top = sc; pick = a; } }
      if (!pick) { const act = cands.filter((a) => !a.archived); if (act.length === 1) pick = act[0]; }
      out[S.key] = pick ? pick.id : (S.bank === 'n26' && S.sec !== 'conto' ? null : 'new'); // gli Spazi senza un tuo conto non creano conti nuovi
    }
    return out;
  }
  // inizio predefinito: giorno dopo l'ultimo movimento registrato a mano su quel conto (mai prima dell'inizio dell'estratto)
  function suggestStart(set, data, mapping) {
    const out = {};
    for (const S of Object.values(set.sections)) {
      const id = mapping[S.key];
      let last = null;
      if (id && id !== 'new') for (const t of data.transactions) if (!t.auto && (t.accountId === id || t.toAccountId === id)) { const d = msToIso(t.date); if (!last || d > last) last = d; }
      const next = last ? msToIso(isoToMs(last) + 864e5) : S.from;
      out[S.key] = id === 'new' ? S.from : next > S.from ? next : S.from;
    }
    const mainSec = set.sections['n26|conto'];
    if (mainSec) for (const S of Object.values(set.sections)) if (S.bank === 'n26' && S.sec !== 'conto' && mapping[S.key] === 'new') out[S.key] = out[mainSec.key] > S.from ? out[mainSec.key] : S.from;
    // gli Spazi N26 partono come il conto principale (i giri sono importi tondi, riconosciuti uno a uno)
    if (mainSec) for (const S of Object.values(set.sections)) if (S.bank === 'n26' && S.sec !== 'conto' && mapping[S.key] !== 'new' && out[mainSec.key] < out[S.key]) out[S.key] = out[mainSec.key] > S.from ? out[mainSec.key] : S.from;
    return out;
  }

  /* ---------- piano di importazione ---------- */
  // cfg: { map: {sectionKey: accountId|'new'|null}, start: {sectionKey: iso}, newName: {sectionKey: nome} }
  function plan(set, data, cfg, uidFn) {
    const uid = uidFn || (() => 'T' + Math.random().toString(36).slice(2) + Date.now().toString(36));
    const suggest = makeSuggester(data);
    const accById = new Map(data.accounts.map((a) => [a.id, a]));
    const res = { rounding: 0, roundups: { n: 0, sum: 0 }, add: [], remove: [], replaced: [], present: [], skipped: [], newAccounts: [], adjust: [], leftover: [], balances: [], counts: {}, warnings: [] };

    // conti nuovi
    const mapId = {};
    for (const S of Object.values(set.sections)) {
      const m = cfg.map[S.key];
      if (m === 'new') {
        // il conto nuovo parte dal saldo che l'estratto aveva il giorno prima della data di inizio scelta
        const st = (cfg.start && cfg.start[S.key]) || S.from;
        const opening = (S.opening || 0) + S.entries.filter((e) => e.date < st).reduce((a, e) => a + e.cents, 0);
        const a = { id: uid(), name: (cfg.newName && cfg.newName[S.key]) || S.label, kind: 'conto', currency: 'EUR', openingCents: opening, openingDate: isoToMs(st) - 864e5, archived: S.closing === 0, order: 100 + res.newAccounts.length, ext: { src: 'stmt' } };
        res.newAccounts.push(a); mapId[S.key] = a.id; accById.set(a.id, a);
      } else mapId[S.key] = m || null;
    }
    const startOf = (key) => cfg.start[key] || set.sections[key].from;
    const endOf = (key) => set.sections[key].to;

    // movimenti già presenti: importati prima da estratto, oppure inseriti a mano
    const knownKs = new Set();
    for (const t of data.transactions) for (const k of (t.ext && t.ext.ks) || []) knownKs.add(k);
    const manual = new Map(); // accountId -> [{t, used}]
    const autos = [];
    for (const t of data.transactions) {
      if (t.ext && t.ext.ks) continue;
      if (t.auto) { autos.push({ t, used: false }); continue; }
      for (const id of new Set([t.accountId, t.toAccountId])) { if (!id) continue; if (!manual.has(id)) manual.set(id, []); manual.get(id).push({ t, used: false, id }); }
    }
    const findManual = (accId, e, alt) => {
      let best = null;
      for (const c of manual.get(accId) || []) {
        if (c.used || c.t.kind === 'adj') continue;
        const ef = eff(c.t, accId);
        if (ef !== e.cents && ef !== alt) continue;
        const dd = Math.abs(dayDiff(msToIso(c.t.date), e.date));
        if (dd <= 4 && (!best || dd < best.dd)) best = { c, dd };
      }
      return best && best.c;
    };

    // unità: coppie (giri interni) o movimenti singoli, in ordine di data
    const units = []; const seen = new Set();
    for (const e of set.entries) {
      if (seen.has(e)) continue; seen.add(e);
      if (e.paired) { seen.add(e.paired); const [o, i] = e.cents < 0 ? [e, e.paired] : [e.paired, e]; units.push({ type: 'pair', out: o, in: i, date: o.date < i.date ? o.date : i.date }); }
      else units.push({ type: 'single', e, date: e.date });
    }
    units.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    const inScope = (e) => mapId[e.sectionKey] && e.date >= startOf(e.sectionKey) && e.date <= endOf(e.sectionKey);
    const mkTx = (o) => ({ id: uid(), kind: 'out', date: isoToMs(o.date), accountId: null, cents: 0, toAccountId: null, toCents: 0, splits: [], note: '', auto: false, planId: null, pending: true, atts: [], ...o.f, ext: { src: 'stmt', ks: o.ks } });
    const findAuto = (kind, accIds, absA, absB, date, orXfer) => {
      let best = null;
      for (const a of autos) {
        const t = a.t;
        if (a.used) continue;
        const asXfer = orXfer && t.kind === 'xfer' && kind === 'out' && t.accountId === accIds[0];
        if (!asXfer && t.kind !== kind) continue;
        if (!asXfer && (kind === 'xfer' ? !(t.accountId === accIds[0] && t.toAccountId === accIds[1]) : t.accountId !== accIds[0])) continue;
        const dc = Math.abs(t.cents - absA) + (kind === 'xfer' && !asXfer ? Math.abs(t.toCents - absB) : 0);
        const dd = Math.abs(dayDiff(msToIso(t.date), date));
        if (dc > 100 || dd > 12) continue;
        if (!best || dd + dc / 100 < best.score) best = { a, score: dd + dc / 100 };
      }
      return best && best.a;
    };
    const inherit = (a, f) => { // il previsto lascia al movimento reale categoria e nota
      a.used = true; res.remove.push(a.t.id); res.replaced.push(a.t.id);
      f.splits = a.t.splits ? a.t.splits.map((s) => ({ categoryId: s.categoryId, cents: s.cents })) : [];
      if (a.t.note) f.note = a.t.note;
      f.planId = a.t.planId || null;
    };

    for (const u of units) {
      if (u.type === 'single') {
        const e = u.e;
        if (!inScope(e)) { res.skipped.push({ e, why: 'fuori periodo' }); continue; }
        if (knownKs.has(e.id)) { res.present.push({ e, why: 'già importato' }); continue; }
        const accId = mapId[e.sectionKey];
        const kind = e.cents < 0 ? 'out' : 'in', exactAbs = Math.abs(e.cents);
        // spese arrotondate per eccesso all'euro (6,99 → 7; 3,11 → 4), come le registri a mano; le entrate restano esatte
        const abs = kind === 'out' && cfg.round && cfg.round[e.sectionKey] ? Math.ceil(exactAbs / 100) * 100 : exactAbs;
        const mt = findManual(accId, e, kind === 'out' ? -abs : abs);
        if (mt) { mt.used = true; res.present.push({ e, t: mt.t, why: 'già registrato' }); continue; }
        const f = { kind, accountId: accId, cents: abs, note: noteFor(e), splits: [] };
        const a = findAuto(kind, [accId], abs, 0, e.date, true);
        if (a) {
          const keep = { note: f.note }; inherit(a, f); if (!f.note) f.note = keep.note;
          if (a.t.kind === 'xfer') { f.kind = 'xfer'; f.toAccountId = a.t.toAccountId; f.toCents = a.t.toCents === a.t.cents ? abs : a.t.toCents; }
        } else { const c = suggest(kind, accId, abs, noteFor(e) + ' ' + (e.bankCat || '')); if (c) f.splits = [{ categoryId: c, cents: abs }]; }
        if (f.splits.length && !f.splits[0].cents) f.splits[0].cents = abs;
        if (f.splits.length === 1) f.splits[0].cents = abs;
        const tx = mkTx({ date: e.date, f, ks: [e.id] });
        if (e.status === 'pending') tx.note = (tx.note ? tx.note + ' · ' : '') + 'da contabilizzare';
        if (kind === 'out') res.rounding += abs - exactAbs;
        res.add.push({ tx, e });
      } else {
        const o = u.out, i = u.in;
        const lo = inScope(o), li = inScope(i);
        const aO = mapId[o.sectionKey], aI = mapId[i.sectionKey];
        const known = knownKs.has(o.id) || knownKs.has(i.id);
        if (known) { res.present.push({ e: o, why: 'già importato' }); continue; }
        if (!lo && !li) { res.skipped.push({ e: o, why: 'fuori periodo' }); continue; }
        // «Regola per arrotondare» di N26 (pochi centesimi verso lo Spazio Arrotondamento) senza un conto tuo: li sostituisce l'arrotondamento all'euro
        const ruSide = [o, i].find((x) => x.section === 'spazio:Arrotondamento');
        if (ruSide && !mapId[ruSide.sectionKey] && Math.abs(o.cents) < 100) { res.roundups.n++; res.roundups.sum += (o.section === 'conto' ? o : i).cents; res.skipped.push({ e: o, why: 'arrotondamento' }); continue; }
        // ogni metà conta solo se il suo conto è collegato, la data è nel periodo scelto e non è già registrata a mano
        const mo = lo ? findManual(aO, o) : null, mi = li ? findManual(aI, i) : null;
        if (mo) mo.used = true; if (mi) mi.used = true;
        const needO = lo && !mo, needI = li && !mi;
        if (needO && needI) {
          const abs = Math.abs(o.cents), absI = i.cents;
          const f = { kind: 'xfer', accountId: aO, toAccountId: aI, cents: abs, toCents: absI, note: '', splits: [] };
          const a = findAuto('xfer', [aO, aI], abs, absI, u.date);
          if (a) inherit(a, f);
          const tx = mkTx({ date: u.date, f, ks: [o.id, i.id] }); tx.pending = false;
          res.add.push({ tx, e: o, pair: i });
        } else if (needO || needI) {
          const e = needO ? o : i, accId = needO ? aO : aI;
          const kind = e.cents < 0 ? 'out' : 'in', abs = Math.abs(e.cents);
          const f = { kind, accountId: accId, cents: abs, note: noteFor(e), splits: [] };
          const a = findAuto(kind, [accId], abs, 0, e.date);
          if (a) { const n = f.note; inherit(a, f); if (!f.note) f.note = n; }
          const tx = mkTx({ date: e.date, f, ks: [e.id] });
          res.add.push({ tx, e, half: true });
        } else res.present.push({ e: o, why: 'già registrato' });
      }
    }

    // previsti dall'app (ricorrenze) che la banca non ha confermato, dentro il periodo coperto
    for (const a of autos) {
      if (a.used) continue;
      const t = a.t, d = msToIso(t.date);
      const ids = [t.accountId, t.toAccountId].filter(Boolean);
      const hit = Object.values(set.sections).some((S) => ids.includes(mapId[S.key]) && d >= startOf(S.key) && d <= S.to);
      if (hit) res.leftover.push(t);
    }

    // controllo saldi a fine estratto: saldo dell'app dopo l'importazione (senza i "previsti non avvenuti") vs saldo banca
    const after = { accounts: [...data.accounts, ...res.newAccounts], transactions: [...data.transactions.filter((t) => !res.remove.includes(t.id) && !res.leftover.includes(t)), ...res.add.map((x) => x.tx)] };
    for (const S of Object.values(set.sections)) {
      const id = mapId[S.key]; if (!id || S.closing == null) continue;
      const have = balanceAt(after, id, S.to);
      res.balances.push({ key: S.key, label: S.label, accountId: id, app: have, bank: S.closing, diff: S.closing - have, to: S.to, isNew: !accById.get(id) || res.newAccounts.some((a) => a.id === id) });
    }
    res.counts = { add: res.add.length, xfers: res.add.filter((x) => x.tx.kind === 'xfer').length, present: res.present.length, skipped: res.skipped.length, replaced: res.replaced.length, leftover: res.leftover.length };
    res.mapId = mapId; res.after = after;
    return res;
  }

  // rettifica che porta il saldo dell'app a quello della banca
  function adjustTx(b, uidFn) {
    return { id: (uidFn || (() => 'A' + Date.now()))(), kind: 'adj', date: isoToMs(b.to), accountId: b.accountId, cents: b.diff, toAccountId: null, toCents: 0, splits: [], note: 'Rettifica al saldo dell\'estratto conto del ' + fmtIso(b.to), auto: false, planId: null, pending: true, atts: [], ext: { src: 'stmt-adj' } };
  }

  // arrotondamento all'euro per eccesso: predefinito per N26 (come registri a mano), non per Bper (lì gli importi sono esatti)
  const suggestRound = (set) => Object.fromEntries(Object.values(set.sections).map((S) => [S.key, S.bank === 'n26' && S.sec === 'conto']));
  // Due conti con differenza uguale e opposta (±1 €) = quasi certamente un giro tra i due registrato male o mancante:
  // meglio registrare il giro che mettere due rettifiche. balances: [{key,accountId,diff,isNew,label}]
  function suggestFix(balances) {
    const c = balances.filter((b) => b.diff !== 0 && !b.isNew);
    for (const inflow of c.filter((b) => b.diff > 0)) for (const out of c.filter((b) => b.diff < 0)) {
      if (inflow.accountId === out.accountId || Math.abs(inflow.diff + out.diff) > 100 || -out.diff < 100) continue;
      return { fromKey: out.key, toKey: inflow.key, from: out.accountId, to: inflow.accountId, cents: -out.diff, fromLabel: out.label, toLabel: inflow.label };
    }
    return null;
  }
  const fixTx = (f, iso, uidFn) => ({ id: (uidFn || (() => 'F' + Date.now()))(), kind: 'xfer', date: isoToMs(iso), accountId: f.from, cents: f.cents, toAccountId: f.to, toCents: f.cents, splits: [], note: 'Giro mancante trovato confrontando gli estratti', auto: false, planId: null, pending: true, atts: [], ext: { src: 'stmt-fix' } });
  return { suggestFix, fixTx, suggestRound, cents, itemsToLines, pdfToLines, detect, parseN26, parseBper, parseLines, combine, suggestMapping, suggestStart, plan, adjustTx, balanceAt, makeSuggester, noteFor, isoToMs, msToIso, fmtIso, dayDiff, eff };
})();
if (typeof module !== 'undefined') module.exports = { Statements };
