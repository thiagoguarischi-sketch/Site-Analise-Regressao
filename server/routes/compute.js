'use strict';

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const rateLimit = require('../middleware/limite');
const { linkExists } = require('../services/analysesService');

const { compute, computeMultiple, DataError, SE_TYPES } = require('../compute/linear');
const { computeLogistic } = require('../compute/logistic');
const { computePolynomial } = require('../compute/polynomial');
const { computeAllQuantiles } = require('../compute/quantile');
const { computeRidge, computeLasso, computeOLS_rr, rrLambdaSweep, crossValidate, suggestLambda, computeRegularizedMulti } = require('../compute/regularized');
const { compareModels } = require('../compute/compare');
const { stCompute, garchCompute, varCompute } = require('../compute/timeSeries');
const { withTimeLimit, sarimaCompute, autoSarima } = require('../compute/sarima');
const { backtest } = require('../compute/backtest');
const { tQ } = require('../compute/statistics');

// ── Limites anti-DoS ───────────────────────────────────────────────────────
// params e tamanhos de array são limitados para evitar consumo descontrolado
// de CPU (inversão de matrizes gigantes, loops de iteração "infinitos").
function _checkLimits(params = {}, dados = {}) {
  const MAX_N = 5000, MAX_K = 60;
  // Só listas de números: um objeto { length: 1e9 } passaria pelos limites de tamanho abaixo
  const nums = v => Array.isArray(v) && v.length <= MAX_N && v.every(Number.isFinite);
  for (const key of ['xs', 'ys', 'Y', 'values']) if (dados[key] != null && Array.isArray(dados[key]) && dados[key].length > MAX_N) return 'Conjunto de dados excede o limite (máx. 5000 pontos).';
  for (const key of ['xs', 'ys', 'Y', 'values']) if (dados[key] != null && !nums(dados[key])) return 'Os dados precisam ser listas de números.';
  for (const key of ['Xs', 'matrix']) if (dados[key] != null && (!Array.isArray(dados[key]) || !dados[key].every(nums))) return 'Os dados precisam ser listas de números.';
  for (const key of ['labels', 'labelsList']) if (dados[key] != null && !Array.isArray(dados[key])) return 'Os rótulos precisam ser uma lista.';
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

const validXY = (Xs, Y, max) => Array.isArray(Xs) && Array.isArray(Y) && Xs.length >= 1 && Xs.length <= max && Xs.every(x => x.length === Y.length);

// ── Cálculo sem conta (modo demo) ──
// Não lê nem grava no banco. Travas: poucas linhas, nada pesado e cota por IP. Ao bater nelas,
// a resposta leva code 'login' e o site oferece entrar ou criar conta.
const DEMO_ROWS = 500, WINDOW = 15 * 60 * 1000;
const isPred = t => typeof t === 'string' && t.endsWith('_pred'); // previsões: contas de microssegundos, só cota global
const isHeavy = t => t === 'arima' || t === 'backtest' || t === 'compare';
const tipoOf = req => (req.body && req.body.tipo) || '';

function authOrDemo(req, res, next) {
  if (req.headers.authorization) return requireAuth(req, res, next);
  // Quem abre um link público refaz só a conta daquela análise, com a cota do próprio link
  const link = req.headers['x-slope-link'];
  if (link) { linkExists(link).then(ok => { if (ok) req.userId = `link:${link}`; else req.demo = true; next(); }).catch(() => { req.demo = true; next(); }); return; }
  req.demo = true; next();
}
const needLogin = (res, reason, error, status = 403) => res.status(status).json({ error, code: 'login', reason });
function demoLimits(req, res, next) {
  if (!req.demo) return next();
  const { params, dados } = req.body || {}, p = params || {}, d = dados || {};
  const rows = Math.max(0, ...['xs', 'ys', 'Y', 'values', 'matrix'].map(k => (Array.isArray(d[k]) ? d[k].length : 0)), ...(Array.isArray(d.Xs) ? d.Xs.slice(0, 60) : []).map(c => (Array.isArray(c) ? c.length : 0)));
  if (rows > DEMO_ROWS) return needLogin(res, 'linhas', `Sem conta, o limite é de ${DEMO_ROWS} linhas.`);
  if (tipoOf(req) === 'backtest' || (tipoOf(req) === 'arima' && p.auto)) return needLogin(res, 'recurso', 'Esta função precisa de conta.');
  next();
}
const demoQuota = (max, only) => rateLimit({ windowMs: WINDOW, max, skip: req => !req.demo || isPred(tipoOf(req)) || !only(tipoOf(req)), handler: (req, res) => needLogin(res, 'cota', 'Você atingiu o limite de cálculos sem conta.', 429) });
const userQuota = (max, only) => rateLimit({ windowMs: WINDOW, max, keyGenerator: req => `u:${req.userId}`, skip: req => req.demo || isPred(tipoOf(req)) || !only(tipoOf(req)), message: { error: 'Muitos cálculos em pouco tempo. Aguarde alguns minutos.' } });
// A tela polinomial compara os graus e faz 7 chamadas por análise: cota própria, 7 vezes maior
const guards = [authOrDemo, demoLimits,
  demoQuota(30, t => t !== 'polynomial'), demoQuota(210, t => t === 'polynomial'),
  userQuota(300, t => !isHeavy(t) && t !== 'polynomial'), userQuota(60, isHeavy)];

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
 *                    com vários X: dados: { Xs, Y }
 *   'compare'      — dados: { Xs, Y }
 *   'serie'        — dados: { values, labels? }, params: { modelo, windowSize, futureN }
 *   'arima'        — dados: { values, labels? }, params: { p, d, q, P, D, Q, s, drift, log, auto, futureN }
 *   'backtest'     — dados: { values }, params: { model, h, origins, ...parâmetros do modelo }
 *   'garch'        — dados: { values, labels? }, params: { futureN }
 *   'var'          — dados: { matrix, labelsList }, params: { p, futureN, varNames? }
 */
router.post('/analyze', ...guards, (req, res) => {
  try {
    const { tipo } = req.body, params = req.body.params || {}, dados = req.body.dados || {};

    if (!tipo) return res.status(400).json({ error: 'Campo "tipo" obrigatório.' });

    const limitErr = _checkLimits(params, dados);
    if (limitErr) return res.status(400).json({ error: limitErr });

    const budget = req.demo ? 3000 : 10000; // ms de cálculo por pedido
    let result;

    switch (tipo) {
      case 'linear': {
        const { xs, ys } = dados;
        if (!xs || !ys || xs.length < 3) return res.status(400).json({ error: 'Dados insuficientes para regressão linear.' });
        result = compute(xs, ys, SE_TYPES.includes(params.se) ? params.se : 'classic');
        break;
      }

      case 'multiple': {
        const { Xs, Y } = dados;
        if (!Xs || !Y) return res.status(400).json({ error: 'Dados inválidos para regressão múltipla.' });
        result = computeMultiple(Xs, Y, SE_TYPES.includes(params.se) ? params.se : 'classic');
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
        if (dados.Xs) {
          const { Xs, Y } = dados;
          if (!validXY(Xs, Y, 20)) return res.status(400).json({ error: 'Dados inválidos. Use até 20 variáveis X.' });
          if (Y.length < 5) return res.status(400).json({ error: 'São necessárias ao menos 5 linhas.' });
          if (!(Number(lambda) >= 0)) return res.status(400).json({ error: 'λ deve ser zero ou maior.' });
          result = computeRegularizedMulti(Xs, Y, Number(lambda));
          break;
        }
        if (!xs || !ys || xs.length < 3) return res.status(400).json({ error: 'Dados insuficientes.' });
        if (new Set(xs).size < 2 || new Set(ys).size < 2) throw new DataError('X e Y precisam variar.');
        const ridge = computeRidge(xs, ys, lambda);
        const lasso = computeLasso(xs, ys, lambda);
        const ols = computeOLS_rr(xs, ys);
        const sweepRidge = rrLambdaSweep(xs, ys, 'ridge'), sweepLasso = rrLambdaSweep(xs, ys, 'lasso');
        result = { ridge, lasso, ols, sweep: type === 'lasso' ? sweepLasso : sweepRidge, sweepRidge, sweepLasso, cv: crossValidate(xs, ys, lambda), best: suggestLambda(xs, ys) };
        break;
      }

      case 'compare': {
        const { Xs, Y } = dados;
        if (!validXY(Xs, Y, 8)) return res.status(400).json({ error: 'Dados inválidos. Use de 1 a 8 variáveis X.' });
        result = compareModels(Xs, Y);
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
        result = withTimeLimit(budget, () => (auto ? autoSarima(values, { s: orders.s || 1, log: !!orders.log }, futureN) : sarimaCompute(values, orders, futureN)));
        if (labels) result.labels = labels;
        break;
      }

      case 'backtest': {
        if (!Array.isArray(dados.values) || !dados.values.every(Number.isFinite)) return res.status(400).json({ error: 'Dados inválidos para o teste.' });
        result = withTimeLimit(budget, () => backtest(dados.values, params));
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
        // Com erros robustos, V já é a covariância (colunas centradas nas médias) e entra no lugar de se²·(X'X)⁻¹
        const { V, means } = params, row = V && means ? [1, ...xVals.map((v, j) => v - means[j])] : xRow, M = V && means ? V : XtXinv;
        let varMean = 0;
        row.forEach((xi, i) => row.forEach((xj, j) => { varMean += xi * M[i][j] * xj; }));
        if (M === V) varMean /= se * se;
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
