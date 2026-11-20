// Verifica: parse -> serialize senza modifiche deve ridare il file identico
const fs = require('fs'), path = require('path');
const LM1 = require('../js/lm1.js');
(async () => {
  const dir = process.argv[2];
  let ok = true;
  for (const f of fs.readdirSync(dir).filter(f => /\.lm1$/i.test(f))) {
    const buf = fs.readFileSync(path.join(dir, f));
    const doc = await LM1.parse(buf);
    const out = await LM1.serialize(doc);
    const same = Buffer.compare(Buffer.from(out), buf) === 0;
    const raw = doc.items.filter(i => i.type === 'raw');
    const counts = {};
    doc.items.forEach(i => counts[i.type] = (counts[i.type] || 0) + 1);
    console.log(f.padEnd(24), same ? 'IDENTICO' : 'DIVERSO', 'checksumOk=' + doc.checksumOk, JSON.stringify(counts),
      raw.map(r => r.reason + ': ' + r.src[0].slice(0, 40)).join(' | '));
    if (!same) {
      ok = false;
      for (let k = 0; k < Math.max(out.length, buf.length); k++) if (out[k] !== buf[k]) { console.log('  primo byte diverso @', k.toString(16), out[k], buf[k], 'len', out.length, buf.length); break; }
    }
  }
  process.exit(ok ? 0 : 1);
})();
