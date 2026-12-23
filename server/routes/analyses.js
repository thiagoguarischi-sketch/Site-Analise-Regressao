const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { listAnalyses, getAnalysis, countAnalyses, saveAnalysis, updateAnalysis, replaceAnalysis, setLink, getPublic, renameProject, deleteAnalysis } = require('../services/analysesService');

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
async function save(req, res) {
  const { nome, tipo, label_x, label_y, dados } = req.body || {};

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
  delete dados.linkPublico; // o link só nasce em POST /analysis/:id/link
  const row = { nome: nome.trim().slice(0, 120), tipo, label_x: label_x?.toString().slice(0, 60) || null, label_y: label_y?.toString().slice(0, 60) || null, dados };

  try {
    if (req.params.id) { // PUT: atualiza a que já existe
      if (!await replaceAnalysis(req.userId, req.params.id, row)) return res.status(404).json({ error: 'A análise salva não existe mais. Salve como nova.' });
      return res.json({ id: req.params.id, message: 'Análise atualizada.' });
    }
    if (await countAnalyses(req.userId, req.accessToken) >= MAX_SAVED) return res.status(409).json({ error: `Limite de ${MAX_SAVED} análises salvas. Exclua alguma antes.` });
    const result = await saveAnalysis(req.userId, row, req.accessToken);
    res.status(201).json({ id: result.id, message: 'Análise salva.' });
  } catch (err) {
    console.error('[POST save-analysis] ERRO COMPLETO:', err);
    res.status(500).json({ error: 'Erro ao salvar.' });
  }
}
router.post('/save-analysis', requireAuth, saveQ, save);
// PUT /api/analysis/:id — troca os dados de uma análise salva
router.put('/analysis/:id', requireAuth, saveQ, (req, res) => (ID.test(req.params.id) ? save(req, res) : res.status(400).json({ error: 'ID inválido.' })));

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
    if (a.dados) delete a.dados.linkPublico; // a cópia não herda o link
    const { id } = await saveAnalysis(req.userId, { ...a, nome: a.nome.slice(0, 120 - tail.length) + tail }, req.accessToken);
    res.status(201).json({ id });
  } catch (err) {
    console.error('[POST duplicate]', err);
    res.status(500).json({ error: 'Erro ao duplicar.' });
  }
});

// POST e DELETE /api/analysis/:id/link — cria (ou devolve) e cancela o link público
router.post('/analysis/:id/link', requireAuth, saveQ, async (req, res) => {
  if (!ID.test(req.params.id)) return res.status(400).json({ error: 'ID inválido.' });
  try {
    const token = await setLink(req.userId, req.params.id, true);
    if (!token) return res.status(404).json({ error: 'Esta análise não pode ser enviada por link.' });
    res.json({ token });
  } catch (err) { console.error('[POST link]', err); res.status(500).json({ error: 'Erro ao criar o link.' }); }
});
router.delete('/analysis/:id/link', requireAuth, saveQ, async (req, res) => {
  if (!ID.test(req.params.id)) return res.status(400).json({ error: 'ID inválido.' });
  try {
    if (await setLink(req.userId, req.params.id, false) === null) return res.status(404).json({ error: 'Análise não encontrada.' });
    res.json({ message: 'Link cancelado.' });
  } catch (err) { console.error('[DELETE link]', err); res.status(500).json({ error: 'Erro ao cancelar o link.' }); }
});

// GET /api/public/:token — leitura sem conta, só com o código do link
const publicQ = rateLimit({ windowMs: 15 * 60 * 1000, max: 60, message: { error: 'Muitas aberturas em pouco tempo. Aguarde alguns minutos.' } });
router.get('/public/:token', publicQ, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const a = await getPublic(req.params.token);
    if (!a) return res.status(404).json({ error: 'Este link não existe ou foi cancelado.' });
    res.json({ analysis: a });
  } catch (err) { console.error('[GET public]', err); res.status(500).json({ error: 'Erro ao abrir o link.' }); }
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