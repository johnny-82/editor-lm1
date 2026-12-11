// Verifica dei dati operatore: node web/test/operatore.js
const assert = require('assert');
const LM1 = require('../js/lm1.js');
const one = s => { const f = LM1.operFields(s); assert.equal(f.length, 1, s); return f[0]; };
let f = one('|*#10000LOTTO');
assert.deepEqual([f.index, f.len, f.opt, f.desc, f.end, f.key], ['00', 10, '0', 'LOTTO', '', '#00']);
f = one('|*#12B01Data scad.\\resto');
assert.deepEqual([f.index, f.len, f.opt, f.desc, f.end], ['01', 12, 'B', 'Data scad.', '\\']);
f = one('|*030Dato Op1\\TESTO');
assert.deepEqual([f.index, f.len, f.opt, f.desc, f.key], [null, 3, '0', 'Dato Op1', 'Dato Op1']);
assert.equal(one('|*#10C05LETTO').opt, 'C');
assert.deepEqual(LM1.operFields('L.|*#10000LOTTO|#03|*#05101X\\Y\n|*#10002Z').map(x => x.desc), ['LOTTO', 'X', 'Z']);
assert.equal(LM1.operFields('|*#1X000A |*9').length, 0);
for (const s of ['|*#10000LOTTO', 'a|*#12B01D\\b', '|*030Dato\\x|#03']) assert.equal(LM1.mapOper(s, x => x), s);
assert.equal(LM1.mapOper('|*#10000LOTTO|#03', x => Object.assign(x, { len: 8, opt: '2', desc: 'L' })), '|*#08200L|#03');
console.log('dati operatore OK');
