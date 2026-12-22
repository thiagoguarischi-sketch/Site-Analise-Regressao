'use strict';

const express = require('express');
const rateLimit = require('../middleware/limite');
const { requireAuth } = require('../middleware/auth');
const { fitPD } = require('../compute/credit');
const { fitScorecard } = require('../compute/scorecard');
const { expectedLoss } = require('../compute/loss');
const { unexpectedLoss } = require('../compute/capital');
const { scorePortfolio } = require('../compute/scoring');
const { stressTest } = require('../compute/stress');
const { PanelError } = require('../compute/panel');

const router = express.Router();

// Cálculo puro (não lê nem grava dados no banco). Mesma regra da econometria:
// em produção exige login; em uso local aceita sem login (modo demo).
function authUnlessLocal(req, res, next) {
  if (process.env.NODE_ENV === 'production') return requireAuth(req, res, next);
  next();
}

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: { error: 'Muitas requisições. Tente novamente em instantes.' },
});

const handle = fn => (req, res) => {
  try {
    const { dados, params } = req.body || {};
    res.json({ result: fn(dados, params || {}) });
  } catch (err) {
    if (err instanceof PanelError) return res.status(400).json({ error: err.message });
    console.error('[CREDITO]', err);
    res.status(500).json({ error: 'Erro interno no cálculo.' });
  }
};

router.post('/pd', limiter, authUnlessLocal, handle(fitPD));
router.post('/scorecard', limiter, authUnlessLocal, handle(fitScorecard));
router.post('/perda', limiter, authUnlessLocal, handle(expectedLoss));
router.post('/capital', limiter, authUnlessLocal, handle(unexpectedLoss));
router.post('/pontuar', limiter, authUnlessLocal, handle(scorePortfolio));
router.post('/estresse', limiter, authUnlessLocal, handle(stressTest));

module.exports = router;
