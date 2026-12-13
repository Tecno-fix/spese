// Carica i moduli (script globali) in un contesto isolato per i test in Node
const vm = require('vm'), fs = require('fs'), path = require('path');
module.exports = function load(extra = {}) {
  const ctx = vm.createContext({ TextDecoder, TextEncoder, console, crypto: require('crypto').webcrypto, Math, Date, Number, Intl, Map, Set, Uint8Array, ...extra });
  const src = ['util.js', 'recur.js', 'importer.js', 'calc.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8')).join('\n;\n');
  vm.runInContext(src + '\n;this.__m = { Money, Dt, Recur, Importer, Calc };', ctx);
  return ctx.__m;
};
