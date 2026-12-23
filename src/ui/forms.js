// Formulário da regressão linear simples (linhas X/Y). A importação fica em meusDados.js.


export function initRows(n = 8) {
  const container = document.getElementById('data-rows');
  container.innerHTML = '';
  for (let i = 0; i < n; i++) addRow();
  updateCount();
}

export function addRow(count = true) {
  const container = document.getElementById('data-rows');
  const i = container.children.length + 1;
  const row = document.createElement('div');
  row.className = 'data-row';
  row.innerHTML = `
    <span class="data-row-n">${i}</span>
    <input class="data-input" type="number" placeholder="x" oninput="updateCount()" step="any">
    <input class="data-input" type="number" placeholder="y" oninput="updateCount()" step="any">
  `;
  container.appendChild(row);
  if (count !== false) updateCount();
}

export function addRowTop() {
  const container = document.getElementById('data-rows');
  const row = document.createElement('div');
  row.className = 'data-row';
  row.innerHTML = `
    <span class="data-row-n">1</span>
    <input class="data-input" type="number" placeholder="x" oninput="updateCount()" step="any">
    <input class="data-input" type="number" placeholder="y" oninput="updateCount()" step="any">
  `;
  container.prepend(row);
  Array.from(container.children).forEach((r, i) => {
    const span = r.querySelector('.data-row-n');
    if (span) span.textContent = i + 1;
  });
  updateCount();
  row.querySelector('input').focus();
}

export function clearRows(hideResultsFn) {
  document.getElementById('data-rows').innerHTML = '';
  initRows();
  if (typeof hideResultsFn === 'function') hideResultsFn();
}

export function setRows(xs, ys) {
  document.getElementById('data-rows').innerHTML = '';
  xs.forEach((x, i) => {
    addRow(false); // recontar a cada linha deixaria a importação lenta
    const rows = document.getElementById('data-rows').children;
    const last = rows[rows.length - 1];
    last.querySelectorAll('input')[0].value = x;
    last.querySelectorAll('input')[1].value = ys[i];
  });
  for (let i = xs.length; i < 8; i++) addRow(false);
  updateCount();
}

export function getData() {
  const rows = document.getElementById('data-rows').children;
  const xs = [], ys = [];
  for (const row of rows) {
    const inputs = row.querySelectorAll('input');
    const x = parseFloat(inputs[0].value);
    const y = parseFloat(inputs[1].value);
    if (!isNaN(x) && !isNaN(y)) { xs.push(x); ys.push(y); }
  }
  return { xs, ys };
}

export function updateCount() {
  const { xs } = getData();
  document.getElementById('data-count').textContent = `${xs.length} ${window.t(xs.length !== 1 ? 'par-plural' : 'par-single')}`;
  document.getElementById('dh-x').textContent = document.getElementById('label-x').value || 'X';
  document.getElementById('dh-y').textContent = document.getElementById('label-y').value || 'Y';
}

export function loadExample() {
  const isEn = (localStorage.getItem('slope-lang') || 'pt') === 'en';
  const examples = [
    { name: isEn ? 'Ad Spend vs Sales'           : 'Gasto Publicidade vs Vendas',
      lx:   isEn ? 'Spend ($k)'                  : 'Gasto (R$k)',
      ly:   isEn ? 'Sales ($k)'                  : 'Vendas (R$k)',
      xs: [2,3,5,7,8,10,12,15,18,20], ys: [4,5,8,11,13,16,19,23,27,30] },
    { name: isEn ? 'Study Hours vs Grade'         : 'Horas Estudo vs Nota',
      lx:   isEn ? 'Study Hours'                 : 'Horas de Estudo',
      ly:   isEn ? 'Grade (0-10)'                : 'Nota (0-10)',
      xs: [1,2,3,4,5,6,7,8,9,10], ys: [3.5,4.2,5.1,6.0,6.8,7.5,8.1,8.7,9.0,9.4] },
    { name: isEn ? 'Temperature vs Ice Cream Sales' : 'Temperatura vs Consumo Sorvete',
      lx:   isEn ? 'Temperature (°C)'            : 'Temperatura (°C)',
      ly:   isEn ? 'Sales (units)'               : 'Vendas (unid)',
      xs: [18,20,22,24,26,28,30,32,34,36], ys: [120,150,180,220,270,320,390,440,510,580] },
  ];
  const ex = examples[Math.floor(Math.random() * examples.length)];
  document.getElementById('analysis-name').value = ex.name;
  document.getElementById('label-x').value = ex.lx;
  document.getElementById('label-y').value = ex.ly;
  setRows(ex.xs, ex.ys);
}
