/* dither.js — conversione di immagini a toni continui in punti bianco/nero (1 bit)
 * Nessuna dipendenza dal DOM: usato dall'editor e, in Node, dai test.
 */
(function (root) {
  'use strict';

  const MODES = {
    soglia: 'Soglia (loghi, bollini)',
    atkinson: 'Diffusione Atkinson (foto)',
    floyd: 'Diffusione Floyd–Steinberg (sfumature fini)',
    bayer: 'Retino ordinato (sfondi)',
  };
  // dot: lato in punti di stampa del punto del retino (1 oppure 2)
  // gain: compensazione dell'ingrossamento del punto, 0..100 (non vale per la soglia)
  const DEFAULTS = { mode: 'soglia', threshold: 128, bright: 0, contrast: 0, dot: 1, gain: 0 };

  // [dx, dy, peso]; Atkinson distribuisce solo 6/8 dell'errore: più contrasto, meno impasto
  const KERNELS = {
    floyd: [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]],
    atkinson: [[1, 0, 1 / 8], [2, 0, 1 / 8], [-1, 1, 1 / 8], [0, 1, 1 / 8], [1, 1, 1 / 8], [0, 2, 1 / 8]],
  };
  const BAYER8 = (() => {
    let m = [[0]];
    while (m.length < 8) {
      const n = m.length;
      m = Array.from({ length: n * 2 }, (_, y) => Array.from({ length: n * 2 }, (_, x) =>
        4 * m[y % n][x % n] + [[0, 2], [3, 1]][y < n ? 0 : 1][x < n ? 0 : 1]));
    }
    return m;
  })();

  // RGBA -> luminanza 0..255 su fondo bianco
  function luminance(rgba, n) {
    const out = new Float32Array(n);
    for (let i = 0, k = 0; i < n; i++, k += 4) {
      const lum = 0.299 * rgba[k] + 0.587 * rgba[k + 1] + 0.114 * rgba[k + 2];
      out[i] = 255 - (255 - lum) * rgba[k + 3] / 255;
    }
    return out;
  }

  // luminosità e contrasto: -100..100
  function tone(v, bright, contrast) {
    if (!bright && !contrast) return v;
    const c = contrast * 2.55;
    const f = (259 * (c + 255)) / (255 * (259 - c));
    return Math.max(0, Math.min(255, (v - 128) * f + 128 + bright * 1.28));
  }

  // In stampa i punti si allargano e i toni scuri si chiudono in nero: si riduce la copertura d a d·(1 − g·d),
  // che lascia quasi intatti i toni chiari. Con gain 100 il tono più scuro arriva al 50% di punti neri.
  function compensate(v, gain) {
    const d = 1 - v / 255;
    return 255 * (1 - d * (1 - d * gain / 200));
  }

  /** Luminanza w×h -> Uint8Array w×h con 1 = punto nero. */
  function toDots(lum, w, h, opts) {
    const o = Object.assign({}, DEFAULTS, opts);
    const gray = lum.map(v => tone(v, o.bright, o.contrast));
    const out = new Uint8Array(w * h);
    if (o.mode === 'soglia') {
      for (let i = 0; i < gray.length; i++) out[i] = gray[i] < o.threshold ? 1 : 0;
      return out;
    }
    // punto 2×2: si retina a metà risoluzione (media dei punti) e poi si ingrandisce
    const d = o.dot === 2 ? 2 : 1;
    const cw = Math.ceil(w / d), ch = Math.ceil(h / d);
    const cell = new Float32Array(cw * ch);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      let sum = 0, n = 0;
      for (let yy = y * d; yy < Math.min(h, y * d + d); yy++)
        for (let xx = x * d; xx < Math.min(w, x * d + d); xx++) { sum += gray[yy * w + xx]; n++; }
      const v = sum / n;
      // quasi bianco e quasi nero diventano pieni: niente puntini sparsi sul fondo delle foto JPG
      cell[y * cw + x] = v >= 250 ? 255 : v <= 5 ? 0 : compensate(v, o.gain);
    }
    const on = o.mode === 'bayer' ? ordered(cell, cw, ch) : diffuse(cell, cw, ch, KERNELS[o.mode] || KERNELS.atkinson);
    if (d === 1) return on;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = on[(y >> 1) * cw + (x >> 1)];
    return out;
  }

  function ordered(a, w, h) {
    const on = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
      on[y * w + x] = a[y * w + x] < (BAYER8[y & 7][x & 7] + 0.5) * 4 ? 1 : 0;
    return on;
  }

  // righe alternate in versi opposti, per evitare le striature diagonali
  function diffuse(a, w, h, kernel) {
    const on = new Uint8Array(w * h), src = a.slice();
    for (let y = 0; y < h; y++) {
      const dir = y & 1 ? -1 : 1;
      for (let x = dir > 0 ? 0 : w - 1; x >= 0 && x < w; x += dir) {
        const i = y * w + x;
        // bianco e nero pieni della sorgente restano tali: bordi netti, niente sbavature
        const black = src[i] === 0 || (src[i] !== 255 && a[i] < 128);
        on[i] = black ? 1 : 0;
        if (src[i] === 0 || src[i] === 255) continue;
        const err = a[i] - (black ? 0 : 255);
        for (const [dx, dy, p] of kernel) {
          const nx = x + dx * dir, ny = y + dy;
          if (nx >= 0 && nx < w && ny < h) a[ny * w + nx] += err * p;
        }
      }
    }
    return on;
  }

  /** Punti nel verso video -> bitmap ^k nel verso di stampa { bits, bw, bh }. */
  function packBits(on, Wd, Hd, orient) {
    const rot = orient === 1 || orient === 3;
    const bw = rot ? Hd : Wd, bh = rot ? Wd : Hd;
    const rowBytes = Math.ceil(bw / 8);
    const bits = new Uint8Array(rowBytes * bh);
    for (let ry = 0; ry < bh; ry++) {
      for (let rx = 0; rx < bw; rx++) {
        let dx, dy;
        switch (orient) {
          case 3: dx = Wd - 1 - ry; dy = rx; break;
          case 1: dx = ry; dy = Hd - 1 - rx; break;
          case 2: dx = Wd - 1 - rx; dy = Hd - 1 - ry; break;
          default: dx = rx; dy = ry;
        }
        if (on[dy * Wd + dx]) bits[ry * rowBytes + (rx >> 3)] |= 0x80 >> (rx & 7);
      }
    }
    return { bits, bw, bh };
  }

  const Dither = { MODES, DEFAULTS, luminance, toDots, packBits };
  if (typeof module !== 'undefined' && module.exports) module.exports = Dither;
  else root.Dither = Dither;
})(typeof self !== 'undefined' ? self : this);
