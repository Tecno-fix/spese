# Spese

App per tracciare le spese, pensata per iPhone (web app installabile, funziona offline).
I dati restano **solo sul dispositivo** (IndexedDB). Nessun server, nessun account.

## Contenuto
- `docs/` → la cartella da pubblicare su un hosting statico HTTPS (index.html, sw.js, manifest, icone)
- `src/` → sorgenti (JS senza dipendenze, CSS, template)
- `vendor/` → sql.js (SQLite in WebAssembly) per leggere i backup `.back` di Money Pro; `vendor/pdfjs/` → pdf.js 3.11 (Apache-2.0) per leggere gli estratti conto PDF, caricato solo quando serve
- `build.py` → rigenera `docs/`  ·  `make-icons.js` → rigenera le icone
- `test/` → collaudi (importazione, calcoli, interfaccia end-to-end)

## Installazione su iPhone
1. Pubblica `docs/` (GitHub Pages, Cloudflare Pages, Netlify…) e apri l'indirizzo **in Safari**.
2. Condividi → «Aggiungi alla schermata Home».
3. Apri l'app **dalla schermata Home** (l'archivio dell'app installata è separato da quello di Safari)
   e importa lì il backup: Altro → Backup e importazione → Scegli file… (il `.back` di Money Pro).
4. Controlla che i saldi mostrati nell'anteprima coincidano con quelli di Money Pro, poi conferma.
5. Fai un backup subito: Altro → Backup → Esporta, e salvalo in «File» / iCloud Drive.

## Come sono letti i dati di Money Pro
- Tipi: 0 spesa · 1 entrata · 2 trasferimento · 3 versamento su conto investimento · 6 rata di prestito ·
  7 saldo iniziale del conto · 8 rettifica. Le righe cancellate non vengono importate.
- Saldo = saldo iniziale (tipo 7) + movimenti. Il campo `balance.sum` di Money Pro è una fotografia
  vecchia e **non** viene usato.
- Importi in centesimi interi (nessun errore di arrotondamento).

## Importare gli estratti conto (PDF)
Altro → «Importa da estratto conto (PDF)». Si scelgono uno o più PDF (N26 mensili con gli Spazi, Bper «elenco movimenti»);
la lettura avviene sul telefono, nessun file viene inviato altrove.
- **Controllo di quadratura**: ogni estratto viene accettato solo se i movimenti letti sommano esattamente
  ai saldi dichiarati (N26: saldo precedente + movimenti = nuovo saldo, e anche entrate/uscite; Bper: riga TOTALE e
  disponibile = contabile + «da contabilizzare»). Più estratti N26 devono essere consecutivi (saldo finale = iniziale del successivo).
- **Giri interni**: conto ↔ Spazi N26 e bonifici tra N26 e Bper a nome proprio diventano un unico trasferimento (non spesa + entrata).
- **Niente duplicati**: si importa dal giorno dopo l'ultimo movimento registrato a mano (modificabile per conto); un movimento
  già inserito a mano con lo stesso importo (±4 giorni) non viene ricreato; rimportare lo stesso estratto non aggiunge nulla.
- **Previsti**: un movimento generato da una ricorrenza che la banca conferma (stesso conto, importo entro 1 €, entro 12 giorni)
  viene sostituito da quello reale mantenendo categoria e nota; quelli non confermati si propongono per l'eliminazione.
- **Categorie**: suggerite solo dallo storico ripetuto e coerente (stesso nome 3+ volte con ≥80 % nella stessa categoria,
  oppure stessa cifra in 3+ mesi); gli altri restano senza categoria. Tutto entra come «da rivedere» (tranne i giri).
- **Controllo saldi** a fine estratto, al centesimo, con rettifica opzionale per allineare le differenze storiche.
- Prima di scrivere viene salvata una copia di sicurezza; l'operazione è atomica (tutto o niente).
- pdf.js è usato con `isEvalSupported: false` (mitigazione di CVE-2024-4367 per la serie 3.x); i PDF sono comunque solo i tuoi.

## Test
    node test/statements.js                          # lettura estratti e piano di importazione (dati inventati)
    python3 -m http.server 8765 --directory docs &
    node test/import-real.js <file.back> out.json     # importazione + riepilogo
    node test/e2e-main.js <file.back> <cartella-screenshot> out-data.json
