/* app.js — editor di etichette Eidos nel browser */
(function () {
  'use strict';

  const $ = sel => document.querySelector(sel);
  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, '');
      else if (v !== false && v != null) e.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null) e.append(kid.nodeType ? kid : document.createTextNode(kid));
    return e;
  };

  const PAD = 30; // margine del canvas (righelli)
  const state = {
    pages: [],        // pagine del file: una per i .LM1, fino a 4 per i .LMT
    page: 0,
    get doc() { return this.pages[this.page] || null; }, // pagina in modifica
    set doc(d) { this.pages = [d]; this.page = 0; },
    fileName: 'nuova.LM1',
    fileHandle: null,
    zoom: 1,          // px per 0,1 mm
    sel: new Set(),
    tool: null,       // 'text' | 'line' | 'box' | 'image'
    grid: 1,          // mm
    snap: true,
    colors: true,
    date: new Date(),
    sep: '/',
    operator: {},     // valori di prova dei dati operatore
    operOpen: null,   // campo operatore con le impostazioni aperte
    boxes: new Map(),
    undo: [], redo: [],
    dirty: false,
    clip: null,
  };

  // ------------------------------------------------------------------ utilità
  const mmX = x => (x + dispW() * 5) / 10;        // 0,1mm (centro) -> mm da sinistra
  const mmY = y => (dispH() * 5 - y) / 10;        // 0,1mm (centro) -> mm dall'alto
  const unX = mm => Math.round(mm * 10 - dispW() * 5);
  const unY = mm => Math.round(dispH() * 5 - mm * 10);
  const dispW = () => LM1.displaySize(state.doc).W;
  const dispH = () => LM1.displaySize(state.doc).H;
  const r1 = v => Math.round(v * 10) / 10;
  const byId = id => state.doc.items.find(i => i.id === id);
  const selected = () => [...state.sel].map(byId).filter(Boolean);
  const allItems = () => state.pages.flatMap(d => d.items);
  const isObj = it => ['text', 'line', 'image', 'barcode', 'raw'].includes(it.type);

  // append che ignora null/false (per i campi facoltativi)
  const append = (parent, ...kids) => parent.append(...kids.filter(k => k != null && k !== false));

  function toast(msg, kind = '') {
    const t = el('div', { class: 'toast ' + kind }, msg);
    $('#toasts').append(t);
    setTimeout(() => t.classList.add('out'), 2600);
    setTimeout(() => t.remove(), 3100);
  }

  // ------------------------------------------------------------------ undo
  // le bitmap dei testi con font di sistema non vanno nei JSON (undo, copia)
  const noBmp = (k, v) => (k === 'wbmp' ? undefined : v);
  const clone = o => JSON.parse(JSON.stringify(o, noBmp));
  const wbmpStore = new Map();
  // pagine già viste (chiave uid): l'undo può riportare in vita una pagina eliminata
  const pageStore = new Map();
  function snapshot() {
    for (const it of allItems()) if (it.wbmp) wbmpStore.set(it.id, it.wbmp);
    return JSON.stringify({
      page: state.page,
      pages: state.pages.map(doc => {
        if (!doc.uid) doc.uid = LM1.newId();
        pageStore.set(doc.uid, doc);
        return {
          uid: doc.uid, items: doc.items, w: doc.width8, l: doc.length8, o: doc.orient, p8: doc.pitch8, p10: doc.pitch10, pr: doc.prints, n: doc.copies,
          ht: Object.fromEntries(Object.entries(doc.images).filter(([, m]) => m.srcCanvas).map(([k, m]) => [k, htOf(m)])),
        };
      }),
    }, noBmp);
  }
  function pushUndo() {
    state.undo.push(snapshot());
    if (state.undo.length > 200) state.undo.shift();
    state.redo = [];
    state.dirty = true;
    updateTitle();
  }
  function restore(snap) {
    const { page, pages } = JSON.parse(snap);
    state.pages = pages.map(s => {
      const doc = Object.assign(pageStore.get(s.uid), { items: s.items, width8: s.w, length8: s.l, orient: s.o, pitch8: s.p8, pitch10: s.p10, prints: s.pr, copies: s.n });
      for (const it of doc.items) if (wbmpStore.has(it.id)) it.wbmp = wbmpStore.get(it.id);
      for (const [k, m] of Object.entries(doc.images)) {
        if (!m.srcCanvas) continue;
        m.ht = (s.ht && s.ht[k]) || m.ht;
        m.dirty = true;
      }
      return doc;
    });
    state.page = page;
    for (const id of [...state.sel]) if (!byId(id)) state.sel.delete(id);
    invalidateImages();
    refreshAll();
  }
  function undo() { if (!state.undo.length) return; state.redo.push(snapshot()); restore(state.undo.pop()); }
  function redo() { if (!state.redo.length) return; state.undo.push(snapshot()); restore(state.redo.pop()); }
  function invalidateImages() { for (const doc of state.pages) for (const img of Object.values(doc.images)) if (img.bits) img.display = null; }

  // ------------------------------------------------------------------ resa delle immagini
  // impostazioni di retinatura (Dither.DEFAULTS) di un'immagine caricata in questa sessione
  const htOf = img => Object.assign({}, Dither.DEFAULTS, img.ht);
  const imageDots = it => [it.w, it.h].map(v => Math.max(1, Math.round(v * Render.DOTS_PER_UNIT)));

  // Il retino dipende dalla misura di stampa: l'anteprima si rifà quando cambiano misura o impostazioni
  function refreshPreviews() {
    const byImg = new Map();
    for (const it of state.doc.items) {
      const img = it.type === 'image' && state.doc.images[LM1.imageKey(it.path)];
      if (img && img.srcCanvas) byImg.set(img, it);
    }
    for (const [img, it] of byImg) {
      const [Wd, Hd] = imageDots(it), ht = htOf(img);
      const key = JSON.stringify([Wd, Hd, ht]);
      if (img.display && img.displayKey === key) continue;
      img.display = Render.dotsPreview(img.srcCanvas, Wd, Hd, ht);
      img.displayKey = key;
    }
  }

  // ------------------------------------------------------------------ documento
  async function openBuffer(buf, name, handle) {
    try {
      const pages = await LM1.parsePages(buf);
      state.pages = pages; state.page = 0;
      pageStore.clear();
      state.fileName = name;
      state.fileHandle = handle || null;
      state.sel.clear();
      state.undo = []; state.redo = [];
      state.dirty = false;
      state.operator = {}; state.operOpen = null;
      fitZoom();
      refreshAll();
      const raw = allItems().filter(i => i.type === 'raw').length;
      toast(`Aperto ${name}` + (pages.length > 1 ? ` — ${pages.length} pagine` : '') + (raw ? ` — ${raw} oggetti conservati come sequenza grezza` : ''));
    } catch (e) {
      console.error(e);
      toast('Impossibile aprire il file: ' + e.message, 'err');
    }
  }

  function newDoc() {
    if (state.dirty && !confirm('Ci sono modifiche non salvate. Creare una nuova etichetta?')) return;
    state.doc = LM1.newDocument(50, 80, 3);
    state.fileName = 'nuova.LM1';
    state.fileHandle = null;
    state.sel.clear(); state.undo = []; state.redo = []; state.dirty = false; state.operator = {}; state.operOpen = null;
    fitZoom();
    refreshAll();
  }

  async function openFile() {
    if (window.showOpenFilePicker) {
      try {
        const [h] = await showOpenFilePicker({ types: [{ description: 'Etichetta LM1 o LMT', accept: { 'application/octet-stream': ['.lm1', '.LM1', '.lmt', '.LMT'] } }] });
        const f = await h.getFile();
        return openBuffer(await f.arrayBuffer(), f.name, h);
      } catch (e) { if (e.name === 'AbortError') return; }
    }
    $('#fileInput').click();
  }

  async function prepareImagesForSave() { for (const doc of state.pages) prepareImages(doc); }
  function prepareImages(doc) {
    doc.userFontFiles = Object.fromEntries([...UserFonts.fonts.values()].map(f => [f.name, f.file]));
    // testi con font di sistema: la stampante stampa la bitmap che Easycode allega (^k senza nome)
    const rctx = { d: state.date, sep: state.sep, operator: state.operator };
    for (const it of doc.items) {
      if (!LM1.isWinText(it)) continue;
      const sig = LM1.serializeObject(it);
      const live = /\|[#*]/.test(it.text); // dati variabili: si "congelano" al momento del salvataggio
      if (it.wbmp && it.wbmp.sig === sig && it.wbmp.orient === doc.orient && !live) continue;
      const r = Render.rasterizeText(it, doc, rctx);
      it.wbmp = { px: r.px, py: r.py, bw: r.bw, bh: r.bh, bits: r.bits, ppmX: 12000, ppmY: 12000, srcW: r.bw, srcH: r.bh, name: '', p10: 1, p11: 0, comp: null, sig, orient: doc.orient };
    }
    const { W, H } = LM1.displaySize(doc);
    for (const it of doc.items) {
      if (it.type !== 'image') continue;
      const img = doc.images[LM1.imageKey(it.path)];
      if (!img) continue;
      const [Wd, Hd] = imageDots(it);
      const rot = doc.orient === 1 || doc.orient === 3;
      const expBw = rot ? Hd : Wd, expBh = rot ? Wd : Hd;
      const sizeChanged = !img.bits || Math.abs(img.bw - expBw) > 1 || Math.abs(img.bh - expBh) > 1;
      if (img.dirty || sizeChanged || img.orient !== undefined && img.orient !== doc.orient) {
        const src = img.srcCanvas || img.display || Render.bitmapToDisplay(img, img.orient ?? doc.orient);
        const r = Render.displayToBitmap(src, Wd, Hd, doc.orient, img.srcCanvas ? htOf(img) : undefined);
        Object.assign(img, r, { comp: null, dirty: false, display: null });
      }
      img.orient = doc.orient;
      // posizione nel raster di stampa (punti da alto-sinistra, verso di stampa)
      const dl = (it.x + W * 5) * 1.2, dt = (H * 5 - it.y) * 1.2, DW = W * 12, DH = H * 12;
      let px, py;
      switch (doc.orient) {
        case 3: px = dt; py = DW - (dl + Wd); break;
        case 1: px = DH - (dt + Hd); py = dl; break;
        case 2: px = DW - (dl + Wd); py = DH - (dt + Hd); break;
        default: px = dl; py = dt;
      }
      px = Math.max(0, Math.round(px)); py = Math.max(0, Math.round(py));
      if (Math.abs(px - img.px) > 1 || Math.abs(py - img.py) > 1 || isNaN(img.px)) { img.px = px; img.py = py; }
    }
  }

  // nome del file, con l'estensione giusta per il numero di pagine
  const fileExt = () => (state.pages.length > 1 ? '.LMT' : '.LM1');
  const labelName = () => state.fileName.replace(/\.[^.]*$/, '') + fileExt();

  async function saveFile(saveAs) {
    if (!state.doc) return;
    await prepareImagesForSave();
    const bytes = await LM1.serializePages(state.pages);
    const name = labelName();
    // se è cambiato il tipo (LM1 <-> LMT) non si sovrascrive il file aperto: avrebbe l'estensione sbagliata
    if (state.fileHandle && /\.lmt$/i.test(state.fileHandle.name) !== state.pages.length > 1) saveAs = true;
    if (!saveAs && state.fileHandle && state.fileHandle.createWritable) {
      try {
        const w = await state.fileHandle.createWritable();
        await w.write(bytes); await w.close();
        state.dirty = false; updateTitle();
        return toast('Salvato ' + state.fileHandle.name);
      } catch (e) { console.warn(e); }
    }
    if (window.showSaveFilePicker) {
      try {
        const h = await showSaveFilePicker({ suggestedName: name, types: [{ description: 'Etichetta ' + fileExt().slice(1), accept: { 'application/octet-stream': [fileExt()] } }] });
        const w = await h.createWritable();
        await w.write(bytes); await w.close();
        state.fileHandle = h; state.fileName = h.name; state.dirty = false; updateTitle();
        return toast('Salvato ' + h.name);
      } catch (e) { if (e.name === 'AbortError') return; }
    }
    download(new Blob([bytes], { type: 'application/octet-stream' }), name);
    state.fileName = name; state.dirty = false; updateTitle();
  }

  function download(blob, name) {
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // rendering ad alta risoluzione (12 punti/mm = risoluzione della testina)
  function renderPrintCanvas(dotsPerMm, doc) {
    const cv = document.createElement('canvas');
    Render.render(cv, doc, { scale: dotsPerMm / 10, date: state.date, sep: state.sep, colors: false, grid: 0, operator: state.operator });
    return cv;
  }
  function exportPng() {
    const base = state.fileName.replace(/\.[^.]*$/, '');
    state.pages.forEach((doc, k) => renderPrintCanvas(12, doc).toBlob(b => download(b, base + (state.pages.length > 1 ? '-' + (k + 1) : '') + '.png')));
  }
  function printLabel() {
    const pa = $('#printArea');
    pa.innerHTML = '';
    let css = '';
    state.pages.forEach((doc, k) => {
      const { W, H } = LM1.displaySize(doc);
      pa.append(el('img', { src: renderPrintCanvas(24, doc).toDataURL('image/png'), style: `width:${W}mm;height:${H}mm;page:pag${k}` }));
      css += `@page pag${k} { size: ${W}mm ${H}mm; margin: 0 }\n`;
    });
    let st = $('#pageStyle');
    if (!st) { st = el('style', { id: 'pageStyle' }); document.head.append(st); }
    st.textContent = css;
    setTimeout(() => window.print(), 50);
  }

  // ------------------------------------------------------------------ zoom/vista
  function fitZoom() {
    const ws = $('#workspace');
    const { W, H } = LM1.displaySize(state.doc);
    const z = Math.min((ws.clientWidth - PAD * 2 - 40) / (W * 10), (ws.clientHeight - PAD * 2 - 40) / (H * 10));
    state.zoom = Math.max(0.2, Math.min(8, z));
  }
  function setZoom(z) {
    state.zoom = Math.max(0.2, Math.min(12, z));
    draw();
  }

  function draw() {
    if (!state.doc) return;
    refreshPreviews();
    const cv = $('#canvas');
    const dpr = window.devicePixelRatio || 1;
    const s = state.zoom * dpr;
    state.boxes = Render.render(cv, state.doc, {
      scale: s, pad: PAD * dpr, date: state.date, sep: state.sep, colors: state.colors,
      grid: state.grid, selection: state.sel, operator: state.operator,
    });
    cv.style.width = (cv.width / dpr) + 'px';
    cv.style.height = (cv.height / dpr) + 'px';
    drawRulers(cv, dpr);
    // le box sono in px reali: converto in px CSS
    for (const b of state.boxes.values()) { b.x /= dpr; b.y /= dpr; b.w /= dpr; b.h /= dpr; }
    $('#zoomLabel').textContent = Math.round(state.zoom * 100 / 0.378) + '%';
  }

  function drawRulers(cv, dpr) {
    const g = cv.getContext('2d');
    const { W, H } = LM1.displaySize(state.doc);
    const s = state.zoom * dpr, pad = PAD * dpr;
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--ruler').trim() || '#f3efe0';
    g.fillRect(0, 0, cv.width, pad - 6 * dpr);
    g.fillRect(0, 0, pad - 6 * dpr, cv.height);
    g.strokeStyle = '#8a8676';
    g.fillStyle = '#5b584c';
    g.font = `${10 * dpr}px system-ui, sans-serif`;
    g.lineWidth = 1;
    const step = state.zoom * 10 < 4 ? 5 : 1;
    g.beginPath();
    for (let mm = 0; mm <= W; mm += step) {
      const x = Math.round(pad + mm * 10 * s) + 0.5;
      const len = mm % 10 === 0 ? 10 : mm % 5 === 0 ? 7 : 4;
      g.moveTo(x, pad - 6 * dpr); g.lineTo(x, pad - 6 * dpr - len * dpr);
      if (mm % 10 === 0) g.fillText(String(mm), x + 2 * dpr, 11 * dpr);
    }
    for (let mm = 0; mm <= H; mm += step) {
      const y = Math.round(pad + mm * 10 * s) + 0.5;
      const len = mm % 10 === 0 ? 10 : mm % 5 === 0 ? 7 : 4;
      g.moveTo(pad - 6 * dpr, y); g.lineTo(pad - 6 * dpr - len * dpr, y);
      if (mm % 10 === 0) { g.save(); g.translate(11 * dpr, y + 2 * dpr); g.rotate(-Math.PI / 2); g.textAlign = 'right'; g.fillText(String(mm), 0, 0); g.restore(); }
    }
    g.stroke();
    g.restore();
  }

  // ------------------------------------------------------------------ interazione canvas
  let drag = null;

  function canvasPoint(ev) {
    const r = $('#canvas').getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }
  // px CSS -> unità 0,1 mm (centro, y su)
  function toUnits(p) {
    const { W, H } = LM1.displaySize(state.doc);
    return { x: (p.x - PAD) / state.zoom - W * 5, y: H * 5 - (p.y - PAD) / state.zoom };
  }
  function snapU(v) { if (!state.snap) return Math.round(v); const g = state.grid * 10 || 1; return Math.round(v / g) * g; }

  function hitTest(p) {
    const items = state.doc.items.filter(it => state.boxes.has(it.id));
    for (let k = items.length - 1; k >= 0; k--) {
      const b = state.boxes.get(items[k].id);
      if (p.x >= b.x - 3 && p.x <= b.x + b.w + 3 && p.y >= b.y - 3 && p.y <= b.y + b.h + 3) return items[k];
    }
    return null;
  }
  function onHandle(p) {
    if (state.sel.size !== 1) return null;
    const it = selected()[0];
    const b = it && state.boxes.get(it.id);
    if (!b || !b.resizable) return null;
    const hx = b.x + b.w + 3, hy = b.y + b.h + 3;
    return Math.abs(p.x - hx) <= 7 && Math.abs(p.y - hy) <= 7 ? it : null;
  }

  function onDown(ev) {
    if (!state.doc || ev.button !== 0) return;
    const p = canvasPoint(ev);
    const u = toUnits(p);
    if (state.tool) { insertAt(state.tool, { x: snapU(u.x), y: snapU(u.y) }); return; }
    const h = onHandle(p);
    if (h) {
      pushUndo();
      drag = { mode: 'resize', it: h, start: u, orig: clone(h) };
      return;
    }
    const hit = hitTest(p);
    if (hit) {
      if (ev.shiftKey) { state.sel.has(hit.id) ? state.sel.delete(hit.id) : state.sel.add(hit.id); }
      else if (!state.sel.has(hit.id)) { state.sel.clear(); state.sel.add(hit.id); }
      drag = { mode: 'move', start: u, moved: false, orig: selected().map(clone) };
    } else {
      if (!ev.shiftKey) state.sel.clear();
      drag = { mode: 'band', p0: p, p1: p };
    }
    refreshSelection();
  }

  function onMove(ev) {
    const p = canvasPoint(ev);
    const cv = $('#canvas');
    if (!drag) {
      if (!state.doc) return;
      cv.style.cursor = state.tool ? 'crosshair' : onHandle(p) ? 'nwse-resize' : hitTest(p) ? 'move' : 'default';
      const u = toUnits(p);
      $('#cursorPos').textContent = `X ${r1(mmX(u.x)).toFixed(1)}  Y ${r1(mmY(u.y)).toFixed(1)} mm`;
      return;
    }
    const u = toUnits(p);
    if (drag.mode === 'move') {
      let dx = u.x - drag.start.x, dy = u.y - drag.start.y;
      if (!drag.moved && Math.hypot(dx, dy) * state.zoom < 3) return;
      if (!drag.moved) { pushUndo(); drag.moved = true; }
      // aggancio alla griglia sull'oggetto di riferimento
      const ref = drag.orig[drag.orig.length - 1];
      const rx = ref.x ?? ref.x1, ry = ref.y ?? ref.y1;
      if (state.snap && !ev.altKey) { dx = snapU(rx + dx) - rx; dy = snapU(ry + dy) - ry; } else { dx = Math.round(dx); dy = Math.round(dy); }
      for (const o of drag.orig) {
        const it = byId(o.id);
        if (!it) continue;
        if (it.type === 'line') { it.x1 = o.x1 + dx; it.x2 = o.x2 + dx; it.y1 = o.y1 + dy; it.y2 = o.y2 + dy; }
        else if (it.x !== undefined) { it.x = o.x + dx; it.y = o.y + dy; }
      }
      draw(); renderProps(true);
    } else if (drag.mode === 'resize') {
      const it = drag.it, o = drag.orig;
      const dx = u.x - drag.start.x, dy = u.y - drag.start.y;
      if (it.type === 'image') {
        let w = Math.max(10, o.w + dx), h = Math.max(10, o.h - dy);
        if (!ev.shiftKey) { const ar = o.w / o.h; if (Math.abs(dx) > Math.abs(dy)) h = w / ar; else w = h * ar; }
        it.w = Math.round(w); it.h = Math.round(h);
        const img = state.doc.images[LM1.imageKey(it.path)];
        if (img) img.dirty = true;
      } else if (it.type === 'line') {
        const horiz = o.y1 === o.y2, vert = o.x1 === o.x2;
        const xr = o.x1 >= o.x2 ? 'x1' : 'x2', yb = o.y1 <= o.y2 ? 'y1' : 'y2';
        if (!vert) it[xr] = snapU(o[xr] + dx);
        if (!horiz) it[yb] = snapU(o[yb] + dy);
      }
      draw(); renderProps(true);
    } else if (drag.mode === 'band') {
      drag.p1 = p;
      draw();
      const g = cv.getContext('2d'), dpr = window.devicePixelRatio || 1;
      g.save(); g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.strokeStyle = '#ff7a00'; g.setLineDash([4, 3]); g.fillStyle = 'rgba(255,122,0,0.08)';
      const x = Math.min(drag.p0.x, p.x), y = Math.min(drag.p0.y, p.y), w = Math.abs(p.x - drag.p0.x), h = Math.abs(p.y - drag.p0.y);
      g.fillRect(x, y, w, h); g.strokeRect(x + 0.5, y + 0.5, w, h);
      g.restore();
    }
  }

  function onUp() {
    if (!drag) return;
    if (drag.mode === 'band') {
      const x0 = Math.min(drag.p0.x, drag.p1.x), x1 = Math.max(drag.p0.x, drag.p1.x);
      const y0 = Math.min(drag.p0.y, drag.p1.y), y1 = Math.max(drag.p0.y, drag.p1.y);
      if (x1 - x0 > 3 || y1 - y0 > 3) {
        for (const [id, b] of state.boxes) if (b.x >= x0 && b.x + b.w <= x1 && b.y >= y0 && b.y + b.h <= y1) state.sel.add(id);
      }
    }
    drag = null;
    refreshSelection();
    renderSource();
    renderWarnings();
  }

  function onDblClick(ev) {
    const hit = hitTest(canvasPoint(ev));
    if (hit && hit.type === 'text') { const ta = $('#props textarea'); if (ta) { ta.focus(); ta.select(); } }
  }

  // ------------------------------------------------------------------ inserimento
  function setTool(t) {
    state.tool = state.tool === t ? null : t;
    document.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('active', b.dataset.tool === state.tool));
    $('#canvas').style.cursor = state.tool ? 'crosshair' : 'default';
    if (state.tool === 'image') { $('#imageInput').click(); }
  }

  function addItem(it) {
    pushUndo();
    // gli oggetti vanno dopo le righe di intestazione
    state.doc.items.push(it);
    state.sel.clear(); state.sel.add(it.id);
    refreshAll();
  }

  function insertAt(tool, u) {
    const id = LM1.newId();
    if (tool === 'text') {
      addItem({ id, type: 'text', align: 1, rot: 1, x: u.x, y: u.y, font: 1, fcmd: state.doc.utf8 ? 'f' : 'F', flags: '00000', size: 300, rev: '0', text: 'Testo' });
      setTimeout(() => { const ta = $('#props textarea'); if (ta) { ta.focus(); ta.select(); } }, 0);
    } else if (tool === 'hline') {
      addItem({ id, type: 'line', rot: 1, x1: u.x, y1: u.y, x2: u.x + 200, y2: u.y, th: 3 });
    } else if (tool === 'vline') {
      addItem({ id, type: 'line', rot: 1, x1: u.x, y1: u.y - 200, x2: u.x, y2: u.y, th: 3 });
    } else if (tool === 'box') {
      addItem({ id, type: 'line', rot: 1, x1: u.x, y1: u.y - 150, x2: u.x + 250, y2: u.y, th: 3 });
    } else if (tool === 'barcode') {
      addItem({ id, type: 'barcode', rot: 1, x: u.x, y: u.y, bctype: '04', bh: 80, bflags: '031101', data: Barcode.TYPES['04'].sample });
    } else if (tool === 'imageplace' && state.pendingImage) {
      const { name, ar } = state.pendingImage;
      const w = 200, h = Math.round(w / ar);
      addItem({ id, type: 'image', rot: 1, x: u.x, y: u.y, w, h, reverse: '0', path: name + '.BMP' });
      state.pendingImage = null;
    }
    state.tool = null;
    document.querySelectorAll('[data-tool]').forEach(b => b.classList.remove('active'));
  }

  function loadImageFile(file, replaceItem) {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      const c = document.createElement('canvas');
      c.width = im.naturalWidth; c.height = im.naturalHeight;
      c.getContext('2d').drawImage(im, 0, 0);
      URL.revokeObjectURL(url);
      let base = file.name.replace(/\.[^.]*$/, '').toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 8) || 'LOGO';
      let name = base, n = 1;
      while (state.doc.images[name] && !(replaceItem && LM1.imageKey(replaceItem.path) === name)) name = base.slice(0, 6) + (n++);
      const img = { name, srcCanvas: c, srcW: c.width, srcH: c.height, ppmX: 11812, ppmY: 11812, p10: 1, p11: 0, dirty: true, px: 0, py: 0 };
      state.doc.images[name] = img;
      if (replaceItem) {
        pushUndo();
        replaceItem.path = name + '.BMP';
        replaceItem.h = Math.round(replaceItem.w * c.height / c.width);
        refreshAll();
      } else {
        state.pendingImage = { name, ar: c.width / c.height };
        state.tool = 'imageplace';
        $('#canvas').style.cursor = 'crosshair';
        toast('Clicca sull\'etichetta per posizionare l\'immagine');
      }
    };
    im.src = url;
  }

  // ------------------------------------------------------------------ comandi
  function deleteSel() {
    if (!state.sel.size) return;
    pushUndo();
    state.doc.items = state.doc.items.filter(i => !state.sel.has(i.id));
    state.sel.clear();
    refreshAll();
  }
  function copySel() {
    state.clip = selected().map(clone);
    state.clipDoc = state.doc;
    state.clipImages = {}; // anche le immagini: si può incollare in un'altra pagina
    for (const it of state.clip) if (it.type === 'image') {
      const key = LM1.imageKey(it.path), img = state.doc.images[key];
      if (img) state.clipImages[key] = { img, orient: img.orient ?? state.doc.orient };
    }
  }
  // Porta nella pagina corrente l'immagine di un oggetto copiato; se il nome è già preso da un'altra, la rinomina
  function pasteImage(it) {
    const key = LM1.imageKey(it.path), src = state.clipImages[key], { images } = state.doc;
    if (!src) return;
    const same = img => img === src.img || (img.srcCanvas ? img.srcCanvas === src.img.srcCanvas
      : !src.img.srcCanvas && !!img.comp && !!src.img.comp && img.comp.length === src.img.comp.length && img.comp.every((b, i) => b === src.img.comp[i]));
    let name = key, n = 1;
    while (images[name] && !same(images[name])) name = key.slice(0, 6) + (n++);
    if (!images[name]) images[name] = Object.assign({}, src.img, { name, orient: src.orient });
    if (name !== key) it.path = name + '.BMP';
  }
  // nella stessa pagina la copia è un po' spostata, in un'altra resta nella stessa posizione
  function paste(offset = state.clipDoc === state.doc ? 20 : 0) {
    if (!state.clip || !state.clip.length) return;
    pushUndo();
    state.sel.clear();
    for (const o of state.clip) {
      const c = clone(o);
      c.id = LM1.newId();
      if (c.type === 'image') pasteImage(c);
      if (c.type === 'line') { c.x1 += offset; c.x2 += offset; c.y1 -= offset; c.y2 -= offset; }
      else if (c.x !== undefined) { c.x += offset; c.y -= offset; }
      state.doc.items.push(c);
      state.sel.add(c.id);
    }
    refreshAll();
  }
  function nudge(dx, dy) {
    if (!state.sel.size) return;
    pushUndo();
    for (const it of selected()) {
      if (it.type === 'line') { it.x1 += dx; it.x2 += dx; it.y1 += dy; it.y2 += dy; }
      else if (it.x !== undefined) { it.x += dx; it.y += dy; }
    }
    draw(); renderProps(true); renderSource();
  }
  function reorder(dir) {
    const items = state.doc.items;
    for (const it of dir > 0 ? selected().reverse() : selected()) {
      const k = items.indexOf(it), j = k + dir;
      if (j < 0 || j >= items.length || !isObj(items[j])) continue;
      pushUndo();
      [items[k], items[j]] = [items[j], items[k]];
    }
    refreshAll();
  }

  // allineamenti (rispetto all'ultimo selezionato, come nell'originale)
  function alignSel(how) {
    const objs = selected();
    if (!objs.length) return;
    pushUndo();
    const { W, H } = LM1.displaySize(state.doc);
    const ref = objs[objs.length - 1];
    const box = it => state.boxes.get(it.id);
    const rb = box(ref);
    for (const it of objs) {
      const b = box(it);
      if (!b) continue;
      let ddx = 0, ddy = 0;
      const toU = px => px / state.zoom;
      switch (how) {
        case 'left': ddx = toU(rb.x - b.x); break;
        case 'right': ddx = toU(rb.x + rb.w - b.x - b.w); break;
        case 'top': ddy = -toU(rb.y - b.y); break;
        case 'bottom': ddy = -toU(rb.y + rb.h - b.y - b.h); break;
        case 'centerH': ddx = toU(PAD + W * 5 * state.zoom - (b.x + b.w / 2)); break;
        case 'centerV': ddy = -toU(PAD + H * 5 * state.zoom - (b.y + b.h / 2)); break;
      }
      ddx = Math.round(ddx); ddy = Math.round(ddy);
      if (it.type === 'line') { it.x1 += ddx; it.x2 += ddx; it.y1 += ddy; it.y2 += ddy; }
      else if (it.x !== undefined) { it.x += ddx; it.y += ddy; }
    }
    refreshAll();
  }

  // ------------------------------------------------------------------ pagine (.LMT)
  function showPage(k) {
    if (k < 0 || k >= state.pages.length) return;
    state.page = k;
    state.sel.clear();
    state.pendingImage = null;
    setTool(null);
    fitZoom();
    refreshAll();
  }
  // Modifica l'elenco delle pagine: il passo, comune a tutte, cresce o cala in proporzione
  function editPages(fn) {
    pushUndo();
    const before = state.pages.length, k = fn(state.pages), n = state.pages.length;
    if (n !== before) for (const d of state.pages) {
      d.pitch8 = Math.round(d.pitch8 * n / before);
      if (d.pitch10) d.pitch10 = Math.round(d.pitch10 * n / before);
      d.copies = n;
      if (d.prints) d.prints = n;
    }
    showPage(k);
  }
  function addPage(copy) {
    if (state.pages.length >= LM1.MAX_PAGES) return;
    const at = state.page + 1, first = state.pages.length === 1, prints = state.doc.copies;
    editPages(p => { p.splice(at, 0, LM1.newPageFrom(p[at - 1], copy)); return at; });
    if (first) toast(`Con più pagine l'etichetta si salva come .LMT (solo stampanti Swing)${prints > 1 ? `: le ${prints} stampe per passata diventano una per pagina` : ''}`);
  }
  function movePage(dir) {
    const k = state.page, j = k + dir;
    if (j < 0 || j >= state.pages.length) return;
    editPages(p => { [p[k], p[j]] = [p[j], p[k]]; return j; });
  }
  function deletePage() {
    if (state.pages.length < 2) return;
    const k = state.page;
    editPages(p => { p.splice(k, 1); return Math.min(k, p.length - 1); });
  }
  function renderPages() {
    const box = $('#pages'), n = state.pages.length;
    box.innerHTML = '';
    const btn = (label, title, onclick, disabled) => el('button', { type: 'button', title, 'aria-label': title, disabled, onclick }, label);
    if (n > 1) append(box, el('span', { class: 'glabel' }, 'Pagina'), seg(state.pages.map((d, k) => [k, String(k + 1), 'Pagina ' + (k + 1)]), state.page, showPage));
    append(box, btn('+ Pagina', 'Aggiunge una pagina vuota (etichetta Multitesto .LMT, massimo 4 pagine)', () => addPage(false), n >= LM1.MAX_PAGES));
    append(box, btn('Duplica pagina', 'Aggiunge una copia di questa pagina', () => addPage(true), n >= LM1.MAX_PAGES));
    if (n > 1) append(box,
      btn('◀', 'Sposta la pagina prima', () => movePage(-1), state.page === 0),
      btn('▶', 'Sposta la pagina dopo', () => movePage(1), state.page === n - 1),
      btn('Elimina pagina', 'Elimina questa pagina', deletePage));
  }

  // ------------------------------------------------------------------ pannelli
  function updateTitle() {
    const name = /\.lmt$/i.test(state.fileName) === state.pages.length > 1 ? state.fileName : labelName();
    document.title = (state.dirty ? '• ' : '') + name + ' — Editor LM1';
    $('#docName').textContent = name + (state.dirty ? ' •' : '');
  }

  function refreshAll() {
    draw();
    renderPages();
    renderPage();
    renderLayers();
    renderProps();
    renderSource();
    renderOperator();
    renderWarnings();
    renderFonts();
    updateTitle();
  }
  function refreshSelection() { draw(); renderLayers(); renderProps(); renderSource(); }

  function field(label, input, hint) {
    // <label> solo per un singolo campo: un <label> che contiene dei pulsanti
    // gira hover e clic al primo pulsante del gruppo
    const single = /^(INPUT|SELECT|TEXTAREA)$/.test(input.tagName);
    return el(single ? 'label' : 'div', { class: 'field' }, el('span', {}, label), input, hint ? el('small', {}, hint) : null);
  }
  function numInput(value, onchange, step = 0.1, min) {
    const i = el('input', { type: 'number', step, value: r1(value) });
    if (min !== undefined) i.min = min;
    i.addEventListener('change', () => { const v = parseFloat(i.value.replace(',', '.')); if (!isNaN(v)) onchange(v); });
    return i;
  }
  function seg(options, value, onchange) {
    return el('div', { class: 'seg' }, options.map(([v, label, title]) =>
      el('button', { type: 'button', class: v === value ? 'on' : '', title: title || label, onclick: () => onchange(v) }, label)));
  }
  function check(label, value, onchange) {
    const i = el('input', { type: 'checkbox' });
    i.checked = value;
    i.addEventListener('change', () => onchange(i.checked));
    return el('label', { class: 'check' }, i, el('span', {}, label));
  }
  function change(fn) { pushUndo(); fn(); draw(); renderLayers(); renderSource(); renderWarnings(); renderOperator(); }

  function renderPage() {
    const d = state.doc, p = $('#page');
    p.innerHTML = '';
    // stampe per passata: il dato che conta è nell'intestazione, la riga ^/ lo ripete (in certi file è a zero)
    const copies = numInput(d.copies, v => change(() => { d.copies = Math.max(1, Math.min(255, Math.round(v))); if (d.prints) d.prints = d.copies; }), 1, 1);
    if (state.pages.length > 1) { copies.disabled = true; copies.value = state.pages.length; copies.title = 'Con più pagine: una stampa per pagina'; }
    const ORI = [[0, '0°'], [1, '90°'], [2, '180°'], [3, '270°']];
    p.append(
      el('div', { class: 'row2' },
        field('Larghezza (mm)', numInput(d.width8 / 8, v => change(() => { d.width8 = Math.round(v * 8); invalidateImages(); fitZoom(); }), 0.5, 5)),
        field('Lunghezza (mm)', numInput(d.length8 / 8, v => change(() => { d.length8 = Math.round(v * 8); invalidateImages(); fitZoom(); }), 0.5, 5))),
      field('Orientamento di stampa', seg(ORI, d.orient, v => change(() => { d.orient = v; for (const img of Object.values(d.images)) { if (img.bits && !img.display) img.display = Render.bitmapToDisplay(img, img.orient ?? d.orient); img.orient = img.orient ?? d.orient; img.dirty = true; } fitZoom(); renderPage(); }))),
      el('div', { class: 'row2' },
        field('Passo (mm)', numInput((d.pitch10 || d.pitch8 * 1.25) / 10, v => change(() => { for (const g of state.pages) { g.pitch10 = Math.round(v * 10); g.pitch8 = Math.round(v * 8); } }), 1, 1)),
        field('N. stampe', copies)),
      el('div', { class: 'meta' },
        `Formato ${d.magic} · testo ${d.utf8 ? 'UTF-8' : 'Windows-1252'} · ${d.datacod ? 'tabella codifiche data inclusa' : 'senza tabella codifiche'}`),
    );
  }

  const TYPE_LABEL = { text: 'Testo', line: 'Linea', image: 'Immagine', barcode: 'Barcode', raw: 'Sequenza' };
  function itemLabel(it) {
    if (it.type === 'text') return it.text.split('\n')[0].replace(LM1.OPER_RE, (...m) => '‹' + LM1.operField(m).desc + '›').replace(/\|#(\d\d)(\d{4})?/g, (m, c) => '‹' + (Render.AUTO_CODES[c]?.label.split(' (')[0] || '#' + c) + '›').slice(0, 40) || '(vuoto)';
    if (it.type === 'line') return it.x1 === it.x2 ? 'Linea verticale' : it.y1 === it.y2 ? 'Linea orizzontale' : 'Riquadro';
    if (it.type === 'image') return it.path.split(/[\\/]/).pop();
    if (it.type === 'barcode') return it.data;
    return it.src[0].slice(0, 30);
  }

  function renderLayers() {
    const ul = $('#layers');
    ul.innerHTML = '';
    const objs = state.doc.items.filter(isObj);
    $('#layerCount').textContent = objs.length;
    for (const it of objs.slice().reverse()) {
      const li = el('li', {
        class: (state.sel.has(it.id) ? 'sel ' : '') + 't-' + it.type,
        onclick: ev => {
          if (ev.shiftKey) state.sel.has(it.id) ? state.sel.delete(it.id) : state.sel.add(it.id);
          else { state.sel.clear(); state.sel.add(it.id); }
          refreshSelection();
        },
      },
      el('span', { class: 'ico' }, { text: 'T', barcode: '|||', line: it.x1 !== it.x2 && it.y1 !== it.y2 ? '▢' : '─', image: '▣', barcode: '|||', raw: '{}' }[it.type]),
      el('span', { class: 'lbl' }, itemLabel(it)),
      el('button', { class: 'eye', title: it.hidden ? 'Mostra' : 'Nascondi (solo a video)', onclick: ev => { ev.stopPropagation(); it.hidden = !it.hidden; refreshAll(); } }, it.hidden ? '◌' : '●'));
      ul.append(li);
    }
  }

  // campi "Resa" di un'immagine: modalità, soglia o grandezza del punto, luminosità, contrasto, compensazione
  function halftoneFields(img) {
    const ht = htOf(img);
    const set = (k, v) => change(() => { img.ht = Object.assign(htOf(img), { [k]: v }); img.dirty = true; });
    const slider = (label, k, min, max, hint = '') => {
      const i = el('input', { type: 'range', min, max, value: ht[k], title: hint + 'Doppio clic: valore iniziale' });
      i.addEventListener('change', () => set(k, +i.value));
      i.addEventListener('dblclick', () => { i.value = Dither.DEFAULTS[k]; set(k, Dither.DEFAULTS[k]); });
      return field(label, i);
    };
    const mode = el('select', { 'data-k': 'ht-mode' }, Object.entries(Dither.MODES).map(([v, l]) => el('option', { value: v, selected: v === ht.mode }, l)));
    mode.addEventListener('change', () => { set('mode', mode.value); renderProps(); });
    return [
      field('Resa', mode),
      ht.mode === 'soglia'
        ? slider('Soglia bianco/nero', 'threshold', 20, 235)
        : field('Punto del retino', seg([[1, '1×1 (fine)'], [2, '2×2 (robusto)']], ht.dot, v => { set('dot', v); renderProps(); })),
      el('div', { class: 'row2' }, slider('Luminosità', 'bright', -100, 100), slider('Contrasto', 'contrast', -100, 100)),
      ht.mode === 'soglia' ? null
        : slider('Compensazione stampa', 'gain', 0, 100, 'Schiarisce i toni scuri, che in stampa si chiudono in nero. A video l\'immagine appare più chiara. '),
    ];
  }

  function renderProps(valuesOnly) {
    const box = $('#props');
    const objs = selected();
    if (valuesOnly && objs.length === 1 && box.dataset.for === objs[0].id) {
      // aggiorna solo i campi posizione durante il trascinamento
      const it = objs[0];
      const set = (k, v) => { const i = box.querySelector(`[data-k="${k}"] input`); if (i && document.activeElement !== i) i.value = r1(v); };
      if (it.type === 'line') { set('x1', mmX(it.x1)); set('y1', mmY(it.y1)); set('x2', mmX(it.x2)); set('y2', mmY(it.y2)); }
      else { set('x', mmX(it.x)); set('y', mmY(it.y)); }
      if (it.type === 'image') { set('w', it.w / 10); set('h', it.h / 10); }
      return;
    }
    box.innerHTML = '';
    box.dataset.for = objs.length === 1 ? objs[0].id : '';
    if (!objs.length) {
      append(box, el('p', { class: 'empty' }, 'Seleziona un oggetto sull\'etichetta, oppure usa la barra in alto per inserire testo, linee, riquadri e immagini.'));
      return;
    }
    if (objs.length > 1) {
      append(box, el('p', { class: 'empty' }, `${objs.length} oggetti selezionati. Allinea rispetto all'ultimo selezionato:`),
        el('div', { class: 'btngrid' },
          ...[['left', '⇤ Sinistra'], ['right', 'Destra ⇥'], ['top', '⤒ Alto'], ['bottom', 'Basso ⤓'], ['centerH', '↔ Centra orizz.'], ['centerV', '↕ Centra vert.']]
            .map(([k, l]) => el('button', { onclick: () => alignSel(k) }, l))));
      return;
    }
    const it = objs[0];
    const posFields = (kx = 'x', ky = 'y') => el('div', { class: 'row2' },
      el('div', { 'data-k': kx }, field('X (mm)', numInput(mmX(it[kx]), v => change(() => { it[kx] = unX(v); })))),
      el('div', { 'data-k': ky }, field('Y (mm)', numInput(mmY(it[ky]), v => change(() => { it[ky] = unY(v); })))));

    append(box, el('h3', {}, TYPE_LABEL[it.type] || it.type));

    if (it.type === 'text') {
      const ta = el('textarea', { rows: Math.min(8, it.text.split('\n').length + 1), spellcheck: 'false' });
      ta.value = it.text;
      let pushed = false;
      ta.addEventListener('input', () => { if (!pushed) { pushUndo(); pushed = true; } it.text = ta.value; draw(); renderLayers(); });
      ta.addEventListener('change', () => { pushed = false; renderSource(); renderOperator(); });
      const autoSel = el('select', {},
        el('option', { value: '' }, '+ Dato automatico…'),
        Object.entries(Render.AUTO_CODES).map(([c, d]) => el('option', { value: c }, d.label)),
        el('option', { value: 'date4' }, 'Data GG/MM/AAAA (composta)'),
        el('option', { value: 'exp4' }, 'Scadenza GG/MM/AAAA (composta)'));
      autoSel.addEventListener('change', () => {
        let ins = '';
        const v = autoSel.value;
        if (v === 'date4') ins = '|#06|#02|#07|#0220|#08';
        else if (v === 'exp4') { const n = prompt('Scadenza tra quanti giorni?', '20'); if (n === null) { autoSel.value = ''; return; } ins = '|#60|#02|#61|#0220|#62|#69' + String(parseInt(n, 10) || 0).padStart(4, '0'); }
        else if (v === '69') { const n = prompt('Scadenza tra quanti giorni?', '20'); if (n === null) { autoSel.value = ''; return; } ins = '|#69' + String(parseInt(n, 10) || 0).padStart(4, '0'); }
        else if (v) ins = '|#' + v;
        autoSel.value = '';
        if (!ins) return;
        insertIntoTextarea(ta, ins);
      });
      const operSel = el('select', {},
        el('option', { value: '' }, '+ Dato operatore…'),
        [...operFieldMap().values()].map(f => el('option', { value: f.key }, f.desc || f.key)),
        el('option', { value: '\n' }, 'Nuovo campo…'));
      operSel.addEventListener('change', () => {
        const key = operSel.value;
        operSel.value = '';
        let f = operFieldMap().get(key);
        if (key === '\n') {
          const desc = cleanDesc(prompt('Descrizione del dato operatore (es. LOTTO):', 'LOTTO')); if (!desc) return;
          const len = prompt('Lunghezza massima (caratteri):', '10'); if (len === null) return;
          f = newOperField(desc, len);
          if (!f) return;
          state.operOpen = f.key;
        }
        if (f) insertIntoTextarea(ta, LM1.operString(Object.assign({}, f, { end: '\\' })));
      });
      const st = Render.styleOf(it);
      const win = it.flags[1] === '5';
      const setStyle = (k, v) => change(() => { const n = Object.assign({}, st, { [k]: v }); if (!win) n.underline = false; it.font = 1 + (n.bold ? 1 : 0) + (n.italic ? 2 : 0) + (n.underline ? 4 : 0); renderProps(); });
      const setFlag = (k, val) => change(() => { const f = it.flags.split(''); f[k] = String(val); it.flags = f.join(''); renderProps(); });
      const user = it.flags[1] === '4';
      const fontKind = seg([['eidos', 'Arial Eidos'], ['user', 'Utente stampante'], ['win', 'Di sistema']], win ? 'win' : user ? 'user' : 'eidos', v => change(() => {
        const f = it.flags.split('');
        delete it.wbmp;
        if (v === 'win') { f[1] = '5'; it.winFont = (user ? null : it.winFont) || 'Arial'; }
        else if (v === 'user') { f[1] = '4'; it.winFont = userFontNames()[0] || 'DejaVu Sans-Book'; it.font = 1; }
        else { f[1] = '0'; delete it.winFont; it.font = 1 + ((it.font - 1) & 3); }
        it.flags = f.join('');
        renderProps();
      }));
      // font utente: elenco dai font caricati nell'editor + quelli dichiarati nel file
      const userSel = el('select', {}, userFontNames(it.winFont).map(n => el('option', { value: n, selected: n === it.winFont }, n + (UserFonts.has(n) ? '' : '  (non caricato)'))));
      userSel.addEventListener('change', () => change(() => { it.winFont = userSel.value; renderProps(); }));
      const uf = user && UserFonts.fonts.get(it.winFont);
      const userFile = uf ? uf.file : ((state.doc.userFonts || []).find(f => f.name === it.winFont) || {}).file;
      const fontName = el('input', { type: 'text', list: 'fontList', value: it.winFont || '', spellcheck: 'false' });
      fontName.addEventListener('change', () => change(() => { it.winFont = fontName.value.trim() || 'Arial'; renderProps(); }));
      const installed = fontAvailable(it.winFont);
      const comp = el('select', {}, [0, 1, 2, 3, 4, 5, 6, 7].map(n => el('option', { value: n, selected: +it.flags[4] === n }, n ? `−${n * 10}%` : 'nessuna')));
      comp.addEventListener('change', () => setFlag(4, comp.value));
      append(box,
        field('Testo', ta, 'Invio = nuova riga. I campi |#.. sono dati automatici (blu), |*.. dati operatore (rossi).'),
        el('div', { class: 'row2' }, autoSel, operSel),
        posFields(),
        field('Font', fontKind),
        win ? field('Nome del font', fontName, installed ? 'La stampante riceve il testo già disegnato come immagine (come fa Easycode32).' : '⚠ Font non installato su questo PC: verrebbe usato Arial.') : null,
        win ? el('div', { class: 'row2' }, el('button', { type: 'button', onclick: listLocalFonts }, 'Font installati…'),
          el('button', { type: 'button', title: 'Usa un file .ttf anche se il font non è installato sul PC', onclick: () => pickTtf(e => change(() => { it.winFont = e.family; it.font = 1 + (/bold|black|heavy/i.test(e.style) ? 1 : 0) + (/italic|oblique/i.test(e.style) ? 2 : 0); })) }, 'Carica .ttf…')) : null,
        win ? el('button', { type: 'button', class: 'touser', title: 'Passa a font utente della stampante con lo stesso font: la stampante disegna il testo e i dati automatici restano dinamici', onclick: () => systemToUser(it) }, '→ Rendi font utente della stampante') : null,
        user ? field('Font utente', userSel, UserFonts.has(it.winFont)
          ? `La stampante disegna il testo con ${userFile || 'il file TTF'}: va caricato sulla stampante (Easycode → User Fonts management → Transfer, oppure copia su chiavetta). I dati automatici restano dinamici.`
          : '⚠ Font non caricato nell\'editor: anteprima approssimata. Carica lo stesso file .ttf.') : null,
        user ? el('div', { class: 'row2' }, el('button', { type: 'button', onclick: () => pickTtf(e => change(() => { it.winFont = e.name; })) }, 'Carica font .ttf…'),
          el('button', { type: 'button', disabled: !UserFonts.has(it.winFont), title: 'Scarica il file del font con il nome usato dall\'etichetta', onclick: () => copyFonts(it.winFont) }, 'Scarica font')) : null,
        el('div', { class: 'row2' },
          field('Altezza caratteri (mm)', numInput(it.size / 100, v => change(() => { it.size = Math.max(50, Math.min(9990, Math.round(v * 10) * 10)); }), 0.1, 0.5)),
          field('Compressione', comp)),
        el('div', { class: 'checks' },
          // font utente: lo stile dipende dal file TTF (come in Easycode), niente grassetto/corsivo/narrow
          user ? null : check('Grassetto', st.bold, v => setStyle('bold', v)),
          user ? null : check('Corsivo', st.italic, v => setStyle('italic', v)),
          user ? null : win ? check('Sottolineato', st.underline, v => setStyle('underline', v)) : check('Narrow (−30%)', it.flags[1] === '1', v => setFlag(1, v ? 1 : 0)),
          check('Negativo (reverse)', it.rev === '1', v => change(() => { it.rev = v ? '1' : '0'; }))),
        field('Allineamento', seg([[1, '⇤ Sinistra'], [2, '↔ Centro'], [3, 'Destra ⇥']], it.align || 1, v => change(() => { it.align = v; renderProps(); }))),
        field('Rotazione', seg([[1, '0°'], [2, '90°'], [3, '180°'], [4, '270°']], it.rot || 1, v => change(() => { it.rot = v; renderProps(); }))),
      );
    } else if (it.type === 'line') {
      const kind = it.x1 === it.x2 ? 'v' : it.y1 === it.y2 ? 'h' : 'box';
      if (kind === 'box') {
        append(box, 
          el('div', { class: 'row2' }, el('div', { 'data-k': 'x1' }, field('Sinistra (mm)', numInput(mmX(it.x1), v => change(() => { it.x1 = unX(v); })))),
            el('div', { 'data-k': 'x2' }, field('Destra (mm)', numInput(mmX(it.x2), v => change(() => { it.x2 = unX(v); }))))),
          el('div', { class: 'row2' }, el('div', { 'data-k': 'y2' }, field('Alto (mm)', numInput(mmY(it.y2), v => change(() => { it.y2 = unY(v); })))),
            el('div', { 'data-k': 'y1' }, field('Basso (mm)', numInput(mmY(it.y1), v => change(() => { it.y1 = unY(v); }))))));
      } else {
        append(box, posFields('x1', 'y1'),
          field('Lunghezza (mm)', numInput(kind === 'h' ? Math.abs(it.x2 - it.x1) / 10 : Math.abs(it.y2 - it.y1) / 10, v => change(() => {
            if (kind === 'h') it.x2 = it.x1 + Math.round(v * 10); else it.y2 = it.y1 + Math.round(v * 10);
          }), 0.5, 0.1)));
      }
      append(box, field('Spessore (mm)', numInput(it.th / 10, v => change(() => { it.th = Math.max(1, Math.min(99, Math.round(v * 10))); }), 0.1, 0.1)));
    } else if (it.type === 'image') {
      const img = state.doc.images[LM1.imageKey(it.path)];
      const rep = el('input', { type: 'file', accept: 'image/*', style: 'display:none' });
      rep.addEventListener('change', () => rep.files[0] && loadImageFile(rep.files[0], it));
      append(box, 
        field('File', el('div', { class: 'fontname', title: it.path }, it.path.split(/[\\/]/).pop()), img ? `Bitmap ${img.bw || '—'}×${img.bh || '—'} punti inclusa nel file` : 'Bitmap non presente nel file: la stampante userà quella in memoria'),
        posFields(),
        el('div', { class: 'row2' },
          el('div', { 'data-k': 'w' }, field('Larghezza (mm)', numInput(it.w / 10, v => change(() => { const ar = it.w / it.h; it.w = Math.round(v * 10); if (keep.checked) it.h = Math.round(it.w / ar); if (img) img.dirty = true; renderProps(); }), 0.5, 1))),
          el('div', { 'data-k': 'h' }, field('Altezza (mm)', numInput(it.h / 10, v => change(() => { const ar = it.w / it.h; it.h = Math.round(v * 10); if (keep.checked) it.w = Math.round(it.h * ar); if (img) img.dirty = true; renderProps(); }), 0.5, 1)))),
      );
      const keep = el('input', { type: 'checkbox', checked: true });
      append(box, el('label', { class: 'check' }, keep, el('span', {}, 'Mantieni proporzioni')),
        check('Negativo (reverse)', it.reverse === '1', v => change(() => { it.reverse = v ? '1' : '0'; })),
        ...(img && img.srcCanvas ? halftoneFields(img) : [img ? el('p', { class: 'empty' }, 'Per cambiare sfumature o dimensioni con la resa migliore, ricarica l\'originale con «Sostituisci immagine…»: nel file .LM1 restano solo i punti in bianco e nero.') : null]),
        el('button', { type: 'button', onclick: () => rep.click() }, 'Sostituisci immagine…'), rep);
    } else if (it.type === 'barcode') {
      const T = Barcode.TYPES[it.bctype];
      const setFlag = (k, v) => change(() => { const f = it.bflags.split(''); f[k] = String(v); it.bflags = f.join(''); renderProps(); });
      const typeSel = el('select', {},
        Object.entries(Barcode.TYPES).map(([c, t]) => el('option', { value: c, selected: c === it.bctype }, `${t.name} (${c})`)),
        T ? null : el('option', { value: it.bctype, selected: true }, `Tipo ${it.bctype} (non gestito)`));
      typeSel.addEventListener('change', () => change(() => {
        const nt = Barcode.TYPES[typeSel.value];
        it.bctype = typeSel.value;
        if (nt && nt.digits && it.data.replace(/\D/g, '').length !== nt.digits && !/\|/.test(it.data)) it.data = nt.sample;
        renderProps();
      }));
      const data = el('input', { type: 'text', value: it.data, spellcheck: 'false' });
      data.addEventListener('change', () => change(() => { it.data = data.value; renderProps(); }));
      const enc = T && Barcode.encode(it.bctype, it.data.replace(/\|#\d\d(\d{4})?/g, ''), it.bflags);
      let hint = T && T.digits ? `${T.digits} cifre, la cifra di controllo la aggiunge la stampante` : '';
      if (T && T.gs1) hint = 'Application Identifier tra parentesi, es. (01)08001234567895(10)LOTTO';
      if (enc && enc.full) hint += ` → ${enc.full}`;
      if (T && T.digits && it.data.replace(/\D/g, '').length !== T.digits && !/\|/.test(it.data)) hint = `⚠ servono ${T.digits} cifre (ora ${it.data.replace(/\D/g, '').length})`;
      append(box, 
        field('Tipo', typeSel),
        field('Dati', data, hint),
        posFields(),
        el('div', { class: 'row2' },
          field('Altezza barre (mm)', numInput(it.bh / 10, v => change(() => { it.bh = Math.max(10, Math.min(999, Math.round(v * 10))); }), 0.5, 1)),
          field('Ingrandimento', numInput(+it.bflags[1] || 1, v => setFlag(1, Math.max(1, Math.min(9, Math.round(v)))), 1, 1), `modulo ${((+it.bflags[1] || 1) / 8).toFixed(3)} mm`)),
        field('Testo leggibile', seg([['0', 'No'], ['1', 'Normale'], ['4', 'Basso'], ['2', 'Stretto']], it.bflags[5], v => setFlag(5, v))),
        T && (T.kind === 'c39' || (T.kind === 'itf' && !T.digits)) ? check('Cifra di controllo aggiuntiva', it.bflags[4] === '1', v => setFlag(4, v ? 1 : 0)) : null,
        check('Verifica dopo la stampa', it.v !== undefined, v => change(() => { if (v) it.v = '0'; else delete it.v; })),
        field('Rotazione', seg([[1, '0°'], [2, '90°'], [3, '180°'], [4, '270°']], it.rot || 1, v => change(() => { it.rot = v; renderProps(); }))),
        el('p', { class: 'note' }, 'La posizione è l\'angolo in basso a sinistra delle barre. Codici verificati con Easycode32 originale.'));
    } else if (it.type === 'raw') {
      append(box, el('p', { class: 'note' }, 'Sequenza non interpretata dall\'editor (' + it.reason + '): viene salvata così com\'è.'));
    }
    // sequenza CSE dell'oggetto, modificabile
    const src = el('textarea', { class: 'mono', rows: 3, spellcheck: 'false' });
    src.value = LM1.serializeObject(it).replace(/\r\n/g, '\n');
    src.addEventListener('change', () => {
      const lines = src.value.split('\n');
      const parsed = LM1.parseObject(lines[0], lines.slice(1));
      if (parsed.type === 'raw' && !confirm('Sequenza non riconosciuta (' + parsed.reason + '). Salvarla comunque come testo grezzo?')) return;
      pushUndo();
      const k = state.doc.items.indexOf(it);
      parsed.id = it.id;
      state.doc.items[k] = parsed;
      refreshAll();
    });
    append(box, el('details', { class: 'cse' }, el('summary', {}, 'Sequenza CSE (avanzato)'), src),
      el('div', { class: 'row3' },
        el('button', { onclick: () => { copySel(); paste(); }, title: 'Duplica (Ctrl+D)' }, 'Duplica'),
        el('button', { onclick: () => reorder(1), title: 'Porta avanti' }, 'Avanti'),
        el('button', { onclick: () => reorder(-1), title: 'Porta indietro' }, 'Indietro')),
      el('button', { class: 'danger', onclick: deleteSel }, 'Elimina oggetto'));
  }

  // Scrive più file: in una cartella scelta (Chrome/Edge, es. la chiavetta) oppure come download
  async function writeFiles(files) {
    if (window.showDirectoryPicker) {
      try {
        const dir = await showDirectoryPicker({ mode: 'readwrite' });
        for (const f of files) {
          const h = await dir.getFileHandle(f.name, { create: true });
          const w = await h.createWritable();
          await w.write(f.data); await w.close();
        }
        toast(`Copiati in "${dir.name}": ${files.map(f => f.name).join(', ')}`);
        return true;
      } catch (e) { if (e.name === 'AbortError') return false; console.warn(e); }
    }
    for (const f of files) { download(new Blob([f.data]), f.name); await new Promise(r => setTimeout(r, 400)); }
    toast('Scaricati: ' + files.map(f => f.name).join(', ') + ' — copiali nella chiavetta');
    return true;
  }

  function usedUserFonts() {
    const names = [...new Set(allItems().filter(LM1.isUserFontText).map(it => it.winFont))];
    const ok = [], missing = [];
    for (const n of names) {
      const f = UserFonts.fonts.get(n);
      if (f && f.data) ok.push(f); else missing.push(n);
    }
    return { ok, missing };
  }

  async function copyFonts(only) {
    const { ok, missing } = usedUserFonts();
    const list = only ? ok.filter(f => f.name === only) : ok;
    if (!list.length) return toast(missing.length ? 'Font non caricati nell\'editor: ' + missing.join(', ') : 'Nessun font utente in questa etichetta', 'err');
    await writeFiles(list.map(f => ({ name: f.file, data: new Uint8Array(f.data) })));
  }

  async function copyToUsb() {
    if (!state.doc) return;
    await prepareImagesForSave();
    const bytes = await LM1.serializePages(state.pages);
    const label = labelName();
    const { ok, missing } = usedUserFonts();
    if (missing.length && !confirm('Questi font utente non sono caricati nell\'editor e non verranno copiati:\n' + missing.join('\n') + '\n\nContinuare con la sola etichetta?')) return;
    const files = [{ name: label, data: bytes }, ...ok.map(f => ({ name: f.file, data: new Uint8Array(f.data) }))];
    if (await writeFiles(files) && ok.length) {
      setTimeout(() => toast('Ricorda: i font vanno caricati nella memoria della stampante dal suo menu (una volta sola).'), 3200);
    }
    if (label.replace(/\.LM.$/, '').length > 8) setTimeout(() => toast('Nota: le stampanti Eidos con floppy gestiscono nomi di max 8 caratteri.'), 6400);
  }

  // apre la scelta di un file .ttf/.otf e lo carica nell'editor
  function pickTtf(onLoaded) {
    const inp = el('input', { type: 'file', accept: '.ttf,.otf,.ttc', multiple: true, style: 'display:none' });
    inp.addEventListener('change', async () => {
      for (const f of inp.files) {
        try {
          const e = await UserFonts.addFile(f);
          toast(e.renamed ? `Font "${e.name}" caricato come ${e.file} (nome accorciato a 8 caratteri per la stampante; originale ${e.original})` : `Font "${e.name}" caricato (${e.file})`);
          if (onLoaded) onLoaded(e);
        } catch (err) { toast(`${f.name}: file font non valido (${err.message})`, 'err'); }
      }
      Render.clearMetrics();
      setTimeout(() => { refreshAll(); }, 150); // la seconda registrazione (per famiglia) è asincrona
      inp.remove();
    });
    document.body.append(inp);
    inp.click();
  }

  // Testo con font di sistema -> font utente della stampante con lo stesso font
  async function systemToUser(it) {
    const fam = it.winFont || 'Arial';
    const st = Render.styleOf(it);
    const styleOk = sty => /bold|black|heavy/i.test(sty) === st.bold && /italic|oblique/i.test(sty) === st.italic;
    const apply = e => {
      change(() => {
        const f = it.flags.split(''); f[1] = '4'; it.flags = f.join('');
        it.winFont = e.name; it.font = 1; delete it.wbmp;
      });
      Render.clearMetrics(); refreshAll();
      toast(`Ora usa il font utente "${e.name}" (${e.file}): la stampante lo disegna da sola, le date restano dinamiche.` + (st.underline ? ' Il sottolineato non è disponibile con i font utente.' : ''));
    };
    // 1) già caricato nell'editor
    const loaded = [...UserFonts.fonts.values()].filter(f => f.family.toLowerCase() === fam.toLowerCase());
    const hit = loaded.find(f => styleOk(f.style)) || (!st.bold && !st.italic && loaded[0]);
    if (hit) return apply(hit);
    // 2) font installato sul PC (Chrome/Edge: Local Font Access)
    if (window.queryLocalFonts) {
      try {
        const all = await queryLocalFonts();
        const cands = all.filter(f => f.family.toLowerCase() === fam.toLowerCase());
        const fd = cands.find(f => styleOk(f.style)) || cands.find(f => /^(regular|book|normal|roman)$/i.test(f.style)) || cands[0];
        if (fd) {
          const blob = await fd.blob();
          const e = await UserFonts.addFile(new File([blob], (fd.postscriptName || fam).replace(/[^A-Za-z0-9_-]/g, '') + '.ttf'));
          if (e.renamed) toast(`File del font salvato come ${e.file} (nome di max 8 caratteri per la stampante)`);
          return apply(e);
        }
      } catch (err) { console.warn(err); }
    }
    // 3) scelta manuale del file
    toast(`Seleziona il file .ttf di "${fam}"${st.bold ? ' grassetto' : ''}${st.italic ? ' corsivo' : ''}`);
    pickTtf(e => apply(e));
  }

  function renderFonts() {
    state.doc.userFontFiles = Object.fromEntries([...UserFonts.fonts.values()].map(f => [f.name, f.file]));
    const box = $('#fonts');
    if (!box) return;
    box.innerHTML = '';
    const list = [...UserFonts.fonts.values()].sort((a, b) => a.name.localeCompare(b.name));
    $('#fontCount').textContent = list.length;
    if (!list.length) append(box, el('p', { class: 'empty' }, 'Nessun font caricato. Aggiungi un file .ttf per usarlo come font utente della stampante o come font di sistema.'));
    const used = new Set(allItems().filter(LM1.isUserFontText).map(it => it.winFont));
    let tot = 0;
    const ul = el('ul', { class: 'fontlist' });
    for (const f of list) {
      const kb = f.data ? f.data.byteLength / 1024 : 0;
      if (used.has(f.name)) tot += kb;
      ul.append(el('li', { class: used.has(f.name) ? 'used' : '' },
        el('div', { class: 'fname', style: `font-family:"${f.name}", ${Render.FONT_STACK}` }, f.name),
        el('div', { class: 'fmeta' }, `${f.file} · ${Math.round(kb)} KB` + (used.has(f.name) ? ' · in uso' : '')),
        el('div', { class: 'factions' },
          el('button', { type: 'button', onclick: () => writeFiles([{ name: f.file, data: new Uint8Array(f.data) }]) }, 'Scarica'),
          el('button', { type: 'button', onclick: async () => {
            if (used.has(f.name) && !confirm(`"${f.name}" è usato in questa etichetta. Rimuoverlo dall'editor? (l'etichetta continuerà a richiederlo)`)) return;
            await UserFonts.remove(f.name); Render.clearMetrics(); refreshAll();
          } }, 'Rimuovi'))));
    }
    append(box, ul,
      used.size ? el('p', { class: 'meta' + (tot > 470 ? ' over' : '') }, `Font utente in uso: ${Math.round(tot)} KB su circa 470 KB di memoria della stampante.`) : null,
      el('button', { type: 'button', class: 'addfont', onclick: () => pickTtf() }, '+ Aggiungi .ttf…'));
  }

  function userFontNames(current) {
    const names = [...UserFonts.fonts.keys(), ...(state.doc.userFonts || []).map(f => f.name)];
    if (current) names.push(current);
    return [...new Set(names)].sort((a, b) => a.localeCompare(b));
  }

  const COMMON_FONTS = ['Arial', 'Arial Narrow', 'Arial Black', 'Calibri', 'Cambria', 'Candara', 'Century Gothic', 'Comic Sans MS', 'Consolas', 'Courier New', 'DejaVu Sans', 'DejaVu Serif', 'Franklin Gothic Medium', 'Garamond', 'Georgia', 'Helvetica', 'Impact', 'Liberation Sans', 'Liberation Serif', 'Lucida Console', 'Noto Sans', 'Palatino Linotype', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Ubuntu', 'Verdana'];
  function fontAvailable(name) {
    if (!name) return true;
    if ([...UserFonts.fonts.values()].some(f => f.family === name && f.face2)) return true;
    try {
      // document.fonts.check() risponde sì anche per font assenti: confronto le larghezze con i fallback
      const g = document.createElement('canvas').getContext('2d');
      const w = f => { g.font = `40px ${f}`; return g.measureText('WMiq0lI1@').width; };
      return w(`"${name}", monospace`) !== w('monospace') || w(`"${name}", serif`) !== w('serif');
    } catch (e) { return true; }
  }
  function fillFontList(names) {
    const dl = $('#fontList');
    dl.innerHTML = '';
    for (const n of [...new Set(names)].sort((a, b) => a.localeCompare(b))) dl.append(el('option', { value: n }));
  }
  async function listLocalFonts() {
    if (!window.queryLocalFonts) {
      fillFontList(COMMON_FONTS.filter(fontAvailable));
      toast('Il browser non permette di elencare i font: mostro quelli comuni presenti. Puoi scrivere qualsiasi nome.');
      return;
    }
    try {
      const fonts = await queryLocalFonts();
      fillFontList(fonts.map(f => f.family));
      toast(`${new Set(fonts.map(f => f.family)).size} font installati nell'elenco`);
      const i = $('#props input[list=fontList]'); if (i) i.focus();
    } catch (e) { toast('Accesso ai font non consentito', 'err'); }
  }

  function insertIntoTextarea(ta, ins) {
    const a = ta.selectionStart ?? ta.value.length, b = ta.selectionEnd ?? a;
    ta.value = ta.value.slice(0, a) + ins + ta.value.slice(b);
    ta.dispatchEvent(new Event('input'));
    ta.dispatchEvent(new Event('change'));
    ta.focus();
    ta.selectionStart = ta.selectionEnd = a + ins.length;
  }

  function renderSource() {
    const pre = $('#source');
    if (!pre || !state.doc || !$('#sourcePanel').open) return;
    pre.innerHTML = '';
    for (const it of state.doc.items) {
      const txt = it.type === 'meta' ? it.src.join('\n') : LM1.serializeObject(it).replace(/\r\n/g, '\n');
      const line = el('div', { class: 'srcline' + (state.sel.has(it.id) ? ' sel' : '') + (it.type === 'meta' ? ' meta' : ''),
        onclick: () => { if (isObj(it)) { state.sel.clear(); state.sel.add(it.id); refreshSelection(); } } }, txt);
      pre.append(line);
    }
    const s = pre.querySelector('.sel');
    if (s) s.scrollIntoView({ block: 'nearest' });
  }

  // ---- dati operatore ----
  const operText = it => (it.type === 'text' ? it.text : it.type === 'barcode' ? it.data : '');
  // campi dell'etichetta, uno per identificatore (o per descrizione, se senza indice)
  function operFieldMap() {
    const map = new Map();
    for (const it of allItems()) for (const f of LM1.operFields(operText(it))) if (!map.has(f.key)) map.set(f.key, f);
    return new Map([...map].sort(([a], [b]) => (a < b ? -1 : 1)));
  }
  const cleanDesc = s => (s || '').replace(/[\\|\r\n]/g, '').trim();
  const cleanLen = v => Math.max(1, Math.min(99, parseInt(v, 10) || 10));

  // Nuovo campo, nella forma (con o senza indice) già usata dall'etichetta
  function newOperField(desc, len) {
    const all = [...operFieldMap().values()];
    const f = { index: null, len: cleanLen(len), opt: '0', desc, end: '\\', key: desc };
    if (all.length && all.every(x => x.index === null)) {
      const same = all.find(x => x.key === desc);
      return same || f;
    }
    const used = new Set(all.map(x => x.index));
    let n = 0;
    while (used.has(String(n).padStart(2, '0'))) n++;
    if (n > 99) { toast('Identificatori dei dati operatore esauriti (00–99)', 'err'); return null; }
    f.index = String(n).padStart(2, '0');
    f.key = '#' + f.index;
    return f;
  }

  // Modifica un campo in tutti i testi e barcode in cui compare
  function editOper(key, patch) {
    change(() => {
      for (const it of allItems()) {
        const prop = it.type === 'text' ? 'text' : it.type === 'barcode' ? 'data' : null;
        if (prop) it[prop] = LM1.mapOper(it[prop], f => (f.key === key ? Object.assign(f, patch) : null));
      }
      if (patch.desc !== undefined && !key.startsWith('#')) { // senza indice la chiave è la descrizione
        if (key in state.operator) { state.operator[patch.desc] = state.operator[key]; delete state.operator[key]; }
        if (state.operOpen === key) state.operOpen = patch.desc;
      }
    });
    renderProps();
  }

  // Problemi del valore di prova rispetto alle opzioni del campo
  function operProblem(f, v) {
    const bits = /[0-9AB]/.test(f.opt) ? parseInt(f.opt, 16) : 0;
    if (!v) return bits & 8 ? 'Dato obbligatorio' : '';
    if (bits & 1 && /\D/.test(v)) return 'Solo numeri';
    if (bits & 2 && v.length !== f.len) return `Servono ${f.len} caratteri (ora ${v.length})`;
    return '';
  }

  function renderOperator() {
    const box = $('#operator');
    box.innerHTML = '';
    const fields = operFieldMap();
    if (!fields.size) { append(box, el('p', { class: 'empty' }, 'Nessun dato operatore in questa etichetta.')); return; }
    for (const f of fields.values()) {
      const i = el('input', { type: 'text', maxlength: f.len, value: state.operator[f.key] || '', placeholder: `${f.len} caratteri` });
      const hint = el('small', {}, operProblem(f, i.value));
      i.addEventListener('input', () => { state.operator[f.key] = i.value; hint.textContent = operProblem(f, i.value); draw(); });
      const desc = el('input', { type: 'text', value: f.desc, spellcheck: 'false' });
      desc.addEventListener('change', () => {
        const d = cleanDesc(desc.value);
        if (!d) { desc.value = f.desc; return; }
        if (f.index === null && d !== f.desc && fields.has(d)) { desc.value = f.desc; toast('Esiste già un dato operatore con questo nome', 'err'); return; }
        editOper(f.key, { desc: d });
      });
      const special = { C: 'Dato letto da penna ottica', F: 'Dato inviato da calcolatore' }[f.opt];
      const bits = parseInt(f.opt, 16);
      const opt = (label, bit) => check(label, !!(bits & bit), v => editOper(f.key, { opt: (v ? bits | bit : bits & ~bit).toString(16).toUpperCase() }));
      const det = el('details', { class: 'cse', open: state.operOpen === f.key },
        el('summary', {}, 'Impostazioni del campo' + (f.index !== null ? ` · identificatore ${f.index}` : '')),
        el('div', { class: 'row2' }, field('Descrizione', desc), field('Lunghezza', numInput(f.len, v => editOper(f.key, { len: cleanLen(v) }), 1, 1))),
        special ? el('p', { class: 'empty' }, special) : [opt('Solo numeri', 1), opt('Lunghezza obbligatoria', 2), opt('Dato obbligatorio', 8)]);
      det.addEventListener('toggle', () => { if (det.open) state.operOpen = f.key; else if (state.operOpen === f.key) state.operOpen = null; });
      append(box, el('div', { class: 'oper' }, field(f.desc || f.key, i), hint, det));
    }
  }

  function renderWarnings() {
    const box = $('#warnings');
    box.innerHTML = '';
    const w = [];
    const d = state.doc;
    if (d.checksumOk === false) w.push('Il checksum del file originale non era valido: verrà ricalcolato al salvataggio.');
    const { W, H } = LM1.displaySize(d);
    const out = [];
    const cvW = W * 10 * state.zoom + PAD, cvH = H * 10 * state.zoom + PAD;
    for (const it of d.items) {
      const b = state.boxes.get(it.id);
      if (b && (b.x < PAD - 2 || b.y < PAD - 2 || b.x + b.w > cvW + 2 || b.y + b.h > cvH + 2)) out.push(itemLabel(it));
    }
    if (out.length) w.push('Fuori dall\'area di stampa: ' + out.slice(0, 4).join(', ') + (out.length > 4 ? '…' : ''));
    const raw = d.items.filter(i => i.type === 'raw');
    if (raw.length) w.push(raw.length + ' sequenze non interpretate (conservate invariate).');
    if (state.pages.length > 1) {
      const len = state.pages.reduce((n, g) => n + g.length8, 0) / 8;
      if (len > d.pitch8 / 8) w.push(`Le pagine sono lunghe ${r1(len)} mm in tutto, più del passo (${r1(d.pitch8 / 8)} mm): aumentalo.`);
    }
    for (const it of d.items) if (it.type === 'image' && !d.images[LM1.imageKey(it.path)]) w.push('Immagine senza bitmap incorporata: ' + it.path.split(/[\\/]/).pop());
    for (const it of d.items) if (it.type === 'text') for (const l of it.text.split('\n')) for (const sg of Render.tokenize(l)) if (sg.kind === 'auto' && !Render.AUTO_CODES[sg.code]) w.push(`Dato automatico #${sg.code} non ancora decodificato: anteprima approssimata.`);
    const opers = allItems().flatMap(it => LM1.operFields(operText(it)));
    const byKey = new Map();
    for (const f of opers) {
      const sig = [f.len, f.opt, f.desc].join(), first = byKey.get(f.key);
      if (!first) byKey.set(f.key, sig);
      else if (first !== sig) w.push(`Il dato operatore "${f.desc}"${f.index !== null ? ` (identificatore ${f.index})` : ''} compare più volte con impostazioni diverse.`);
    }
    if (opers.some(f => f.index !== null) && opers.some(f => f.index === null)) w.push('Dati operatore con e senza identificatore nella stessa etichetta: Easycode32 ne usa un tipo alla volta.');
    for (const it of d.items) if (LM1.isWinText(it)) {
      if (/\|[#*]/.test(it.text)) w.push(`"${itemLabel(it)}": con un font di sistema i dati automatici/operatore vengono stampati con il valore del momento del salvataggio.`);
      if (!fontAvailable(it.winFont)) w.push(`Font "${it.winFont}" non installato su questo PC: anteprima e stampa userebbero Arial.`);
    }
    const userUsed = [...new Set(allItems().filter(LM1.isUserFontText).map(it => it.winFont))];
    for (const n of userUsed) {
      if (!UserFonts.has(n)) w.push(`Font utente "${n}" non caricato nell'editor: anteprima approssimata.`);
    }
    // limiti indicati dall'help di Easycode32: nome file max 8 caratteri, memoria font stampante 470 KB
    let totKB = 0;
    for (const n of userUsed) {
      const f = UserFonts.fonts.get(n);
      const file = f ? f.file : ((d.userFonts || []).find(x => x.name === n) || {}).file || '';
      const base = file.replace(/\.[^.]*$/, '');
      if (base.length > 8) w.push(`Il file "${file}" ha un nome di ${base.length} caratteri: la stampante ne gestisce al massimo 8. Rinominalo (es. ${base.slice(0, 8).toUpperCase()}.TTF) prima di caricarlo nell'editor e sulla stampante.`);
      if (f && f.data) totKB += f.data.byteLength / 1024;
    }
    if (totKB > 470) w.push(`I font utente occupano ${Math.round(totKB)} KB: la memoria font della stampante è di circa 470 KB. Usa font più leggeri.`);
    if (userUsed.length) w.push('Promemoria: i font utente (' + userUsed.join(', ') + ') devono essere caricati nella memoria della stampante.');
    $('#warnCount').textContent = w.length || '';
    $('#warnCount').hidden = !w.length;
    if (!w.length) append(box, el('p', { class: 'empty ok' }, 'Nessun problema rilevato.'));
    for (const m of [...new Set(w)]) append(box, el('div', { class: 'warn' }, m));
  }

  // ------------------------------------------------------------------ avvio
  function bind() {
    const cv = $('#canvas');
    cv.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    cv.addEventListener('dblclick', onDblClick);
    $('#workspace').addEventListener('wheel', ev => {
      if (!ev.ctrlKey && !ev.metaKey) return;
      ev.preventDefault();
      setZoom(state.zoom * (ev.deltaY < 0 ? 1.1 : 1 / 1.1));
    }, { passive: false });

    const actions = {
      new: newDoc, open: openFile, save: () => saveFile(false), saveas: () => saveFile(true),
      png: exportPng, print: printLabel, usb: copyToUsb, undo, redo,
      zoomin: () => setZoom(state.zoom * 1.25), zoomout: () => setZoom(state.zoom / 1.25), fit: () => { fitZoom(); draw(); },
      grid: () => { state.grid = state.grid ? 0 : 1; $('[data-act=grid]').classList.toggle('active', !!state.grid); draw(); },
      colors: () => { state.colors = !state.colors; $('[data-act=colors]').classList.toggle('active', state.colors); draw(); },
      snap: () => { state.snap = !state.snap; $('[data-act=snap]').classList.toggle('active', state.snap); },
    };
    document.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => actions[b.dataset.act]()));
    document.querySelectorAll('[data-tool]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));

    $('#fileInput').addEventListener('change', async ev => {
      const f = ev.target.files[0];
      if (f) await openBuffer(await f.arrayBuffer(), f.name);
      ev.target.value = '';
    });
    $('#imageInput').addEventListener('change', ev => {
      const f = ev.target.files[0];
      if (f) loadImageFile(f); else setTool(null);
      ev.target.value = '';
      document.querySelectorAll('[data-tool]').forEach(b => b.classList.remove('active'));
    });

    const dateIn = $('#previewDate');
    dateIn.valueAsDate = new Date(Date.UTC(state.date.getFullYear(), state.date.getMonth(), state.date.getDate()));
    dateIn.addEventListener('change', () => { if (dateIn.valueAsDate) { const d = dateIn.valueAsDate; state.date = new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); draw(); } });
    $('#sourcePanel').addEventListener('toggle', renderSource);

    // drag & drop
    const ws = document.body;
    ws.addEventListener('dragover', ev => { ev.preventDefault(); document.body.classList.add('dropping'); });
    ws.addEventListener('dragleave', ev => { if (!ev.relatedTarget) document.body.classList.remove('dropping'); });
    ws.addEventListener('drop', async ev => {
      ev.preventDefault();
      document.body.classList.remove('dropping');
      const f = ev.dataTransfer.files[0];
      if (!f) return;
      if (/\.lm[\dt]$/i.test(f.name)) openBuffer(await f.arrayBuffer(), f.name);
      else if (f.type.startsWith('image/') && state.doc) loadImageFile(f);
      else toast('Trascina un file .LM1, .LMT o un\'immagine', 'err');
    });

    window.addEventListener('keydown', ev => {
      const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
      const mod = ev.ctrlKey || ev.metaKey;
      if (mod && ev.key.toLowerCase() === 's') { ev.preventDefault(); saveFile(ev.shiftKey); return; }
      if (mod && ev.key.toLowerCase() === 'o') { ev.preventDefault(); openFile(); return; }
      if (typing) return;
      if (mod && ev.key.toLowerCase() === 'z') { ev.preventDefault(); ev.shiftKey ? redo() : undo(); }
      else if (mod && ev.key.toLowerCase() === 'y') { ev.preventDefault(); redo(); }
      else if (mod && ev.key.toLowerCase() === 'c') { copySel(); }
      else if (mod && ev.key.toLowerCase() === 'v') { paste(); }
      else if (mod && ev.key.toLowerCase() === 'd') { ev.preventDefault(); copySel(); paste(); }
      else if (mod && ev.key.toLowerCase() === 'a') { ev.preventDefault(); state.doc.items.filter(isObj).forEach(i => state.sel.add(i.id)); refreshSelection(); }
      else if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); deleteSel(); }
      else if (ev.key === 'Escape') { state.tool = null; state.sel.clear(); document.querySelectorAll('[data-tool]').forEach(b => b.classList.remove('active')); refreshSelection(); }
      else if (ev.key === 'PageUp' || ev.key === 'PageDown') { ev.preventDefault(); showPage(state.page + (ev.key === 'PageDown' ? 1 : -1)); }
      else if (ev.key.startsWith('Arrow')) {
        ev.preventDefault();
        const st = ev.shiftKey ? 10 : 1;
        nudge(ev.key === 'ArrowLeft' ? -st : ev.key === 'ArrowRight' ? st : 0, ev.key === 'ArrowUp' ? st : ev.key === 'ArrowDown' ? -st : 0);
      }
    });
    window.addEventListener('resize', () => draw());
    window.addEventListener('beforeunload', ev => { if (state.dirty) { ev.preventDefault(); ev.returnValue = ''; } });
  }

  bind();
  state.doc = LM1.newDocument(50, 80, 3);
  requestAnimationFrame(async () => {
    fitZoom(); refreshAll();
    // font utente memorizzati: in sottofondo, poi ridisegno
    if (window.UserFonts && !location.search.includes('nosaved')) UserFonts.loadSaved().then(list => { if (list.length) { Render.clearMetrics(); refreshAll(); } });
    // ?load=percorso/file.LM1 (quando servito via http)
    const q = new URLSearchParams(location.search);
    if (q.get('load')) {
      try { const r = await fetch(q.get('load')); await openBuffer(await r.arrayBuffer(), q.get('load').split('/').pop()); }
      catch (e) { toast('Impossibile caricare ' + q.get('load'), 'err'); }
    }
    if (q.get('date')) { const [y, m, d] = q.get('date').split('-').map(Number); state.date = new Date(y, m - 1, d); draw(); }
    if (q.get('sel')) { const it = state.doc.items.filter(isObj)[+q.get('sel')]; if (it) { state.sel.add(it.id); refreshSelection(); } }
    if (q.get('src')) { $('#sourcePanel').open = true; renderSource(); }
  });
  window.__app = { state, openBuffer, refreshAll, saveFile, showPage, prepareImagesForSave, copyToUsb, systemToUser };
})();
