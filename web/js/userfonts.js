/*
 * userfonts.js — font utente della stampante (TTF caricati sulla stampante Eidos)
 *
 * In Easycode32 (Options → Advanced → User Fonts management) si sceglie un TTF,
 * che viene copiato/inviato così com'è alla stampante. Nel .LM1 compare:
 *   ^W
 *   ^UDejaVuSans.ttf,DejaVu Sans-Book;DejaVuSerif.ttf,DejaVu Serif-Book;
 *   ^H...^F04000hhhrDejaVu Sans-Book,testo        (2ª cifra attributi = 4)
 * Il nome è "Famiglia-Stile" letto dalla tabella 'name' del TTF (ID 1 e 2).
 * La stampante disegna il testo da sola: i dati automatici restano dinamici.
 *
 * Qui il TTF viene memorizzato nel browser (IndexedDB) e registrato con FontFace
 * usando come famiglia proprio il nome del .LM1, così l'anteprima usa il font vero.
 */
(function (root) {
  'use strict';

  const fonts = new Map(); // nome LM1 -> { name, file, family, style, data, face }

  // ---------- tabella 'name' del TTF/OTF ----------
  function readNames(buf) {
    const dv = new DataView(buf);
    let base = 0;
    if (dv.getUint32(0) === 0x74746366) base = dv.getUint32(12); // 'ttcf': primo font della collezione
    const numTables = dv.getUint16(base + 4);
    let nameOff = -1;
    for (let k = 0; k < numTables; k++) {
      const rec = base + 12 + k * 16;
      const tag = String.fromCharCode(dv.getUint8(rec), dv.getUint8(rec + 1), dv.getUint8(rec + 2), dv.getUint8(rec + 3));
      if (tag === 'name') { nameOff = dv.getUint32(rec + 8); break; }
    }
    if (nameOff < 0) throw new Error('tabella name assente');
    const count = dv.getUint16(nameOff + 2), strOff = nameOff + dv.getUint16(nameOff + 4);
    const found = {};
    for (let k = 0; k < count; k++) {
      const r = nameOff + 6 + k * 12;
      const platform = dv.getUint16(r), enc = dv.getUint16(r + 2), lang = dv.getUint16(r + 4);
      const id = dv.getUint16(r + 6), len = dv.getUint16(r + 8), off = dv.getUint16(r + 10);
      if (id !== 1 && id !== 2) continue;
      let str = '';
      if (platform === 3 || platform === 0) {
        for (let j = 0; j < len; j += 2) str += String.fromCharCode(dv.getUint16(strOff + off + j));
      } else if (platform === 1 && enc === 0) {
        for (let j = 0; j < len; j++) str += String.fromCharCode(dv.getUint8(strOff + off + j));
      } else continue;
      // preferenza: Windows inglese, poi qualsiasi Windows, poi Mac
      const score = platform === 3 ? (lang === 0x409 ? 3 : 2) : 1;
      if (!found[id] || found[id].score < score) found[id] = { str, score };
    }
    return { family: found[1] ? found[1].str : 'Font', style: found[2] ? found[2].str : 'Regular' };
  }

  async function register(entry) {
    try {
      const face = new FontFace(entry.name, entry.data);
      await Promise.race([face.load(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000))]);
      document.fonts.add(face);
      entry.face = face;
      // anche col nome di famiglia (peso/stile dal nome dello stile), per l'uso come font "di sistema"
      const sty = (entry.style || '').toLowerCase();
      const face2 = new FontFace(entry.family, entry.data, {
        weight: /bold|black|heavy/.test(sty) ? '700' : '400',
        style: /italic|oblique/.test(sty) ? 'italic' : 'normal',
      });
      face2.load().then(() => { document.fonts.add(face2); entry.face2 = face2; }).catch(() => {});
    } catch (e) { console.warn('font non registrabile', entry.name, e); }
    fonts.set(entry.name, entry);
    return entry;
  }

  // ---------- IndexedDB ----------
  function db() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('editor-lm1', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('userfonts', { keyPath: 'name' });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function persist(entry) {
    try {
      const d = await db();
      await new Promise((res, rej) => {
        const tx = d.transaction('userfonts', 'readwrite');
        tx.objectStore('userfonts').put({ name: entry.name, file: entry.file, family: entry.family, style: entry.style, data: entry.data });
        tx.oncomplete = res; tx.onerror = () => rej(tx.error);
      });
    } catch (e) { console.warn('IndexedDB non disponibile: il font resta solo per questa sessione', e); }
  }
  async function remove(name) {
    const e = fonts.get(name);
    if (e && e.face) document.fonts.delete(e.face);
    if (e && e.face2) document.fonts.delete(e.face2);
    fonts.delete(name);
    try {
      const d = await db();
      d.transaction('userfonts', 'readwrite').objectStore('userfonts').delete(name);
    } catch (e2) { /* niente */ }
  }
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
  async function loadSaved() {
    try {
      const d = await withTimeout(db(), 3000);
      const all = await new Promise((res, rej) => {
        const r = d.transaction('userfonts').objectStore('userfonts').getAll();
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      });
      for (const e of all) await register(e);
    } catch (e) { /* IndexedDB non disponibile */ }
    return [...fonts.values()];
  }

  /** Aggiunge un file TTF/OTF; ritorna la voce { name, file, family, style }. */
  async function addFile(file) {
    const data = await file.arrayBuffer();
    const { family, style } = readNames(data);
    // la stampante gestisce nomi file di max 8 caratteri (help di Easycode32): accorcio se serve
    const base = file.name.replace(/\.[^.]*$/, ''), ext = (file.name.match(/\.[^.]*$/) || ['.ttf'])[0];
    let short = file.name, renamed = false;
    if (base.length > 8) {
      const taken = new Set([...fonts.values()].map(f => f.file.toUpperCase()));
      let stem = base.toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 8) || 'FONT';
      short = stem + ext.toUpperCase();
      for (let n = 1; taken.has(short) && n < 100; n++) short = stem.slice(0, 8 - String(n).length) + n + ext.toUpperCase();
      renamed = true;
    }
    const entry = { name: family + '-' + style, file: short, family, style, data, renamed, original: file.name };
    await register(entry);
    persist(entry); // non bloccante: se IndexedDB non risponde il font resta per la sessione
    return entry;
  }

  root.UserFonts = { fonts, addFile, loadSaved, remove, readNames, has: n => fonts.has(n) && !!fonts.get(n).face };
})(typeof self !== 'undefined' ? self : this);
