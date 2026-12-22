'use strict';
/**
 * Perda esperada de uma carteira de crédito, em um período (o mesmo da inadimplência observada):
 *   EL_i = PD_i × LGD_i × EAD_i;  EAD = saldo + CCF × max(limite − saldo, 0).
 * PD vem do modelo ou do scorecard. LGD e CCF são hipóteses informadas pelo usuário.
 * Recalibração opcional da PD por correção de chances (King e Zeng, 2001).
 * Cálculo puro: não lê nem grava dados no banco.
 */
const { PanelError } = require('./panel');
const { isMiss, LIMITS } = require('./credit');

const fail = msg => { throw new PanelError(msg); };
const sum = a => a.reduce((s, v) => s + v, 0);

/**
 * dados:  { pd, y, isTest, ead, limit?, lgd?: números, lgdCat?: textos, group: rótulos, seg?: textos } (mesma ordem)
 * params: { ccf, lgd, lgdMap: [{ level, lgd }], targetRate?, stressPd, stressLgd }  (frações, exceto stressPd)
 */
function expectedLoss(dados, params = {}) {
  const d = dados || {}, n = Array.isArray(d.pd) ? d.pd.length : 0;
  if (!n) fail('Estime a PD antes de calcular a perda.');
  if (n > LIMITS.MAX_N) fail(`Máximo de ${LIMITS.MAX_N.toLocaleString('pt-BR')} clientes.`);
  const need = (k, req) => { if (d[k] === undefined || d[k] === null) { if (req) fail('Escolha a coluna de saldo ou exposição.'); return null; } if (!Array.isArray(d[k]) || d[k].length !== n) fail('As colunas têm tamanhos diferentes.'); return d[k]; };
  const pd0 = need('pd', true), y = need('y', true), isTest = need('isTest', true), ead0 = need('ead', true), group = need('group', true);
  const limit = need('limit'), lgdCol = need('lgd'), lgdCat = need('lgdCat'), seg = need('seg');
  const num = (k, def, lo, hi, l) => { const v = params[k] === undefined ? def : Number(params[k]); if (!(v >= lo && v <= hi)) fail(`${l} inválido.`); return v; };
  const ccf = num('ccf', 0.5, 0, 1, 'CCF'), lgdDef = num('lgd', 0.45, 0, 1, 'LGD padrão'), sPd = num('stressPd', 1.5, 0.1, 20, 'Multiplicador da PD'), sLgd = num('stressLgd', 0.1, -1, 1, 'Acréscimo da LGD');
  if (pd0.some(p => !(p >= 0 && p <= 1)) || y.some(v => v !== 0 && v !== 1)) fail('PD ou inadimplência inválida.');
  const chkNum = (a, l) => { if (a && a.some(v => !isMiss(v) && (typeof v !== 'number' || v < 0))) fail(`${l} tem valores negativos ou não numéricos.`); };
  chkNum(ead0, 'A coluna de saldo'); chkNum(limit, 'A coluna de limite'); chkNum(lgdCol, 'A coluna de LGD');

  // LGD em coluna: aceita fração (0 a 1) ou percentual (0 a 100)
  let scale = 1;
  if (lgdCol) { const mx = lgdCol.reduce((m, v) => (isMiss(v) ? m : Math.max(m, v)), 0); if (mx > 100) fail('A coluna de LGD passa de 100%.'); if (mx > 1) scale = 100; }
  const map = new Map((Array.isArray(params.lgdMap) ? params.lgdMap : []).map(q => [String(q.level), Number(q.lgd)]));
  if ([...map.values()].some(v => !(v >= 0 && v <= 1))) fail('Há LGD de categoria inválida.');

  // recalibração do nível da PD
  const sampleRate = sum(y) / n;
  let k = 1;
  if (params.targetRate !== undefined && params.targetRate !== null) {
    const t = Number(params.targetRate); if (!(t > 0 && t < 1)) fail('A taxa de inadimplência da carteira deve ficar entre 0% e 100%.');
    if (!(sampleRate > 0 && sampleRate < 1)) fail('Não há como recalibrar: a base tem uma só classe.');
    k = (t / (1 - t)) / (sampleRate / (1 - sampleRate));
  }

  const idx = [], pd = [], ead = [], lgd = [], el = [];
  let noEad = 0, noLgd = 0, over = 0;
  for (let i = 0; i < n; i++) {
    if (isMiss(ead0[i]) || (limit && isMiss(limit[i]))) { noEad++; continue; }
    const p = k === 1 ? pd0[i] : (pd0[i] * k) / (1 - pd0[i] + pd0[i] * k);
    if (limit && limit[i] < ead0[i]) over++;
    const e = ead0[i] + (limit ? ccf * Math.max(0, limit[i] - ead0[i]) : 0);
    let l = lgdDef;
    if (lgdCol) { if (isMiss(lgdCol[i])) noLgd++; else l = lgdCol[i] / scale; }
    else if (lgdCat) { const c = isMiss(lgdCat[i]) ? null : String(lgdCat[i]); if (c !== null && map.has(c)) l = map.get(c); else noLgd++; }
    idx.push(i); pd.push(p); ead.push(e); lgd.push(l); el.push(p * l * e);
  }
  if (!idx.length) fail('Nenhum cliente tem saldo informado.');
  const EAD = sum(ead), EL = sum(el);
  if (!(EAD > 0)) fail('A exposição total é zero.');

  const agg = keep => {
    let c = 0, e = 0, l = 0, pe = 0, le = 0, real = 0, bad = 0, v = 0;
    for (let j = 0; j < idx.length; j++) if (keep(j)) { const yy = y[idx[j]], sev = lgd[j] * ead[j]; c++; e += ead[j]; l += el[j]; pe += pd[j] * ead[j]; le += sev; bad += yy; real += yy * sev; v += sev * sev * pd[j] * (1 - pd[j]); }
    return { n: c, ead: e, eadShare: e / EAD, pd: e ? pe / e : null, lgd: e ? le / e : null, el: l, elRate: e ? l / e : null, elShare: EL ? l / EL : null, defaults: bad, realized: real, sd: Math.sqrt(v) };
  };
  const by = labels => { const L = [...new Set(idx.map(i => labels[i]))]; return L.map(g => ({ label: g === null || g === undefined ? 'sem informação' : String(g), ...agg(j => labels[idx[j]] === g) })); };
  const groups = by(group).sort((a, b) => (a.label < b.label ? -1 : 1));
  let segments = null;
  if (seg) { const s = seg.map(v => (isMiss(v) ? null : String(v))); if (new Set(s).size > LIMITS.MAX_LEVELS) fail(`O segmento tem mais de ${LIMITS.MAX_LEVELS} categorias.`); segments = by(s).sort((a, b) => b.el - a.el); }

  const useTest = isTest.some(Boolean), bt = agg(j => !useTest || isTest[idx[j]] === 1);
  const backtest = { sample: useTest ? 'teste' : 'estimação', n: bt.n, expected: bt.el, realized: bt.realized, sd: bt.sd, lo: Math.max(0, bt.el - 1.959964 * bt.sd), hi: bt.el + 1.959964 * bt.sd };

  const stressed = (m, a) => sum(ead.map((e, j) => Math.min(1, pd[j] * m) * Math.min(1, Math.max(0, lgd[j] + a)) * e));
  const stress = { pdMult: sPd, lgdAdd: sLgd, onlyPd: stressed(sPd, 0), onlyLgd: stressed(1, sLgd), both: stressed(sPd, sLgd) };

  const top = (a, t) => { const s = [...a].sort((x, z) => z - x); return sum(s.slice(0, t)) / (sum(s) || 1); };
  const concentration = { top10Ead: top(ead, 10), top10El: top(el, 10), hhi: sum(ead.map(e => (e / EAD) ** 2)) };

  const warnings = [];
  if (noEad) warnings.push(`${noEad} cliente(s) sem saldo ou limite ficaram fora da carteira.`);
  if (noLgd) warnings.push(`${noLgd} cliente(s) sem LGD própria receberam a LGD padrão.`);
  if (over) warnings.push(`${over} cliente(s) têm saldo acima do limite. Para eles, a exposição é o saldo.`);
  if (k !== 1) warnings.push('As PDs foram recalibradas para a taxa informada. A comparação com a perda ocorrida deixa de valer.');
  return { total: { ...agg(() => true), effective: 1 / concentration.hhi }, groups, segments, backtest: k === 1 ? backtest : null, stress, concentration, sampleRate, recalibration: k, warnings,
    idx, pd, ead, lgd, el };
}

module.exports = { expectedLoss };
