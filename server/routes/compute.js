'use strict';

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');

const { compute, computeMultiple, DataError } = require('../compute/linear');
const { computeLogistic } = require('../compute/logistic');
const { computePolynomial } = require('../compute/polynomial');
const { computeAllQuantiles } = require('../compute/quantile');
const { computeRidge, computeLasso, computeOLS_rr, rrLambdaSweep, crossValidate, suggestLambda } = require('../compute/regularized');
const { stCompute, garchCompute, varCompute } = require('../compute/timeSeries');
const { sarimaCompute, autoSarima } = require('../compute/sarima');
const { backtest } = require('../compute/backtest');
const { tQ } = require('../compute/statistics');

// ── Limites anti-DoS ───────────────────────────────────────────────────────
// params e tamanhos de array são limitados para evitar consumo descontrolado
// de CPU (inversão de matrizes gigantes, loops de iteração "infinitos").
function _checkLimits(params = {}, dados = {}) {
  const MAX_N = 5000, MAX_K = 60;
  const len = v => (Array.isArray(v) ? v.length : 0);

  for (const key of ['xs', 'ys', 'Y', 'values', 'labels', 'labelsList']) {
    if (len(dados[key]) > MAX_N) return 'Conjunto de dados excede o limite (máx. 5000 pontos).';
  }
  if (Array.isArray(dados.Xs)) {
    if (dados.Xs.length > MAX_K) return 'Número de variáveis excede o limite (máx. 60).';
    for (const col of dados.Xs) if (len(col) > MAX_N) return 'Conjunto de dados excede o limite.';
  }
  if (Array.isArray(dados.matrix)) {
    if (dados.matrix.length > MAX_N) return 'Conjunto de dados excede o limite.';
    for (const row of dados.matrix) if (len(row) > MAX_K) return 'Número de variáveis excede o limite (máx. 60).';
  }

  // Vetores/matrizes em params (usados nas predições) — limita custo O(n²/n³).
  for (const v of Object.values(params)) {
    if (Array.isArray(v) && v.length > 200) return 'Parâmetro excede o tamanho permitido.';
  }

  // Aceita número ou string numérica; rejeita não-numérico e fora do intervalo.
  const inRange = (v, lo, hi) => {
    if (v == null || v === '') return true;
    const n = Number(v);
    return Number.isFinite(n) && n >= lo && n <= hi;
  };
  if (!inRange(params.degree, 1, 12))       return 'Parâmetro "degree" deve estar entre 1 e 12.';
  if (!inRange(params.maxIter, 1, 100000))  return 'Parâmetro "maxIter" deve estar entre 1 e 100000.';
  if (!inRange(params.iters, 1, 100000))    return 'Parâmetro "iters" deve estar entre 1 e 100000.';
  // p = 0 é válido no ARIMA; no VAR o mínimo é 1
  if (!inRange(params.p, 0, 20))            return 'Parâmetro "p" deve estar entre 0 e 20.';
  if (!inRange(params.d, 0, 3))             return 'Parâmetro "d" deve estar entre 0 e 3.';
  if (!inRange(params.q, 0, 20))            return 'Parâmetro "q" deve estar entre 0 e 20.';
  if (!inRange(params.futureN, 1, 500))     return 'Parâmetro "futureN" deve estar entre 1 e 500.';
  if (!inRange(params.windowSize, 1, 1000)) return 'Parâmetro "windowSize" inválido.';
  if (Array.isArray(params.taus) && params.taus.length > 25) return 'Número de quantis excede o limite.';
  return null;
}

/**
 * POST /api/analyze
 * Body: { tipo, params, dados }
 * Response: { result }
 *
 * tipo values and expected params/dados shapes:
 *   'linear'       — dados: { xs, ys }
 *   'multiple'     — dados: { Xs, Y }
 *   'logistic'     — dados: { Xs, Y }
 *   'polynomial'   — dados: { xs, ys }, params: { degree }
 *   'quantile'     — dados: { xs, ys }, params: { taus }
 *   'ridge'        — dados: { xs, ys }, params: { lambda }
 *   'lasso'        — dados: { xs, ys }, params: { lambda }
 *   'regularized'  — dados: { xs, ys }, params: { lambda, type }
 *   'serie'        — dados: { values, labels? }, params: { modelo, windowSize, futureN }
 *   'arima'        — dados: { values, labels? }, params: { p, d, q, P, D, Q, s, drift, log, auto, futureN }
 *   'backtest'     — dados: { values }, params: { model, h, origins, ...parâmetros do modelo }
 *   'garch'        — dados: { values, labels? }, params: { futureN }
 *   'var'          — dados: { matrix, labelsList }, params: { p, futureN, varNames? }
 */
