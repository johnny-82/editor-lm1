window.runUserFont = async function () { try { await body(); } catch (e) { document.body.setAttribute('data-user', 'ERRORE ' + e.message + ' ' + e.stack); } };
async function body() {
  const { state, openBuffer } = window.__app;
  const out = [];
  const step = m => document.body.setAttribute('data-step', m);
  for (const f of ['DejaVuSans.ttf', 'DejaVuSerif.ttf']) {
    const b = await (await fetch('test/' + f)).arrayBuffer();
    step('add ' + f); const e = await UserFonts.addFile(new File([b], f)); step('added ' + f);
    out.push('caricato ' + e.name + ' (' + e.file + ')');
  }
  step('refresh'); Render.clearMetrics(); window.__app.refreshAll(); step('refreshed ' + [...UserFonts.fonts.values()].map(f => f.name + ':' + !!f.face).join(','));
  // 1) file di Easycode: risalvato senza modifiche deve restare identico
  const orig = new Uint8Array(await (await fetch('test/font_utente.LM1')).arrayBuffer());
  const same = await LM1.serialize(await LM1.parse(orig.buffer));
  out.push('identico=' + (same.length === orig.length && same.every((v, k) => v === orig[k])));
  // 2) etichetta senza font utente: aggiungo un testo con font utente
  const doc = state.doc = await LM1.parse((await (await fetch('../KOREA.LM1')).arrayBuffer()));
  doc.items.push({ id: 'u1', type: 'text', align: 1, rot: 1, x: -380, y: -150, font: 1, fcmd: 'f', flags: '04000', size: 300, rev: '0', text: 'Serif |#03' , winFont: 'DejaVu Serif-Book' });
  await window.__app.prepareImagesForSave();
  const re = await LM1.parse(await LM1.serialize(doc));
  out.push('tabella=' + re.items.filter(i => i.type === 'meta').slice(0, 2).map(i => i.src[0]).join(' | '));
  out.push('testo=' + LM1.serializeObject(re.items.find(i => i.id && i.winFont === 'DejaVu Serif-Book')));
  document.body.setAttribute('data-user', out.join(' ; '));
  await openBuffer(orig.buffer, 'font_utente.LM1');
  state.sel.add(state.doc.items.find(i => i.type === 'text').id); window.__app.refreshAll();
  document.body.setAttribute('data-png', document.getElementById('canvas').toDataURL('image/png'));
  const pr = document.getElementById('props'); document.body.setAttribute('data-props', pr.innerText.replace(/\s+/g, ' ').slice(0, 600));
}
