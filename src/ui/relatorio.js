import { collect, buildDocx, buildLatex, RECOMENDACOES } from './parecer.js';
import { ptText, enHtml, enDeep } from '../core/en.js';
// Relatório automático + log de auditoria. Tudo local (localStorage + download); nada é enviado a terceiros.

const $ = (s, r) => (r || document).querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LOG_KEY = 'slope_eco_log_v1';
export const APP_VERSION = 'Slope econometria 1.0';

/* ── log de auditoria ── */
export function loadLog() { try { return JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch (_) { return []; } }
function saveLog(l) { try { localStorage.setItem(LOG_KEY, JSON.stringify(l.slice(-200))); } catch (_) { /* opcional */ } }
export async function sha256(text) {
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch (_) { return 'indisponível'; }
}
function trimParams(p) {
  try { return JSON.parse(JSON.stringify(p || {}, (k, v) => (Array.isArray(v) && v.length > 30 ? `[${v.length} itens]` : v))); } catch (_) { return {}; }
}
export async function logRun(path, body, ok, err) {
  try {
    const cols = (body && body.dados && body.dados.columns) || {};
    const names = Object.keys(cols);
    const rows = names.length ? (cols[names[0]] || []).length : 0;
    const hash = await sha256(JSON.stringify(cols));
    const l = loadLog();
    l.push({ t: new Date().toISOString(), path, params: trimParams(body && body.params), rows, cols: names, hash, ok: !!ok, err: err ? String(err).slice(0, 200) : undefined, v: APP_VERSION });
    saveLog(l);
  } catch (_) { /* log nunca interrompe análise */ }
}
export async function datasetHash(S) {
  const o = {}; for (const c of S.cols) o[c] = S.data[c];
  return sha256(JSON.stringify(o));
}

/* ── captura de resultados da tela ── */
const SOURCES = [
  { sel: '#eco-regout', title: 'Regressão em painel' },
  { sel: '#eco-didout', title: 'DiD e Event Study' },
  { sel: '#eco-cmp-body', title: 'Tabela comparativa de modelos' },
  { sel: '#aw-out', title: 'Antitruste — análise rápida' },
  { sel: '#at-hhi-out', title: 'Antitruste — concentração (HHI)' },
  { sel: '#at-guppi-out', title: 'Antitruste — GUPPI / UPP / CMCR' },
  { sel: '#at-cl-out', title: 'Antitruste — perda crítica' },
  { sel: '#at-mk-out', title: 'Antitruste — mercado' },
  { sel: '#dm-out', title: 'Demanda, BLP e simulação de fusão' },
  { sel: '#md-did-out', title: 'DiD moderno (CS / SA)' },
  { sel: '#md-sc-out', title: 'Controle sintético' },
  { sel: '#ca-out', title: 'Triagem de cartel' },
  { sel: '#geo-out', title: 'Mercado geográfico por distância' },
  { sel: '#en-out1', title: 'Entrada: provável, tempestiva e suficiente' },
  { sel: '#en-out2', title: 'Reposicionamento e oferta rival elástica' },
  { sel: '#en-out3', title: 'Poder de compra (monopsônio)' },
  { sel: '#mk-out', title: 'Mercado relevante — testes' },
  { sel: '#eh-out', title: 'Mercado relevante — Elzinga-Hogarty' },
];
function capture(sel) {
  const el = document.querySelector(sel); if (!el) return null;
  const txt = ptText(el).replace(/\s+/g, ' ').trim();
  if (!txt && !el.querySelector('canvas')) return null;
  if ((/^(Estimando|Analisando|Calculando|Carregue|Nenhum)/.test(txt) || /Nenhum modelo salvo/.test(txt)) && txt.length < 200) return null;
  const clone = el.cloneNode(true);
  const o = [...el.querySelectorAll('canvas')], c = [...clone.querySelectorAll('canvas')];
  o.forEach((cv, i) => { try { const img = document.createElement('img'); img.src = cv.toDataURL('image/png'); img.style.maxWidth = '100%'; c[i].replaceWith(img); } catch (_) { c[i].remove(); } });
  clone.querySelectorAll('.eco-help,.eco-helpbox').forEach((n) => n.remove());
  clone.querySelectorAll('.eco-row').forEach((n) => { if (n.querySelector('button') && !n.querySelector('table,.eco-kpis,.eco-warn')) n.remove(); });
  clone.querySelectorAll('.eco-modelrow,label').forEach((n) => n.remove());
  clone.querySelectorAll('details').forEach((n) => { if (n.querySelector('pre') && !n.querySelector('table')) n.remove(); });
  clone.querySelectorAll('button,select,input,label.f,.eco-row,[data-dm],[data-md],[data-mk]').forEach((n) => { if (n.tagName === 'SELECT' || n.tagName === 'INPUT' || n.tagName === 'BUTTON') n.remove(); });
  return clone.innerHTML;
}
export function available() { return SOURCES.map((s) => ({ ...s, html: capture(s.sel) })).filter((s) => s.html); }

const CSS = `body{font:13px/1.5 "Segoe UI",Arial,sans-serif;color:#111;max-width:980px;margin:24px auto;padding:0 18px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:26px 0 8px;border-bottom:2px solid #222;padding-bottom:3px}h3,h4{font-size:13px;margin:14px 0 4px}
table{border-collapse:collapse;width:100%;margin:6px 0 10px;font-size:12px}th,td{border:1px solid #bbb;padding:3px 7px;text-align:right}th:first-child,td:first-child{text-align:left}
th{background:#eee}.meta td{border:none;text-align:left;padding:1px 8px 1px 0}.note,.eco-note{color:#444;font-size:11.5px;margin:4px 0}
.eco-kpis{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0}.eco-kpi{border:1px solid #bbb;padding:4px 9px}.eco-kpi b{display:block;font-size:10.5px;color:#444;font-weight:600}
.eco-warn,.eco-err{border-left:3px solid #c80;background:#fff6e5;padding:4px 8px;margin:6px 0}.mono{font-family:Consolas,monospace}small{color:#555}
.mini td,.mini th{font-size:10.5px}.hash{font-family:Consolas,monospace;word-break:break-all}.foot{margin-top:30px;font-size:11px;color:#555;border-top:1px solid #bbb;padding-top:6px}
@media print{body{margin:0}h2{break-after:avoid}table{break-inside:avoid}}`;

export async function buildReport(opts, S, items, log) {
  const hash = await datasetHash(S);
  const now = new Date().toLocaleString(document.documentElement.lang || 'pt-BR');
  let h = `<h1>${esc(opts.title || 'Relatório econométrico')}</h1>`;
  h += `<table class="meta"><tr><td><b>Caso / processo</b></td><td>${esc(opts.caso || '—')}</td></tr><tr><td><b>Analista</b></td><td>${esc(opts.autor || '—')}</td></tr><tr><td><b>Gerado em</b></td><td>${esc(now)}</td></tr>
    <tr><td><b>Dados</b></td><td>${S.n.toLocaleString(document.documentElement.lang || 'pt-BR')} linhas × ${S.cols.length} colunas (${esc(S.cols.slice(0, 15).join(', '))}${S.cols.length > 15 ? '…' : ''})</td></tr>
    <tr><td><b>SHA-256 dos dados</b></td><td class="hash">${esc(hash)}</td></tr><tr><td><b>Software</b></td><td>${esc(APP_VERSION)} — cálculo local</td></tr></table>`;
  if (opts.resumo) h += `<h2>Resumo</h2><p>${esc(opts.resumo).replace(/\n/g, '<br>')}</p>`;
  items.forEach((it, i) => { h += `<h2>${i + 1}. ${esc(it.title)}</h2>${it.html}`; });
  if (opts.metodo !== false) {
    h += `<h2>Notas metodológicas</h2><ul class="note"><li>Erros-padrão: homocedásticos, robustos (HC1) ou agrupados, conforme indicado em cada resultado; efeitos fixos absorvidos com correção de graus de liberdade ao estilo reghdfe/fixest.</li><li>IV/2SLS: F do 1º estágio, Durbin-Wu-Hausman e Sargan/Hansen J reportados quando aplicável.</li><li>Demanda: logit/nested logit (Berry, 1994) e BLP com coeficientes aleatórios (GMM, sorteios de Halton); simulações de fusão assumem concorrência de Bertrand-Nash com produtos diferenciados.</li><li>Classificações de concentração seguem o Guia H (CADE) e as Diretrizes de Fusões dos EUA (2023), conforme rotuladas.</li><li>Resultados dependem da especificação, da definição de mercado e da qualidade dos dados; não substituem julgamento técnico.</li></ul>`;
  }
  if (opts.incluiLog && log.length) {
    h += `<h2>Log de auditoria (últimas ${Math.min(log.length, 60)} execuções)</h2><table class="mini"><thead><tr><th>Data/hora</th><th>Módulo</th><th>Linhas</th><th>SHA-256 (8 primeiros)</th><th>Status</th><th>Parâmetros</th></tr></thead><tbody>` +
      log.slice(-60).reverse().map((e) => `<tr><td>${esc(new Date(e.t).toLocaleString(document.documentElement.lang || 'pt-BR'))}</td><td>${esc(e.path)}</td><td>${e.rows}</td><td class="hash">${esc(String(e.hash).slice(0, 8))}</td><td>${e.ok ? 'ok' : 'erro'}</td><td style="text-align:left">${esc(JSON.stringify(e.params).slice(0, 220))}</td></tr>`).join('') + '</tbody></table>';
  }
  h += `<div class="foot">Relatório gerado automaticamente por ${esc(APP_VERSION)}. Conferir os números contra os dados de origem (SHA-256 acima) antes de qualquer uso formal.</div>`;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(opts.title || 'Relatório')}</title><style>${CSS}</style></head><body>${h}</body></html>`;
}

/* ── UI ── */
export function mountRelatorio(root, ctx) {
  if (!root) return;
  const S = () => ctx.getS();
  const draw = () => {
    const keep = {}; ['rl-title', 'rl-caso', 'rl-autor', 'rl-resumo', 'pc-titulo', 'pc-proc', 'pc-partes', 'pc-autor', 'pc-orgao', 'pc-resumo', 'pc-objeto', 'pc-mercado', 'pc-concl', 'pc-rec'].forEach((id) => { const el = $('#' + id, root); if (el) keep[id] = el.value; });
    const av = available(); const log = loadLog();
    root.innerHTML = `<div class="card">
      <div class="card-title"><div class="card-title-icon" style="background:rgba(0,212,160,.15)">📄</div><span>Relatório automático</span></div>
      <div class="eco-note" style="margin:0 0 8px">Reúne os resultados que estão hoje nas outras abas (rode a análise antes) em um documento único, com identificação do caso, hash dos dados e log de execuções.</div>
      <div class="eco-grid2">
        <label class="f">Título<input id="rl-title" type="text" value="Relatório econométrico"></label>
        <label class="f">Caso / processo<input id="rl-caso" type="text" placeholder="Ato de Concentração nº …"></label>
        <label class="f">Analista<input id="rl-autor" type="text"></label>
      </div>
      <label class="f" style="margin-top:8px">Resumo / conclusões (opcional)<textarea id="rl-resumo" rows="4" style="width:100%"></textarea></label>
      <h4 class="eco-h">Seções disponíveis</h4>
      ${av.length ? av.map((s, i) => `<label style="display:flex;gap:6px;align-items:center;margin:3px 0"><input type="checkbox" class="rl-sec" data-i="${i}" checked> ${esc(s.title)}</label>`).join('') : '<div class="eco-note">Nenhum resultado na tela ainda. Rode uma análise em outra aba e volte aqui.</div>'}
      <label style="display:flex;gap:6px;align-items:center;margin-top:8px"><input type="checkbox" id="rl-met" checked> notas metodológicas</label>
      <label style="display:flex;gap:6px;align-items:center;margin:3px 0"><input type="checkbox" id="rl-log" checked> log de auditoria</label>
      <div class="eco-row" style="margin-top:10px"><button class="btn-primary" data-rl="html">Baixar HTML</button><button class="btn-ghost" data-rl="doc">Baixar Word (.doc)</button><button class="btn-ghost" data-rl="print">Imprimir / PDF</button><button class="btn-ghost" data-rl="refresh">Atualizar lista</button></div>
    </div>
    <div class="card" id="rl-parecer">
      <div class="card-title"><div class="card-title-icon" style="background:rgba(124,131,253,.15)">⚖️</div><span>Parecer técnico (Word / LaTeX)</span></div>
      <div class="eco-note" style="margin:0 0 8px">Monta uma minuta de parecer: identificação, sumário, objeto, mercado relevante, análises (as seções marcadas acima), conclusão, limitações, anexo de reprodutibilidade e referências. Os textos abaixo são seus; o programa não redige conclusões por você. Gráficos não entram (só texto e tabelas).</div>
      <div class="eco-grid2">
        <label class="f">Título<input id="pc-titulo" type="text" value="Parecer técnico econômico"></label>
        <label class="f">Processo / caso<input id="pc-proc" type="text" placeholder="Ato de Concentração nº …"></label>
        <label class="f">Partes<input id="pc-partes" type="text" placeholder="Requerentes / representadas"></label>
        <label class="f">Elaborado por<input id="pc-autor" type="text"></label>
        <label class="f">Órgão / escritório<input id="pc-orgao" type="text"></label>
        <label class="f">Recomendação<select id="pc-rec">${Object.entries(RECOMENDACOES).map(([k, v]) => `<option value="${k}">${esc(v || '— não indicar —')}</option>`).join('')}</select></label>
      </div>
      <label class="f" style="margin-top:8px">Sumário executivo<textarea id="pc-resumo" rows="3" style="width:100%"></textarea></label>
      <label class="f" style="margin-top:8px">Objeto da operação<textarea id="pc-objeto" rows="3" style="width:100%" placeholder="Descreva a operação, as partes e os produtos/serviços sobrepostos."></textarea></label>
      <label class="f" style="margin-top:8px">Mercado relevante (produto e geografia)<textarea id="pc-mercado" rows="3" style="width:100%"></textarea></label>
      <label class="f" style="margin-top:8px">Conclusão<textarea id="pc-concl" rows="3" style="width:100%"></textarea></label>
      <label style="display:flex;gap:6px;align-items:center;margin-top:8px"><input type="checkbox" id="pc-lim" checked> limitações e ressalvas</label>
      <label style="display:flex;gap:6px;align-items:center;margin:3px 0"><input type="checkbox" id="pc-log" checked> anexo: registro de execuções</label>
      <label style="display:flex;gap:6px;align-items:center;margin:3px 0"><input type="checkbox" id="pc-ref" checked> referências</label>
      <div class="eco-row" style="margin-top:10px"><button class="btn-primary" data-rl="pdocx">Baixar parecer Word (.docx)</button><button class="btn-ghost" data-rl="ptex">Baixar parecer LaTeX (.tex)</button></div>
    </div>
    <div class="card"><div class="card-title"><div class="card-title-icon" style="background:rgba(255,107,138,.15)">🧾</div><span>Log de auditoria (${log.length})</span></div>
      <div class="eco-note" style="margin:0 0 6px">Cada execução registra módulo, parâmetros, tamanho e SHA-256 dos dados enviados ao cálculo. Fica só neste navegador (últimas 200).</div>
      <div class="eco-row"><button class="btn-ghost" data-rl="logcsv">Exportar CSV</button><button class="btn-ghost" data-rl="logclear">Limpar log</button></div>
      <div class="eco-scroll"><table class="eco-tbl"><thead><tr><th>Data/hora</th><th>Módulo</th><th>Linhas</th><th>Hash</th><th>Status</th></tr></thead><tbody>${log.slice(-40).reverse().map((e) => `<tr><td>${esc(new Date(e.t).toLocaleString(document.documentElement.lang || 'pt-BR'))}</td><td>${esc(e.path)}</td><td>${e.rows}</td><td class="mono">${esc(String(e.hash).slice(0, 10))}</td><td>${e.ok ? 'ok' : esc(e.err || 'erro')}</td></tr>`).join('') || '<tr><td colspan="5">Sem execuções registradas.</td></tr>'}</tbody></table></div></div>`;
    Object.entries(keep).forEach(([id, v]) => { $('#' + id, root).value = v; });
    root._av = av;
  };
  const gather = async () => {
    const av = root._av || []; const items = [...root.querySelectorAll('.rl-sec')].filter((c) => c.checked).map((c) => av[+c.dataset.i]);
    const opts = { title: $('#rl-title', root).value, caso: $('#rl-caso', root).value, autor: $('#rl-autor', root).value, resumo: $('#rl-resumo', root).value, metodo: $('#rl-met', root).checked, incluiLog: $('#rl-log', root).checked };
    return buildReport(opts, S(), items, loadLog());
  };
  if (!root.dataset.rlReady) {
    root.dataset.rlReady = '1';
    root.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-rl]'); if (!b) return; const a = b.dataset.rl;
      if (a === 'refresh') { draw(); return; }
      if (a === 'logclear') { saveLog([]); draw(); ctx.toast('Log limpo.'); return; }
      if (a === 'logcsv') {
        const l = loadLog(); const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        ctx.download('log_auditoria.csv', '\ufeff' + 'data_hora;modulo;linhas;sha256;status;parametros\r\n' + l.map((e2) => [e2.t, e2.path, e2.rows, e2.hash, e2.ok ? 'ok' : 'erro', JSON.stringify(e2.params)].map(q).join(';')).join('\r\n'), 'text/csv;charset=utf-8'); return;
      }
      if (a === 'pdocx' || a === 'ptex') {
        const av2 = root._av || [];
        const items = [...root.querySelectorAll('.rl-sec')].filter((c) => c.checked).map((c) => av2[+c.dataset.i]);
        const v = (id) => ($('#' + id, root) ? $('#' + id, root).value : '');
        const Sx = S();
        const form = { titulo: v('pc-titulo'), processo: v('pc-proc'), partes: v('pc-partes'), autor: v('pc-autor'), orgao: v('pc-orgao'), resumo: v('pc-resumo'), objeto: v('pc-objeto'), mercado: v('pc-mercado'), conclusao: v('pc-concl'), recomendacao: v('pc-rec'), incLimites: $('#pc-lim', root).checked, incLog: $('#pc-log', root).checked, incRefs: $('#pc-ref', root).checked };
        const hash = await datasetHash(Sx);
        const meta = { dados: `${Sx.n.toLocaleString(document.documentElement.lang || 'pt-BR')} linhas × ${Sx.cols.length} colunas`, hash, versao: APP_VERSION + ' — cálculo local', log: loadLog() };
        if (!items.length && !form.objeto.trim() && !form.resumo.trim()) { ctx.toast('Rode análises ou preencha os textos.', 'err'); return; }
        const P = enDeep(collect(form, items, meta));
        const base = (form.processo || 'parecer').replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 40) || 'parecer';
        if (a === 'pdocx') ctx.download(`parecer_${base}.docx`, buildDocx(P));
        else ctx.download(`parecer_${base}.tex`, buildLatex(P, form), 'application/x-tex;charset=utf-8');
        return;
      }
      if (!(root._av || []).length) { ctx.toast('Nada para reportar ainda.', 'err'); return; }
      const html = enHtml(await gather());
      if (a === 'html') ctx.download('relatorio.html', html, 'text/html;charset=utf-8');
      else if (a === 'doc') ctx.download('relatorio.doc', '\ufeff' + html, 'application/msword');
      else if (a === 'print') { const w = window.open('', '_blank'); if (!w) { ctx.toast('Pop-up bloqueado.', 'err'); return; } w.document.write(html); w.document.close(); w.focus(); setTimeout(() => w.print(), 400); }
    });
  }
  draw();
  root._rlRefresh = draw;
}
