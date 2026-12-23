// Rascunho das sete regressões: o que está digitado volta depois de recarregar a página (F5).
// Fica em sessionStorage: só nesta aba do navegador; some ao fechá-la ou ao sair da conta. Nada vai ao servidor.
// Construtor, Antitruste e Risco de Crédito ficam de fora (bases grandes e, no crédito, dados sensíveis).

export const DRAFT_KEY = 'slope_rascunho_v1';
const $ = id => document.getElementById(id);

// painel: [linhas da tabela, função que cria uma linha, função que atualiza a contagem]
const TABLES = {
  nova: [['data-rows', 'addRow', 'updateCount']],
  multipla: [['m-data-rows', 'mAddRow', 'mUpdateCount']],
  logistica: [['lg-data-rows', 'lgAddRow', 'lgUpdateCount']],
  polinomial: [['po-data-rows', 'poAddRow', 'poUpdateCount']],
  serie: [['st-data-rows', 'stAddRow', 'stUpdateCount'], ['var-data-rows', 'varAddRow', 'varUpdateVarCountDisplay']],
  quantilica: [['qr-data-rows', 'qrAddRow', 'qrUpdateCount']],
  regularizada: [['rr-data-rows', 'rrAddRow', 'rrUpdateCount']],
};
const cells = row => [...row.querySelectorAll('input')].map(i => i.value);
const chips = id => [...document.querySelectorAll(`#${id} .var-chip`)].map(c => c.firstChild.textContent.trim().replace(/^X\d+: /, ''));
const activeIdx = sel => [...document.querySelectorAll(sel)].findIndex(b => b.classList.contains('active'));

export function saveDraft(uid, demo) {
  const d = { uid, demo, fields: {}, rows: {}, state: {} };
  for (const [panel, tables] of Object.entries(TABLES)) {
    document.querySelectorAll(`#panel-${panel} :is(input, select)[id]`).forEach(e => {
      if (e.type !== 'file') d.fields[e.id] = e.type === 'checkbox' ? e.checked : e.value;
    });
    for (const [id] of tables) {
      const r = [...$(id).children].map(cells);
      if (r.some(v => v.some(x => x !== ''))) d.rows[id] = r;
    }
  }
  const model = ['classic', 'arima', 'var'].find(m => $(`st-${m}-params`).style.display !== 'none') || 'garch';
  d.state = {
    m: chips('m-var-list'), lg: chips('lg-var-list'), degree: activeIdx('#po-degree-btns .degree-btn'), model,
    varNames: [...document.querySelectorAll('.var-dh-label')].map(e => e.value),
    taus: [...document.querySelectorAll('#qr-chips .quantile-chip')].map(e => e.classList.contains('active')),
    rr: ['ridge', 'lasso', 'both'].find(t => $(`rr-btn-${t}`).classList.contains('active')),
  };
  d.panel = document.querySelector('.panel.active')?.id.replace('panel-', '');
  d.anti = !!$('seg-antitruste')?.classList.contains('on');
  try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch (_) { try { sessionStorage.removeItem(DRAFT_KEY); } catch (_) { /* armazenamento bloqueado */ } }
}

export function readDraft() {
  try { return JSON.parse(sessionStorage.getItem(DRAFT_KEY)); } catch (_) { return null; }
}

// Cria uma linha pelo módulo e copia: contar a cada linha deixaria bases grandes lentas
function fillRows(id, add, count, rows) {
  const box = $(id);
  box.innerHTML = '';
  window[add]();
  const model = box.firstElementChild;
  if (!model) return;
  const frag = document.createDocumentFragment();
  rows.forEach((vals, i) => {
    const row = model.cloneNode(true);
    row.querySelector('.data-row-n').textContent = i + 1;
    row.querySelectorAll('input').forEach((e, j) => { e.value = vals[j] ?? ''; });
    frag.appendChild(row);
  });
  box.replaceChildren(frag);
  window[count]();
}

// Devolve true se havia dados digitados
export function restoreDraft(d) {
  const s = d.state;
  for (const [id, v] of Object.entries(d.fields)) {
    const e = $(id);
    if (e) { if (e.type === 'checkbox') e.checked = v; else e.value = v; }
  }
  for (const p of ['m', 'lg']) {
    window[`${p}InitState`]();
    for (const name of s[p]) { $(`${p}-new-var-name`).value = name; window[`${p}AddVar`](); }
    $(`${p}-new-var-name`).value = d.fields[`${p}-new-var-name`] || '';
  }
  if (s.degree >= 0) window.poSetDegree(s.degree + 1, document.querySelectorAll('#po-degree-btns .degree-btn')[s.degree]);
  document.querySelectorAll('#qr-chips .quantile-chip').forEach((e, i) => e.classList.toggle('active', !!s.taus[i]));
  if (s.rr) window.rrSetType(s.rr);
  window.stSetModel(s.model);
  window.varSetK(s.varNames.length);
  s.varNames.forEach((n, i) => window.varUpdateName(i, n));
  for (const [id, add, count] of Object.values(TABLES).flat()) if (d.rows[id]) fillRows(id, add, count, d.rows[id]); else window[count]();
  return Object.keys(d.rows).length > 0;
}

export function reopenPanel({ panel, anti }) {
  if (panel === 'econometria') window.segGo(anti ? 'antitruste' : 'econometria');
  else if (panel === 'credito') window.segGo('credito');
  else if (panel && $(`panel-${panel}`)) window.switchTab(panel, document.querySelector(`#models-subbar .tab-btn[onclick*="'${panel}'"], #sidebar .sidebar-btn[onclick*="'${panel}'"]`));
  else return false;
  return true;
}
