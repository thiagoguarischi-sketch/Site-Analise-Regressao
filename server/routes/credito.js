'use strict';

const express = require('express');
const rateLimit = require('../middleware/limite');
const { calcular } = require('../compute/fila');

const router = express.Router();

// Cálculo puro (não lê nem grava dados no banco). O login é conferido em index.js, antes de ler o corpo.

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: { error: 'Muitas requisições. Tente novamente em instantes.' },
});

const handle = nome => (req, res) => calcular(res, nome, { dados: req.body?.dados, params: req.body?.params || {} }, { pesado: true });

router.post('/pd', limiter, handle('credito/pd'));
router.post('/scorecard', limiter, handle('credito/scorecard'));
router.post('/perda', limiter, handle('credito/perda'));
router.post('/capital', limiter, handle('credito/capital'));
router.post('/pontuar', limiter, handle('credito/pontuar'));
router.post('/estresse', limiter, handle('credito/estresse'));

module.exports = router;
