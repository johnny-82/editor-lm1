window.runFonts2 = async function () {
  const out = [];
  try {
    const { state } = window.__app;
    for (const f of ['DejaVuSans.ttf', 'DejaVuSerif.ttf']) {
      const b = await (await fetch('test/' + f)).arrayBuffer();
      document.body.setAttribute('data-step', 'add ' + f); await UserFonts.addFile(new File([b], f)); document.body.setAttribute('data-step', 'ok ' + f);
    }
    document.body.setAttribute('data-step', 'wait'); await new Promise(r => setTimeout(r, 500)); document.body.setAttribute('data-step', 'waited');
    Render.clearMetrics();
    state.doc.items.push({ id: 's1', type: 'text', align: 1, rot: 1, x: -230, y: -60, font: 1, fcmd: 'f', flags: '05000', size: 400, rev: '0', text: 'Sistema Serif', winFont: 'DejaVu Serif' });
    state.doc.items.push({ id: 'u1', type: 'text', align: 1, rot: 1, x: -230, y: -130, font: 1, fcmd: 'f', flags: '04000', size: 300, rev: '0', text: 'Utente |#03', winFont: 'DejaVu Sans-Book' });
    state.sel.clear(); state.sel.add('s1');
    window.__app.refreshAll();
    out.push('elenco: ' + document.getElementById('fonts').innerText.replace(/\s+/g, ' '));
    out.push('controlli: ' + document.getElementById('warnings').innerText.replace(/\s+/g, ' '));
    out.push('pulsanti testo: ' + [...document.querySelectorAll('#props button')].map(b => b.textContent).join('|'));
    document.body.setAttribute('data-png', document.getElementById('canvas').toDataURL('image/png'));
  } catch (e) { out.push('ERRORE ' + e.message); }
  document.body.setAttribute('data-f2', out.join(' ;; '));
};
