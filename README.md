# Spese

App per tracciare le spese, pensata per iPhone (web app installabile, funziona offline).
I dati restano **solo sul dispositivo** (IndexedDB). Nessun server, nessun account.

## Contenuto
- `docs/` → la cartella da pubblicare su un hosting statico HTTPS (index.html, sw.js, manifest, icone)
- `src/` → sorgenti (JS senza dipendenze, CSS, template)
- `vendor/` → sql.js (SQLite in WebAssembly) per leggere i backup `.back` di Money Pro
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

## Test
    python3 -m http.server 8765 --directory docs &
    node test/import-real.js <file.back> out.json     # importazione + riepilogo
    node test/e2e-main.js <file.back> <cartella-screenshot> out-data.json
