/*
 * render.js — disegno di un documento LM1 su <canvas>
 *
 * Regole ricavate confrontando il rendering di Easycode32 originale:
 *  - coordinate in 0,1 mm dal centro etichetta, Y verso l'alto
 *  - testo: ^P = angolo alto-sinistro della "cella" del carattere (ascent Windows),
 *    altezza (4 cifre) = altezza delle maiuscole in 0,01 mm (em = altezza / 0,716),
 *    interlinea = 1,117 em (ascent+descent di Arial), flag[1]=1 -> compresso al 70%
 *  - ^L 1/2/3 = allineamento sinistra/centro/destra rispetto a ^P
 *  - ^O 1/2/3/4 = rotazione 0/90/180/270 gradi in senso orario attorno a ^P
 *  - ^Q x1 y1 x2 y2 sp: linea o riquadro; lo spessore cresce verso sinistra e verso l'alto
 *  - ^E x y w h: immagine con angolo alto-sinistro in (x,y); la bitmap ^k è nel verso
 *    di stampa (ruotata secondo l'orientamento della pagina) a 12 punti/mm
 */
(function (root) {
  'use strict';

  const CAP = 0.716;     // altezza maiuscole / em  (Arial)
  const ASC = 0.905;     // ascent / em
  const LINE = 1.117;    // (ascent + descent) / em
  const NARROW = 0.70;   // compressione "narrow"
  const DOTS_PER_UNIT = 1.2; // 12 punti/mm = 1,2 punti per 0,1 mm
  const FONT_STACK = 'Arial, "Liberation Sans", Arimo, Helvetica, sans-serif';

  const COLORS = { fixed: '#000000', auto: '#1a4fd6', oper: '#c62828', db: '#7b1fa2' };

  // ---------------- dati automatici ----------------
  // codici verificati sui file reali + nomi presi dall'eseguibile
  const AUTO_CODES = {
    '02': { label: 'Separatore', fn: (c) => c.sep },
    '03': { label: 'Data completa (GG/MM/AA)', fn: (c) => dd(c.d) + c.sep + mm(c.d) + c.sep + yy(c.d) },
    '06': { label: 'Giorno del mese (GG)', fn: (c) => dd(c.d) },
    '07': { label: 'Mese dell\'anno (MM)', fn: (c) => mm(c.d) },
    '08': { label: 'Anno (AA)', fn: (c) => yy(c.d) },
    '60': { label: 'Scadenza: giorno (GG)', fn: (c) => dd(c.e) },
    '61': { label: 'Scadenza: mese (MM)', fn: (c) => mm(c.e) },
    '62': { label: 'Scadenza: anno (AA)', fn: (c) => yy(c.e) },
    '69': { label: 'Scadenza tra N giorni (non stampa nulla)', fn: () => '', param: 4 },
  };
  const dd = d => String(d.getDate()).padStart(2, '0');
  const mm = d => String(d.getMonth() + 1).padStart(2, '0');
  const yy = d => String(d.getFullYear() % 100).padStart(2, '0');

  // Scompone una riga di testo in segmenti {t, kind}
  function tokenize(line) {
    const segs = [];
    let i = 0, lit = '';
    const flush = () => { if (lit) segs.push({ t: lit, kind: 'fixed' }); lit = ''; };
    while (i < line.length) {
      if (line[i] === '|' && line[i + 1] === '#' && /^\d\d/.test(line.substr(i + 2, 2))) {
        flush();
        const code = line.substr(i + 2, 2);
        i += 4;
        const seg = { kind: 'auto', code };
        const def = AUTO_CODES[code];
        if (def && def.param) { seg.param = line.substr(i, def.param); i += def.param; }
        segs.push(seg);
      } else if (line[i] === '|' && line[i + 1] === '*' && /^\d{3}/.test(line.substr(i + 2, 3))) {
        flush();
        const len = parseInt(line.substr(i + 2, 2), 10);
        let j = i + 5, desc = '';
        while (j < line.length && line[j] !== '\\' && line[j] !== '|') desc += line[j++];
        if (line[j] === '\\') j++;
        segs.push({ kind: 'oper', len, desc });
        i = j;
      } else {
        lit += line[i++];
      }
    }
    flush();
    return segs;
  }

  function expiryOffset(text) {
    const m = /\|#69(\d{4})/.exec(text);
    return m ? parseInt(m[1], 10) : 0;
  }

  function resolveSegs(segs, ctx) {
    return segs.map(s => {
      if (s.kind === 'fixed') return s;
      if (s.kind === 'auto') {
        const def = AUTO_CODES[s.code];
        return { kind: 'auto', t: def ? def.fn(ctx) : '[#' + s.code + ']' };
      }
      if (s.kind === 'oper') {
        const v = ctx.operator && ctx.operator[s.desc];
        return { kind: 'oper', t: v !== undefined && v !== '' ? v : (s.desc ? '‹' + s.desc + '›' : '_'.repeat(s.len || 3)) };
      }
      return s;
    });
  }

  // ---------------- bitmap ----------------
  // Converte i bit ^k (verso di stampa) in un canvas orientato come a video.
  function bitmapToDisplay(img, orient) {
    const { bw, bh, bits } = img;
    const rowBytes = Math.ceil(bw / 8);
    const rot = orient === 1 || orient === 3;
    const W = rot ? bh : bw, H = rot ? bw : bh;
    const cv = makeCanvas(W, H);
    const g = cv.getContext('2d');
    const id = g.createImageData(W, H);
    for (let ry = 0; ry < bh; ry++) {
      for (let rx = 0; rx < bw; rx++) {
        const on = (bits[ry * rowBytes + (rx >> 3)] >> (7 - (rx & 7))) & 1;
        let dx, dy;
        switch (orient) {
          case 3: dx = W - 1 - ry; dy = rx; break;
          case 1: dx = ry; dy = H - 1 - rx; break;
          case 2: dx = W - 1 - rx; dy = H - 1 - ry; break;
          default: dx = rx; dy = ry;
        }
        const k = (dy * W + dx) * 4;
        const v = on ? 0 : 255;
        id.data[k] = id.data[k + 1] = id.data[k + 2] = v;
        id.data[k + 3] = on ? 255 : 0;
      }
    }
    g.putImageData(id, 0, 0);
    return cv;
  }

  // Retina un canvas sorgente a Wd×Hd punti di stampa (verso video): 1 = nero.
  // opts: vedi Dither.DEFAULTS
  function canvasToDots(srcCanvas, Wd, Hd, opts) {
    const g = makeCanvas(Wd, Hd).getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, Wd, Hd);
    g.imageSmoothingQuality = 'high';
    g.drawImage(srcCanvas, 0, 0, Wd, Hd);
    return Dither.toDots(Dither.luminance(g.getImageData(0, 0, Wd, Hd).data, Wd * Hd), Wd, Hd, opts);
  }

  // Rasterizza un canvas sorgente (verso video) in bit di stampa W×H punti.
  function displayToBitmap(srcCanvas, Wd, Hd, orient, opts) {
    return Dither.packBits(canvasToDots(srcCanvas, Wd, Hd, opts), Wd, Hd, orient);
  }

  // Anteprima a video degli stessi punti che andranno in stampa (nero su trasparente)
  function dotsPreview(srcCanvas, Wd, Hd, opts) {
    const on = canvasToDots(srcCanvas, Wd, Hd, opts);
    const cv = makeCanvas(Wd, Hd), g = cv.getContext('2d');
    const id = g.createImageData(Wd, Hd);
    for (let i = 0; i < on.length; i++) id.data[i * 4 + 3] = on[i] ? 255 : 0;
    g.putImageData(id, 0, 0);
    return cv;
  }

  function makeCanvas(w, h) {
    if (typeof OffscreenCanvas !== 'undefined' && typeof document === 'undefined') return new OffscreenCanvas(w, h);
    const c = document.createElement('canvas');
    c.width = Math.max(1, w); c.height = Math.max(1, h);
    return c;
  }

  // ---------------- renderer ----------------
  /**
   * opts: { scale (px per 0,1mm), date, sep, colors:bool, grid:mm|0, selection:Set, operator:{} }
   * Restituisce la mappa id -> riquadro (in px canvas) per l'hit-test.
   */
  function render(canvas, doc, opts) {
    const g = canvas.getContext('2d');
    const { W, H } = LM1.displaySize(doc);
    const s = opts.scale;
    const pad = opts.pad || 0;
    const cw = Math.ceil(W * 10 * s + pad * 2), ch = Math.ceil(H * 10 * s + pad * 2);
    if (canvas.width !== cw) canvas.width = cw;
    if (canvas.height !== ch) canvas.height = ch;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cw, ch);

    const X = x => pad + (x + W * 5) * s;
    const Y = y => pad + (H * 5 - y) * s;

    // etichetta
    g.save();
    roundRect(g, pad, pad, W * 10 * s, H * 10 * s, Math.min(20, W, H) * s * 1.5);
    g.fillStyle = '#ffffff';
    g.fill();
    g.clip();
    if (opts.grid) {
      g.strokeStyle = 'rgba(0,0,0,0.07)';
      g.lineWidth = 1;
      const step = opts.grid * 10 * s;
      g.beginPath();
      for (let gx = pad; gx < cw; gx += step) { g.moveTo(Math.round(gx) + 0.5, 0); g.lineTo(Math.round(gx) + 0.5, ch); }
      for (let gy = pad; gy < ch; gy += step) { g.moveTo(0, Math.round(gy) + 0.5); g.lineTo(cw, Math.round(gy) + 0.5); }
      g.stroke();
      g.strokeStyle = 'rgba(0,0,0,0.18)';
      g.setLineDash([6, 4]);
      g.beginPath();
      g.moveTo(X(0), pad); g.lineTo(X(0), ch - pad);
      g.moveTo(pad, Y(0)); g.lineTo(cw - pad, Y(0));
      g.stroke();
      g.setLineDash([]);
    }
    g.restore();

    const boxes = new Map();
    const ctx = {
      d: opts.date || new Date(), sep: opts.sep || '/', operator: opts.operator || {},
    };
    const col = kind => opts.colors ? COLORS[kind] : '#000';

    for (const it of doc.items) {
      if (it.hidden) continue;
      let box = null;
      if (it.type === 'text') box = drawText(g, it, X, Y, s, ctx, col);
      else if (it.type === 'line') box = drawLine(g, it, X, Y, s);
      else if (it.type === 'image') box = drawImage(g, it, doc, X, Y, s, opts);
      else if (it.type === 'barcode') box = drawBarcode(g, it, X, Y, s, ctx);
      if (box) boxes.set(it.id, box);
    }

    // selezione
    if (opts.selection && opts.selection.size) {
      g.save();
      for (const id of opts.selection) {
        const b = boxes.get(id);
        if (!b) continue;
        g.strokeStyle = '#ff7a00';
        g.lineWidth = 1.5;
        g.setLineDash([5, 3]);
        g.strokeRect(b.x - 3, b.y - 3, b.w + 6, b.h + 6);
        g.setLineDash([]);
        if (opts.selection.size === 1 && b.resizable) {
          g.fillStyle = '#ff7a00';
          g.fillRect(b.x + b.w - 1, b.y + b.h - 1, 8, 8);
        }
      }
      g.restore();
    }
    return boxes;
  }

  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  // ^S = 1 + grassetto + 2*corsivo + 4*sottolineato (verificato su Easycode32)
  function styleOf(it) {
    const v = Math.max(0, (it.font || 1) - 1);
    return { bold: !!(v & 1), italic: !!(v & 2), underline: !!(v & 4) };
  }
  function fontFor(it, emPx) {
    if (it.flags && it.flags[1] === '4') {
      // font utente: registrato nel browser col nome del .LM1 ("Famiglia-Stile"); in mancanza la famiglia
      const name = it.winFont || '';
      const k = name.lastIndexOf('-');
      const fam = k > 0 ? name.slice(0, k) : name, sty = k > 0 ? name.slice(k + 1).toLowerCase() : '';
      const weight = /bold|black|heavy/.test(sty) ? 'bold ' : '';
      const ital = /italic|oblique/.test(sty) ? 'italic ' : '';
      return `${ital}${weight}${emPx}px "${name}", "${fam}", ${FONT_STACK}`;
    }
    const st = styleOf(it);
    const fam = it.winFont ? `"${it.winFont}", ${FONT_STACK}` : FONT_STACK;
    return `${st.italic ? 'italic ' : ''}${st.bold ? 'bold ' : ''}${emPx}px ${fam}`;
  }

  // metriche verticali reali del font (per i font di sistema)
  const metricCache = new Map();
  function fontVMetrics(it) {
    const key = fontFor(it, 100);
    if (metricCache.has(key)) return metricCache.get(key);
    const g = makeCanvas(10, 10).getContext('2d');
    g.font = key;
    const m = g.measureText('Hg');
    const asc = (m.fontBoundingBoxAscent ?? 90.5) / 100, desc = (m.fontBoundingBoxDescent ?? 21.2) / 100;
    const r = { asc, line: asc + desc };
    metricCache.set(key, r);
    return r;
  }

  const WIN_EM = 0.76; // font di sistema: corpo = altezza / 0,76 (misurato sulle bitmap di Easycode32)
  function textMetrics(it) {
    const win = it.flags && it.flags[1] === '5';
    const user = it.flags && it.flags[1] === '4';
    const f = it.flags || '00000';
    const narrow = f[1] === '1';
    const comp = +f[4] || 0;
    // larghezza: narrow -30%, compressione -10%..-70% (si sommano)
    const sx = Math.max(0.1, 1 - (narrow ? 0.3 : 0) - comp * 0.1);
    if (win) {
      const vm = fontVMetrics(it);
      return { em: it.size / 10 / WIN_EM, sx, asc: vm.asc, line: vm.line, win: true };
    }
    if (user) {
      // font utente: stessa regola di Arial Eidos (altezza = maiuscole equivalenti), metriche del font
      const vm = fontVMetrics(it);
      return { em: it.size / 10 / CAP, sx, asc: vm.asc, line: vm.line, win: false, user: true };
    }
    return { em: it.size / 10 / CAP, sx, asc: ASC, line: LINE, win: false };
  }

  function drawText(g, it, X, Y, s, ctx, col) {
    const { em, sx, asc, line: lineH } = textMetrics(it);
    const emPx = em * s;
    if (emPx <= 0) return null;
    const st = styleOf(it);
    const rev = it.rev === '1';
    const lines = it.text.split('\n');
    const ctxE = Object.assign({}, ctx, { e: addDays(ctx.d, expiryOffset(it.text)) });
    g.save();
    g.translate(X(it.x), Y(it.y));
    g.rotate(((it.rot || 1) - 1) * Math.PI / 2);
    g.font = fontFor(it, emPx);
    g.textBaseline = 'alphabetic';
    let minL = 0, maxR = 0;
    const laid = lines.map(line => {
      const segs = resolveSegs(tokenize(line), ctxE);
      let total = 0;
      for (const sg of segs) total += g.measureText(sg.t).width * sx;
      const x0 = it.align === 2 ? -total / 2 : it.align === 3 ? -total : 0;
      minL = Math.min(minL, x0); maxR = Math.max(maxR, x0 + total);
      return { segs, total, x0 };
    });
    const hLocal = lines.length * lineH * emPx;
    if (rev) { g.fillStyle = '#000'; g.fillRect(minL - emPx * 0.08, 0, maxR - minL + emPx * 0.16, hLocal); }
    laid.forEach(({ segs, x0 }, li) => {
      const base = (li * lineH + asc) * emPx;
      let x = x0;
      for (const sg of segs) {
        const w = g.measureText(sg.t).width * sx;
        g.fillStyle = rev ? '#fff' : col(sg.kind);
        g.save();
        g.translate(x, base);
        g.scale(sx, 1);
        g.fillText(sg.t, 0, 0);
        g.restore();
        if (st.underline) g.fillRect(x, base + emPx * 0.1, w, Math.max(1, emPx * 0.07));
        x += w;
      }
    });
    g.restore();
    const pad = rev ? emPx * 0.08 : 0;
    return rotBox(X(it.x), Y(it.y), minL - pad, 0, maxR - minL + 2 * pad, hLocal, it.rot || 1);
  }

  /**
   * Disegna un testo con font di sistema come bitmap di stampa (12 punti/mm),
   * come fa Easycode32 per la stampante. Ritorna { bits, bw, bh, px, py }.
   */
  function rasterizeText(it, doc, ctx) {
    const { W, H } = LM1.displaySize(doc);
    const sc = DOTS_PER_UNIT;
    const X = x => (x + W * 5) * sc, Y = y => (H * 5 - y) * sc;
    const black = () => '#000';
    const probe = makeCanvas(4, 4).getContext('2d');
    const box = drawText(probe, it, X, Y, sc, ctx, black);
    const bx = Math.floor(box.x), by = Math.floor(box.y);
    const Wd = Math.max(1, Math.ceil(box.x + box.w) - bx), Hd = Math.max(1, Math.ceil(box.y + box.h) - by);
    const cv = makeCanvas(Wd, Hd);
    const g = cv.getContext('2d');
    drawText(g, it, x => X(x) - bx, y => Y(y) - by, sc, ctx, black);
    const r = displayToBitmap(cv, Wd, Hd, doc.orient);
    const DW = W * 12, DH = H * 12;
    let px, py;
    switch (doc.orient) {
      case 3: px = by; py = DW - (bx + Wd); break;
      case 1: px = DH - (by + Hd); py = bx; break;
      case 2: px = DW - (bx + Wd); py = DH - (by + Hd); break;
      default: px = bx; py = by;
    }
    return Object.assign(r, { px: Math.max(0, px), py: Math.max(0, py) });
  }

  function rotBox(ax, ay, lx, ly, w, h, rot) {
    const pts = [[lx, ly], [lx + w, ly], [lx, ly + h], [lx + w, ly + h]];
    const a = (rot - 1) * Math.PI / 2, c = Math.round(Math.cos(a)), sn = Math.round(Math.sin(a));
    const xs = [], ys = [];
    for (const [px, py] of pts) { xs.push(ax + px * c - py * sn); ys.push(ay + px * sn + py * c); }
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }

  function addDays(d, n) { const r = new Date(d.getTime()); r.setDate(r.getDate() + n); return r; }

  // Rettangoli (in 0,1 mm, y in alto) che compongono una linea/riquadro
  function lineRects(it) {
    const t = Math.max(1, it.th);
    const xa = Math.min(it.x1, it.x2), xb = Math.max(it.x1, it.x2);
    const ya = Math.min(it.y1, it.y2), yb = Math.max(it.y1, it.y2);
    if (ya === yb) return [[xa, ya, xb, ya + t]];              // orizzontale
    if (xa === xb) return [[xa - t, ya, xa, yb]];              // verticale
    return [                                                    // riquadro
      [xa - t, ya, xa, yb + t], [xb - t, ya, xb, yb + t],
      [xa - t, ya, xb, ya + t], [xa - t, yb, xb, yb + t]];
  }

  function drawLine(g, it, X, Y, s) {
    g.fillStyle = '#000';
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const [x0, y0, x1, y1] of lineRects(it)) {
      const px = X(x0), py = Y(y1), pw = Math.max(1, (x1 - x0) * s), ph = Math.max(1, (y1 - y0) * s);
      g.fillRect(px, py, pw, ph);
      bx0 = Math.min(bx0, px); by0 = Math.min(by0, py); bx1 = Math.max(bx1, px + pw); by1 = Math.max(by1, py + ph);
    }
    return { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0, resizable: true };
  }

  function drawImage(g, it, doc, X, Y, s, opts) {
    const px = X(it.x), py = Y(it.y), pw = it.w * s, ph = it.h * s;
    const img = doc.images[LM1.imageKey(it.path)];
    if (img && (img.display || img.bits)) {
      if (!img.display) img.display = bitmapToDisplay(img, doc.orient);
      g.save();
      // rimpicciolita a video: si media, altrimenti i retini fanno effetto moiré
      g.imageSmoothingEnabled = pw < img.display.width * 0.9;
      g.imageSmoothingQuality = 'high';
      if (it.reverse === '1') {
        g.fillStyle = '#000'; g.fillRect(px, py, pw, ph);
        g.globalCompositeOperation = 'destination-out';
      }
      g.drawImage(img.display, px, py, pw, ph);
      g.restore();
    } else {
      g.save();
      g.fillStyle = 'rgba(0,0,0,0.06)';
      g.fillRect(px, py, pw, ph);
      g.strokeStyle = '#999';
      g.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
      g.beginPath(); g.moveTo(px, py); g.lineTo(px + pw, py + ph); g.moveTo(px + pw, py); g.lineTo(px, py + ph); g.stroke();
      g.fillStyle = '#666';
      g.font = `${Math.max(9, Math.min(14, ph / 6))}px ${FONT_STACK}`;
      g.fillText(it.path.split(/[\\/]/).pop(), px + 4, py + 14);
      g.restore();
    }
    return { x: px, y: py, w: pw, h: ph, resizable: true };
  }

  // ^P = angolo in basso a sinistra delle barre (nel verso dell'oggetto)
  function drawBarcode(g, it, X, Y, s, ctx) {
    const segs = resolveSegs(tokenize(it.data), Object.assign({}, ctx, { e: ctx.d }));
    const data = segs.map(x => x.t).join('');
    const enc = root.Barcode && Barcode.encode(it.bctype, data, it.bflags);
    const mag = Math.max(1, parseInt(it.bflags[1], 10) || 1);
    const modU = mag * 1.25;                       // modulo = mag/8 mm, in 0,1 mm
    const hU = it.bh;
    const readable = it.bflags[5] || '0';
    const capU = 6.5 * mag * (readable === '4' ? 0.7 : 1);
    const emU = capU / CAP;
    const gapU = 5;
    g.save();
    g.translate(X(it.x), Y(it.y));
    g.rotate(((it.rot || 1) - 1) * Math.PI / 2);
    g.fillStyle = '#000';
    let wU, bottomU = 0;
    if (!enc) {
      // tipo non gestito (2D, ecc.): segnaposto
      wU = Math.max(150, hU);
      g.strokeStyle = '#888'; g.setLineDash([4, 3]);
      g.strokeRect(0, -hU * s, wU * s, hU * s);
      g.setLineDash([]);
      g.fillStyle = '#666';
      g.font = `${Math.max(8, 25 * s)}px ${FONT_STACK}`;
      g.fillText('Barcode tipo ' + it.bctype, 4, -hU * s / 2);
      g.restore();
      return rotBox(X(it.x), Y(it.y), 0, -hU * s, wU * s, hU * s, it.rot || 1);
    }
    const mods = enc.mods;
    wU = mods.length * modU;
    const guardU = enc.ean ? 4 : 0;        // le guardie EAN sporgono di 0,4 mm
    for (let k = 0; k < mods.length; k++) {
      if (!mods[k]) continue;
      const ext = enc.guards && enc.guards.has(k) ? guardU : 0;
      g.fillRect(k * modU * s, -hU * s, modU * s + 0.25, (hU + ext) * s);
    }
    if (readable !== '0') {
      g.font = `bold ${emU * s}px ${FONT_STACK}`;
      const base = (gapU + capU) * s;
      const sx = readable === '2' ? 0.7 : 1;
      const put = (t, xU, align) => {
        g.save(); g.translate(xU * s, base); g.scale(sx, 1);
        g.textAlign = align; g.fillText(t, 0, 0); g.restore();
      };
      if (enc.text && Array.isArray(enc.text)) {
        for (const tx of enc.text) put(tx.t, tx.at * modU + (tx.align === 'right' ? -modU : tx.align === 'left' ? modU : 0), tx.align);
      } else {
        put(String(enc.text ?? data), wU / 2, 'center');
      }
      bottomU = gapU + capU + emU * (1 - ASC);
    }
    g.restore();
    const left = enc.ean && Array.isArray(enc.text) && enc.text[0].align === 'right' ? -8 * modU : 0;
    return rotBox(X(it.x), Y(it.y), left * s, -hU * s, (wU - left + (enc.text && enc.text.length === 4 ? 8 * modU : 0)) * s, (hU + Math.max(bottomU, guardU)) * s, it.rot || 1);
  }

  root.Render = {
    render, tokenize, AUTO_CODES, COLORS, bitmapToDisplay, displayToBitmap, dotsPreview, makeCanvas, textMetrics,
    lineRects, rasterizeText, styleOf, clearMetrics: () => metricCache.clear(), CAP, LINE, ASC, NARROW, DOTS_PER_UNIT, FONT_STACK,
  };
})(typeof self !== 'undefined' ? self : this);
