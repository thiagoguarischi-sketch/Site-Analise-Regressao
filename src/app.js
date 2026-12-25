// Entrypoint da aplicação modularizada.
// Importa todos os módulos e expõe as funções no objeto `window` para preservar
// compatibilidade com os handlers `onclick=` inline do HTML.

import {
  showAuthTab, togglePw, updatePwStrength,
  doLogin, doSignup, doForgot, doResetPw, doDemo,
  doLogout, deleteAccount, saveProfile, changePw, closeAskLogin, useMyAccount,
  tryRestoreSession, switchTab, goProfile,
  verifySignupCode, resendSignupCode, backToSignupForm,
} from './ui/dashboard.js';
import { warmTools } from './ui/econometria.js';   // aba Econometria (painel, FE, cluster, DiD, event study)
import './ui/credito.js';       // aba Risco de Crédito (PD e validação)

import { modelReport } from './ui/relatorioModelos.js';
import { cmpExportCSV } from './ui/comparar.js';
import { initFluxo, startExample } from './ui/fluxo.js';
import { initMeusDados, openMeusDados } from './ui/meusDados.js';
import { initFinancas, openFinancas, renderFin } from './ui/financas.js';
import { initComentarios } from './ui/comentarios.js';
import { initRelatar, openRelatar } from './ui/relatar.js';
import { initPrevisao } from './ui/previsao.js';
import './charts/lente.js';
import { loadXLSX } from './core/excel.js';
import { initGlossario } from './ui/glossario.js';
import { initDeslize } from './ui/deslize.js';
import { initCelular } from './ui/celular.js';
import { initSalvar } from './ui/salvar.js';
import { initInicio } from './ui/inicio.js';
import { initApresentar } from './ui/apresentar.js';
import { initAtalhos } from './ui/atalhos.js';
import { initSemInternet } from './ui/semInternet.js';
import { initEndereco } from './ui/endereco.js';
import { initAcessivel } from './ui/acessivel.js';
import { initAvisos } from './ui/avisos.js';
import { initRoteiro } from './ui/roteiro.js';
import './ui/servidor.js';      // aviso de servidor iniciando

import { showToast } from './ui/notifications.js';
import { isAuthenticated } from './services/supabaseService.js';

import {
  initRows, addRow, addRowTop, clearRows, setRows, getData, updateCount, loadExample,
} from './ui/forms.js';

import { viewAnalysis, closeModal, editAnalysis, deleteAnalysis as deleteAnalysisModal } from './ui/modals.js';
import { loadShareList, shareRerender, copyShareLink, copyShareText, previewShareCard, copyOverlayLink, copyOverlayText, closeShareOverlay, triggerLoadShared, openShareWithFriendModal, closeFriendPickOverlay, sendToFriend, loadReceivedShare, deleteReceivedShare } from './ui/share.js';
import { loadFriendsPanel, friendsRerender, searchFriends, sendFriendRequest, acceptFriendRequest, rejectFriendRequest, removeFriend, openChat, closeChat, sendMessage } from './ui/friends.js';
import { loadHistory, updateProfileStats } from './ui/tables.js';
import { rethemeCharts } from './charts/tema.js';
import { applyEnglish } from './core/en.js';
import { yfSearchInput, yfAddTicker, yfRemoveTicker, yfLoadAll, yfSwitchView, yfToggleNormalize, yfImportOne, yfOnModelChange, yfImportPair, yfRerender } from './ui/yahooFinance.js';
import { bcbSearchInput, bcbAddSerie, bcbRemoveSerie, bcbLoadAll, bcbSwitchView, bcbToggleNormalize, bcbImportOne, bcbOnModelChange, bcbImportPair, bcbRerender } from './ui/bcbFinance.js';
import { crossRefresh, crossUpdateSeries, crossImportPair, crossSTModelChange, crossSTSrcChange, crossVarSrcChange, crossAddVarSeries, crossRemoveVarSeries, crossImportST } from './ui/crossImport.js';

