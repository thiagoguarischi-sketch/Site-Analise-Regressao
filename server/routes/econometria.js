'use strict';

const express = require('express');
const rateLimit = require('../middleware/limite');
const { requireAuth } = require('../middleware/auth');
const { estimate, transform, estimateDiD, PanelError } = require('../compute/panel');
const { estimateIV } = require('../compute/iv');
const { estimateGLM } = require('../compute/glm');
const { estimateRE } = require('../compute/re');
const { estimateGMM } = require('../compute/gmm');
const { estimateRD } = require('../compute/rd');
const { estimateMatch } = require('../compute/match');
const { postEstimate } = require('../compute/posest');
const { estimateDemand } = require('../compute/demand');
const { estimateCS, estimateSA } = require('../compute/didmodern');
const { estimateSynth } = require('../compute/synth');
const { analyzeMarket } = require('../compute/market');
const { estimateBLP } = require('../compute/blp');
const { analyzeScreens } = require('../compute/screens');
const { wildClusterBootstrap } = require('../compute/robust');
const { fetchOfficial, sgsUrl } = require('../compute/importurl');

const router = express.Router();

// Cálculo puro (não lê nem grava dados no banco). Em produção exige login (JWT);
// fora de produção (uso local) aceita sem login para o modo demo funcionar offline.
function authUnlessLocal(req, res, next) {
  if (process.env.NODE_ENV === 'production') return requireAuth(req, res, next);
  next();
}

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  message: { error: 'Muitas requisições. Tente novamente em instantes.' },
});

function handle(fn) {
  return (req, res) => {
    try {
      const { dados, params } = req.body || {};
      res.json({ result: fn(dados, params || {}) });
    } catch (err) {
      if (err instanceof PanelError) return res.status(400).json({ error: err.message });
      console.error('[ECONOMETRIA]', err);
      res.status(500).json({ error: 'Erro interno no cálculo.' });
    }
  };
}

router.post('/estimate', limiter, authUnlessLocal, handle(estimate));
router.post('/glm', limiter, authUnlessLocal, handle((d, p) => (p.family === 're' ? estimateRE : p.family === 'gmm' ? estimateGMM : estimateGLM)(d, p)));
router.post('/post', limiter, authUnlessLocal, handle(postEstimate));
router.post('/rd', limiter, authUnlessLocal, handle(estimateRD));
router.post('/match', limiter, authUnlessLocal, handle(estimateMatch));
router.post('/transform', limiter, authUnlessLocal, handle(transform));
router.post('/did', limiter, authUnlessLocal, handle(estimateDiD));
router.post('/iv', limiter, authUnlessLocal, handle(estimateIV));
router.post('/demand', limiter, authUnlessLocal, handle(estimateDemand));
router.post('/did-cs', limiter, authUnlessLocal, handle(estimateCS));
router.post('/did-sa', limiter, authUnlessLocal, handle(estimateSA));
router.post('/synth', limiter, authUnlessLocal, handle(estimateSynth));
router.post('/blp', limiter, authUnlessLocal, handle(estimateBLP));
router.post('/screens', limiter, authUnlessLocal, handle(analyzeScreens));
router.post('/wild', limiter, authUnlessLocal, handle(wildClusterBootstrap));
router.post('/import-url', limiter, authUnlessLocal, async (req, res) => {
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
router.post('/market', limiter, authUnlessLocal, handle(analyzeMarket));

module.exports = router;
