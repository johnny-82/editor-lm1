// Self-test eseguito nel browser: modifica il documento, salva, rilegge e confronta.
window.runSelfTest = async function () {
  const { state, prepareImagesForSave } = window.__app;
  const out = [];
  const doc = state.doc;
  const before = doc.items.filter(i => i.type !== 'meta').length;
  // 1) modifica un testo esistente e sposta
  const t = doc.items.find(i => i.type === 'text');
  t.text = 'MODIFICATO àèé €\nseconda riga';
  t.x += 15; t.y -= 7;
  // 2) aggiunge un testo con data e scadenza
  doc.items.push({ id: 'n1', type: 'text', align: 3, rot: 2, x: 100, y: -50, font: 2, fcmd: doc.utf8 ? 'f' : 'F', flags: '01000', size: 250, text: 'SCAD |#60|#02|#61|#0220|#62|#690030' });
  // 3) aggiunge un riquadro
  doc.items.push({ id: 'n2', type: 'line', rot: 1, x1: -100, y1: -100, x2: 50, y2: 20, th: 4 });
  // 4) aggiunge un'immagine generata
  const c = document.createElement('canvas'); c.width = 120; c.height = 60;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 120, 60); g.fillStyle = '#000'; g.font = 'bold 40px sans-serif'; g.fillText('OK', 20, 45);
  doc.images['TESTIMG'] = { name: 'TESTIMG', srcCanvas: c, srcW: 120, srcH: 60, ppmX: 11812, ppmY: 11812, p10: 1, p11: 0, threshold: 128, dirty: true, px: 0, py: 0 };
  doc.items.push({ id: 'n3', type: 'image', rot: 1, x: 150, y: 200, w: 160, h: 80, reverse: '0', path: 'TESTIMG.BMP' });
  await prepareImagesForSave();
  const bytes = await LM1.serialize(doc);
  const re = await LM1.parse(bytes);
  out.push('checksumOk=' + re.checksumOk);
  out.push('oggetti ' + before + ' -> ' + re.items.filter(i => i.type !== 'meta').length);
  const rt = re.items.find(i => i.type === 'text');
  out.push('testo=' + JSON.stringify(rt.text) + ' pos=' + rt.x + ',' + rt.y);
  const nt = re.items.filter(i => i.type === 'text').pop();
  out.push('nuovo=' + nt.text + ' rot=' + nt.rot + ' align=' + nt.align + ' size=' + nt.size + ' flags=' + nt.flags);
  const box = re.items.filter(i => i.type === 'line').pop();
  out.push('box=' + [box.x1, box.y1, box.x2, box.y2, box.th].join(','));
  const im = re.images['TESTIMG'];
  out.push('img=' + (im ? `${im.bw}x${im.bh} pos ${im.px},${im.py} bits ${im.bits.length}` : 'MANCANTE'));
  const old = Object.keys(re.images).join('|');
  out.push('immagini=' + old);
  // round trip del file risalvato
  const again = await LM1.serialize(re);
  out.push('stabile=' + (again.length === bytes.length && again.every((b, k) => b === bytes[k])));
  document.body.setAttribute('data-selftest', out.join(' ; '));
  await window.__app.openBuffer(bytes.buffer, 'risalvato.LM1');
};
