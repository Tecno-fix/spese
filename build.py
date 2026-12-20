#!/usr/bin/env python3
"""Impacchetta l'app in dist/ (cartella da pubblicare su un hosting statico)."""
import base64, hashlib, os, re, shutil, subprocess, sys
root = os.path.dirname(os.path.abspath(__file__))
rd = lambda *p: open(os.path.join(root, *p), encoding='utf-8').read()
order = ['util.js', 'recur.js', 'importer.js', 'calc.js', 'statements.js', 'store.js', 'ui-core.js', 'ui-views.js', 'ui-data.js', 'ui-statements.js', 'main.js']
app = '\n;\n'.join(rd('src', f) for f in order)
for _n in ('Importer', 'Calc', 'Statements'):
    app = app.replace("if (typeof module !== 'undefined') module.exports = { %s };" % _n, '')
sqljs = rd('vendor', 'sql-wasm.js').replace('</script', '<\\/script')
wasm = base64.b64encode(open(os.path.join(root, 'vendor', 'sql-wasm.wasm'), 'rb').read()).decode()
html = rd('src', 'index.template.html')
for k, v in {'/*CSS*/': rd('src', 'styles.css'), '/*WASM*/': wasm, '/*SQLJS*/': sqljs, '/*APP*/': app.replace('</script', '<\\/script')}.items():
    assert k in html, k
    html = html.replace(k, v)
ver = hashlib.sha1(html.encode()).hexdigest()[:10]
out = os.path.join(root, 'docs'); shutil.rmtree(out, ignore_errors=True); os.makedirs(out)
open(os.path.join(out, 'index.html'), 'w', encoding='utf-8').write(html)
open(os.path.join(out, 'sw.js'), 'w').write(rd('assets', 'sw.js').replace('__VERSION__', ver))
shutil.copy(os.path.join(root, 'assets', 'manifest.webmanifest'), out)
for f in ['icon-180.png', 'icon-192.png', 'icon-512.png']:
    p = os.path.join(root, 'assets', f)
    if os.path.exists(p): shutil.copy(p, out)
    else: print('manca', f, '(esegui make-icons.js)', file=sys.stderr)
for f in ['pdf.min.js', 'pdf.worker.min.js']:  # lettore PDF, caricato solo quando serve (e messo in cache per l'uso offline)
    shutil.copy(os.path.join(root, 'vendor', 'pdfjs', f), out)
open(os.path.join(out, '.nojekyll'), 'w').close()
print(f'docs/index.html {len(html)/1048576:.2f} MB  versione {ver}')
