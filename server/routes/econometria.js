'use strict';

const express = require('express');
const rateLimit = require('../middleware/limite');
const { calcular } = require('../compute/fila');
const { PanelError } = require('../compute/panel');
const { fetchOfficial, sgsUrl } = require('../compute/importurl');

const router = express.Router();

// Cálculo puro (não lê nem grava dados no banco). O login é conferido em index.js, antes de ler o corpo.

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  message: { error: 'Muitas requisições. Tente novamente em instantes.' },
});

const handle = nome => (req, res) => calcular(res, nome, { dados: req.body?.dados, params: req.body?.params || {} }, { pesado: true });

router.post('/estimate', limiter, handle('eco/estimate'));
router.post('/glm', limiter, handle('eco/glm'));
router.post('/post', limiter, handle('eco/post'));
router.post('/rd', limiter, handle('eco/rd'));
router.post('/match', limiter, handle('eco/match'));
router.post('/transform', limiter, handle('eco/transform'));
router.post('/did', limiter, handle('eco/did'));
router.post('/iv', limiter, handle('eco/iv'));
router.post('/demand', limiter, handle('eco/demand'));
router.post('/did-cs', limiter, handle('eco/did-cs'));
router.post('/did-sa', limiter, handle('eco/did-sa'));
router.post('/synth', limiter, handle('eco/synth'));
router.post('/blp', limiter, handle('eco/blp'));
router.post('/screens', limiter, handle('eco/screens'));
router.post('/wild', limiter, handle('eco/wild'));
const importLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 40, message: { error: 'Muitas importações. Tente novamente em alguns minutos.' } });
router.post('/import-url', importLimiter, async (req, res) => {
  try {
    const p = (req.body && req.body.params) || {};
    const url = p.preset === 'sgs' ? sgsUrl(p) : p.url;
    res.json({ result: await fetchOfficial({ url }) });
  } catch (err) {
    if (err instanceof PanelError) return res.status(400).json({ error: err.message });
    console.error('[IMPORT-URL]', err);
    res.status(500).json({ error: 'Erro ao importar.' });
  }
});
router.post('/market', limiter, handle('eco/market'));

module.exports = router;
