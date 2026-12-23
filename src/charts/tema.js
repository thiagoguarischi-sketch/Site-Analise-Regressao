// Um só lugar para tema e idioma dos gráficos: vale para todos os módulos, na criação e na troca de tema.

import { gridColor, tickColor } from './baseChart.js';

const NEUTRAL = ['#9B9AB8', 'rgba(0,0,0,.6)'], GRID = ['#1E1E2E', 'rgba(255,255,255,.1)', 'rgba(0,0,0,.13)'];

const EN = {
  'Dados': 'Data', 'Regressão': 'Regression', 'IP 95%': '95% PI', 'IC 95%': '95% CI', 'IP 95% (inf)': '95% PI (low)', 'IC 95% (inf)': '95% CI (low)',
  'IC 95% Sup': '95% CI High', 'IC 95% Prev.': '95% CI Fcst', 'Valores Ajustados': 'Fitted Values', 'Resíduos': 'Residuals', 'Quantis Teóricos': 'Theoretical Quantiles',
  'Quantis Amostrais': 'Sample Quantiles', 'Ŷ (Ajustado)': 'Ŷ (Fitted)', 'Linha ideal': 'Ideal line', 'Aleatório': 'Random', 'FPR (1-Especificidade)': 'FPR (1-Specificity)',
  'TPR (Sensibilidade)': 'TPR (Sensitivity)', 'Observação': 'Observation', 'Prob. Predita': 'Predicted Prob.', 'Resíduo Deviance': 'Deviance Residual', 'Calibração': 'Calibration',
  'Prob. Média Predita': 'Mean Predicted Prob.', 'Freq. Observada': 'Observed Freq.', 'Série original': 'Original series', 'Tendência': 'Trend', 'Projeção': 'Projection',
  'Observado': 'Observed', 'Ajustado': 'Fitted', 'Previsão': 'Forecast', 'Nível esperado (μ)': 'Expected level (μ)',
};
const tr = s => (typeof s !== 'string' ? s : EN[s] ?? s.replace(/^Polinômio Grau /, 'Polynomial Degree ').replace(/ \(Observado\)$/, ' (Observed)').replace(/ \(prev\.\)$/, ' (fcst)'));

const line = c => { // brancos e pretos translúcidos trocam com o fundo
  const m = typeof c === 'string' && c.match(/^rgba\((?:255,\s*255,\s*255|0,\s*0,\s*0),\s*([\d.]+)\)$/);
  return m ? `rgba(${document.documentElement.classList.contains('light') ? '0,0,0' : '255,255,255'},${m[1]})` : c;
};
const ink = c => (NEUTRAL.includes(c) ? tickColor() : c);

function apply(chart, translate) {
  const o = chart.config.options, en = translate && localStorage.getItem('slope-lang') === 'en';
  Object.values(o.scales || {}).forEach(s => {
    if (s.grid && GRID.includes(s.grid.color)) s.grid.color = gridColor();
    if (s.ticks) s.ticks.color = ink(s.ticks.color);
    if (s.title) { s.title.color = ink(s.title.color); if (en) s.title.text = tr(s.title.text); }
  });
  const lab = o.plugins?.legend?.labels;
  if (lab) lab.color = ink(lab.color);
  chart.config.data.datasets.forEach(d => { d.borderColor = line(d.borderColor); if (en) d.label = tr(d.label); });
}

if (window.Chart) window.Chart.register({ id: 'slope-tema', beforeInit: chart => apply(chart, true) });

// Eixos e balões: vírgula em português, ponto em inglês
const locale = () => { if (window.Chart) window.Chart.defaults.locale = localStorage.getItem('slope-lang') === 'en' ? 'en-US' : 'pt-BR'; };
locale();

export function rethemeCharts() {
  locale();
  Object.values(window.Chart?.instances || {}).forEach(c => { apply(c, false); c.update('none'); });
}
