// Genera due etichette 50×80 mm da provare sulla stampante reale: prova_sfumature/ per scegliere la resa delle
// immagini, prova_compensazione/ per scegliere la compensazione. Accanto ci sono i BMP delle immagini
// (Easycode32 li vuole nella sua cartella di lavoro, es. C:\TH-LAB; la chiavetta no).
// Uso: node web/test/crea_sfumature.js
const fs = require('fs'), path = require('path');
const LM1 = require('../js/lm1.js'), Dither = require('../js/dither.js');

let doc, dir, prefix, n;
const W = 80, H = 50; // mm a video
const X = mm => Math.round(mm * 10 - W * 5), Y = mm => Math.round(H * 5 - mm * 10);
function begin(folder, bmpPrefix) {
  doc = LM1.newDocument(50, 80, 3);
  dir = path.join(__dirname, folder); prefix = bmpPrefix; n = 0;
  fs.mkdirSync(dir, { recursive: true });
}
async function end() {
  const out = await LM1.serialize(doc), name = path.basename(dir) + '.LM1';
  fs.writeFileSync(path.join(dir, name), out);
  console.log(name, out.length, 'byte');
}

function text(x, y, t, size = 180) {
  doc.items.push({ id: LM1.newId(), type: 'text', align: 1, rot: 1, x: X(x), y: Y(y), font: 1, fcmd: 'F', flags: '01000', size, rev: '0', text: t });
}
// BMP a 1 bit, 12 punti/mm
function bmp(on, w, h) {
  const row = Math.ceil(w / 32) * 4, b = Buffer.alloc(62 + row * h);
  b.write('BM'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(62, 10);
  b.writeUInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(1, 28);
  b.writeUInt32LE(row * h, 34); b.writeInt32LE(12000, 38); b.writeInt32LE(12000, 42); b.writeUInt32LE(2, 46);
  b.writeUInt32LE(0xFFFFFF, 58); // tavolozza: 0 = nero, 1 = bianco
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
    if (!on[y * w + x]) b[62 + (h - 1 - y) * row + (x >> 3)] |= 0x80 >> (x & 7);
  return b;
}
// lumAt(u, v) -> 0..255, con u e v da 0 a 1
function image(x, y, w, h, lumAt, opts) {
  const Wd = Math.round(w * 12), Hd = Math.round(h * 12);
  const lum = new Float32Array(Wd * Hd);
  for (let j = 0; j < Hd; j++) for (let i = 0; i < Wd; i++) lum[j * Wd + i] = lumAt((i + 0.5) / Wd, (j + 0.5) / Hd);
  const name = prefix + (++n);
  // posizione di stampa per l'orientamento 3 (270°), come in prepareImagesForSave
  const on = Dither.toDots(lum, Wd, Hd, opts);
  fs.writeFileSync(path.join(dir, name + '.BMP'), bmp(on, Wd, Hd));
  doc.images[name] = Object.assign(Dither.packBits(on, Wd, Hd, 3), {
    name, px: Math.round(y * 12), py: Math.round(W * 12 - (x * 12 + Wd)), ppmX: 11812, ppmY: 11812, srcW: Wd, srcH: Hd, p10: 1, p11: 0,
  });
  doc.items.push({ id: LM1.newId(), type: 'image', rot: 1, x: X(x), y: Y(y), w: w * 10, h: h * 10, reverse: '0', path: name + '.BMP' });
}

// metà superiore: 9 gradini dal bianco al nero; metà inferiore: sfumatura continua
const scale = (u, v) => 255 * (1 - (v < 0.5 ? Math.min(8, Math.floor(u * 9)) / 8 : u));
// sfera illuminata su fondo bianco, al posto di una foto
function sphere(u, v) {
  const x = u * 2 - 1, y = v * 2 - 1, r2 = (x * x + y * y) / 0.92;
  if (r2 > 1) return 255;
  const z = Math.sqrt(1 - r2);
  return Math.min(245, 25 + 225 * Math.max(0, -0.45 * x - 0.55 * y + 0.7 * z));
}

function sfumature() {
  const ROWS = [
    ['Soglia', { mode: 'soglia' }],
    ['Atkinson 1x1', { mode: 'atkinson' }], ['Atkinson 2x2', { mode: 'atkinson', dot: 2 }],
    ['Floyd 1x1', { mode: 'floyd' }], ['Floyd 2x2', { mode: 'floyd', dot: 2 }],
    ['Bayer 1x1', { mode: 'bayer' }], ['Bayer 2x2', { mode: 'bayer', dot: 2 }],
  ];
  text(24, 2.2, 'bianco');
  text(51.5, 2.2, 'nero');
  ROWS.forEach(([label, opts], k) => {
    const y = 5.5 + k * 6.1;
    text(2, y + 1.6, label);
    image(24, y, 36, 5, scale, opts);
  });
  [['Atkinson', 'atkinson'], ['Floyd', 'floyd'], ['Bayer', 'bayer']].forEach(([label, mode], k) => {
    const y = 2 + k * 15.8;
    image(64, y, 12, 12, sphere, { mode });
    text(64, y + 12.4, label);
  });
}

// Tutto a punto 2×2. Gli oggetti evitano y ≈ 20 e y = 31,4–33 mm, dove la testina della prima stampa era guasta.
function compensazione() {
  text(17, 2, 'bianco');
  text(41, 2, 'nero');
  text(52, 2, 'Atkinson');
  text(65.5, 2, 'Floyd');
  [
    [5, 'Atkinson', 0], [9.8, 'Atkinson', 35], [14.6, 'Atkinson', 70], [21.5, 'Atkinson', 100],
    [26.5, 'Floyd', 35], [34.5, 'Floyd', 70], [39.5, 'Floyd', 100],
  ].forEach(([y, label, gain]) => {
    text(2, y + 1.1, label + ' ' + gain);
    image(17, y, 28, 4, scale, { mode: label.toLowerCase(), dot: 2, gain });
  });
  [[5, 35], [21.2, 70], [34.5, 100]].forEach(([y, gain]) => {
    text(47, y + 3.8, String(gain));
    image(52, y, 9.5, 9.5, sphere, { mode: 'atkinson', dot: 2, gain });
    image(65, y, 9.5, 9.5, sphere, { mode: 'floyd', dot: 2, gain });
  });
}

(async () => {
  begin('prova_sfumature', 'SFUM'); sfumature(); await end();
  begin('prova_compensazione', 'COMP'); compensazione(); await end();
})();