import {
  runRegression, runPrediction, hideResults, setViewMode, saveAnalysis, tryCurve, seChanged, useRobust,
  exportExcel, exportCSV,
  mInitState, mAddVar, mRemoveVar, mAddRow, mAddRowTop, mClearRows, mUpdateCount, mLoadExample,
  runMultiple, runMultiplePrediction, mSaveAnalysis, mExportExcel, mExportCSV,
} from './regressions/linearRegression.js';

import {
  lgInitState, lgAddVar, lgRemoveVar, lgAddRow, lgAddRowTop, lgClearRows, lgUpdateCount, lgLoadExample,
  runLogistic, runLogisticPrediction, lgSaveAnalysis, lgExportExcel, lgExportCSV,
} from './regressions/logisticRegression.js';

import {
  poSetDegree, poAutoSelectDegree, poInitRows, poAddRow, poAddRowTop, poClearRows, poUpdateCount, poLoadExample,
  runPolynomial, poRunPrediction, poSaveAnalysis, poExportExcel, poExportCSV,
} from './regressions/polynomialRegression.js';

import {
  stInitRows, stAddRow, stAddRowTop, stClearRows, stUpdateCount, stLoadExample, stSetModel, stArimaSync, stRunBacktest,
  runSerie, stSaveAnalysis, stExportExcel, stExportCSV,
  varInitRows, varAddRow, varAddRowTop, varClearRows, varAddVariable, varRemoveVariable,
  varUpdateName, varUpdateVarCountDisplay, varLoadExample, varSetK,
} from './regressions/timeSeries.js';

import {
  qrInitRows, qrAddRow, qrAddRowTop, qrClearRows, qrUpdateCount, qrToggleChip, qrLoadExample,
  runQuantile, qrRunPrediction, qrSaveAnalysis, qrExportExcel, qrExportCSV,
} from './regressions/quantileRegression.js';

import {
  rrSetExtras, rrGetExtras, rrAddVar, rrRemoveVar, rrSetType, rrInitRows, rrAddRow, rrAddRowTop, rrClearRows, rrUpdateCount, rrLoadExample,
  runRegularized, rrSaveAnalysis, rrExportExcel, rrExportCSV,
} from './regressions/regularizedRegression.js';

// ── Wrapper para deleteAnalysis preservando assinatura do HTML inline ──
async function deleteAnalysis(id) {
  return deleteAnalysisModal(id, loadHistory, updateProfileStats);
}

// ── Theme toggle ──
function toggleTheme() {
  const isLight = document.documentElement.classList.toggle('light');
  const btn = document.getElementById('theme-toggle');
  if (btn) btn.textContent = isLight ? '☀' : '🌙';
  localStorage.setItem('slope-theme', isLight ? 'light' : 'dark');
  rethemeCharts();
}

function clearRowsWrapper() {
  return clearRows(hideResults);
}

