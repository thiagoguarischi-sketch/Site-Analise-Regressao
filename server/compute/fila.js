'use strict';

// Fila dos cálculos: distribui os pedidos entre processos separados (operario.js).
// Contas pesadas nunca ocupam todos: sobra sempre um para as rápidas.

const path = require('path');
const { availableParallelism } = require('os');
const { Worker } = require('worker_threads');
const { proxied } = require('../middleware/limite');

// Publicado na hospedagem gratuita há pouca memória: dois bastam
const TOTAL = proxied ? 2 : Math.min(4, Math.max(2, availableParallelism() - 1));
const ESPERA_MAX = 60;                               // pedidos aguardando a vez
const PRAZO = proxied ? 60 * 1000 : 10 * 60 * 1000;  // publicado, uma conta não prende o processo para sempre
const fila = [], operarios = [];

function contrata() {
  const o = { w: new Worker(path.join(__dirname, 'operario.js')), job: null, timer: null };
  o.w.unref();
  o.w.on('message', r => termina(o, r));
  o.w.on('error', err => { console.error('[calculo]', err.message); sai(o); }); // ex.: memória esgotada
  o.w.on('exit', () => sai(o));
  operarios.push(o);
  return o;
}
function termina(o, r) {
  const { job } = o;
  clearTimeout(o.timer); o.job = null;
  job?.fim(r);
  anda();
}
function sai(o) { // o processo morreu: responde a quem esperava; outro entra quando houver pedido
  const i = operarios.indexOf(o);
  if (i < 0) return;
  operarios.splice(i, 1);
  termina(o, { status: 500, corpo: JSON.stringify({ error: 'O cálculo não terminou. Tente com menos dados.' }) });
}
function anda() {
  for (;;) {
    const pesados = operarios.filter(o => o.job?.pesado).length;
    const i = fila.findIndex(j => !j.pesado || pesados < TOTAL - 1);
    if (i < 0) return;
    const o = operarios.find(x => !x.job) || (operarios.length < TOTAL ? contrata() : null);
    if (!o) return;
    const [job] = fila.splice(i, 1);
    o.job = job;
    o.timer = setTimeout(() => {
      operarios.splice(operarios.indexOf(o), 1);
      o.w.terminate();
      termina(o, { status: 503, corpo: JSON.stringify({ error: 'O cálculo demorou demais. Tente com menos dados ou um modelo mais simples.' }) });
    }, PRAZO);
    o.w.postMessage({ nome: job.nome, pedido: job.pedido });
  }
}

// Faz a conta e responde. Quem fecha a página antes da vez sai da fila.
function calcular(res, nome, pedido, { pesado = false } = {}) {
  if (fila.length >= ESPERA_MAX) return res.status(503).json({ error: 'Muitos cálculos ao mesmo tempo. Tente de novo em instantes.' });
  return new Promise(ok => {
    const job = { nome, pedido, pesado, fim: r => { if (!res.writableEnded && !res.destroyed) res.status(r.status).type('json').send(r.corpo); ok(); } };
    res.on('close', () => { const i = fila.indexOf(job); if (i >= 0) { fila.splice(i, 1); ok(); } });
    fila.push(job);
    anda();
  });
}

// Deixa os processos prontos ao ligar o servidor: o primeiro cálculo não espera
const prepara = () => { while (operarios.length < TOTAL) contrata(); };

module.exports = { calcular, prepara };
