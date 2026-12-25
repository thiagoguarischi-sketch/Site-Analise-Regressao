'use strict';

// IBGE por nome: busca de tabelas, variáveis de uma tabela e a série do Brasil. API de agregados, versão 3.
const importa = require('./importurl');
const { PanelError } = require('./panel');

const BASE = 'https://servicodados.ibge.gov.br/api/v3/agregados', DIA = 24 * 60 * 60 * 1000;
const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const id = v => { const s = String(v ?? '').trim(); if (!/^\d{1,8}$/.test(s)) throw new PanelError('Código do IBGE inválido.'); return s; };
const baixa = async url => (await importa.fetchOfficial({ url, raw: true })).json;
const guarda = new Map(); // tabelas já lidas
let lista = null, ate = 0, espera = null;

function achata(j) { // [{ nome, agregados: [{ id, nome }] }] → lista simples
  if (!Array.isArray(j)) throw new PanelError('O IBGE respondeu em um formato inesperado.');
  return j.flatMap(p => (Array.isArray(p.agregados) ? p.agregados : []).map(a => ({ id: String(a.id), nome: String(a.nome || ''), pesquisa: String(p.nome || '') })));
}
async function todas() {
  if (lista && Date.now() < ate) return lista;
  espera ||= baixa(BASE).then(j => { lista = achata(j); ate = Date.now() + DIA; return lista; }).finally(() => { espera = null; });
  try { return await espera; } catch (e) { if (lista) return lista; throw e; } // IBGE fora do ar: vale a lista de ontem
}
// Todas as palavras precisam aparecer no nome da tabela ou da pesquisa. Nomes mais curtos primeiro: são os totais
async function busca(q) {
  const w = plain(q).slice(0, 80).split(/[^a-z0-9]+/).filter(Boolean); if (!w.length || w.join('').length < 2) throw new PanelError('Digite ao menos duas letras.');
  const achou = (await todas()).map(t => ({ t, nome: plain(t.nome), tudo: plain(`${t.id} ${t.nome} ${t.pesquisa}`) })).filter(x => w.every(p => x.tudo.includes(p)));
  achou.sort((a, b) => w.filter(p => b.nome.includes(p)).length - w.filter(p => a.nome.includes(p)).length || a.nome.length - b.nome.length);
  return { total: achou.length, tabelas: achou.slice(0, 25).map(x => x.t) };
}
function freq(texto) { const f = plain(texto); return /movel/.test(f) ? 'movel' : /mensal/.test(f) && !/bimest|trimest|quadrimest/.test(f) ? 'mensal' : /trimestral/.test(f) && !/quadri/.test(f) ? 'trimestral' : /semestral/.test(f) ? 'semestral' : /anual/.test(f) && !/bianual|trianual/.test(f) ? 'anual' : ''; }
async function tabela(v) {
  const t = id(v), tem = guarda.get(t); if (tem && Date.now() < tem.ate) return tem.r;
  const m = await baixa(`${BASE}/${t}/metadados`); if (!m || !Array.isArray(m.variaveis)) throw new PanelError('Tabela não encontrada no IBGE.');
  const n = m.nivelTerritorial || {}, r = {
    id: t, nome: String(m.nome || ''), pesquisa: String(m.pesquisa || ''), frequencia: freq(m.periodicidade?.frequencia), periodicidade: String(m.periodicidade?.frequencia || ''), inicio: String(m.periodicidade?.inicio ?? ''), fim: String(m.periodicidade?.fim ?? ''),
    brasil: Object.values(n).flat().includes('N1'),
    variaveis: m.variaveis.map(x => ({ id: String(x.id), nome: String(x.nome || ''), unidade: String(x.unidade || '') })),
    classificacoes: (m.classificacoes || []).map(c => ({ id: String(c.id), nome: String(c.nome || ''), categorias: (c.categorias || []).slice(0, 1500).map(k => ({ id: String(k.id), nome: String(k.nome || '') })) })),
  };
  if (guarda.size >= 200) guarda.delete(guarda.keys().next().value);
  guarda.set(t, { r, ate: Date.now() + DIA }); return r;
}
// Período do IBGE → data. Mensal 202611; trimestral 202603 é o 3º trimestre; trimestre móvel leva o último mês
function data(p, f) {
  const a = p.slice(0, 4), q = Number(p.slice(4)), mes = f === 'anual' ? 1 : f === 'trimestral' ? (q - 1) * 3 + 1 : f === 'semestral' ? (q - 1) * 6 + 1 : q;
  return /^\d{4}(\d{2})?$/.test(p) && mes >= 1 && mes <= 12 ? `${a}-${String(mes).padStart(2, '0')}-01` : null;
}
// "-" é zero; "..", "..." e "X" são sem valor
const numero = v => { const s = String(v ?? '').trim(); return s === '-' ? 0 : s === '' || !Number.isFinite(Number(s)) ? null : Number(s); };
async function serie({ tabela: t, variavel, categorias = {} }) {
  const m = await tabela(t), v = m.variaveis.find(x => x.id === id(variavel)); if (!v) throw new PanelError('Variável não encontrada nesta tabela.');
  if (!m.brasil) throw new PanelError('Esta tabela não tem o total do Brasil.');
  if (!m.frequencia) throw new PanelError(`Periodicidade não aceita: ${m.periodicidade || 'desconhecida'}.`);
  const cs = m.classificacoes.map(c => { const k = String((categorias && typeof categorias === 'object' ? categorias[c.id] : '') ?? ''), g = c.categorias.find(x => x.id === k); if (!g) throw new PanelError(`Escolha uma opção em "${c.nome}".`); return { c, g }; });
  const j = await baixa(`${BASE}/${m.id}/periodos/all/variaveis/${v.id}?localidades=N1[all]${cs.length ? `&classificacao=${cs.map(({ c, g }) => `${c.id}[${g.id}]`).join('|')}` : ''}`);
  const s = Array.isArray(j) && j[0]?.resultados?.[0]?.series?.[0]?.serie; if (!s || typeof s !== 'object') throw new PanelError('O IBGE não devolveu valores para esta escolha.');
  const rows = Object.entries(s).map(([p, x]) => [data(p, m.frequencia), numero(x)]).filter(r => r[0]).sort((a, b) => (a[0] < b[0] ? -1 : 1)); if (rows.filter(r => r[1] !== null).length < 2) throw new PanelError('O IBGE não devolveu valores para esta escolha.');
  return { rows, unidade: v.unidade, variavel: v.nome, categorias: cs.map(({ g }) => g.nome), frequencia: m.frequencia };
}

