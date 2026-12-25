// Funções auxiliares puras: formatação, escape, agregações estatísticas básicas.

export const mean = arr => arr.reduce((s, v) => s + v, 0) / arr.length;
export const sum = arr => arr.reduce((s, v) => s + v, 0);

// ARIMA(p,d,q)(P,D,Q)[s]; análises antigas não têm a parte sazonal
export function arimaName(m) {
  const en = localStorage.getItem('slope-lang') === 'en';
  const g = k => m?.[k] ?? 0, seas = m?.s > 1 && (g('P') || g('D') || g('Q'));
  return `${seas ? 'SARIMA' : 'ARIMA'}(${m?.p ?? '?'},${m?.d ?? '?'},${m?.q ?? '?'})${seas ? `(${g('P')},${g('D')},${g('Q')})[${m.s}]` : ''}${m?.drift ? (en ? ' + trend' : ' + tendência') : ''}${m?.log ? (en ? ' in logs' : ' em log') : ''}`;
}

// Casas fixas, salvo valores que sumiriam ("0.0000") ou ficariam ilegíveis: esses vão em notação científica
// Número na tela com o separador do idioma: vírgula em português, ponto em inglês.
// Nunca usar em CSV, scripts, campos de entrada nem em conta: ali o ponto continua.
export const dec = v => (v == null || localStorage.getItem('slope-lang') === 'en' ? v : String(v).replace(/(\d)\.(?=\d)/g, '$1,'));
export const fmt = (v, d = 4) => dec(fmtDot(v, d));
export const fmtDot = (v, d = 4) => {
  if (v == null || !isFinite(v)) return '—';
  const a = Math.abs(v);
  return a > 0 && a < 10 ** (1 - d) ? v.toExponential(3) : a >= 1e9 ? v.toExponential(4) : v.toFixed(d);
};
// Formatador de uma coluna: todas as linhas com as mesmas casas, conforme o maior valor
export const colFmt = (values, d = 3) => {
  const m = values.reduce((t, v) => Math.max(t, Math.abs(v) || 0), 0), dig = m > 0 && m < 1 ? d + Math.ceil(-Math.log10(m)) : d;
  return v => (v == null || !isFinite(v) ? '—' : dec(dig > 9 || m >= 1e9 ? v.toExponential(3) : v.toFixed(dig)));
};
// Termo de equação com sinal: " + 2.0000" ou " − 2.0000"
export const term = v => (v < 0 ? ` − ${fmt(-v)}` : ` + ${fmt(v)}`);
export const L = (pt, en) => (localStorage.getItem('slope-lang') === 'en' ? en : pt);
// As linhas estão em ordem de tempo? Só quando uma variável tem nome ou valores de data e segue sempre na mesma direção
export function timeOrdered(names, cols) {
  const T = /(^|[^\p{L}])(ano|year|data|date|m[eê]s|month|trimestre|quarter|semana|week|dia|day|per[ií]odo|period|tempo|time)(?![\p{L}])/iu;
  return cols.some((c, j) => {
    const dir = Math.sign(c[1] - c[0]);
    if (!dir || c.some((v, i) => i && Math.sign(v - c[i - 1]) !== dir)) return false;
    return T.test(names[j] || '') || c.every(v => Number.isInteger(v) && v >= 1800 && v <= 2200);
  });
}
// Durbin-Watson: fora de uma série, a ordem das linhas é arbitrária e o valor não diz nada
export const dwBox = (dw, ordered, fix = '') => {
  const ok = dw > 1.5 && dw < 2.5;
  return `<div class="alert ${ordered ? (ok ? 'alert-ok' : 'alert-warn') : ''}"${ordered ? '' : ' style="background:var(--bg3);border:1px solid var(--brd);color:var(--txt2)"'}>
        <b>Durbin-Watson:</b> DW=${dec(dw.toFixed(4))}<br>
        ${ordered ? window.t(ok ? 'diag-dw-ok' : 'diag-dw-fail') : L('Só vale com linhas em ordem de tempo. Nesse caso, valor longe de 2 indica autocorrelação.', 'Only valid when rows are in time order. In that case, a value far from 2 indicates autocorrelation.')}${ordered && !ok ? fix : ''}
      </div>`;
};
// Leva a tela até o resultado recém-calculado, abaixo da barra do topo; se ele já está à vista, não mexe
export function reveal(id) {
  const e = document.getElementById(id);
  if (!e) return;
  document.dispatchEvent(new CustomEvent('slope:result', { detail: id })); // fluxo.js recolhe os dados e mostra os atalhos
  requestAnimationFrame(() => {
    const top = e.getBoundingClientRect().top, bar = (document.querySelector('.topbar')?.offsetHeight || 0) + 12;
    if (top >= bar - 4 && top < innerHeight * 0.35) return;
    scrollTo({ top: scrollY + top - bar, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
}
export const hideEl = id => { const e = document.getElementById(id); if (e) e.style.display = 'none'; };
export const fmtPDot = v => (v == null || !isFinite(v)) ? '—' : v < 0.0001 ? '<0.0001' : v.toFixed(4);
export const fmtP = v => dec(fmtPDot(v));

// Listas de colunas. Ao trocar a base, só fica a coluna que a pessoa escolheu;
// a que o site sugeriu é sugerida de novo, senão uma sobra da base anterior entra na conta.
export const watchPicks = root => root.addEventListener('change', e => { if (e.target.tagName === 'SELECT') e.target.dataset.mine = '1'; });
export function fillPick(el, html, guess, reset) {
  const prev = el.value, mine = !reset && el.dataset.mine;
  el.innerHTML = html;
  if (mine && [...el.options].some(o => o.value === prev)) { el.value = prev; return; }
  delete el.dataset.mine;
  if (guess) el.value = guess;
}

// Escapa para uso seguro em HTML — inclui aspas, cobrindo também
// contextos de atributo (ex.: title="..."). NÃO é suficiente para
// strings JS dentro de atributos on*: nesses casos não interpole dados.
export function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Retorna o valor apenas se for um UUID; caso contrário, ''. Único jeito
// seguro de interpolar um id num atributo on* (esc() não basta lá, pois o
// browser decodifica entidades antes do parser JS): um UUID só contém
// [0-9a-f-], sem caracteres capazes de quebrar o contexto JS/HTML.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function safeId(v) {
  return UUID_RE.test(String(v ?? '')) ? String(v) : '';
}

export function fmtDate(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString(L('pt-BR', 'en-US'), { day: '2-digit', month: 'short', year: '2-digit' });
}

// Iniciais para avatares (amigos/chat). Mantém apenas letras/dígitos —
// evita injeção via inicial '<' quando interpolada em innerHTML.
export function initials(name, email) {
  const ini = (name || email || '?').split(' ').map(n => n[0]).filter(Boolean)
    .slice(0, 2).join('').toUpperCase().replace(/[^0-9A-ZÀ-Ý]/g, '');
  return ini || '?';
}

export function rmse(resid) {
  return Math.sqrt(resid.reduce((s, r) => s + r * r, 0) / resid.length);
}

export function mae(resid) {
  return resid.reduce((s, r) => s + Math.abs(r), 0) / resid.length;
}

export function mape(ys, yhat) {
  const v = ys
    .map((y, i) => y !== 0 ? Math.abs((y - yhat[i]) / y) : null)
    .filter(x => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length * 100 : null;
}

export function qualLabel(r2adj) {
  return r2adj >= 0.9 ? '🏆 Excelente'
       : r2adj >= 0.7 ? '✅ Bom'
       : r2adj >= 0.5 ? '⚠️ Moderado'
       : '❌ Fraco';
}

export function sigStars(p) {
  return p < 0.001 ? '★★★'
       : p < 0.01  ? '★★'
       : p < 0.05  ? '★'
       : p < 0.1   ? '·'
       : '';
}

