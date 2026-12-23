// Modal de visualização e edição de uma análise persistida.

import { keepOpen } from './salvar.js';
import { historyEmpty } from './vazio.js';
import { openBase, forget } from './historico.js';
import { fetchAnalysis, deleteAnalysisRequest, setProject } from '../services/analysisService.js';
import { en } from '../core/en.js';
import { showToast } from './notifications.js';
import { arimaName, esc, L, fmt, fmtP, safeId, dec } from '../core/utils.js';

import {
  loadSimpleAnalysis,
  loadMultipleAnalysis,
} from '../regressions/linearRegression.js';
import { loadLogisticAnalysis }   from '../regressions/logisticRegression.js';
import { loadPolynomialAnalysis } from '../regressions/polynomialRegression.js';
import { loadSerieAnalysis }      from '../regressions/timeSeries.js';
import { loadQuantileAnalysis }   from '../regressions/quantileRegression.js';
import { loadRegularizedAnalysis } from '../regressions/regularizedRegression.js';
import { loadCreditAnalysis, creditSummary } from './credito.js';
import { loadReport, reportSummary } from './relatorio.js';
import { openSaved, savedKind, savedSummary } from './conta.js';

const num = (v, d) => (Number.isFinite(v) ? dec(v.toFixed(d)) : '—');

