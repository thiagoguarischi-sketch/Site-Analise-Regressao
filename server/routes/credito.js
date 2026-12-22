'use strict';

const express = require('express');
const rateLimit = require('../middleware/limite');
const { fitPD } = require('../compute/credit');
const { fitScorecard } = require('../compute/scorecard');
const { expectedLoss } = require('../compute/loss');
const { unexpectedLoss } = require('../compute/capital');
const { scorePortfolio } = require('../compute/scoring');
const { stressTest } = require('../compute/stress');
const { PanelError } = require('../compute/panel');

const router = express.Router();

// Cálculo puro (não lê nem grava dados no banco). O login é conferido em index.js, antes de ler o corpo.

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

router.post('/pd', limiter, handle(fitPD));
router.post('/scorecard', limiter, handle(fitScorecard));
router.post('/perda', limiter, handle(expectedLoss));
router.post('/capital', limiter, handle(unexpectedLoss));
router.post('/pontuar', limiter, handle(scorePortfolio));
router.post('/estresse', limiter, handle(stressTest));

module.exports = router;
