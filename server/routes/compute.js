'use strict';

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const rateLimit = require('../middleware/limite');
const { linkExists } = require('../services/analysesService');

const { calcular } = require('../compute/fila');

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
 *   'capm'         — dados: { ys, xs, values }, params: { perYear, window }
 *   'carteira'     — dados: { matrix }, params: { cap, rf, perYear, weights, train }
 *   'evento'       — dados: { ys, xs, labels }, params: { date, pre, post, est, gap }
 *   'sazonal'      — dados: { values }, params: { period, log, robust }
 *   'quebra'       — dados: { Y, Xs }, params: { at, hac }
 */
router.post('/analyze', ...guards, async (req, res) => {
  const { tipo } = req.body || {}, params = req.body?.params || {}, dados = req.body?.dados || {};
  if (!tipo) return res.status(400).json({ error: 'Campo "tipo" obrigatório.' });
  const limitErr = _checkLimits(params, dados);
  if (limitErr) return res.status(400).json({ error: limitErr });

  const budget = req.demo ? 3000 : 10000; // ms de cálculo por pedido
  await calcular(res, 'analise', { tipo, params, dados, budget }, { pesado: isHeavy(tipo) });
});

module.exports = router;
