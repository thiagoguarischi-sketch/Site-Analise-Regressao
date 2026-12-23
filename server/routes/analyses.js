const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { listAnalyses, getAnalysis, countAnalyses, saveAnalysis, updateAnalysis, renameProject, deleteAnalysis } = require('../services/analysesService');

const rateLimit = require('../middleware/limite');

// Protege o espaço do banco: uma conta não pode enchê-lo sozinha
const MAX_SAVED = 300;
const saveQ = rateLimit({ windowMs: 15 * 60 * 1000, max: 60, keyGenerator: req => `u:${req.userId}`, message: { error: 'Muitos salvamentos em pouco tempo. Aguarde alguns minutos.' } });

const VALID_TIPOS = ['simples', 'multipla', 'logistica', 'polinomial', 'serie','quantilica','regularizada','risco_credito','relatorio','construtor','base'];
const ID = /^[0-9a-f-]{1,40}$/i;
const project = v => (typeof v === 'string' ? v.trim().slice(0, 60) : '');

// GET /api/analyses
router.get('/analyses', requireAuth, async (req, res) => {
  try {
    const data = await listAnalyses(req.userId, req.accessToken);
    res.json({ analyses: data });
  } catch (err) {
    console.error('[GET analyses] ERRO COMPLETO:', err);
    res.status(500).json({ error: 'Erro ao buscar análises.' });
  }
});

// GET /api/analysis/:id — uma análise, com os dados
router.get('/analysis/:id', requireAuth, async (req, res) => {
  if (!/^[0-9a-f-]{1,40}$/i.test(req.params.id)) return res.status(400).json({ error: 'ID inválido.' });
  try {
    const data = await getAnalysis(req.userId, req.params.id, req.accessToken);
    if (!data) return res.status(404).json({ error: 'Análise não encontrada.' });
    res.json({ analysis: data });
  } catch (err) {
    console.error('[GET analysis]', err);
    res.status(500).json({ error: 'Erro ao buscar a análise.' });
  }
});

// POST /api/save-analysis
router.post('/save-analysis', requireAuth, saveQ, async (req, res) => {
  const { nome, tipo, label_x, label_y, dados } = req.body;

  if (!nome || typeof nome !== 'string' || nome.trim().length < 1) {
    return res.status(400).json({ error: 'Campo "nome" obrigatório.' });
  }
  if (!tipo || !VALID_TIPOS.includes(tipo)) {
    return res.status(400).json({ error: `"tipo" deve ser um de: ${VALID_TIPOS.join(', ')}` });
  }
  if (!dados || typeof dados !== 'object') {
    return res.status(400).json({ error: 'Campo "dados" obrigatório (objeto).' });
  }

  if ('projeto' in dados && !(dados.projeto = project(dados.projeto))) delete dados.projeto;

  try {
    if (await countAnalyses(req.userId, req.accessToken) >= MAX_SAVED) return res.status(409).json({ error: `Limite de ${MAX_SAVED} análises salvas. Exclua alguma antes.` });
    const result = await saveAnalysis(req.userId, {
      nome: nome.trim().slice(0, 120),
      tipo,
      label_x: label_x?.toString().slice(0, 60) || null,
      label_y: label_y?.toString().slice(0, 60) || null,
      dados,
    }, req.accessToken);
    res.status(201).json({ id: result.id, message: 'Análise salva.' });
  } catch (err) {
    console.error('[POST save-analysis] ERRO COMPLETO:', err);
    res.status(500).json({ error: 'Erro ao salvar.' });
  }
});

// PATCH /api/analysis/:id — nome e projeto
router.patch('/analysis/:id', requireAuth, saveQ, async (req, res) => {
  const b = req.body || {}, patch = {};
  if (!ID.test(req.params.id)) return res.status(400).json({ error: 'ID inválido.' });
  if (b.nome !== undefined) { if (typeof b.nome !== 'string' || !b.nome.trim()) return res.status(400).json({ error: 'Escreva um nome.' }); patch.nome = b.nome.trim().slice(0, 120); }
  if (b.projeto !== undefined) patch.projeto = project(b.projeto);
  if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nada para alterar.' });
  try {
    if (!await updateAnalysis(req.userId, req.params.id, patch)) return res.status(404).json({ error: 'Análise não encontrada.' });
    res.json({ message: 'Análise alterada.' });
  } catch (err) {
    console.error('[PATCH analysis]', err);
    res.status(500).json({ error: 'Erro ao alterar a análise.' });
  }
});

// POST /api/analysis/:id/duplicate
router.post('/analysis/:id/duplicate', requireAuth, saveQ, async (req, res) => {
  if (!ID.test(req.params.id)) return res.status(400).json({ error: 'ID inválido.' });
  try {
    const a = await getAnalysis(req.userId, req.params.id, req.accessToken);
    if (!a) return res.status(404).json({ error: 'Análise não encontrada.' });
    if (await countAnalyses(req.userId, req.accessToken) >= MAX_SAVED) return res.status(409).json({ error: `Limite de ${MAX_SAVED} análises salvas. Exclua alguma antes.` });
    const tail = req.body?.sufixo === 'copy' ? ' (copy)' : ' (cópia)';
    const { id } = await saveAnalysis(req.userId, { ...a, nome: a.nome.slice(0, 120 - tail.length) + tail }, req.accessToken);
    res.status(201).json({ id });
  } catch (err) {
    console.error('[POST duplicate]', err);
    res.status(500).json({ error: 'Erro ao duplicar.' });
  }
});

// PATCH /api/project — { de, para }: renomeia o projeto; "para" vazio desfaz o grupo e mantém as análises
router.patch('/project', requireAuth, saveQ, async (req, res) => {
  const from = project(req.body?.de), to = project(req.body?.para);
  if (!from) return res.status(400).json({ error: 'Projeto inválido.' });
  try { res.json({ count: await renameProject(req.userId, from, to) }); } catch (err) {
    console.error('[PATCH project]', err);
    res.status(500).json({ error: 'Erro ao alterar o projeto.' });
  }
});

// DELETE /api/analysis/:id
router.delete('/analysis/:id', requireAuth, async (req, res) => {
  const { id } = req.params;

  if (!id || typeof id !== 'string') {
    return res.status(400).json({ error: 'ID inválido.' });
  }

  try {
    await deleteAnalysis(req.userId, id, req.accessToken);
    res.json({ message: 'Análise excluída.' });
  } catch (err) {
    const status = err.status || 500;
    console.error('[DELETE analysis] ERRO COMPLETO:', err);
    // Só expõe a mensagem em erros esperados (4xx); 5xx retorna texto genérico.
    res.status(status).json({ error: status >= 500 ? 'Erro ao excluir análise.' : (err.message || 'Erro ao excluir.') });
  }
});

module.exports = router;