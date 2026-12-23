'use strict';

// Processo de cálculo: recebe um pedido por vez de fila.js, faz a conta e devolve o JSON pronto.
// Fica fora do processo que atende o site, então uma conta demorada não para os outros usuários.

const { parentPort } = require('worker_threads');
const { estimate, transform, estimateDiD, PanelError } = require('./panel');
const { estimateIV } = require('./iv');
const { estimateGLM } = require('./glm');
const { estimateRE } = require('./re');
const { estimateGMM } = require('./gmm');
const { estimateRD } = require('./rd');
const { estimateMatch } = require('./match');
const { postEstimate } = require('./posest');
const { estimateDemand } = require('./demand');
const { estimateCS, estimateSA } = require('./didmodern');
const { estimateSynth } = require('./synth');
const { analyzeMarket } = require('./market');
const { estimateBLP } = require('./blp');
const { analyzeScreens } = require('./screens');
const { wildClusterBootstrap } = require('./robust');
const { fitPD } = require('./credit');
const { fitScorecard } = require('./scorecard');
const { expectedLoss } = require('./loss');
const { unexpectedLoss } = require('./capital');
const { scorePortfolio } = require('./scoring');
const { stressTest } = require('./stress');
const { DataError } = require('./linear');
const { analisar } = require('./analise');

const CONTAS = {
  'eco/estimate': estimate,
  'eco/glm': (d, p) => (p.family === 're' ? estimateRE : p.family === 'gmm' ? estimateGMM : estimateGLM)(d, p),
  'eco/post': postEstimate,
  'eco/rd': estimateRD,
  'eco/match': estimateMatch,
  'eco/transform': transform,
  'eco/did': estimateDiD,
  'eco/iv': estimateIV,
  'eco/demand': estimateDemand,
  'eco/did-cs': estimateCS,
  'eco/did-sa': estimateSA,
  'eco/synth': estimateSynth,
  'eco/blp': estimateBLP,
  'eco/screens': analyzeScreens,
  'eco/wild': wildClusterBootstrap,
  'eco/market': analyzeMarket,
  'credito/pd': fitPD,
  'credito/scorecard': fitScorecard,
  'credito/perda': expectedLoss,
  'credito/capital': unexpectedLoss,
  'credito/pontuar': scorePortfolio,
  'credito/estresse': stressTest,
};

parentPort.on('message', ({ nome, pedido }) => {
  try {
    const result = nome === 'analise' ? analisar(pedido) : CONTAS[nome](pedido.dados, pedido.params);
    parentPort.postMessage({ status: 200, corpo: JSON.stringify({ result }) });
  } catch (err) {
    // Problema nos dados do usuário: devolve a explicação
    const status = err.status || (err instanceof DataError ? 422 : err instanceof PanelError ? 400 : 500);
    if (status === 500) console.error(`[calculo ${nome}]`, err);
    parentPort.postMessage({ status, corpo: JSON.stringify({ error: status === 500 ? 'Erro interno no cálculo.' : err.message }) });
  }
});
