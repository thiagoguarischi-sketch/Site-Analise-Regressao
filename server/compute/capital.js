'use strict';
/**
 * Perda inesperada pelo modelo de um fator (Vasicek; base do IRB de Basileia):
 *   calote de i se √ρ_i·Z + √(1−ρ_i)·ε_i < Φ⁻¹(PD_i), com Z = economia (comum) e ε_i = risco próprio.
 *  - Fórmula (carteira muito pulverizada): perda no quantil q = Σ EAD·LGD·Φ((Φ⁻¹(PD) + √ρ·Φ⁻¹(q)) / √(1−ρ)).
 *  - Simulação: inclui a concentração da carteira real. Z é estratificado, o que reduz o ruído.
 * Perda inesperada = perda no quantil − perda esperada. LGD e EAD fixas. Sem ajuste de prazo.
 */
const { PanelError } = require('./panel');
const { LIMITS } = require('./credit');
const { normalQ, erf } = require('./statistics');

const fail = msg => { throw new PanelError(msg); };
const Phi = x => 0.5 * (1 + erf(x / Math.SQRT2));
const LEVELS = [0.9, 0.95, 0.99, 0.995, 0.999];
const MAX_WORK = 1.5e8, MAX_SIMS = 50000, MIN_SIMS = 10000, SEED = 20261222;

// Correlações do IRB de Basileia (CRE31), por tipo de carteira
const mix = (pd, lo, hi, k) => { const w = (1 - Math.exp(-k * pd)) / (1 - Math.exp(-k)); return lo * w + hi * (1 - w); };
const RHO = { varejo: pd => mix(pd, 0.03, 0.16, 35), rotativo: () => 0.04, imobiliario: () => 0.15, empresas: pd => mix(pd, 0.12, 0.24, 50) };

// Φ tabelada em [−8, 8] com interpolação linear (erro < 1e-7), para a simulação
const H = 1000, TAB = new Float64Array(16 * H + 2);
for (let i = 0; i < TAB.length; i++) TAB[i] = Phi(-8 + i / H);
function phiFast(x) { if (x <= -8) return 0; if (x >= 8) return 1; const u = (x + 8) * H, i = u | 0; return TAB[i] + (u - i) * (TAB[i + 1] - TAB[i]); }

function simulate(sev, c, rho, sims, seed) {
  let s = seed >>> 0;
  const rnd = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const n = sev.length, a = new Float64Array(n), b = new Float64Array(n), L = new Float64Array(sims);
  for (let i = 0; i < n; i++) { a[i] = c[i] / Math.sqrt(1 - rho[i]); b[i] = Math.sqrt(rho[i] / (1 - rho[i])); }
  for (let k = 0; k < sims; k++) {
    const z = normalQ((k + rnd()) / sims); let l = 0;
    for (let i = 0; i < n; i++) if (rnd() < phiFast(a[i] - b[i] * z)) l += sev[i];
    L[k] = l;
  }
  return L.sort();
}
const quant = (L, q) => L[Math.min(L.length - 1, Math.max(0, Math.ceil(q * L.length) - 1))];

/**
 * dados:  { pd, lgd, ead, y, isTest, group } (mesma ordem)
 * params: { conf: 0.9..0.9999, rhoMode: 'varejo'|'rotativo'|'imobiliario'|'empresas'|'fixa', rho, backtest: bool }
 */
