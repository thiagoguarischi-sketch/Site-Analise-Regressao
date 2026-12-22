'use strict';
/**
 * Teste de previsão com origem móvel: esconde o fim da série, prevê e compara com o que ocorreu.
 * O modelo é reestimado em cada origem, só com o passado. No automático, as ordens são escolhidas
 * no menor conjunto de treino, para que nenhum período de teste influencie a escolha.
 */
const { mean } = require('./utils');
const { DataError } = require('./linear');
const { stCompute } = require('./timeSeries');
const { sarimaCompute, autoSarima } = require('./sarima');

const ORDER_KEYS = ['p', 'd', 'q', 'P', 'D', 'Q', 's', 'drift', 'log'];

function backtest(values, { model = 'arima', h = 6, origins = 3, auto = false, windowSize = 3, ...orders } = {}) {
  const n = values.length;
  if (!Number.isInteger(h) || h < 1 || h > 60) throw new DataError('O horizonte do teste deve ficar entre 1 e 60 períodos.');
  if (!Number.isInteger(origins) || origins < 1 || origins > 5) throw new DataError('O número de testes deve ficar entre 1 e 5.');
  const s = model === 'arima' ? (orders.s || 1) : Math.max(2, windowSize);
  const n0 = n - h * origins, min = Math.max(10, 2 * s);
  if (n0 < min) throw new DataError(`Sobrariam ${Math.max(0, n0)} períodos para estimar; o mínimo é ${min}. Reduza o horizonte ou o número de testes.`);

  let fitted = null;
  const forecast = train => {
    if (model !== 'arima') {
      const r = stCompute(train, windowSize, h);
      return { pred: r.projValues };
    }
    const r = fitted ? sarimaCompute(train, fitted, h) : auto ? autoSarima(train, { s, log: !!orders.log }, h) : sarimaCompute(train, orders, h);
    if (!fitted) fitted = Object.fromEntries(ORDER_KEYS.map(k => [k, r[k]]));
    return { pred: r.forecastY, lo: r.ciLower, hi: r.ciUpper };
  };

  const points = [];
  for (let k = 0; k < origins; k++) {
    const end = n0 + k * h, train = values.slice(0, end), f = forecast(train);
    const last = train[end - 1], slope = (last - train[0]) / (end - 1);
    for (let i = 0; i < h; i++) {
      points.push({
        t: end + i, origin: k, step: i + 1, actual: values[end + i], pred: f.pred[i],
        lo: f.lo ? f.lo[i] : null, hi: f.hi ? f.hi[i] : null,
        naive: last, snaive: s > 1 ? train[end - s + (i % s)] : null, drift: last + slope * (i + 1),
      });
    }
  }

  // MASE: erro médio dividido pelo erro, dentro do treino, de repetir o valor de s períodos antes (Hyndman e Koehler, 2006)
  const train = values.slice(0, n0);
  const scale = mean(train.slice(s).map((v, i) => Math.abs(v - train[i])));
  const score = key => {
    const e = points.map(p => p.actual - p[key]);
    const mae = mean(e.map(Math.abs));
    return {
      mae, rmse: Math.sqrt(mean(e.map(v => v * v))), bias: mean(e),
      mape: points.every(p => p.actual !== 0) ? 100 * mean(e.map((v, i) => Math.abs(v / points[i].actual))) : null,
      mase: scale > 0 ? mae / scale : null,
    };
  };
  const keys = ['pred', 'naive', ...(s > 1 ? ['snaive'] : []), 'drift'];
  const metrics = Object.fromEntries(keys.map(k => [k, score(k)]));
  const best = keys.slice(1).reduce((a, b) => (metrics[b].rmse < metrics[a].rmse ? b : a));
  const base = metrics[best].rmse, ratio = base > 0 ? metrics.pred.rmse / base : null;
  const inside = points[0].lo == null ? null : points.filter(p => p.actual >= p.lo && p.actual <= p.hi).length;
  return {
    model, h, origins, s, auto: !!auto && model === 'arima', orders: fitted, windowSize: model === 'arima' ? null : windowSize,
    n, trainMin: n0, points, metrics, best, ratio, inside, total: points.length,
    // Diferenças de até 5% no RMSE são tratadas como empate
    verdict: ratio == null ? 'worse' : ratio < 0.95 ? 'better' : ratio > 1.05 ? 'worse' : 'tie',
  };
}

module.exports = { backtest };
