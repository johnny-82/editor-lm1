window.runLabels = () => {
  const bad = [...document.querySelectorAll('label')].filter(l => l.querySelectorAll('button').length);
  document.body.setAttribute('data-labels', 'label con pulsanti: ' + bad.length + ' ; gruppi seg: ' + document.querySelectorAll('.seg').length);
};
