// Boletim Focus e IBGE por nome, em Meus dados. As séries entram na base pelo mesmo caminho das do Banco Central.
import { api, joinSeries } from './econometria.js';
import { showToast } from './notifications.js';
import { esc, L } from '../core/utils.js';

const opt = (list, v) => list.map(([k, t]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(t)}</option>`).join('');
const field = (t, html, c = '') => `<label class="base-f${c}"><span>${t}</span>${html}</label>`;

/* ───────── Focus ───────── */
const IND = () => [['IPCA', 'IPCA'], ['IGP-M', 'IGP-M'], ['PIB Total', L('PIB', 'GDP')], ['Selic', 'Selic'], ['Câmbio', L('Câmbio (R$/US$)', 'Exchange rate (BRL/USD)')], ['Taxa de desocupação', L('Desemprego', 'Unemployment')]];
const F = { ind: 'IPCA', alvo: 'h12' };
const NAME = { 'IPCA': 'IPCA', 'IGP-M': 'IGPM', 'PIB Total': 'PIB', 'Selic': 'Selic', 'Câmbio': 'Cambio', 'Taxa de desocupação': 'Desemprego' };
const infl = () => ['IPCA', 'IGP-M'].includes(F.ind);
export function bodyFocus(st, buttons, agg) {
  const y = new Date().getFullYear(), years = Array.from({ length: 12 }, (_, i) => String(y + 4 - i)); if (!infl() && F.alvo === 'h12') F.alvo = String(y);
  return `<p class="base-info">${L('O que o mercado espera, segundo a pesquisa do Banco Central. A série é a mediana das previsões em cada dia.', 'What the market expects, from the Central Bank survey. The series is the median forecast on each day.')}</p>
    <div class="base-fields">${field(L('Indicador', 'Indicator'), `<select data-ff="ind">${opt(IND(), F.ind)}</select>`)}${field(L('Previsão para', 'Forecast for'), `<select data-ff="alvo">${opt([...(infl() ? [['h12', L('os próximos 12 meses', 'the next 12 months')]] : []), ...years.map(a => [a, L(`o ano de ${a}`, `the year ${a}`)])], F.alvo)}</select>`)}
    ${field(L('Data inicial (dd/mm/aaaa)', 'Start date (dd/mm/yyyy)'), `<input type="text" data-k="from" value="${esc(st.from)}">`)}${field(L('Data final (dd/mm/aaaa)', 'End date (dd/mm/yyyy)'), `<input type="text" data-k="to" value="${esc(st.to)}">`)}${agg()}</div>${buttons('focus')}`;
}
async function loadFocus(st, add) {
  showToast(L('Baixando…', 'Downloading…'), 'info');
  const r = await api('/focus', { params: { indicador: F.ind, alvo: F.alvo, from: st.from.trim(), to: st.to.trim() } }), t = IND().find(i => i[0] === F.ind)[1];
  showToast(joinSeries([{ name: `Focus_${F.alvo}_${NAME[F.ind]}`, label: F.alvo === 'h12' ? L(`Focus: ${t} em 12 meses`, `Focus: ${t}, next 12 months`) : L(`Focus: ${t} de ${F.alvo}`, `Focus: ${t} for ${F.alvo}`), rows: r.rows }], { agg: st.agg, add }), 'ok');
}

/* ───────── IBGE ───────── */
// Atalhos: só o número da tabela. Variáveis e opções vêm sempre do IBGE, na hora
const QUICK = () => [['1737', 'IPCA'], ['6381', L('Desemprego', 'Unemployment')], ['1621', L('PIB trimestral', 'Quarterly GDP')], ['8888', L('Indústria', 'Industry')], ['8880', L('Comércio', 'Retail')], ['5906', L('Serviços', 'Services')]];
const I = { q: '', found: null, t: null, v: '', cat: {} };
const FREQ = f => ({ mensal: L('mensal', 'monthly'), movel: L('mensal, média de 3 meses', 'monthly, 3-month average'), trimestral: L('trimestral', 'quarterly'), semestral: L('semestral', 'half-yearly'), anual: L('anual', 'yearly') })[f] || '';
export function bodyIbge(buttons, agg) {
  const t = I.t, bad = t && (!t.brasil ? L('Esta tabela não tem o total do Brasil. Escolha outra.', 'This table has no total for Brazil. Choose another one.') : !t.frequencia ? L(`Periodicidade não aceita: ${t.periodicidade}.`, `Frequency not supported: ${t.periodicidade}.`) : '');
  return `<div class="base-fields">${field(L('Procurar no IBGE', 'Search IBGE'), `<input type="search" data-fi="q" value="${esc(I.q)}" placeholder="${L('Ex.: produção industrial', 'E.g. produção industrial')}" enterkeyhint="search">`, ' base-wide')}</div>
    <div class="base-row"><button type="button" class="btn-ghost" data-fonte="busca">${L('Buscar', 'Search')}</button></div>
    <div class="md-lab">${L('Mais usadas', 'Most used')}</div><div class="base-x">${QUICK().map(([k, n]) => `<button type="button" class="base-chip${t?.id === k ? ' on' : ''}" data-fonte="tabela" data-id="${k}">${n}</button>`).join('')}</div>
    ${I.found ? `<div class="md-lab">${I.found.total ? L(`${I.found.total} tabela(s)${I.found.total > I.found.tabelas.length ? `. As ${I.found.tabelas.length} primeiras:` : ':'}`, `${I.found.total} table(s)${I.found.total > I.found.tabelas.length ? `. First ${I.found.tabelas.length}:` : ':'}`) : L('Nada encontrado. Tente menos palavras, em português.', 'Nothing found. Try fewer words, in Portuguese.')}</div><div class="ib-list">${I.found.tabelas.map(x => `<button type="button" data-fonte="tabela" data-id="${esc(x.id)}"><span class="rx-top">${esc(x.nome)}</span><small>${esc(x.pesquisa)} · ${esc(x.id)}</small></button>`).join('')}</div>` : ''}
    ${t ? `<div class="ib-t"><b class="rx-top">${esc(t.nome)}</b><small>${esc(t.pesquisa)} · ${L('tabela', 'table')} ${esc(t.id)}${t.frequencia ? ` · ${FREQ(t.frequencia)}` : ''} · Brasil</small></div>${bad ? `<p class="base-info base-warn">${bad}</p>` : `<div class="base-fields">${field(L('Variável', 'Variable'), `<select data-fi="v">${opt(t.variaveis.map(v => [v.id, `${v.nome}${v.unidade && !v.nome.includes(v.unidade) ? ` (${v.unidade})` : ''}`]), I.v)}</select>`, ' base-wide')}${t.classificacoes.map(c => field(esc(c.nome), `<select data-fi="c" data-c="${esc(c.id)}">${opt(c.categorias.map(k => [k.id, k.nome]), I.cat[c.id])}</select>`)).join('')}${agg()}</div>${buttons('ibge')}`}` : ''}`;
}
async function loadIbge(st, add) {
  if (!I.t) throw new Error(L('Escolha uma tabela.', 'Choose a table.'));
  showToast(L('Baixando…', 'Downloading…'), 'info');
  const t = I.t, v = I.v, c = { ...I.cat }, r = await api('/ibge/serie', { params: { tabela: t.id, variavel: v, categorias: c } }), extra = r.categorias.filter(x => !/^total$/i.test(x)).join(', ');
  const key = Object.values(c).map(x => `_c${x}`).join('').slice(0, 40); // variável e opções no nome: duas séries da mesma tabela convivem
  showToast(joinSeries([{ name: `IBGE${t.id}_v${v}${key}`, label: `${r.variavel}${extra ? `: ${extra}` : ''}`.slice(0, 120), rows: r.rows }], { agg: st.agg, add }), 'ok');
}
export async function fontesClick(d) {
  if (d.fonte === 'busca') { I.found = null; I.found = await api('/ibge/busca', { params: { q: I.q } }); I.t = null; }
  else if (d.fonte === 'tabela') {
    const t = await api('/ibge/tabela', { params: { tabela: d.id } }); I.t = t; I.found = null;
    I.v = (t.variaveis.find(v => /n[uú]mero.?[ií]ndice/i.test(v.unidade)) || t.variaveis[0])?.id || '';
    I.cat = Object.fromEntries(t.classificacoes.map(c => [c.id, (c.categorias.find(k => /^total$|geral$|pib a pre/i.test(k.nome)) || c.categorias.find(k => /total|geral|de volume/i.test(k.nome)) || c.categorias[0])?.id || '']));
  }
}
export function fontesKey(e) { if (e.key === 'Enter' && e.target.dataset.fi === 'q') { e.preventDefault(); I.q = e.target.value; e.target.closest('.md-body').querySelector('[data-fonte=busca]').click(); } }
// Devolve true quando a tela precisa ser refeita
export function fontesChange(e) {
  const { ff, fi, c } = e.target.dataset, v = e.target.value;
  if (ff) { F[ff] = v; return ff === 'ind'; }
  if (fi === 'q') I.q = v; else if (fi === 'v') I.v = v; else if (fi === 'c') I.cat[c] = v;
  return false;
}
export const DO_FONTES = st => ({ focus: add => loadFocus(st, add), ibge: add => loadIbge(st, add) });