function unexpectedLoss(dados, params = {}) {
  const d = dados || {}, n = Array.isArray(d.pd) ? d.pd.length : 0;
  if (!n) fail('Calcule a perda esperada antes.');
  if (n > LIMITS.MAX_N) fail(`Máximo de ${LIMITS.MAX_N.toLocaleString('pt-BR')} clientes.`);
  for (const k of ['pd', 'lgd', 'ead', 'y', 'isTest', 'group']) if (!Array.isArray(d[k]) || d[k].length !== n) fail('Dados da carteira incompletos.');
  const unit = v => v >= 0 && v <= 1;
  if (!d.pd.every(unit) || !d.lgd.every(unit) || !d.ead.every(v => v >= 0 && Number.isFinite(v))) fail('PD, LGD ou EAD inválida.');
  const conf = params.conf === undefined ? 0.999 : Number(params.conf);
  if (!(conf >= 0.9 && conf <= 0.9999)) fail('A confiança deve ficar entre 90% e 99,99%.');
  const mode = params.rhoMode === undefined ? 'varejo' : params.rhoMode, fixed = Number(params.rho);
  if (mode !== 'fixa' && !Object.prototype.hasOwnProperty.call(RHO, mode)) fail('Tipo de correlação inválido.');
  if (mode === 'fixa' && !(fixed >= 0 && fixed <= 0.9)) fail('A correlação deve ficar entre 0% e 90%.');

  const c = d.pd.map(p => normalQ(Math.min(1 - 1e-9, Math.max(1e-9, p)))), rho = d.pd.map(p => (mode === 'fixa' ? fixed : RHO[mode](p)));
  const sev = d.ead.map((e, i) => e * d.lgd[i]), el = sev.map((s, i) => s * d.pd[i]);
  const sum = a => a.reduce((s, v) => s + v, 0), EAD = sum(d.ead), EL = sum(el);
  if (!(EAD > 0)) fail('A exposição total é zero.');
  const wcdr = (i, zq, r) => Phi((c[i] + Math.sqrt(r) * zq) / Math.sqrt(1 - r));
  const formula = (q, rf) => { const z = normalQ(q); let s = 0; for (let i = 0; i < n; i++) if (sev[i]) s += sev[i] * wcdr(i, z, rf === undefined ? rho[i] : rf); return s; };

  const zc = normalQ(conf), capital = sev.map((s, i) => s * wcdr(i, zc, rho[i]) - el[i]), UL = sum(capital);
  const labels = [...new Set(d.group)].sort();
  const groups = labels.map(g => { const idx = []; d.group.forEach((v, i) => { if (v === g) idx.push(i); }); const f = a => idx.reduce((s, i) => s + a[i], 0), e = f(d.ead), u = f(capital); return { label: String(g), n: idx.length, ead: e, el: f(el), ul: u, ulRate: e ? u / e : null, share: UL ? u / UL : null, rho: e ? idx.reduce((s, i) => s + rho[i] * d.ead[i], 0) / e : null }; });

  /* simulação */
  const sims = Math.min(MAX_SIMS, Math.floor(MAX_WORK / n)), warnings = [];
  let mc = null;
  if (sims >= MIN_SIMS) {
    const L = simulate(sev, c, rho, sims, SEED), q = quant(L, conf), mean = sum(Array.from(L)) / sims, tail = L.filter(v => v >= q);
    const top = quant(L, 0.9995) || L[sims - 1], w = top / 24 || 1, bins = Array.from({ length: 24 }, (_, i) => ({ from: i * w, to: (i + 1) * w, p: 0 }));
    let over = 0; L.forEach(v => { if (v > top) over++; else bins[Math.min(23, Math.floor(v / w))].p += 1 / sims; });
    mc = { sims, mean, sd: Math.sqrt(L.reduce((s, v) => s + (v - mean) ** 2, 0) / (sims - 1)), var: q, es: sum(Array.from(tail)) / tail.length, hist: bins, histOver: over / sims, levels: LEVELS.map(p => quant(L, p)) };
    if (sims * (1 - conf) < 20) warnings.push('Poucas simulações além desse nível de confiança. Prefira a fórmula ou reduza a confiança.');
  } else warnings.push('Carteira grande: a simulação foi dispensada. Com muitos clientes, a fórmula é boa aproximação, salvo grandes concentrações.');

  /* previsto e ocorrido com calotes correlacionados */
  let backtest = null;
  if (params.backtest !== false) {
    const hasT = d.isTest.some(Boolean), idx = d.pd.map((_, i) => i).filter(i => !hasT || d.isTest[i] === 1), pick = a => idx.map(i => a[i]), S = Math.min(20000, Math.floor(MAX_WORK / 4 / idx.length));
    if (S >= 2000) { const L = simulate(pick(sev), pick(c), pick(rho), S, SEED + 1), real = idx.reduce((s, i) => s + d.y[i] * sev[i], 0); let le = 0, lt = 0; L.forEach(v => { if (v <= real) le++; if (v < real) lt++; });
      backtest = { sample: hasT ? 'teste' : 'estimação', n: idx.length, expected: idx.reduce((s, i) => s + el[i], 0), realized: real, lo: quant(L, 0.025), hi: quant(L, 0.975), pct: (le + lt) / 2 / S }; }
  }
  const sens = [0.02, 0.05, 0.1, 0.15, 0.2, 0.3].map(r => ({ rho: r, ul: formula(conf, r) - EL }));
  return { params: { conf, rhoMode: mode, rho: mode === 'fixa' ? fixed : null }, n, ead: EAD, el: EL, rhoMean: sum(rho.map((r, i) => r * d.ead[i])) / EAD,
    formula: { var: UL + EL, ul: UL, ulRate: UL / EAD }, mc: mc && { ...mc, ul: mc.var - EL, ulRate: (mc.var - EL) / EAD }, levels: LEVELS.map((q, i) => ({ q, formula: formula(q), mc: mc ? mc.levels[i] : null })),
    groups, sens, backtest, warnings, capital };
}

module.exports = { unexpectedLoss, RHO };