// ── Exposição global para handlers inline `onclick=` ──
Object.assign(window, {
  // Auth / dashboard
  showAuthTab, togglePw, updatePwStrength,
  doLogin, doSignup, doForgot, doResetPw, doDemo,
  doLogout, deleteAccount, saveProfile, changePw, closeAskLogin, useMyAccount,
  switchTab, goProfile,
  verifySignupCode, resendSignupCode, backToSignupForm,
  showToast, toggleTheme, applyEnglish,

  // Linear simples — formulário e import
  initRows, addRow, addRowTop, clearRows: clearRowsWrapper, setRows, getData, updateCount, loadExample,
  modelReport, cmpExportCSV, openMeusDados, startExample,

  // Modal/histórico
  viewAnalysis, closeModal, editAnalysis, deleteAnalysis,
  loadHistory, updateProfileStats,

  // Compartilhar
  loadShareList, shareRerender, copyShareLink, copyShareText, previewShareCard,
  copyOverlayLink, copyOverlayText, closeShareOverlay, triggerLoadShared,
  openShareWithFriendModal, closeFriendPickOverlay, sendToFriend, loadReceivedShare, deleteReceivedShare,

  // Amigos
  loadFriendsPanel, friendsRerender, searchFriends, sendFriendRequest, acceptFriendRequest, rejectFriendRequest, removeFriend,

  // Chat
  openChat, closeChat, sendMessage,

  // Mercado Financeiro — Yahoo Finance
  yfSearchInput, yfAddTicker, yfRemoveTicker, yfLoadAll, yfSwitchView, yfToggleNormalize,
  yfOnModelChange, yfRerender,
  yfImportOne: sym => yfImportOne(sym, switchTab),
  yfImportPair: () => yfImportPair(switchTab),

  // Mercado Financeiro — Banco Central do Brasil
  bcbSearchInput, bcbAddSerie, bcbRemoveSerie, bcbLoadAll, bcbSwitchView, bcbToggleNormalize,
  bcbOnModelChange, bcbRerender,
  bcbImportOne: cod => bcbImportOne(cod, switchTab),
  bcbImportPair: () => bcbImportPair(switchTab),

  // Mercado Financeiro — Combinador cross-source
  crossRefresh,
  crossUpdateSeries,
  crossImportPair: () => crossImportPair(switchTab),
  crossSTModelChange,
  crossSTSrcChange,
  crossVarSrcChange,
  crossAddVarSeries,
  crossRemoveVarSeries,
  crossImportST: () => crossImportST(switchTab),

  mfSetSource(src) {
    const fin = ['capm', 'carteira', 'evento'].includes(src);
    document.getElementById('panel-yahoo').classList.toggle('mf-fin', fin); // contas com dados próprios não exigem conta
    document.getElementById('mf-fin-section').style.display = fin ? '' : 'none';
    if (fin) renderFin(src);
    document.getElementById('mf-yf-section').style.display  = src === 'yf'  ? '' : 'none';
    document.getElementById('mf-bcb-section').style.display = src === 'bcb' ? '' : 'none';
    document.querySelectorAll('.mf-src-btn').forEach(b =>
      b.classList.toggle('active', b.dataset.src === src)
    );
  },
  openFinancas, openRelatar,

  // Linear simples + múltipla
  tryCurve, seChanged, useRobust, runRegression, runPrediction, hideResults, setViewMode, saveAnalysis,
  exportExcel, exportCSV,
  mInitState, mAddVar, mRemoveVar, mAddRow, mAddRowTop, mClearRows, mUpdateCount, mLoadExample,
  runMultiple, runMultiplePrediction, mSaveAnalysis, mExportExcel, mExportCSV,

  // Logística
  lgInitState, lgAddVar, lgRemoveVar, lgAddRow, lgAddRowTop, lgClearRows, lgUpdateCount, lgLoadExample,
  runLogistic, runLogisticPrediction, lgSaveAnalysis, lgExportExcel, lgExportCSV,

  // Polinomial
  poSetDegree, poAutoSelectDegree, poInitRows, poAddRow, poAddRowTop, poClearRows, poUpdateCount, poLoadExample,
  runPolynomial, poRunPrediction, poSaveAnalysis, poExportExcel, poExportCSV,

  // Séries temporais
  stInitRows, stAddRow, stAddRowTop, stClearRows, stUpdateCount, stLoadExample, stSetModel, stArimaSync, stRunBacktest,
  runSerie, stSaveAnalysis, stExportExcel, stExportCSV,
  varInitRows, varAddRow, varAddRowTop, varClearRows, varAddVariable, varRemoveVariable,
  varUpdateName, varUpdateVarCountDisplay, varLoadExample, varSetK,

  // Quantílica
  qrInitRows, qrAddRow, qrAddRowTop, qrClearRows, qrUpdateCount, qrToggleChip, qrLoadExample,
  runQuantile, qrRunPrediction, qrSaveAnalysis, qrExportExcel, qrExportCSV,

  // Regularizada
  rrSetExtras, rrGetExtras, rrAddVar, rrRemoveVar, rrSetType, rrInitRows, rrAddRow, rrAddRowTop, rrClearRows, rrUpdateCount, rrLoadExample,
  runRegularized, rrSaveAnalysis, rrExportExcel, rrExportCSV,
});

