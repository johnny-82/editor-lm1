// Verifica delle etichette a più pagine (.LMT): node web/test/multipagina.js [file.LMT ...]
const assert = require('assert'), fs = require('fs'), path = require('path');
const LM1 = require('../js/lm1.js');
(async () => {
  const files = [path.join(__dirname, 'prova_lmt/DUEPAG.LMT'), ...process.argv.slice(2)];
  for (const f of files) {
    const buf = fs.readFileSync(f), pages = await LM1.parsePages(buf);
    assert(pages.length > 1, f);
    assert(pages.every(p => p.checksumOk), 'checksum ' + f);
    assert.equal(Buffer.compare(Buffer.from(await LM1.serializePages(pages)), buf), 0, 'diverso: ' + f);
    console.log(path.basename(f), pages.length, 'pagine, identico');
  }
  // il byte 0x15 sono le stampe per passata: 4 stampe non vuol dire 4 pagine
  const doc = LM1.newDocument(15, 50, 1);
  doc.copies = 4;
  const one = await LM1.serialize(doc), re = await LM1.parsePages(one);
  assert.equal(re.length, 1); assert.equal(re[0].copies, 4);
  assert.deepEqual(await LM1.serializePages(re), one);
  // pagina aggiunta, poi tolta
  const base = (await LM1.parsePages(fs.readFileSync(files[0])))[0];
  const add = LM1.newPageFrom(base, true);
  base.uid = 'x';
  assert.equal(LM1.newPageFrom(base, true).uid, undefined, 'ogni pagina ha il suo uid');
  assert.equal(add.items.length, base.items.length);
  assert(add.items.every((it, k) => it !== base.items[k] && it.id !== base.items[k].id));
  const three = await LM1.parsePages(await LM1.serializePages([base, add, LM1.newPageFrom(base, false)]));
  assert.deepEqual(three.map(p => [p.copies, p.checksumOk]), [[3, true], [3, true], [3, true]]);
  console.log('multipagina OK');
})().catch(e => { console.error(e); process.exit(1); });
