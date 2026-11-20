/*
 * barcode.js — codifica dei codici a barre lineari Eidos (^B)
 *
 * ^B tt hhh f0 f1 f2 f3 f4 f5 dati     (verificato con Easycode32 originale)
 *   tt  tipo Eidos (vedi TYPES)
 *   hhh altezza barre in 0,1 mm
 *   f1  ingrandimento: larghezza modulo = f1/8 mm
 *   f4  checksum aggiuntivo (Code 39 mod 43, I2/5 mod 10)
 *   f5  testo leggibile: 0 assente, 1 normale, 2 largh. ridotta, 4 alt. ridotta
 *   f0 f2 f3 conservati così come sono
 * ^P = angolo in basso a sinistra delle barre; il testo leggibile sta sotto.
 * EAN/UPC: si scrivono i dati senza cifra di controllo, la calcola la stampante.
 */
(function (root) {
  'use strict';

  const TYPES = {
    '04': { name: 'EAN-13', kind: 'ean13', digits: 12, sample: '800123456789' },
    '08': { name: 'EAN-13 (testo interno)', kind: 'ean13', digits: 12, internal: true, sample: '800123456789' },
    '05': { name: 'EAN-8', kind: 'ean8', digits: 7, sample: '1234567' },
    '19': { name: 'UPC-A', kind: 'upca', digits: 11, sample: '01234567890' },
    '18': { name: 'EAN-128 (GS1-128)', kind: 'c128', gs1: true, sample: '(01)08001234567895' },
    '22': { name: 'Code 128C', kind: 'c128c', sample: '123456' },
    '02': { name: 'Code 39', kind: 'c39', sample: 'ABC123' },
    '01': { name: 'Interleaved 2/5', kind: 'itf', sample: '12345678' },
    '20': { name: 'ITF-14', kind: 'itf', digits: 13, sample: '1234567890123' },
  };

  // ---------- EAN / UPC ----------
  const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
  const R = L.map(p => p.split('').map(b => b === '0' ? '1' : '0').join(''));
  const G = R.map(p => p.split('').reverse().join(''));   // G = R letto al contrario
  const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

  function gtinCheck(digits) {
    let sum = 0;
    for (let k = 0; k < digits.length; k++) sum += (+digits[digits.length - 1 - k]) * (k % 2 === 0 ? 3 : 1);
    return String((10 - sum % 10) % 10);
  }
  function onlyDigits(s, n) {
    let d = s.replace(/\D/g, '');
    if (n) d = d.slice(0, n).padStart(n, '0');
    return d;
  }

  // ritorna { mods: [0/1], guards: Set(indici modulo prolungati), text: [{t, at (modulo), align}] }
  function ean13(data) {
    const d = onlyDigits(data, 12);
    const full = d + gtinCheck(d);
    let m = '101';
    const par = PARITY[+full[0]];
    for (let k = 1; k <= 6; k++) m += par[k - 1] === 'L' ? L[+full[k]] : G[+full[k]];
    m += '01010';
    for (let k = 7; k <= 12; k++) m += R[+full[k]];
    m += '101';
    const guards = new Set([0, 1, 2, 45, 46, 47, 48, 49, 92, 93, 94]);
    return { mods: [...m].map(Number), guards, text: [{ t: full[0], at: -1, align: 'right' }, { t: full.slice(1, 7), at: 24, align: 'center' }, { t: full.slice(7), at: 71, align: 'center' }], full };
  }
  function ean8(data) {
    const d = onlyDigits(data, 7);
    const full = d + gtinCheck(d);
    let m = '101';
    for (let k = 0; k < 4; k++) m += L[+full[k]];
    m += '01010';
    for (let k = 4; k < 8; k++) m += R[+full[k]];
    m += '101';
    const guards = new Set([0, 1, 2, 31, 32, 33, 34, 35, 64, 65, 66]);
    return { mods: [...m].map(Number), guards, text: [{ t: full.slice(0, 4), at: 17, align: 'center' }, { t: full.slice(4), at: 50, align: 'center' }], full };
  }
  function upca(data) {
    const d = onlyDigits(data, 11);
    const r = ean13('0' + d);
    const full = d + gtinCheck(d);
    // in UPC-A anche la prima e l'ultima cifra hanno barre prolungate
    for (let k = 3; k < 10; k++) r.guards.add(k);
    for (let k = 85; k < 92; k++) r.guards.add(k);
    r.text = [{ t: full[0], at: -1, align: 'right' }, { t: full.slice(1, 6), at: 28, align: 'center' }, { t: full.slice(6, 11), at: 67, align: 'center' }, { t: full[11], at: 96, align: 'left' }];
    r.full = full;
    return r;
  }

  // ---------- Code 128 ----------
  const C128 = ['212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412', '211214', '211232', '2331112'];
  // codifica con passaggio automatico B/C (le coppie di cifre vanno in set C)
  function code128(data, gs1, forceC) {
    const codes = [];
    let set = null, i = 0;
    const digitRun = k => { let n = 0; while (k + n < data.length && /\d/.test(data[k + n])) n++; return n; };
    const startC = forceC || digitRun(0) >= 4 || (digitRun(0) === data.length && data.length % 2 === 0 && data.length >= 2);
    codes.push(startC ? 105 : 104); set = startC ? 'C' : 'B';
    if (gs1) codes.push(102);
    while (i < data.length) {
      if (data[i] === '\x1d') { codes.push(102); i++; continue; } // FNC1 separatore GS1
      const run = digitRun(i);
      if (set !== 'C' && (run >= 4 && (i + run === data.length || run >= 6))) { codes.push(99); set = 'C'; }
      if (set === 'C') {
        if (run >= 2) { codes.push(+data.substr(i, 2)); i += 2; continue; }
        if (forceC && run === 1) { codes.push(+('0' + data[i])); i++; continue; }
        codes.push(100); set = 'B';
      }
      const c = data.charCodeAt(i);
      codes.push(c >= 32 && c < 128 ? c - 32 : 0);
      i++;
    }
    let sum = codes[0];
    for (let k = 1; k < codes.length; k++) sum += codes[k] * k;
    codes.push(sum % 103, 106);
    const mods = [];
    for (const c of codes) { const p = C128[c]; for (let k = 0; k < p.length; k++) for (let n = 0; n < +p[k]; n++) mods.push(k % 2 === 0 ? 1 : 0); }
    return mods;
  }
  // GS1: "(01)123...(10)LOT" -> dati con FNC1 dopo gli AI a lunghezza variabile
  const GS1_FIXED = { '00': 18, '01': 14, '02': 14, '11': 6, '12': 6, '13': 6, '15': 6, '16': 6, '17': 6, '20': 2 };
  function gs1Data(s) {
    const parts = [...s.matchAll(/\((\d{2,4})\)([^(]*)/g)];
    if (!parts.length) return { data: s.replace(/[()]/g, ''), text: s };
    let data = '';
    parts.forEach(([, ai, val], k) => {
      data += ai + val;
      const fixed = GS1_FIXED[ai.slice(0, 2)] || (/^3[1-6]/.test(ai) ? 6 : 0);
      if (!fixed && k < parts.length - 1) data += '\x1d';
    });
    return { data, text: s };
  }

  // ---------- Code 39 / ITF ----------
  const C39CH = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%';
  const C39 = ['nnnwwnwnn', 'wnnwnnnnw', 'nnwwnnnnw', 'wnwwnnnnn', 'nnnwwnnnw', 'wnnwwnnnn', 'nnwwwnnnn', 'nnnwnnwnw', 'wnnwnnwnn', 'nnwwnnwnn', 'wnnnnwnnw', 'nnwnnwnnw', 'wnwnnwnnn', 'nnnnwwnnw', 'wnnnwwnnn', 'nnwnwwnnn', 'nnnnnwwnw', 'wnnnnwwnn', 'nnwnnwwnn', 'nnnnwwwnn', 'wnnnnnnww', 'nnwnnnnww', 'wnwnnnnwn', 'nnnnwnnww', 'wnnnwnnwn', 'nnwnwnnwn', 'nnnnnnwww', 'wnnnnnwwn', 'nnwnnnwwn', 'nnnnwnwwn', 'wwnnnnnnw', 'nwwnnnnnw', 'wwwnnnnnn', 'nwnnwnnnw', 'wwnnwnnnn', 'nwwnwnnnn', 'nwnnnnwnw', 'wwnnnnwnn', 'nwwnnnwnn', 'nwnwnwnnn', 'nwnwnnnwn', 'nwnnnwnwn', 'nnnwnwnwn'];
  const C39STAR = 'nwnnwnwnn';
  function code39(data, check, ratio = 3) {
    let s = data.toUpperCase().split('').filter(c => C39CH.includes(c)).join('');
    if (check) { let sum = 0; for (const c of s) sum += C39CH.indexOf(c); s += C39CH[sum % 43]; }
    const mods = [];
    const put = p => { for (let k = 0; k < 9; k++) for (let n = 0; n < (p[k] === 'w' ? ratio : 1); n++) mods.push(k % 2 === 0 ? 1 : 0); mods.push(0); };
    put(C39STAR);
    for (const c of s) put(C39[C39CH.indexOf(c)]);
    put(C39STAR);
    mods.pop();
    return { mods, text: data };
  }
  const ITF = ['nnwwn', 'wnnnw', 'nwnnw', 'wwnnn', 'nnwnw', 'wnwnn', 'nwwnn', 'nnnww', 'wnnwn', 'nwnwn'];
  function itf(data, check, fixedDigits, ratio = 3) {
    let d = onlyDigits(data, fixedDigits);
    if (fixedDigits) d += gtinCheck(d);
    else if (check) d += gtinCheck(d);
    if (d.length % 2) d = '0' + d;
    const mods = [1, 0, 1, 0];
    for (let k = 0; k < d.length; k += 2) {
      const a = ITF[+d[k]], b = ITF[+d[k + 1]];
      for (let j = 0; j < 5; j++) {
        for (let n = 0; n < (a[j] === 'w' ? ratio : 1); n++) mods.push(1);
        for (let n = 0; n < (b[j] === 'w' ? ratio : 1); n++) mods.push(0);
      }
    }
    for (let n = 0; n < ratio; n++) mods.push(1);
    mods.push(0, 1);
    return { mods, text: d };
  }

  /** Codifica un oggetto barcode; ritorna null se il tipo non è supportato. */
  function encode(type, data, flags) {
    const t = TYPES[type];
    if (!t) return null;
    const check = flags[4] === '1';
    switch (t.kind) {
      case 'ean13': return Object.assign(ean13(data), { ean: true });
      case 'ean8': return Object.assign(ean8(data), { ean: true });
      case 'upca': return Object.assign(upca(data), { ean: true });
      case 'c128': { const g = gs1Data(data); return { mods: code128(g.data, true), text: g.text }; }
      case 'c128c': { const d = onlyDigits(data); return { mods: code128(d.length % 2 ? '0' + d : d, false, true), text: d }; }
      case 'c39': return code39(data, check);
      case 'itf': return itf(data, check, t.digits);
    }
    return null;
  }

  root.Barcode = { TYPES, encode, gtinCheck };
})(typeof self !== 'undefined' ? self : this);