// Excel: a biblioteca vem no primeiro uso
for (const k of ['exportExcel', 'mExportExcel', 'lgExportExcel', 'poExportExcel', 'stExportExcel', 'qrExportExcel', 'rrExportExcel']) {
  const f = window[k]; window[k] = async (...a) => { try { await loadXLSX(); } catch (e) { showToast(e.message, 'err'); return; } return f(...a); };
}
// Com a página parada, busca o que ficou para depois
const idle = f => (window.requestIdleCallback ? requestIdleCallback(f, { timeout: 8000 }) : setTimeout(f, 3000));
addEventListener('load', () => setTimeout(() => idle(async () => { try { await warmTools(); await loadXLSX(); } catch (e) { console.warn('pré-carga:', e.message); } }), 2500));

// ── Navegação por teclado em todas as tabelas de dados ──────────────────────
// Cobre todos os módulos via delegação: inputs com classe .data-input.
// ↑/↓/Enter → linha anterior/próxima (mesma coluna)
// ←/→       → coluna anterior/próxima (em texto, só na borda do cursor)
document.addEventListener('keydown', e => {
  const inp = e.target;
  if (inp.tagName !== 'INPUT' || !inp.classList.contains('data-input')) return;
  if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(e.key)) return;

  // ← / → em inputs de texto: navega só quando cursor está na borda
  if (inp.type === 'text') {
    if (e.key === 'ArrowLeft'  && (inp.selectionStart ?? 0) !== 0) return;
    if (e.key === 'ArrowRight' && (inp.selectionStart ?? 0) !== inp.value.length) return;
  }

  const row       = inp.parentElement;
  const container = row?.parentElement;
  if (!row || !container) return;

  const rows    = Array.from(container.children);
  const rowIdx  = rows.indexOf(row);
  const inputs  = Array.from(row.querySelectorAll('input.data-input'));
  const colIdx  = inputs.indexOf(inp);

  let target = null;

  if (e.key === 'ArrowUp') {
    const prev = rows[rowIdx - 1];
    if (prev) {
      const pi = prev.querySelectorAll('input.data-input');
      target = pi[Math.min(colIdx, pi.length - 1)] ?? null;
    }
  } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
    const next = rows[rowIdx + 1];
    if (next) {
      const ni = next.querySelectorAll('input.data-input');
      target = ni[Math.min(colIdx, ni.length - 1)] ?? null;
    }
  } else if (e.key === 'ArrowLeft') {
    target = inputs[colIdx - 1] ?? null;
  } else if (e.key === 'ArrowRight') {
    target = inputs[colIdx + 1] ?? null;
  }

  if (target) {
    e.preventDefault();
    target.focus();
    target.select();
  }
});

// ── Storage sync entre abas (mantém histórico atualizado quando outra aba grava) ──
window.addEventListener('storage', async e => {
  // Tema, idioma, modelos e log da econometria não mudam o histórico
  if (/^slope/.test(e.key || '') || !(await isAuthenticated())) return;
  try { await loadHistory(); } catch (e) { /* ignore */ }
  try { await updateProfileStats(); } catch (e) { /* ignore */ }
});

// ── Bootstrap ──
document.addEventListener('DOMContentLoaded', () => {
  // Restore saved theme
  if (localStorage.getItem('slope-theme') === 'light') {
    document.documentElement.classList.add('light');
    const btn = document.getElementById('theme-toggle');
    if (btn) btn.textContent = '☀';
  }
  window.addEventListener('slope:lang', () => rethemeCharts());
  applyEnglish();
  mInitState();
  lgInitState();
  poInitRows();
  qrInitRows();
  rrInitRows();
  varInitRows();
  initFluxo();
  initMeusDados();
  initGlossario();
  initComentarios(); initRelatar(); initFinancas(); initPrevisao();
  initDeslize();
  initSalvar();
  initCelular();
  initInicio();
  initApresentar();
  initAtalhos();
  initAvisos();
  initRoteiro();
  initSemInternet();
  initEndereco();
  initAcessivel();
  tryRestoreSession();
});
