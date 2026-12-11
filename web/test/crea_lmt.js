// Genera prova_lmt/DUEPAG.LMT: etichetta Multitesto di prova, 2 pagine da 50×80 mm (solo testo e linee).
// Uso: node web/test/crea_lmt.js
// Un .LMT è la sequenza dei file LM1 completi delle pagine, ciascuno seguito da CR LF 0x04;
// il byte 0x15 di ogni intestazione è il numero di pagine e il checksum della prima copre tutto il file.
const fs = require('fs'), path = require('path');
const LM1 = require('../js/lm1.js');
const PAGES = 2, PITCH = 200; // mm tra l'inizio di una coppia di pagine e la successiva

async function page(k) {
  const doc = LM1.newDocument(50, 80, 3); // a video 80×50 mm
  doc.header[0x15] = PAGES;
  doc.prints = PAGES; doc.pitch10 = PITCH * 10; doc.pitch8 = PITCH * 8;
  const add = o => doc.items.push(Object.assign({ id: LM1.newId(), rot: 1 }, o));
  const text = (x, y, size, t) => add({ type: 'text', align: 1, x, y, font: 1, fcmd: 'F', flags: '01000', size, rev: '0', text: t });
  add({ type: 'line', x1: -370, y1: -220, x2: 370, y2: 220, th: 5 }); // riquadro
  text(-340, 170, 1200, 'PAGINA ' + k);
  text(-340, -20, 400, `${k} di ${PAGES} - prova multitesto`);
  // k tacche in basso: la pagina si riconosce anche se il testo si legge male
  for (let i = 0; i < k; i++) add({ type: 'line', x1: -340 + i * 60, y1: -190, x2: -300 + i * 60, y2: -150, th: 20 });
  return LM1.serialize(doc);
}

(async () => {
  const parts = [];
  for (let k = 1; k <= PAGES; k++) parts.push(Buffer.from(await page(k)), Buffer.from([0x0D, 0x0A, 0x04]));
  const out = Buffer.concat(parts);
  let sum = 0;
  for (let i = 0; i < out.length; i++) if (i !== 0x150 && i !== 0x151) sum += out[i];
  out.writeUInt16LE(sum & 0xFFFF, 0x150);
  const dir = path.join(__dirname, 'prova_lmt');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'DUEPAG.LMT'), out);
  console.log('DUEPAG.LMT', out.length, 'byte');
})();
