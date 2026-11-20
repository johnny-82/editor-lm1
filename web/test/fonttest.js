window.runFontTest = async function () {
  const { state, prepareImagesForSave } = window.__app;
  const out = [];
  const t = state.doc.items.find(i => i.type === 'text');
  out.push('caricato: font=' + t.winFont + ' bitmap=' + (t.wbmp ? t.wbmp.bw + 'x' + t.wbmp.bh : 'nessuna'));
  // come nel campione di Easycode: DejaVu Sans, 4,0 mm, nessuna compressione -> 319x73
  t.winFont = 'DejaVu Sans'; t.size = 400; t.flags = '05000'; t.font = 1;
  await prepareImagesForSave();
  out.push('DejaVu 4mm: ' + t.wbmp.bw + 'x' + t.wbmp.bh + ' pos ' + t.wbmp.px + ',' + t.wbmp.py + ' (Easycode: 319x73 pos 142,383)');
  t.font = 2; await prepareImagesForSave(); out.push('grassetto: ' + t.wbmp.bw + 'x' + t.wbmp.bh + ' (Easycode: 362x73)');
  const bytes = await LM1.serialize(state.doc);
  const re = await LM1.parse(bytes);
  const rt = re.items.find(i => i.type === 'text');
  out.push('riletto: ' + LM1.serializeObject(rt) + ' bitmap ' + (rt.wbmp ? rt.wbmp.bw + 'x' + rt.wbmp.bh : 'MANCANTE') + ' checksum ' + re.checksumOk);
  document.body.setAttribute('data-font', out.join(' ; '));
  await window.__app.openBuffer(bytes.buffer, 'prova_font.LM1');
  state.sel.add(state.doc.items.find(i => i.type === 'text').id); window.__app.refreshAll();
};
