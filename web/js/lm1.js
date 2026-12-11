/*
 * lm1.js — lettura/scrittura del formato "monofile" Eidos Easycode32 (.LM1)
 *
 * Struttura del file (ricostruita per reverse engineering):
 *   0x000  header di 0x150 byte ("^mono2000\r\n0324..." + parametri pagina)
 *          0x13 u16  passo di stampa       (1/8 mm)
 *          0x15 u8   numero di stampe per passata (in un .LMT: numero di pagine)
 *          0x32 u16  larghezza etichetta   (1/8 mm)
 *          0x34 u16  lunghezza etichetta   (1/8 mm)
 *          0x3E u8   orientamento pagina   (0=0°, 1=90°, 2=180°, 3=270°)
 *   0x150  u16  checksum = somma a 16 bit di tutti gli altri byte del file
 *   0x152  0x00
 *   [opz.] "DATACOD.COD,NNNNN," + NNNNN byte di tabella codifiche data
 *          corpo: comandi CSE Eidos in ASCII separati da CR LF
 *          0x04 (EOT)
 *   [opz.] per ogni immagine "^W4\r\n" + "^k...\r\n" + bitmap 1bpp compressa zlib
 *
 * Unità del corpo: 0,1 mm, origine al centro dell'etichetta, Y verso l'alto.
 */
