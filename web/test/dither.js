// Verifica della retinatura: node web/test/dither.js
const assert = require('assert');
const D = require('../js/dither.js');
const W = 120, H = 120;
const flat = v => new Float32Array(W * H).fill(v);
const cover = (v, o) => D.toDots(flat(v), W, H, o).reduce((a, b) => a + b, 0) / (W * H);
for (const mode of ['floyd', 'bayer']) for (const dot of [1, 2]) for (const v of [32, 64, 128, 192, 224])
  assert(Math.abs(cover(v, { mode, dot }) - (1 - v / 255)) < 0.03, `${mode} ${dot} ${v}: ${cover(v, { mode, dot })}`);
let prev = 2;
for (const v of [0, 40, 80, 128, 170, 210, 255]) { const c = cover(v, { mode: 'atkinson' }); assert(c <= prev, 'atkinson non monotona'); prev = c; }
for (const mode of Object.keys(D.MODES)) { assert.equal(cover(255, { mode }), 0); assert.equal(cover(0, { mode }), 1); }
// punto 2×2: nessun punto isolato, anche con misure dispari
const on = D.toDots(new Float32Array(31 * 31).fill(120), 31, 31, { mode: 'floyd', dot: 2 });
for (let y = 0; y < 30; y += 2) for (let x = 0; x < 30; x += 2) assert(on[y * 31 + x] === on[y * 31 + x + 1] && on[y * 31 + x] === on[(y + 1) * 31 + x]);
assert(cover(128, { mode: 'floyd', bright: 40 }) < cover(128, { mode: 'floyd' }));
assert(cover(80, { mode: 'floyd', contrast: 50 }) > cover(80, { mode: 'floyd' }));
assert.equal(cover(127, { mode: 'soglia' }), 1); assert.equal(cover(128, {}), 0);
console.log('retinatura OK');