/* ───────── Boletim Focus ───────── */
const FOCUS = 'https://olinda.bcb.gov.br/olinda/servico/Expectativas/versao/v1/odata/', INDICADORES = ['IPCA', 'IGP-M', 'PIB Total', 'Selic', 'Câmbio', 'Taxa de desocupação'];
// alvo: 'h12' (inflação nos próximos 12 meses, suavizada) ou o ano da previsão. Base de 30 dias
function focusUrl({ indicador, alvo, from, to }) {
  const d = v => { const m = String(v || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/); if (!m) throw new PanelError('Datas no formato dd/mm/aaaa.'); return `${m[3]}-${m[2]}-${m[1]}`; };
  if (!INDICADORES.includes(indicador)) throw new PanelError('Indicador do Focus inválido.');
  const h12 = alvo === 'h12'; if (h12 && !['IPCA', 'IGP-M'].includes(indicador)) throw new PanelError('A previsão para 12 meses existe só para a inflação.');
  if (!h12 && !/^(19|20)\d{2}$/.test(String(alvo))) throw new PanelError('Escolha o ano da previsão.');
  const e = s => encodeURIComponent(s).replace(/'/g, '%27'), filtro = `Indicador eq '${indicador}' and ${h12 ? "Suavizada eq 'S'" : `DataReferencia eq '${alvo}'`} and baseCalculo eq 0 and Data ge '${d(from)}' and Data le '${d(to)}'`;
  return `${FOCUS}${h12 ? 'ExpectativasMercadoInflacao12Meses' : 'ExpectativasMercadoAnuais'}?$filter=${e(filtro)}&$select=Data,Mediana&$orderby=${e('Data asc')}&$top=10000&$format=json`;
}
async function focus(p) {
  const j = await baixa(focusUrl(p)), l = j && Array.isArray(j.value) ? j.value : null; if (!l) throw new PanelError('O Focus respondeu em um formato inesperado.');
  const m = new Map(l.map(r => [String(r.Data || '').slice(0, 10), numero(r.Mediana)]).filter(r => /^\d{4}-\d\d-\d\d$/.test(r[0]) && r[1] !== null)); if (m.size < 2) throw new PanelError('O Focus não tem valores para esta escolha no período.');
  return { rows: [...m].sort((a, b) => (a[0] < b[0] ? -1 : 1)) };
}

module.exports = { busca, tabela, serie, focus, focusUrl, _internals: { achata, freq, data, numero } };