// Rótulos do detalhe em inglês (só os títulos das linhas; nomes do usuário ficam como estão)
const EN = {
  'β₀ (Intercepto)': 'β₀ (Intercept)', 'β₁ (Inclinação)': 'β₁ (Slope)', 'R² Ajustado': 'Adjusted R²', 'r de Pearson': 'Pearson r', 'Erro Padrão': 'Standard Error',
  'p-valor F': 'F p-value', 'Acurácia': 'Accuracy', 'Modelo': 'Model', 'Variáveis (k)': 'Variables (k)', 'n períodos': 'n periods', 'Médias': 'Means', 'Períodos previstos': 'Forecast periods',
  'Variável': 'Variable', 'Média': 'Mean', 'Persistência': 'Persistence', 'Desvio padrão': 'Std. deviation', 'Tendência/período': 'Trend/period', 'Cresc. médio': 'Avg. growth',
  'Melhor período': 'Best period', 'Pior período': 'Worst period',
};
const trRows = html => (L(0, 1) ? html.replace(/(modal-row-key">)([^<]+)/g, (m, a, k) => a + (EN[k] ?? k)) : html);

// Principais números de uma análise salva: [rótulo, valor]
export function detailPairs(a) {
  const box = document.createElement('div'); box.innerHTML = detailRows(a);
  return [...box.querySelectorAll('.modal-row')].map(r => [r.children[0].textContent.trim(), r.children[1].textContent.trim()]);
}
function detailRows(a) {
    const d = a.dados || {};
    // Defesa em profundidade: campos numéricos exibidos crus são coagidos —
    // um valor não numérico (dados adulterados) é escapado e não injeta HTML.
    ['n', 'k', 'p', 'd', 'q', 'degree', 'futureN'].forEach(f => {
      if (d[f] != null && typeof d[f] !== 'number') d[f] = esc(d[f]);
    });
    const isSimples = a.tipo === 'simples';
    const isLogistica = a.tipo === 'logistica';
    const isPolinomial = a.tipo === 'polinomial';
    let rows = '';
    if (isSimples) {
      rows = `
        <div class="modal-row"><span class="modal-row-key">β₀ (Intercepto)</span><span class="modal-row-val">${fmt(d.b0)}</span></div>
        <div class="modal-row"><span class="modal-row-key">β₁ (Inclinação)</span><span class="modal-row-val">${fmt(d.b1)}</span></div>
        <div class="modal-row"><span class="modal-row-key">R²</span><span class="modal-row-val" style="color:var(--y)">${fmt(d.r2)}</span></div>
        <div class="modal-row"><span class="modal-row-key">R² Ajustado</span><span class="modal-row-val">${fmt(d.r2adj)}</span></div>
        <div class="modal-row"><span class="modal-row-key">r de Pearson</span><span class="modal-row-val">${fmt(d.r)}</span></div>
        <div class="modal-row"><span class="modal-row-key">Erro Padrão</span><span class="modal-row-val">${fmt(d.se)}</span></div>
        <div class="modal-row"><span class="modal-row-key">F-stat</span><span class="modal-row-val">${fmt(d.Fstat)}</span></div>
        <div class="modal-row"><span class="modal-row-key">p-valor F</span><span class="modal-row-val">${fmtP(d.pF)}</span></div>
        <div class="modal-row"><span class="modal-row-key">n</span><span class="modal-row-val">${d.n}</span></div>
        <div class="modal-row"><span class="modal-row-key">X</span><span class="modal-row-val">${esc(a.label_x || d.labelX || 'X')}</span></div>
        <div class="modal-row"><span class="modal-row-key">Y</span><span class="modal-row-val">${esc(a.label_y || d.labelY || 'Y')}</span></div>
      `;
    } else if (a.tipo === 'risco_credito' || a.tipo === 'relatorio' || a.tipo === 'construtor') {
      rows = (a.tipo === 'relatorio' ? reportSummary(d) : a.tipo === 'construtor' ? savedSummary(d).map(r => r.map(x => en(x))) : creditSummary(d)).map(([k, v]) => `<div class="modal-row"><span class="modal-row-key">${esc(k)}</span><span class="modal-row-val">${esc(v)}</span></div>`).join('');
    } else if (a.tipo === 'base') {
      rows = [[L('Linhas', 'Rows'), d.n ?? '—'], [L('Colunas', 'Columns'), (d.cols || []).join(', ')], [L('Origem', 'Source'), d.file || '—']].map(([k, v]) => `<div class="modal-row"><span class="modal-row-key">${esc(k)}</span><span class="modal-row-val">${esc(v)}</span></div>`).join('');
    } else if (a.tipo === 'quantilica') {
      const line = (k, v) => `<div class="modal-row"><span class="modal-row-key">${esc(k)}</span><span class="modal-row-val">${esc(v)}</span></div>`;
      rows = [
        ...(d.quantisSalvos || []).map(q => line(`τ = ${dec(q.tau)}`, `${fmt(q.b0)} + ${fmt(q.b1)}·X (${L('perda', 'loss')} ${fmt(q.pinballLoss)})`)),
        line('n', d.n ?? '—'), line('X', d.labelX || 'X'), line('Y', d.labelY || 'Y'),
      ].join('');
    } else if (a.tipo === 'regularizada') {
      const line = (k, v) => `<div class="modal-row"><span class="modal-row-key">${esc(k)}</span><span class="modal-row-val">${esc(v)}</span></div>`;
      const model = m => (m?.betas ? `R² ${fmt(m.r2)} · ${m.nonzero}/${m.betas.length} ${L('variáveis', 'variables')}` : m ? `${fmt(m.b0)} + ${fmt(m.b1)}·X (R² ${fmt(m.r2)})` : '—');
      rows = [
        line('λ', dec(d.lambda) ?? '—'), line('OLS', model(d.ols)), line('Ridge', model(d.ridge)), line('Lasso', model(d.lasso)),
        line('n', d.n ?? '—'), line('X', d.labelX || 'X'), line('Y', d.labelY || 'Y'),
      ].join('');
    } else if (isLogistica) {
      rows = `
        <div class="modal-row"><span class="modal-row-key">R² McFadden</span><span class="modal-row-val" style="color:var(--y)">${fmt(d.mcFaddenR2)}</span></div>
        <div class="modal-row"><span class="modal-row-key">AUC-ROC</span><span class="modal-row-val" style="color:var(--x)">${fmt(d.auc)}</span></div>
        <div class="modal-row"><span class="modal-row-key">AIC</span><span class="modal-row-val">${num(d.aic, 2)}</span></div>
        <div class="modal-row"><span class="modal-row-key">Acurácia</span><span class="modal-row-val">${d.cm?.acc != null ? dec((d.cm.acc * 100).toFixed(1)) + '%' : '—'}</span></div>
        <div class="modal-row"><span class="modal-row-key">F1-Score</span><span class="modal-row-val">${d.cm?.f1 != null ? dec((d.cm.f1 * 100).toFixed(1)) + '%' : '—'}</span></div>
        <div class="modal-row"><span class="modal-row-key">n / k</span><span class="modal-row-val">${d.n} obs / ${d.k} ${L('preditores', 'predictors')}</span></div>
        <div class="modal-row"><span class="modal-row-key">Y</span><span class="modal-row-val">${esc(d.labelY || 'Y')}</span></div>
        ${(d.beta || []).map((b, j) => `<div class="modal-row"><span class="modal-row-key">${j === 0 ? 'β₀' : `β${j} (${esc((d.varNames || [])[j - 1] || 'X' + j)})`}</span><span class="modal-row-val">${fmt(b)}</span></div>`).join('')}
      `;
    } else if (a.tipo === 'serie') {
      const sm = d.modelo ?? 'classic';
      if (sm === 'var') {
        const varMeans = (d.ymArr || []).map((m, i) =>
          `${esc(d.varNames?.[i] ?? `Var ${i + 1}`)}: ${num(m, 4)}`).join(' · ') || '—';
        rows = `
          <div class="modal-row"><span class="modal-row-key">Modelo</span><span class="modal-row-val" style="color:var(--y)">VAR(${d.p ?? '?'})</span></div>
          <div class="modal-row"><span class="modal-row-key">Variáveis (k)</span><span class="modal-row-val">${d.k ?? '—'} — ${(d.varNames || []).map(n => esc(n)).join(', ') || '—'}</span></div>
          <div class="modal-row"><span class="modal-row-key">n períodos</span><span class="modal-row-val">${d.n ?? '—'}</span></div>
          <div class="modal-row"><span class="modal-row-key">AIC</span><span class="modal-row-val" style="color:var(--x)">${num(d.aic, 2)}</span></div>
          <div class="modal-row"><span class="modal-row-key">BIC</span><span class="modal-row-val">${num(d.bic, 2)}</span></div>
          <div class="modal-row"><span class="modal-row-key">Médias</span><span class="modal-row-val" style="font-size:11px">${varMeans}</span></div>
          <div class="modal-row"><span class="modal-row-key">Períodos previstos</span><span class="modal-row-val">${d.futureN ?? '—'}</span></div>
        `;
      } else if (sm === 'arima') {
        rows = `
          <div class="modal-row"><span class="modal-row-key">Modelo</span><span class="modal-row-val" style="color:var(--y)">${esc(arimaName(d))}</span></div>
          <div class="modal-row"><span class="modal-row-key">Variável</span><span class="modal-row-val">${esc(d.labelY || '—')}</span></div>
          <div class="modal-row"><span class="modal-row-key">n</span><span class="modal-row-val">${d.n ?? '—'}</span></div>
          <div class="modal-row"><span class="modal-row-key">Média</span><span class="modal-row-val">${num(d.ym, 4)}</span></div>
          <div class="modal-row"><span class="modal-row-key">AIC</span><span class="modal-row-val" style="color:var(--x)">${num(d.aic, 2)}</span></div>
          <div class="modal-row"><span class="modal-row-key">BIC</span><span class="modal-row-val">${num(d.bic, 2)}</span></div>
          <div class="modal-row"><span class="modal-row-key">CV</span><span class="modal-row-val">${num(d.cv, 1)}%</span></div>
        `;
      } else if (sm === 'garch') {
        rows = `
          <div class="modal-row"><span class="modal-row-key">Modelo</span><span class="modal-row-val" style="color:var(--y)">GARCH(1,1)</span></div>
          <div class="modal-row"><span class="modal-row-key">Variável</span><span class="modal-row-val">${esc(d.labelY || '—')}</span></div>
          <div class="modal-row"><span class="modal-row-key">n</span><span class="modal-row-val">${d.n ?? '—'}</span></div>
          <div class="modal-row"><span class="modal-row-key">ω (omega)</span><span class="modal-row-val">${num(d.omega, 6)}</span></div>
          <div class="modal-row"><span class="modal-row-key">α (alpha)</span><span class="modal-row-val">${num(d.alpha, 4)}</span></div>
          <div class="modal-row"><span class="modal-row-key">β (beta)</span><span class="modal-row-val">${num(d.beta, 4)}</span></div>
          <div class="modal-row"><span class="modal-row-key">Persistência</span><span class="modal-row-val">${num(d.persistence, 4)}</span></div>
          <div class="modal-row"><span class="modal-row-key">AIC</span><span class="modal-row-val" style="color:var(--x)">${num(d.aic, 2)}</span></div>
          <div class="modal-row"><span class="modal-row-key">BIC</span><span class="modal-row-val">${num(d.bic, 2)}</span></div>
        `;
      } else {
        rows = `
          <div class="modal-row"><span class="modal-row-key">Variável</span><span class="modal-row-val">${esc(d.labelY || '—')}</span></div>
          <div class="modal-row"><span class="modal-row-key">n</span><span class="modal-row-val">${d.n}</span></div>
          <div class="modal-row"><span class="modal-row-key">Média</span><span class="modal-row-val" style="color:var(--y)">${num(d.ym, 4)}</span></div>
          <div class="modal-row"><span class="modal-row-key">Desvio padrão</span><span class="modal-row-val">${num(d.stdev, 4)}</span></div>
          <div class="modal-row"><span class="modal-row-key">CV</span><span class="modal-row-val">${num(d.cv, 1)}%</span></div>
          <div class="modal-row"><span class="modal-row-key">Tendência/período</span><span class="modal-row-val" style="color:${(d.b1 || 0) >= 0 ? 'var(--y)' : 'var(--acc)'}">${num(d.b1, 4)}</span></div>
          <div class="modal-row"><span class="modal-row-key">Cresc. médio</span><span class="modal-row-val">${num(d.avgGrowth, 2)}%</span></div>
          <div class="modal-row"><span class="modal-row-key">Melhor período</span><span class="modal-row-val">${esc((d.labels || [])[d.maxIdx] || '—')} (${num(d.maxVal, 2)})</span></div>
          <div class="modal-row"><span class="modal-row-key">Pior período</span><span class="modal-row-val">${esc((d.labels || [])[d.minIdx] || '—')} (${num(d.minVal, 2)})</span></div>
        `;
      }
    } else {
      const coefs = (d.beta || []).map((b, j) => {
        const name = j === 0 ? 'β₀ (Intercepto)' : `β${j} (${esc((d.varNames || [])[j - 1] || 'X' + j)})`;
        return `<div class="modal-row"><span class="modal-row-key">${name}</span><span class="modal-row-val">${fmt(b)}</span></div>`;
      }).join('');
      rows = `
        <div class="modal-row"><span class="modal-row-key">R²</span><span class="modal-row-val" style="color:var(--y)">${fmt(d.r2)}</span></div>
        <div class="modal-row"><span class="modal-row-key">R² Ajustado</span><span class="modal-row-val" style="color:var(--y)">${fmt(d.r2adj)}</span></div>
        <div class="modal-row"><span class="modal-row-key">Erro Padrão</span><span class="modal-row-val">${fmt(d.se)}</span></div>
        <div class="modal-row"><span class="modal-row-key">F-stat</span><span class="modal-row-val">${fmt(d.Fstat)}</span></div>
        <div class="modal-row"><span class="modal-row-key">p-valor F</span><span class="modal-row-val">${fmtP(d.pF)}</span></div>
        <div class="modal-row"><span class="modal-row-key">n / k</span><span class="modal-row-val">${d.n} obs / ${isPolinomial ? `${L('grau', 'degree')} ${d.degree ?? '?'}` : `${d.k} ${L('preditores', 'predictors')}`}</span></div>
        <div class="modal-row"><span class="modal-row-key">Y</span><span class="modal-row-val">${esc(d.labelY || 'Y')}</span></div>
        ${coefs}
      `;
    }

    return trRows(rows);
}

export function kindName(a) {
    const d = a.dados || {}, isSimples = a.tipo === 'simples', isLogistica = a.tipo === 'logistica', isPolinomial = a.tipo === 'polinomial';
    return a.tipo === 'base' ? L('Base de dados', 'Dataset') : a.tipo === 'construtor' ? `${L('Construtor', 'Builder')} · ${esc(en(savedKind(d)[0]))}` : a.tipo === 'relatorio' ? L('Relatório', 'Report') : a.tipo === 'risco_credito' ? 'Risco de Crédito (PD)'
                    : isSimples ? L('Regressão Linear', 'Linear Regression')
                    : isLogistica ? L('Regressão Logística', 'Logistic Regression')
                    : isPolinomial ? `${L('Reg. Polinomial Grau', 'Polynomial Reg. Degree')} ${d.degree ?? '?'}`
                    : a.tipo === 'serie'
                      ? (d.modelo === 'var' ? `VAR(${d.p ?? '?'}) – ${d.k ?? '?'} ${L('variáveis', 'variables')}`
                        : d.modelo === 'arima' ? esc(arimaName(d))
                        : d.modelo === 'garch' ? 'GARCH(1,1)'
                        : L('Série Temporal', 'Time Series'))
                    : a.tipo === 'quantilica' ? L('Regressão Quantílica', 'Quantile Regression')
                    : a.tipo === 'regularizada' ? L('Regressão Regularizada', 'Regularized Regression')
                    : L('Regressão Múltipla', 'Multiple Regression');
}

export async function viewAnalysis(id) {
  try {
    const a = await fetchAnalysis(id), rows = detailRows(a), tipoLabel = kindName(a);
    const dataFormatada = new Date(a.created_at).toLocaleString(L('pt-BR', 'en-US'));

    document.getElementById('modal-content').innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:4px">
        <div>
          <div class="modal-title">${esc(a.nome)}</div>
          <div class="modal-subtitle">${tipoLabel} • ${dataFormatada}</div>
        </div>
        <button class="btn-ghost" style="font-size:18px;padding:4px 10px;line-height:1" onclick="closeModal()">×</button>
      </div>
      <div class="modal-section">
        <div class="modal-section-title">${L('Resultados', 'Results')}</div>
        ${rows}
      </div>
      <div class="modal-actions">
        <button class="btn-primary" style="font-size:13px" onclick="editAnalysis('${safeId(a.id)}');closeModal()">✏️ ${['relatorio', 'construtor', 'base'].includes(a.tipo) ? L('Abrir', 'Open') : L('Editar dados', 'Edit data')}</button>
        <button class="btn-ghost" style="font-size:13px;border-color:rgba(255,107,107,.3);color:var(--acc)" onclick="deleteAnalysis('${safeId(a.id)}');closeModal()">🗑 ${L('Excluir', 'Delete')}</button>
        <button class="btn-ghost" style="font-size:13px" onclick="closeModal()">${L('Fechar', 'Close')}</button>
      </div>
    `;
    document.getElementById('modal-overlay').classList.add('open');
  } catch (err) {
    showToast(window.t('toast-load-analysis-err'), 'err');
  }
}

export function closeModal(e) {
  if (e && e.target !== document.getElementById('modal-overlay')) return;
  document.getElementById('modal-overlay').classList.remove('open');
}

export async function editAnalysis(id) {
  try {
    await loadAnalysis(await fetchAnalysis(id));
  } catch (err) {
    console.error('editAnalysis error:', err);
    showToast(window.t('toast-load-analysis-err'), 'err');
  }
}
// Abre a análise na aba dela e refaz a conta
export async function loadAnalysis(a) {
    keepOpen(a); // salvar de novo pode atualizar esta
    if (a.dados?.projeto) setProject(a.dados.projeto); // continuar um trabalho do projeto mantém o que for salvo nele

    if (a.tipo === 'simples')         await loadSimpleAnalysis(a);
    else if (a.tipo === 'multipla')   await loadMultipleAnalysis(a);
    else if (a.tipo === 'logistica')  await loadLogisticAnalysis(a);
    else if (a.tipo === 'polinomial') await loadPolynomialAnalysis(a);
    else if (a.tipo === 'serie')      await loadSerieAnalysis(a);
    else if (a.tipo === 'quantilica') await loadQuantileAnalysis(a);
    else if (a.tipo === 'regularizada') await loadRegularizedAnalysis(a);
    else if (a.tipo === 'risco_credito') loadCreditAnalysis(a);
    else if (a.tipo === 'base') openBase(a);
    else if (a.tipo === 'relatorio') loadReport(a);
    else if (a.tipo === 'construtor') { window.segGo('econometria'); await openSaved(a); }
}

export async function deleteAnalysis(id, refreshHistoryFn, updateProfileStatsFn) {
  if (!confirm(L('Excluir esta análise permanentemente?', 'Delete this analysis permanently?'))) return;
  document.getElementById('modal-overlay').classList.remove('open');
  try {
    await deleteAnalysisRequest(id);

    const el = document.getElementById(`hitem-${id}`);
    if (el) el.remove();

    const list = document.getElementById('history-list');
    forget(id);
    if (list && list.children.length === 0) {
      list.innerHTML = historyEmpty(true);
    }

    const badge = document.getElementById('hbadge');
    if (badge) {
      const count = parseInt(badge.textContent || '0') - 1;
      badge.textContent = count;
      if (count <= 0) badge.style.display = 'none';
    }

    showToast(window.t('toast-deleted-analysis'), 'ok');
    if (typeof updateProfileStatsFn === 'function') await updateProfileStatsFn();
  } catch (err) {
    console.error('deleteAnalysis error:', err);
    showToast(window.t('toast-delete-err') + (err.message || err), 'err');
    if (typeof refreshHistoryFn === 'function') await refreshHistoryFn();
  }
}