(function (root) {
  'use strict';

  // ---------- codifica Windows-1252 ----------
  const CP1252_HIGH = [
    0x20AC, 0x81, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0x8D, 0x017D, 0x8F,
    0x90, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x9D, 0x017E, 0x0178];
  const CP1252_REV = new Map(CP1252_HIGH.map((u, i) => [u, 0x80 + i]));

  function decode(bytes, utf8) {
    if (utf8) return new TextDecoder('utf-8').decode(bytes);
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b >= 0x80 && b < 0xA0 ? CP1252_HIGH[b - 0x80] : b);
    return s;
  }

  function encode(str, utf8) {
    if (utf8) return new TextEncoder().encode(str);
    const out = [];
    for (const ch of str) {
      const c = ch.codePointAt(0);
      if (c < 0x80 || (c >= 0xA0 && c < 0x100)) out.push(c);
      else if (CP1252_REV.has(c)) out.push(CP1252_REV.get(c));
      else out.push(0x3F); // '?'
    }
    return Uint8Array.from(out);
  }

  // ---------- numeri a larghezza fissa ----------
  // "00167" / "-0204" : 5 caratteri con segno
  function num(s) { return parseInt(s, 10); }
  function fmt(n, width) {
    n = Math.round(n);
    if (n < 0) return '-' + String(-n).padStart(width - 1, '0').slice(-(width - 1));
    return String(n).padStart(width, '0').slice(-width);
  }

  // ---------- zlib (DecompressionStream / CompressionStream, oppure node:zlib) ----------
  async function inflate(bytes) {
    if (typeof DecompressionStream !== 'undefined') {
      const ds = new DecompressionStream('deflate');
      const buf = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer();
      return new Uint8Array(buf);
    }
    return new Uint8Array(require('zlib').inflateSync(bytes));
  }
  async function deflate(bytes) {
    if (typeof CompressionStream !== 'undefined') {
      const cs = new CompressionStream('deflate');
      const buf = await new Response(new Blob([bytes]).stream().pipeThrough(cs)).arrayBuffer();
      return new Uint8Array(buf);
    }
    return new Uint8Array(require('zlib').deflateSync(bytes));
  }

  const HEADER_SIZE = 0x150;
  let uid = 1;
  const newId = () => 'o' + (uid++);

  // ---------- parsing di un oggetto "^H..." ----------
  // Restituisce un oggetto strutturato oppure {type:'raw'} se non riconosciuto.
  function parseObject(line, extra) {
    const obj = { id: newId(), src: [line, ...extra] };
    let i = 2; // dopo "^H"
    const take = n => { const s = line.substr(i, n); i += n; return s; };
    try {
      while (i < line.length) {
        if (line[i] !== '^') throw new Error('atteso ^');
        const c = line[i + 1];
        i += 2;
        switch (c) {
          case 'L': obj.align = num(take(1)); break;
          case 'O': obj.rot = num(take(1)); break;
          case 'M': obj.mag = take(1); break;
          case 'Z': obj.z = take(1); break;
          case 'N': obj.n = take(1); break;
          case 'v': obj.v = take(1); break; // verifica barcode dopo la stampa
          case 'P': obj.x = num(take(5)); obj.y = num(take(5)); break;
          case 'S': obj.font = num(take(1)); break;
          case 'F': case 'f': {
            obj.type = 'text';
            obj.fcmd = c;
            const flags = take(5);
            obj.flags = flags;
            obj.size = num(take(3)) * 10;      // altezza in 0,1 mm (tenuta in 0,01 mm)
            obj.rev = take(1);                 // 1 = testo in negativo
            let txt = line.substr(i);
            i = line.length;
            if (flags[1] === '5' || flags[1] === '4') { // 5 = font di sistema, 4 = font utente della stampante: "Nome,testo"
              const k = txt.indexOf(',');
              obj.winFont = txt.slice(0, k);
              txt = txt.slice(k + 1);
            }
            obj.text = [txt, ...extra].join('\n');
            break;
          }
          case 'E': {
            obj.type = 'image';
            obj.x = num(take(5)); obj.y = num(take(5));
            obj.w = num(take(4)); obj.h = num(take(4));
            obj.reverse = take(1);
            const end = line.indexOf('^E', i);
            if (end < 0) throw new Error('^E non chiuso');
            obj.path = line.slice(i, end);
            i = end + 2;
            break;
          }
          case 'Q': {
            obj.type = 'line';
            obj.x1 = num(take(5)); obj.y1 = num(take(5));
            obj.x2 = num(take(5)); obj.y2 = num(take(5));
            obj.th = num(take(2));
            break;
          }
          case 'B': {
            obj.type = 'barcode';
            obj.bctype = take(2);
            obj.bh = num(take(3));
            obj.bflags = take(6);
            obj.data = line.substr(i);
            i = line.length;
            break;
          }
          default: throw new Error('comando sconosciuto ^' + c);
        }
      }
      if (!obj.type) throw new Error('oggetto senza tipo');
      if (obj.type !== 'text' && extra.length) throw new Error('righe extra');
      if (obj.type === 'barcode' && obj.x === undefined) throw new Error('barcode senza posizione');
      delete obj.src; // ricostruibile
      return obj;
    } catch (e) {
      return { id: obj.id, type: 'raw', src: obj.src, reason: e.message };
    }
  }

  // ---------- serializzazione di un oggetto ----------
  function serializeObject(o) {
    if (o.type === 'raw') return o.src.join('\r\n');
    let s = '^H';
    if (o.align !== undefined) s += '^L' + o.align;
    if (o.rot !== undefined) s += '^O' + o.rot;
    switch (o.type) {
      case 'text': {
        s += '^P' + fmt(o.x, 5) + fmt(o.y, 5);
        if (o.mag !== undefined) s += '^M' + o.mag;
        s += '^S' + o.font;
        s += '^' + (o.fcmd || 'F') + o.flags + fmt(o.size / 10, 3) + (o.rev || '0');
        if (o.flags[1] === '5' || o.flags[1] === '4') s += (o.winFont || 'Arial') + ',';
        s += o.text.split('\n').join('\r\n');
        return s;
      }
      case 'image':
        return s + '^E' + fmt(o.x, 5) + fmt(o.y, 5) + fmt(o.w, 4) + fmt(o.h, 4) + o.reverse + o.path + '^E';
      case 'line':
        return s + '^Q' + fmt(o.x1, 5) + fmt(o.y1, 5) + fmt(o.x2, 5) + fmt(o.y2, 5) + fmt(o.th, 2);
      case 'barcode':
        s += '^P' + fmt(o.x, 5) + fmt(o.y, 5);
        if (o.z !== undefined) s += '^Z' + o.z;
        if (o.n !== undefined) s += '^N' + o.n;
        if (o.v !== undefined) s += '^v' + o.v;
        return s + '^B' + o.bctype + fmt(o.bh, 3) + o.bflags + o.data;
    }
    throw new Error('tipo sconosciuto ' + o.type);
  }

  // ---------- lettura del file ----------
  async function parse(buffer) {
    const d = new Uint8Array(buffer);
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const magic = decode(d.subarray(0, 9));
    if (!magic.startsWith('^mono')) throw new Error('Non è un file monofile Eidos (.LM1)');
    const doc = {
      header: d.slice(0, HEADER_SIZE),
      magic,
      checksumStored: dv.getUint16(0x150, true),
      pitch8: dv.getUint16(0x13, true),
      copies: d[0x15],
      width8: dv.getUint16(0x32, true),
      length8: dv.getUint16(0x34, true),
      orient: d[0x3E],
      datacod: null,
      items: [],
      images: {},
      textBitmaps: [],
      tail: null,
    };
    // checksum
    let sum = 0;
    for (let k = 0; k < d.length; k++) if (k !== 0x150 && k !== 0x151) sum += d[k];
    doc.checksumOk = (sum & 0xFFFF) === doc.checksumStored;

    let p = 0x153;
    const DC = 'DATACOD.COD,';
    if (decode(d.subarray(p, p + DC.length)) === DC) {
      const n = parseInt(decode(d.subarray(p + 12, p + 17)), 10);
      const start = p + 18;
      doc.datacod = d.slice(start, start + n);
      p = start + n;
    }
    let eot = d.indexOf(0x04, p);
    if (eot < 0) eot = d.length;
    doc.end = Math.min(eot + 1, d.length); // dove finisce l'etichetta, immagini comprese
    const bodyBytes = d.subarray(p, eot);
    // UTF-8 se il file lo dichiara (^f minuscolo / marcatore UTF8-LABEL / ^mono2008)
    const probe = decode(bodyBytes);
    doc.utf8 = probe.includes('UTF8-LABEL') || /\^H[^\r\n]*\^f/.test(probe);
    const body = decode(bodyBytes, doc.utf8);
    doc.bodyEndsWithCRLF = body.endsWith('\r\n');
    const lines = body.split('\r\n');
    if (doc.bodyEndsWithCRLF) lines.pop();

    for (let k = 0; k < lines.length; k++) {
      const line = lines[k];
      if (line.startsWith('^H')) {
        const extra = [];
        while (k + 1 < lines.length && !lines[k + 1].startsWith('^') && !lines[k + 1].startsWith('#')) extra.push(lines[++k]);
        doc.items.push(parseObject(line, extra));
      } else {
        doc.items.push({ id: newId(), type: 'meta', src: [line] });
      }
    }
    // ^U file.ttf,Nome-Stile;... : font utente caricati sulla stampante
    doc.userFonts = [];
    for (const it of doc.items) {
      if (it.type === 'meta' && it.src[0].startsWith('^U')) {
        for (const e of it.src[0].slice(2).split(';')) {
          const k = e.indexOf(',');
          if (k > 0) doc.userFonts.push({ file: e.slice(0, k), name: e.slice(k + 1) });
        }
      }
    }
    // riga ^/ : numero stampe, passo
    for (const it of doc.items) {
      if (it.type === 'meta' && it.src[0].startsWith('^/')) {
        const f = it.src[0].slice(2).split(',');
        doc.prints = parseInt(f[0], 10);
        doc.pitch10 = parseInt(f[1], 10);
      }
    }

    // immagini dopo EOT
    if (eot < d.length) {
      doc.tail = d.slice(eot + 1);
      let q = eot + 1;
      const W4 = '^W4\r\n';
      // Easycode scrive "^W4" davanti a ogni immagine (le prime versioni dell'editor solo davanti alla prima)
      const skipW4 = () => { if (decode(d.subarray(q, q + W4.length)) === W4) q += W4.length; };
      skipW4();
      while (q < d.length && d[q] === 0x5E /* ^ */ && d[q + 1] === 0x6B /* k */) {
        const lineEnd = d.indexOf(0x0D, q);
        const params = decode(d.subarray(q + 2, lineEnd)).split(',');
        const clen = parseInt(params[6], 10);
        const comp = d.subarray(lineEnd + 2, lineEnd + 2 + clen);
        const img = {
          px: +params[0], py: +params[1], bw: +params[2], bh: +params[3],
          ppmX: +params[4], ppmY: +params[5], srcW: +params[7], srcH: +params[8],
          name: params[9], p10: params[10], p11: params[11],
        };
        img.comp = comp.slice(); // riusato in scrittura finché la bitmap non cambia
        try { img.bits = await inflate(comp); } catch (e) { img.bits = null; }
        if (img.name) doc.images[img.name.toUpperCase()] = img;
        else doc.textBitmaps.push(img);   // testo con font di sistema già disegnato
        q = lineEnd + 2 + clen;
        skipW4();
      }
      doc.end = q;
    }
    const winTexts = doc.items.filter(isWinText);
    winTexts.forEach((it, k) => {
      const bmp = doc.textBitmaps[k];
      if (bmp) it.wbmp = Object.assign(bmp, { sig: serializeObject(it), orient: doc.orient });
    });
    return doc;
  }

  // ---------- file a più pagine (Multitesto, .LMT) ----------
  // Le pagine sono file LM1 completi, uno dopo l'altro, ciascuno seguito da CR LF 0x04.
  // Il checksum della prima copre tutto il file, quello delle altre la sola pagina.
  const PAGE_END = Uint8Array.of(0x0D, 0x0A, 0x04);
  const MAX_PAGES = 4;
  const checksum = (d) => {
    let sum = 0;
    for (let k = 0; k < d.length; k++) if (k !== 0x150 && k !== 0x151) sum += d[k];
    return sum & 0xFFFF;
  };

  // Legge un .LM1 o un .LMT: restituisce sempre l'elenco delle pagine
  async function parsePages(buffer) {
    const d = new Uint8Array(buffer);
    const pages = [];
    let off = 0;
    for (;;) {
      const doc = await parse(d.subarray(off));
      if (off) doc.checksumOk = checksum(d.subarray(off, off + doc.end)) === doc.checksumStored;
      pages.push(doc);
      const end = off + doc.end;
      if (!PAGE_END.every((b, k) => d[end + k] === b)) break;
      off = end + PAGE_END.length;
      if (decode(d.subarray(off, off + 5)) !== '^mono') break;
    }
    return pages;
  }

  async function serializePages(pages) {
    if (pages.length === 1) return serialize(pages[0]);
    const parts = [];
    for (const doc of pages) parts.push(await serialize(doc, pages.length), PAGE_END);
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    const sum = checksum(out);
    out[0x150] = sum & 0xFF; out[0x151] = sum >> 8;
    return out;
  }

  // Nuova pagina con le impostazioni di un'altra: vuota, o copia completa
  function newPageFrom(doc, withObjects) {
    const items = doc.items.filter(it => withObjects || it.type === 'meta').map(it => {
      const { wbmp, ...rest } = it;
      const c = JSON.parse(JSON.stringify(rest));
      c.id = newId();
      if (wbmp) c.wbmp = wbmp;
      return c;
    });
    const images = {};
    if (withObjects) for (const [k, img] of Object.entries(doc.images)) images[k] = Object.assign({}, img);
    return Object.assign({}, doc, { uid: undefined, header: doc.header.slice(), items, images, textBitmaps: [], userFonts: (doc.userFonts || []).slice(), tail: null, checksumOk: true });
  }

  const isWinText = it => it.type === 'text' && it.flags && it.flags[1] === '5';
  const isUserFontText = it => it.type === 'text' && it.flags && it.flags[1] === '4';

  // Aggiorna (o crea) le righe "^W" + "^U..." con i font utente usati dai testi.
  function syncUserFontTable(doc) {
    doc.userFonts = doc.userFonts || [];
    const used = [...new Set(doc.items.filter(isUserFontText).map(it => it.winFont))];
    for (const name of used) {
      const known = doc.userFonts.find(f => f.name === name);
      if (known && doc.userFontFiles && doc.userFontFiles[name]) known.file = doc.userFontFiles[name]; // nome file reale
      if (!known) {
        const file = (doc.userFontFiles && doc.userFontFiles[name]) || name.replace(/[^A-Za-z0-9]/g, '') + '.ttf';
        doc.userFonts.push({ file, name });
      }
    }
    let u = doc.items.find(it => it.type === 'meta' && it.src[0].startsWith('^U'));
    if (!used.length && !u) return;
    const text = '^U' + doc.userFonts.map(f => f.file + ',' + f.name + ';').join('');
    if (u) { if (u.src[0] !== text) u.src[0] = text; return; }
    doc.items.unshift({ id: newId(), type: 'meta', src: ['^W'] }, { id: newId(), type: 'meta', src: [text] });
  }

  function imageKey(path) {
    const base = path.split(/[\\/]/).pop();
    return base.replace(/\.[^.]*$/, '').toUpperCase();
  }

  // ---------- scrittura del file ----------
  // pages: numero di pagine, se il documento è una pagina di un .LMT
  async function serialize(doc, pages) {
    const header = doc.header.slice();
    const hv = new DataView(header.buffer);
    hv.setUint16(0x13, doc.pitch8, true);
    header[0x15] = pages || doc.copies;
    hv.setUint16(0x32, doc.width8, true);
    hv.setUint16(0x34, doc.length8, true);
    header[0x3E] = doc.orient;

    const parts = [header, new Uint8Array(3)];
    if (doc.datacod) {
      parts.push(encode('DATACOD.COD,' + fmt(doc.datacod.length, 5) + ','));
      parts.push(doc.datacod);
    }
    syncUserFontTable(doc);
    const lines = doc.items.map(it => {
      if (it.type === 'meta') {
        if (it.src[0].startsWith('^/') && doc.prints !== undefined) {
          const f = it.src[0].slice(2).split(',');
          f[0] = fmt(pages && doc.prints ? pages : doc.prints, 5); f[1] = fmt(doc.pitch10, 5);
          it.src[0] = '^/' + f.join(',');
        }
        return it.src.join('\r\n');
      }
      return serializeObject(it);
    });
    parts.push(encode(lines.join('\r\n') + (doc.bodyEndsWithCRLF !== false ? '\r\n' : ''), doc.utf8));
    parts.push(Uint8Array.of(0x04));

    // immagini: solo quelle referenziate da oggetti ^E
    const used = [];
    for (const it of doc.items) {
      if (it.type === 'image') {
        const img = doc.images[imageKey(it.path)];
        if (img && img.bits && !used.includes(img)) used.push(img);
      } else if (isWinText(it) && it.wbmp && it.wbmp.bits) {
        used.push(Object.assign({ name: '' }, it.wbmp));
      }
    }
    if (used.length) {
      for (const img of used) {
        const comp = img.comp || await deflate(img.bits);
        const head = '^W4\r\n^k' + [img.px, img.py, img.bw, img.bh, img.ppmX, img.ppmY, fmt(comp.length, 8),
          img.srcW, img.srcH, img.name, img.p10 ?? 1, img.p11 ?? 0].join(',') + '\r\n';
        parts.push(encode(head), comp);
      }
    }
    let total = 0;
    for (const p of parts) total += p.length;
    const out = new Uint8Array(total);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    let sum = 0;
    for (let k = 0; k < out.length; k++) if (k !== 0x150 && k !== 0x151) sum += out[k];
    out[0x150] = sum & 0xFF; out[0x151] = (sum >> 8) & 0xFF;
    return out;
  }

  // ---------- nuovo documento ----------
  function newDocument(widthMm = 50, lengthMm = 80, orient = 3) {
    const header = new Uint8Array(HEADER_SIZE);
    header.set(encode('^mono2000\r\n0324'), 0);
    header[0x14] = 0; header[0x15] = 1;
    header.set(encode('25/10/95'), 0x29);
    header[0xAE] = 0x9C; header[0xAF] = 0xFF;
    header.set(encode('25/10/95'), 0xBE);
    header[0x5A] = 1;
    return {
      header, magic: '^mono2000', checksumOk: true,
      pitch8: Math.round((lengthMm + 20) * 8), width8: widthMm * 8, length8: lengthMm * 8, orient,
      datacod: null, utf8: false, bodyEndsWithCRLF: true, copies: 1, prints: 1, pitch10: (lengthMm + 20) * 10,
      images: {}, textBitmaps: [], userFonts: [], tail: null,
      items: [
        { id: newId(), type: 'meta', src: ['^t0000,0000,0000,0000,0000,0000,0000,0000,0000,0000,0000,0000'] },
        { id: newId(), type: 'meta', src: ['#None New Command Level Selected'] },
        { id: newId(), type: 'meta', src: ['^/' + fmt(1, 5) + ',' + fmt((lengthMm + 20) * 10, 5) + ',00000,00000,00000,00000'] },
      ],
    };
  }

  // Dimensioni a video (mm): con rotazione 90/270 la lunghezza è orizzontale
  function displaySize(doc) {
    const w = doc.width8 / 8, l = doc.length8 / 8;
    return (doc.orient === 1 || doc.orient === 3) ? { W: l, H: w } : { W: w, H: l };
  }

  // ---------- dati operatore ----------
  // Con indice:   |*#LLoNNdescrizione\   (LL lunghezza, o opzioni in hex, NN identificatore)
  // Senza indice: |*LLodescrizione\
  // Opzioni: 1 = solo numeri, 2 = lunghezza obbligatoria, 8 = dato obbligatorio;
  // C = da penna ottica, F = da calcolatore. Il campo finisce con "\" oppure prima di "|" o a fine riga.
  const OPER_RE = /\|\*(?:#(\d\d)([0-9A-F])(\d\d)|(\d\d)([0-9A-F]))([^\\|\r\n]*)(\\?)/g;
  function operField(m) {
    const index = m[1] !== undefined ? m[3] : null;
    return { index, len: +(m[1] ?? m[4]), opt: m[2] ?? m[5], desc: m[6], end: m[7], key: index !== null ? '#' + index : m[6] };
  }
  const operFields = text => [...text.matchAll(OPER_RE)].map(operField);
  const operString = f => '|*' + (f.index !== null ? '#' : '') + fmt(f.len, 2) + f.opt + (f.index ?? '') + f.desc + f.end;
  // fn(campo) restituisce il campo modificato, o null per lasciarlo com'è
  const mapOper = (text, fn) => text.replace(OPER_RE, (...m) => { const f = fn(operField(m)); return f ? operString(f) : m[0]; });

  const LM1 = { OPER_RE, operField, operFields, operString, mapOper, isWinText, isUserFontText, parse, serialize, parsePages, serializePages, newPageFrom, MAX_PAGES, newDocument, displaySize, imageKey, serializeObject, parseObject, encode, decode, fmt, newId, inflate, deflate };
  if (typeof module !== 'undefined' && module.exports) module.exports = LM1;
  else root.LM1 = LM1;
})(typeof self !== 'undefined' ? self : this);
