'use strict';

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const rateLimit = require('../middleware/limite');
const { recursos, saveReport } = require('../services/recursosService');

router.get('/recursos', async (_, res) => res.json(await recursos()));

// Relatar problema: com ou sem conta. Cota por rede, contra envio em massa
const relatoQ = rateLimit({ windowMs: 60 * 60 * 1000, max: 6, message: { error: 'Você já enviou vários relatos. Tente de novo em uma hora.' } });
const talvez = (req, res, next) => (req.headers.authorization ? requireAuth(req, res, next) : next());
router.post('/relatos', relatoQ, talvez, async (req, res) => {
  try { await saveReport(req.userId, req.body || {}); res.status(201).json({ ok: true }); } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error('[POST relatos]', err.message);
    res.status(status).json({ error: status === 500 ? 'Erro ao enviar o relato.' : err.message });
  }
});
module.exports = router;