router.post('/analyze', requireAuth, (req, res) => {
  try {
    const { tipo, params = {}, dados = {} } = req.body;

    if (!tipo) return res.status(400).json({ error: 'Campo "tipo" obrigatório.' });

    const limitErr = _checkLimits(params, dados);
    if (limitErr) return res.status(400).json({ error: limitErr });

    let result;

    switch (tipo) {
      case 'linear': {
        const { xs, ys } = dados;
        if (!xs || !ys || xs.length < 3) return res.status(400).json({ error: 'Dados insuficientes para regressão linear.' });
        result = compute(xs, ys);
        break;
      }

      case 'multiple': {
        const { Xs, Y } = dados;
        if (!Xs || !Y) return res.status(400).json({ error: 'Dados inválidos para regressão múltipla.' });
        result = computeMultiple(Xs, Y);
        if (!result) return res.status(422).json({ error: 'Matriz singular. Verifique multicolinearidade.' });
        break;
      }

      case 'logistic': {
        const { Xs, Y } = dados;
        if (!Xs || !Y) return res.status(400).json({ error: 'Dados inválidos para regressão logística.' });
        result = computeLogistic(Xs, Y);
        break;
      }

      case 'polynomial': {
        const { xs, ys } = dados;
        const degree = params.degree || 2;
        if (!xs || !ys || xs.length < degree + 2) return res.status(400).json({ error: 'Dados insuficientes para regressão polinomial.' });
        result = computePolynomial(xs, ys, degree);
        if (!result) return res.status(422).json({ error: 'Não foi possível ajustar o polinômio.' });
        break;
      }

      case 'quantile': {
        const { xs, ys } = dados;
        const { taus } = params;
        if (!xs || !ys) return res.status(400).json({ error: 'Dados inválidos para regressão quantílica.' });
        result = computeAllQuantiles(xs, ys, taus || [0.1, 0.25, 0.5, 0.75, 0.9]);
        break;
      }

      case 'ridge': {
        const { xs, ys } = dados;
        const lambda = params.lambda ?? 0.1;
        if (!xs || !ys || xs.length < 3) return res.status(400).json({ error: 'Dados insuficientes.' });
        result = computeRidge(xs, ys, lambda);
        break;
      }

      case 'lasso': {
        const { xs, ys } = dados;
        const { lambda = 0.1 } = params;
        if (!xs || !ys || xs.length < 3) return res.status(400).json({ error: 'Dados insuficientes.' });
        result = computeLasso(xs, ys, lambda);
        break;
      }

      case 'regularized': {
        const { xs, ys } = dados;
        const { lambda = 0.1, type = 'ridge' } = params;
        if (!xs || !ys || xs.length < 3) return res.status(400).json({ error: 'Dados insuficientes.' });
        if (new Set(xs).size < 2 || new Set(ys).size < 2) throw new DataError('X e Y precisam variar.');
        const ridge = computeRidge(xs, ys, lambda);
        const lasso = computeLasso(xs, ys, lambda);
        const ols = computeOLS_rr(xs, ys);
        const sweepRidge = rrLambdaSweep(xs, ys, 'ridge'), sweepLasso = rrLambdaSweep(xs, ys, 'lasso');
        result = { ridge, lasso, ols, sweep: type === 'lasso' ? sweepLasso : sweepRidge, sweepRidge, sweepLasso, cv: crossValidate(xs, ys, lambda), best: suggestLambda(xs, ys) };
        break;
      }

      case 'serie': {
        const { values, labels } = dados;
        const { windowSize = 3, futureN = 6 } = params;
        if (!values || values.length < 6) return res.status(400).json({ error: 'Mínimo 6 períodos para série temporal.' });
        result = stCompute(values, windowSize, futureN);
        if (labels) result.labels = labels;
        break;
      }

      case 'arima': {
        const { values, labels } = dados;
        const { auto = false, futureN = 6, ...orders } = params;
        if (!Array.isArray(values) || !values.every(Number.isFinite)) return res.status(400).json({ error: 'Dados inválidos para ARIMA.' });
        result = auto ? autoSarima(values, { s: orders.s || 1, log: !!orders.log }, futureN) : sarimaCompute(values, orders, futureN);
        if (labels) result.labels = labels;
        break;
      }

      case 'backtest': {
        if (!Array.isArray(dados.values) || !dados.values.every(Number.isFinite)) return res.status(400).json({ error: 'Dados inválidos para o teste.' });
        result = backtest(dados.values, params);
        break;
      }

      case 'garch': {
        const { values, labels } = dados;
        const { futureN = 6 } = params;
        if (!values || values.length < 10) return res.status(400).json({ error: 'GARCH requer pelo menos 10 períodos.' });
        result = garchCompute(values, futureN);
        if (labels) result.labels = labels;
        break;
      }

      case 'var': {
        const { matrix, labelsList } = dados;
        const { futureN = 6, varNames } = params;
        const p = Math.max(1, params.p || 1);
        if (!matrix || !matrix.length) return res.status(400).json({ error: 'Dados inválidos para VAR.' });
        result = varCompute(matrix, labelsList || [], p, futureN, varNames);
        if (!result) return res.status(422).json({ error: 'Matriz singular — reduza p ou adicione mais dados.' });
        break;
      }

      case 'linear_pred': {
        const { xNew, conf = 0.95, b0, b1, se, n, xm, Sxx } = params;
        if (xNew === undefined || !isFinite(xNew)) return res.status(400).json({ error: 'xNew inválido.' });
        const alpha = 1 - conf;
        const tVal = tQ(1 - alpha / 2, n - 2);
        const yhat = b0 + b1 * xNew;
        const seIC = se * Math.sqrt(1 / n + (xNew - xm) ** 2 / Sxx);
        const seIP = se * Math.sqrt(1 + 1 / n + (xNew - xm) ** 2 / Sxx);
        result = {
          yhat,
          icLo: yhat - tVal * seIC, icHi: yhat + tVal * seIC,
          ipLo: yhat - tVal * seIP, ipHi: yhat + tVal * seIP,
          tVal, conf,
        };
        break;
      }

      case 'multiple_pred': {
        const { xVals, conf = 0.95, beta, se, df_resid, XtXinv } = params;
        if (!xVals || !beta || !XtXinv) return res.status(400).json({ error: 'Parâmetros inválidos.' });
        const alpha = 1 - conf;
        const tVal = tQ(1 - alpha / 2, df_resid);
        const xRow = [1, ...xVals];
        let varMean = 0;
        xRow.forEach((xi, i) => xRow.forEach((xj, j) => { varMean += xi * XtXinv[i][j] * xj; }));
        const yhat = xRow.reduce((s, v, j) => s + v * beta[j], 0);
        result = {
          yhat,
          icLo: yhat - tVal * se * Math.sqrt(varMean),
          icHi: yhat + tVal * se * Math.sqrt(varMean),
          ipLo: yhat - tVal * se * Math.sqrt(1 + varMean),
          ipHi: yhat + tVal * se * Math.sqrt(1 + varMean),
          tVal, conf,
        };
        break;
      }

      case 'poly_pred': {
        // Com center/scale os coeficientes são os da variável padronizada (previsão sem perda de precisão)
        const { xNew, beta, se, df_resid, degree, XtXinv, center = 0, scale = 1 } = params;
        if (xNew === undefined || !beta || !XtXinv) return res.status(400).json({ error: 'Parâmetros inválidos.' });
        const tVal = tQ(0.975, df_resid);
        const u = (xNew - center) / scale;
        const yhat = beta.reduce((s, b, j) => s + b * Math.pow(u, j), 0);
        const xRow = Array.from({ length: degree + 1 }, (_, j) => Math.pow(u, j));
        let varMean = 0;
        xRow.forEach((xi, i) => xRow.forEach((xj, j) => { varMean += xi * XtXinv[i][j] * xj; }));
        result = {
          yhat,
          ipLo: yhat - tVal * se * Math.sqrt(1 + varMean),
          ipHi: yhat + tVal * se * Math.sqrt(1 + varMean),
          tVal,
        };
        break;
      }

      default:
        return res.status(400).json({ error: `Tipo de análise desconhecido: ${tipo}` });
    }

    res.json({ result });
  } catch (err) {
    // Problema nos dados do usuário: devolve a explicação
    if (err instanceof DataError) return res.status(422).json({ error: err.message });
    console.error('[compute]', err.message);
    res.status(500).json({ error: 'Erro interno ao executar análise.' });
  }
});

module.exports = router;
