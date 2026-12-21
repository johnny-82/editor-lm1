// Genera le etichette Multitesto di prova in prova_lmt/ (solo testo e linee). Uso: node web/test/crea_lmt.js
// DUEPAG.LMT: 2 pagine da 50×80 mm, passo 200. La Swing4ie la rifiuta: «E79 Misure o Passi di Stampa non Coerenti».
// T1…T6: varianti per capire quale misura non le va bene.
const fs = require('fs'), path = require('path');
const LM1 = require('../js/lm1.js');
const dir = path.join(__dirname, 'prova_lmt');

// length e pitch in mm; pages = pagine diverse, prints = ripetizioni della stessa pagina (solo per i .LM1)
const FILES = [
  { name: 'DUEPAG.LMT', length: 80, pitch: 200, pages: 2 },
  { name: 'T1_R90.LMT', length: 80, pitch: 200, pages: 2, orient: 1 },
  { name: 'T2_P160.LMT', length: 80, pitch: 160, pages: 2 },
  { name: 'T3_P100.LMT', length: 80, pitch: 100, pages: 2 },
  { name: 'T4_C100.LMT', length: 30, pitch: 100, pages: 2 },
  { name: 'T5_C40.LMT', length: 30, pitch: 40, pages: 2 },
  { name: 'T6_X2.LM1', length: 30, pitch: 40, pages: 1, prints: 2 },
];

function page(f, k) {
  const doc = LM1.newDocument(50, f.length, f.orient || 3);
  doc.copies = doc.prints = f.prints || f.pages;
  doc.pitch10 = f.pitch * 10; doc.pitch8 = f.pitch * 8;
  const add = o => doc.items.push(Object.assign({ id: LM1.newId(), rot: 1 }, o));
  const text = (x, y, size, t) => add({ type: 'text', align: 1, x, y, font: 1, fcmd: 'F', flags: '01000', size, rev: '0', text: t });
  const e = f.length * 5 - 30, x = -e + 30, small = f.length < 60; // e = bordo del riquadro, 3 mm dentro la pagina
  add({ type: 'line', x1: -e, y1: -220, x2: e, y2: 220, th: 5 }); // riquadro
  text(x, 170, small ? 800 : 1200, (small ? 'P' : 'PAGINA ') + k);
  text(x, -20, small ? 250 : 400, f.name === 'DUEPAG.LMT' ? `${k} di ${f.pages} - prova multitesto` : f.name.replace(/\..*/, ''));
  // k tacche in basso: la pagina si riconosce anche se il testo si legge male
  for (let i = 0; i < k; i++) add({ type: 'line', x1: x + i * 60, y1: -190, x2: x + 40 + i * 60, y2: -150, th: 20 });
  return doc;
}

(async () => {
  fs.mkdirSync(dir, { recursive: true });
  for (const f of FILES) {
    const pages = Array.from({ length: f.pages }, (_, i) => page(f, i + 1));
    const out = f.pages > 1 ? await LM1.serializePages(pages) : await LM1.serialize(pages[0]);
    fs.writeFileSync(path.join(dir, f.name), out);
    console.log(f.name, out.length, 'byte');
  }
})();
