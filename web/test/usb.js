window.runUsb = async function () {
  const out = [];
  try {
    const written = {};
    window.showDirectoryPicker = async () => ({ name: 'CHIAVETTA', getFileHandle: async (n) => ({ createWritable: async () => ({ write: async d => { written[n] = d.length ?? d.byteLength; }, close: async () => {} }) }) });
    window.confirm = () => true;
    const b = await (await fetch('test/DejaVuSans.ttf')).arrayBuffer();
    const e = await UserFonts.addFile(new File([b], 'DejaVuSans.ttf'));
    out.push('caricato ' + e.name + ' come ' + e.file + ' (rinominato=' + e.renamed + ')');
    const { state } = window.__app;
    state.doc.items.push({ id: 'u1', type: 'text', align: 1, rot: 1, x: -380, y: -150, font: 1, fcmd: 'f', flags: '04000', size: 300, rev: '0', text: 'Lotto |#03', winFont: e.name });
    await window.__app.copyToUsb();
    out.push('scritti: ' + Object.entries(written).map(([n, l]) => n + '=' + l).join(', '));
    const lm = state.doc.items.find(i => i.type === 'meta' && i.src[0].startsWith('^U'));
    out.push('tabella: ' + (lm ? lm.src[0] : 'MANCANTE'));
  } catch (err) { out.push('ERRORE ' + err.message); }
  document.body.setAttribute('data-usb', out.join(' ; '));
};
