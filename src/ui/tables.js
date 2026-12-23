// Listagem do histórico e estatísticas do perfil — leitura via BFF.

import { fetchAnalyses } from '../services/analysisService.js';
import { isAuthenticated } from '../services/supabaseService.js';
import { en } from '../core/en.js';
import { savedKind } from './conta.js';
import { mountHistory } from './historico.js';
import { historyEmpty } from './vazio.js';
import { arimaName, esc, L, fmt, fmtDate, safeId, dec } from '../core/utils.js';

export async function loadHistory() {
  const historyContainer = document.getElementById('history-list');
  if (!historyContainer) return;

  const logged = await isAuthenticated();
  document.getElementById('cloud-banner').style.display = logged ? 'flex' : 'none';
  if (!logged) {
    historyContainer.innerHTML = historyEmpty(false); mountHistory(null);
    return;
  }
  historyContainer.innerHTML = `<p style="color:var(--txt3);font-size:13px">${window.t('hist-loading')}</p>`;

  try {
    const analyses = await fetchAnalyses();

    const badge = document.getElementById('hbadge');
    if (badge) { badge.textContent = analyses.length; badge.style.display = analyses.length ? 'inline' : 'none'; }

    if (!analyses || analyses.length === 0) {
      historyContainer.innerHTML = historyEmpty(true); mountHistory([]);
      return;
    }

    historyContainer.innerHTML = '';

    const num = (v, d) => (Number.isFinite(v) ? dec(v.toFixed(d)) : '—'); // valor ausente ou adulterado não pode derrubar a lista
    analyses.forEach(a => {
      // Defesa em profundidade: coage campos numéricos exibidos crus —
      // valores não numéricos (dados adulterados) são escapados.
      const _dd = a.dados || {};
      ['n', 'k', 'p', 'd', 'q', 'degree', 'lambda'].forEach(f => {
        if (_dd[f] != null && typeof _dd[f] !== 'number') _dd[f] = esc(_dd[f]);
      });
      const lang = localStorage.getItem('slope-lang') || 'pt';
      const locale = lang === 'pt' ? 'pt-BR' : 'en-US';
      const dataFormatada = new Date(a.created_at).toLocaleString(locale);
      const isSimples = a.tipo === 'simples';
      const isLogistica = a.tipo === 'logistica';
      const isPolinomial = a.tipo === 'polinomial';
      const isSerie = a.tipo === 'serie';
      const isQuantilica = a.tipo === 'quantilica';
      const isRegularizada = a.tipo === 'regularizada';
      const isCredito = a.tipo === 'risco_credito';
      const isReport = a.tipo === 'relatorio';
      const isBase = a.tipo === 'base';
      const isBuilt = a.tipo === 'construtor', built = isBuilt ? savedKind(a.dados) : [];

      const serieModelo = isSerie ? (a.dados?.modelo ?? 'classic') : null;

      const r2Val = isCredito
        ? (Number.isFinite((a.dados?.test || a.dados?.train)?.auc) ? dec((a.dados.test || a.dados.train).auc.toFixed(3)) : '—')
        : isSimples
        ? num(a.dados?.r2, 3)
        : isLogistica
          ? num(a.dados?.mcFaddenR2, 3)
          : isSerie
            ? (serieModelo === 'var' || serieModelo === 'arima' || serieModelo === 'garch'
                ? num(a.dados?.aic, 2)
                : (Number.isFinite(a.dados?.cv) ? num(a.dados.cv, 1) + '%' : '—'))
            : isQuantilica
              ? fmt(a.dados?.pinballLosses?.['0.5'] ?? a.dados?.quantisSalvos?.[0]?.pinballLoss)
              : isRegularizada
                ? num(a.dados?.ridge?.r2, 3)
                : num(a.dados?.r2adj, 3);

      const r2Label = isCredito ? 'AUC' : isSimples ? 'R²'
                    : isLogistica ? 'R²McF'
                    : isSerie
                      ? (serieModelo === 'var' || serieModelo === 'arima' || serieModelo === 'garch' ? 'AIC' : 'CV')
                    : isQuantilica ? `PB(${dec(a.dados?.pinballLosses?.['0.5'] != null ? '0.5' : esc(a.dados?.quantisSalvos?.[0]?.tau ?? '0.5'))})`
                    : isRegularizada ? 'R²(Ridge)'
                    : 'R² adj';

      const badgeClass = isReport || isBuilt || isBase ? 'history-badge-serie' : isCredito ? 'history-badge-credito' : isSimples ? 'history-badge-simples'
                       : isLogistica ? 'history-badge-logistica'
                       : isPolinomial ? 'history-badge-polinomial'
                       : isSerie ? 'history-badge-serie'
                       : isQuantilica ? 'history-badge-quantilica'
                       : isRegularizada ? 'history-badge-regularizada'
                       : 'history-badge-multipla';

      const tipoLabel = isBase ? L('Base de dados', 'Dataset') : isBuilt ? L('Construtor', 'Builder') : isReport ? L('Relatório', 'Report') : isCredito ? 'Risco de Crédito (PD)' : isSimples ? window.t('hist-tipo-simples')
                      : isLogistica ? window.t('hist-tipo-logistica')
                      : isPolinomial ? `${window.t('hist-tipo-polinomial')} ${a.dados?.degree ?? '?'}`
                      : isSerie
                        ? (serieModelo === 'var'
                            ? `VAR(${a.dados?.p ?? '?'}) – ${a.dados?.k ?? '?'} var.`
                            : serieModelo === 'arima'
                              ? esc(arimaName(a.dados))
                              : serieModelo === 'garch'
                                ? 'GARCH(1,1)'
                                : window.t('hist-tipo-serie'))
                      : isQuantilica ? window.t('hist-tipo-quantilica')
                      : isRegularizada ? `${window.t('hist-tipo-regularizada')} (λ=${dec(a.dados?.lambda) ?? '?'})`
                      : window.t('hist-tipo-multipla');

      const card = document.createElement('div');
      card.className = 'history-item';
      card.id = `hitem-${a.id}`;
      card.innerHTML = `
        <span class="history-badge ${badgeClass}">${tipoLabel}</span>
        <div class="history-title">${esc(a.nome)}</div>
        <div class="history-desc">${isBase ? `${esc(a.dados?.n ?? '—')} ${L('linhas', 'rows')} &nbsp;•&nbsp; ${esc((a.dados?.cols || []).slice(0, 8).join(', '))}` : isBuilt ? `${esc(en(built[0]))} &nbsp;•&nbsp; Y: ${esc(built[1])}${built[2] === '–' ? '' : ` &nbsp;•&nbsp; n = ${esc(built[2])}`}` : isReport ? `${Array.isArray(_dd.items) ? _dd.items.length : 0} ${L('resultado(s)', 'result(s)')}` : `${r2Label} = <b style="color:var(--y)">${r2Val}</b> &nbsp;•&nbsp; n = ${a.dados?.n ?? '—'}`}</div>
        <div class="history-date">${window.t('hist-saved-on')} ${dataFormatada}</div>
        <div class="history-actions">
          <button class="btn-primary" style="font-size:12px;padding:6px 14px" onclick="viewAnalysis('${safeId(a.id)}')">🔍 ${window.t('hist-btn-view')}</button>
          <button class="btn-ghost" style="font-size:12px;padding:6px 14px" onclick="editAnalysis('${safeId(a.id)}')">✏️ ${isBase || isReport || isBuilt ? L('Abrir', 'Open') : window.t('hist-btn-edit')}</button>
          <button class="btn-ghost" style="font-size:12px;padding:6px 14px" data-h="more" aria-expanded="false">⋯ ${L('Mais', 'More')}</button>
          <button class="btn-ghost" style="font-size:12px;padding:6px 14px;border-color:rgba(255,107,107,.3);color:var(--acc)" onclick="deleteAnalysis('${safeId(a.id)}')">🗑 ${window.t('hist-btn-delete')}</button>
        </div>
      `;
      historyContainer.appendChild(card);
    });
    mountHistory(analyses);
  } catch (err) {
    console.error('Erro ao carregar histórico:', err);
    historyContainer.innerHTML = `<p style="color:var(--acc);font-size:13px">${window.t('hist-error')}</p>`;
  }
}

export async function updateProfileStats() {
  try {
    const list = (await isAuthenticated()) ? await fetchAnalyses() : [];
    document.getElementById('stat-total').textContent = list.length;
    if (list.length) {
      // Só regressões com R²; logística, séries e quantílica usam outras medidas
      const r2s = list.map(a => (a.tipo === 'simples' ? a.dados?.r2 : a.dados?.r2adj)).filter(Number.isFinite);
      document.getElementById('stat-r2').textContent = r2s.length ? fmt(Math.max(...r2s)) : '—';
      document.getElementById('stat-last').textContent = fmtDate(list[0].created_at);
    } else {
      document.getElementById('stat-r2').textContent = '—';
      document.getElementById('stat-last').textContent = '—';
    }
  } catch (e) {
    console.warn('updateProfileStats error:', e);
  }
}
