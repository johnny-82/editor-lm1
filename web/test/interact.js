window.runInteract = async function () {
  const { state } = window.__app;
  const out = [];
  const cv = document.getElementById('canvas');
  const r = () => cv.getBoundingClientRect();
  const fire = (type, x, y, opts = {}) => (type === 'mousedown' ? cv : window).dispatchEvent(new MouseEvent(type, Object.assign({ clientX: r().left + x, clientY: r().top + y, bubbles: true, button: 0 }, opts)));
  const key = (k, opts = {}) => window.dispatchEvent(new KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true }, opts)));
  const nap = ms => new Promise(res => setTimeout(res, ms));
  // trascina "NAPOLI CUT"
  let t = state.doc.items.find(i => i.type === 'text' && i.text.startsWith('NAPOLI'));
  const tid = t.id; const T = () => (t = state.doc.items.find(i => i.id === tid));
  const b = state.boxes.get(t.id);
  const x0 = t.x, y0 = t.y;
  fire('mousedown', b.x + b.w / 2, b.y + b.h / 2); fire('mousemove', b.x + b.w / 2 + 60, b.y + b.h / 2 + 30); fire('mouseup', 0, 0);
  await nap(50);
  out.push(`drag: ${x0},${y0} -> ${t.x},${t.y} sel=${state.sel.has(t.id)}`);
  key('ArrowLeft', { shiftKey: true }); out.push('freccia: x=' + t.x);
  key('z', { ctrlKey: true }); key('z', { ctrlKey: true }); T(); out.push('undo x2: ' + t.x + ',' + t.y);
  key('y', { ctrlKey: true }); T(); out.push('redo: ' + t.x + ',' + t.y);
  // duplica e cancella
  const n = state.doc.items.length;
  key('d', { ctrlKey: true }); out.push('duplica: ' + n + ' -> ' + state.doc.items.length);
  key('Delete'); out.push('elimina: ' + state.doc.items.length);
  // inserisce un riquadro e lo ridimensiona con la maniglia
  document.querySelector('[data-tool=box]').click();
  fire('mousedown', 200, 300); fire('mouseup', 0, 0);
  const box = state.doc.items[state.doc.items.length - 1];
  out.push('riquadro: ' + [box.x1, box.y1, box.x2, box.y2].join(','));
  await nap(20);
  const bb = state.boxes.get(box.id);
  fire('mousedown', bb.x + bb.w + 3, bb.y + bb.h + 3); fire('mousemove', bb.x + bb.w + 53, bb.y + bb.h + 23); fire('mouseup', 0, 0);
  out.push('ridimensionato: ' + [box.x1, box.y1, box.x2, box.y2].join(','));
  // proprietà: cambia altezza testo via input
  T(); state.sel.clear(); state.sel.add(t.id); window.__app.refreshAll();
  const inp = [...document.querySelectorAll('#props .field')].find(f => f.textContent.startsWith('Altezza caratteri')).querySelector('input');
  inp.value = '5'; inp.dispatchEvent(new Event('change'));
  T(); out.push('size=' + t.size);
  // selezione a riquadro
  state.sel.clear();
  fire('mousedown', 5, 5); fire('mousemove', 2000, 2000); fire('mouseup', 0, 0);
  out.push('band sel=' + state.sel.size);
  document.body.setAttribute('data-interact', out.join(' ; '));
};
