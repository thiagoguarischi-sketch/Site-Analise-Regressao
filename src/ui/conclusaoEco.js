// "Em poucas palavras" dos relatórios do Construtor, do Antitruste e do Risco de Crédito. Regras fixas, sem IA.
// Cada tela anota o resultado que desenhou (note), que ganha o cartão no topo. O relatório pede as frases (plainBlock) só se
// aquele resultado ainda estiver na tela.
import { b, CAUSE, evidence, join, num, part100, pct, small } from './conclusao.js';
import { L } from '../core/utils.js';

const kept = new WeakMap(), FULL = ['reg', 'credito'];
document.addEventListener('click', e => { const c = e.target.closest('[data-eco]')?.closest('.eco-plain'), k = c && kept.get(c.parentElement); if (k) document.dispatchEvent(new CustomEvent('slope:eco', { detail: { kind: k.kind, res: k.res, tap: true } })); });
export const block = lines => (lines.length ? `<h4>${L('Em poucas palavras', 'In a few words')}</h4><ul>${lines.map(t => `<li>${t}</li>`).join('')}</ul>` : '');
const lines = (kind, res) => { try { return RULES[kind](res).filter(Boolean); } catch (e) { console.warn('conclusão:', e); return []; } };
export function note(el, kind, res) {
  if (!el?.firstElementChild) return;
  const card = document.createElement('div');
  card.className = `${el.closest('.card') ? 'plain-in' : 'card'} plain-card eco-plain`; card.dataset.tela = ''; // data-tela: o relatório monta o texto dele à parte
  el.prepend(card); kept.set(el, { kind, res, card });
  fill(kept.get(el));
  if (FULL.includes(kind)) document.dispatchEvent(new CustomEvent('slope:eco', { detail: { kind, res } })); // no celular abre em tela cheia
}
function fill({ kind, res, card }) {
  const l = lines(kind, res);
  card.hidden = !l.length;
  card.innerHTML = `<div class="card-title">💬 ${L('Em poucas palavras', 'In a few words')}</div><ul class="plain-list">${l.map(t => `<li>${t}</li>`).join('')}</ul>${FULL.includes(kind) ? `<button type="button" class="btn-ghost cel-only" data-eco>${L('📊 Ver em tela cheia', '📊 View full screen')}</button><button type="button" class="btn-ghost pc-only" data-apres style="margin-top:12px">${L('▶ Apresentar', '▶ Present')}</button>` : ''}`;
}
window.addEventListener('slope:lang', () => document.querySelectorAll('.eco-plain').forEach(c => { const k = kept.get(c.parentElement); if (k?.card === c) fill(k); }));
export function plainBlock(el) {
  const k = kept.get(el);
  return k?.card.parentElement === el ? ecoBlock(k.kind, k.res) : '';
}
export const ecoBlock = (kind, res) => block(lines(kind, res));

const ok = v => typeof v === 'number' && Number.isFinite(v);
const ev = p => `${L('Evidência', 'Evidence:')} ${evidence(p)}.`;
const ends = (lo, hi) => L(`O valor provável fica entre ${num(Math.min(lo, hi))} e ${num(Math.max(lo, hi))} (95% de confiança).`, `The likely value is between ${num(Math.min(lo, hi))} and ${num(Math.max(lo, hi))} (95% confidence).`);
const upDown = v => (v >= 0 ? L('aumenta', 'increases') : L('diminui', 'decreases'));
const TRIAGE = () => L('É triagem: indica onde olhar, não conclui o caso.', 'This is screening: it shows where to look and does not decide the case.');

/* ───────── coeficientes de uma fórmula ───────── */
function term(n) {
  let m;
  if ((m = /^([^[\]:]+)\[(.+)\]$/.exec(n))) return { type: 'cat', v: m[1], lv: m[2] };
  if ((m = /^(?:log|ln)\(\s*([\p{L}_][\p{L}\p{N}_]*)\s*\)$/iu.exec(n))) return { type: 'log', v: m[1] };
  if (/^(?:[LFD]\d*\.)?[\p{L}_][\p{L}\p{N}_]*$/u.test(n)) return { type: 'num', v: n };
  return { type: 'mix', v: n };
}
const words = s => s.match(/[\p{L}_][\p{L}\p{N}_]*/gu) || [];
function effects(r, fam) {
  const all = r.coefs.filter(c => c.name !== '(Intercept)' && ok(c.coef) && ok(c.p)).map(c => ({ ...c, ...term(c.name) })), mixed = new Set(all.filter(c => c.type === 'mix').flatMap(c => words(c.name)));
  const plain = all.filter(c => c.type !== 'mix' && !mixed.has(c.v)), yes = plain.filter(c => c.p < 0.05).sort((p, q) => Math.abs(q.t ?? q.coef / q.se) - Math.abs(p.t ?? p.coef / p.se)), no = plain.filter(c => !(c.p < 0.05)), out = [];
  const logY = /^(?:log|ln)\((.+)\)$/i.exec(r.depvar || ''), y = b(logY ? logY[1] : r.depvar);
  const when = c => (c.type === 'cat' ? L(`Com ${b(`${c.v} = ${c.lv}`)}, frente ao grupo de referência`, `With ${b(`${c.v} = ${c.lv}`)}, compared with the reference group`) : c.type === 'log' ? L(`Quando ${b(c.v)} aumenta 1%`, `When ${b(c.v)} increases by 1%`) : L(`Quando ${b(c.v)} aumenta 1`, `When ${b(c.v)} increases by 1`));
  const k = c => (c.type === 'log' ? Math.exp(c.coef * Math.log(1.01)) : Math.exp(c.coef));
  const what = c => {
    if (fam === 'logit') return L(`a chance de ${yes01(r)} é multiplicada por ${num(k(c))}`, `the odds of ${yes01(r)} are multiplied by ${num(k(c))}`);
    if (fam === 'probit') return L(`${yes01(r)} fica ${c.coef > 0 ? 'mais' : 'menos'} provável`, `${yes01(r)} becomes ${c.coef > 0 ? 'more' : 'less'} likely`);
    if (fam === 'poisson' || fam === 'nbreg') return L(`o valor esperado de ${y} é multiplicado por ${num(k(c))}`, `the expected value of ${y} is multiplied by ${num(k(c))}`);
    if (logY) { const v = k(c) - 1; return L(`${y} ${upDown(v)} ${pct(Math.abs(v), 2)}, em média`, `${y} ${upDown(v)} by ${pct(Math.abs(v), 2)}, on average`); }
    const v = c.type === 'log' ? c.coef * Math.log(1.01) : c.coef, where = fam === 'qreg' ? L(`no quantil ${num(r.tau)}`, `at quantile ${num(r.tau)}`) : L('em média', 'on average');
    return c.type === 'cat' ? L(`${y} é ${num(Math.abs(v))} ${v >= 0 ? 'maior' : 'menor'}, ${where}`, `${y} is ${num(Math.abs(v))} ${v >= 0 ? 'higher' : 'lower'}, ${where}`) : L(`${y} ${upDown(v)} ${num(Math.abs(v))}, ${where}`, `${y} ${upDown(v)} by ${num(Math.abs(v))}, ${where}`);
  };
  yes.slice(0, 4).forEach(c => out.push(`${when(c)}, ${what(c)}${all.length > 1 ? L(', com o resto parado', ', holding the rest fixed') : ''}. ${ev(c.p)}`));
  if (yes.length > 4) out.push(L(`Outras ${yes.length - 4} variáveis também têm efeito claro. Veja a tabela.`, `${yes.length - 4} other variables also have a clear effect. See the table.`));
  if (no.length) out.push(L('Sem evidência clara de efeito próprio: ', 'No clear evidence of an effect of its own: ') + join([...no.slice(0, 6).map(c => b(c.type === 'cat' ? `${c.v} = ${c.lv}` : c.v)), ...(no.length > 6 ? [L(`mais ${no.length - 6}`, `${no.length - 6} more`)] : [])]) + '.');
  if (mixed.size) out.push(L('Há termos combinados (interação, potência ou outra conta). O efeito dessas variáveis não se lê em um coeficiente só: use "Efeitos marginais".', 'There are combined terms (interaction, power or another formula). The effect of these variables cannot be read from a single coefficient: use "Marginal effects".'));
  if (fam === 'logit' && yes.length) out.push(L('Chance é a razão entre acontecer e não acontecer. Não é a probabilidade.', 'Odds are the ratio of happening to not happening. They are not the probability.'));
  return out;
}
const yes01 = r => { const t = term(r.depvar || ''); return b(t.type === 'cat' ? `${t.v} = ${t.lv}` : `${r.depvar} = 1`); };
const FE = r => (r.fe?.length ? L(`A comparação é feita dentro de cada ${join(r.fe.map(f => b(f.name)))}: o que não muda ali já está descontado.`, `The comparison is made within each ${join(r.fe.map(f => b(f.name)))}: whatever does not change there is already removed.`) : '');
const test = (r, id) => r.tests?.find(t => t.id === id);

// Análise salva na conta (relatório do projeto): modelos do Construtor e risco de crédito
export function savedBlock(a) {
  const d = a.dados || {}, m = Array.isArray(d.models) ? d.models.filter(x => Array.isArray(x?.coefs)) : [];
  if (a.tipo === 'risco_credito') return d.target && ecoBlock('credito', { r: d, el: d.loss, cap: d.capital }) || '';
  if (a.tipo !== 'construtor' || !m.length) return '';
  return d.kind === 'tabela' ? ecoBlock('tabela', { models: m }) : ecoBlock('reg', { ...m[0], saved: true, fe: (m[0].fe || []).map(name => ({ name })) });
}

const RULES = {
  reg(r) {
    const fam = r.family || '', iv = !!r.first_stage, out = effects(r, fam);
    out.push(FE(r));
    if (iv) {
      const weak = r.first_stage.filter(s => s.f < 10);
      out.push(weak.length ? L(`Instrumento fraco para ${join(weak.map(s => b(s.endogenous)))}: não confie neste efeito.`, `Weak instrument for ${join(weak.map(s => b(s.endogenous)))}: do not trust this effect.`) : L('Os instrumentos têm força suficiente (F acima de 10).', 'The instruments are strong enough (F above 10).'));
      if (r.wu_hausman) out.push(r.wu_hausman.p < 0.05 ? L('A regressão comum daria um resultado diferente. O instrumento era necessário.', 'Ordinary regression would give a different result. The instrument was needed.') : L('A regressão comum daria um resultado parecido.', 'Ordinary regression would give a similar result.'));
      if (r.overid?.p < 0.05) out.push(L('Os instrumentos se contradizem: ao menos um não vale.', 'The instruments contradict each other: at least one is not valid.'));
    } else if (r.saved && /\([^()|]*~/.test(r.formula)) out.push(L('O modelo usa instrumento. Os testes dele não ficam salvos: abra no Construtor para conferir.', 'The model uses an instrument. Its tests are not saved: open it in the Builder to check.'));
    else if (!fam || fam === 're') { const w = ok(r.r2_within) ? r.r2_within : r.r2, y = b(r.depvar); if (ok(w)) out.push(L(`O modelo acompanha ${part100(w)} da variação de ${y}${ok(r.r2_within) ? ' dentro dos grupos' : ''}.`, `The model accounts for ${part100(w)} of the variation in ${y}${ok(r.r2_within) ? ' within the groups' : ''}.`)); }
    if (fam === 're') { const t = test(r, 'mundlak') || test(r, 'hausman'); if (t) out.push(t.p < 0.05 ? L('O teste recomenda efeitos fixos no lugar deste modelo.', 'The test recommends fixed effects instead of this model.') : L('O teste aceita este modelo de efeitos aleatórios.', 'The test accepts this random effects model.')); }
    if (fam === 'gmm') { const a = test(r, 'ar2'), h = test(r, 'hansen') || test(r, 'sargan'), bad = a?.p < 0.05 || h?.p < 0.05; out.push(bad ? L('Os testes rejeitam os instrumentos. Não use este resultado sem rever o modelo.', 'The tests reject the instruments. Do not use this result without revising the model.') : a || h ? L('Os testes não rejeitam os instrumentos.', 'The tests do not reject the instruments.') : ''); if (h?.p > 0.99) out.push(L('Há instrumentos demais: o teste perde o valor.', 'There are too many instruments: the test loses its value.')); }
    if (fam === 'tobit') out.push(L('O efeito vale para Y sem o limite, não para o Y observado.', 'The effect applies to Y without the limit, not to the observed Y.'));
    if (ok(r.auc)) out.push(L(`O modelo separa os dois grupos com AUC de ${num(r.auc)} (0,5 é sorteio; 1 é perfeito).`, `The model separates the two groups with an AUC of ${num(r.auc)} (0.5 is a coin toss; 1 is perfect).`));
    return [...out, ...small(r.n), iv ? L('A leitura de causa só vale se o instrumento afetar Y apenas por esse caminho. Isso não é testável.', 'The causal reading only holds if the instrument affects Y solely through this path. That cannot be tested.') : CAUSE()];
  },
  tabela({ models }) {
    const names = [...new Set(models.flatMap(m => m.coefs.map(c => c.name)))].filter(n => n !== '(Intercept)'), deps = [...new Set(models.map(m => m.depvar))], out = [], same = new Set(models.map(m => m.family || m.label || '')).size === 1;
    if (models.length < 2) return [];
    out.push(L(`A tabela reúne ${models.length} modelos${deps.length === 1 ? ` para ${b(deps[0])}` : ''}.`, `The table brings together ${models.length} models${deps.length === 1 ? ` for ${b(deps[0])}` : ''}.`));
    if (deps.length > 1) return [...out, L('O Y muda entre os modelos. Os coeficientes não se comparam diretamente.', 'Y differs between models. The coefficients are not directly comparable.')];
    for (const n of names.map(x => [x, models.flatMap(m => m.coefs.filter(c => c.name === x))]).filter(x => x[1].length > 1 && x[1].some(c => c.p < 0.05)).slice(0, 4)) {
      const v = n[1].map(c => c.coef), sig = n[1].filter(c => c.p < 0.05).length, one = v.every(x => x > 0) || v.every(x => x < 0);
      out.push(`${b(n[0])}: ${one ? L(`o efeito mantém a direção (${v[0] > 0 ? 'positiva' : 'negativa'})`, `the effect keeps its direction (${v[0] > 0 ? 'positive' : 'negative'})`) : L('o efeito muda de direção entre os modelos', 'the effect changes direction between models')}${same ? L(`, de ${num(Math.min(...v))} a ${num(Math.max(...v))}`, `, from ${num(Math.min(...v))} to ${num(Math.max(...v))}`) : ''}. ${L(`Evidência ao menos moderada em ${sig} de ${v.length}.`, `At least moderate evidence in ${sig} of ${v.length}.`)}`);
    }
    if (!same) out.push(L('Os tipos de modelo diferem. Compare direção e evidência, não o tamanho.', 'The model types differ. Compare direction and evidence, not size.'));
    return [...out, L('Um efeito que se mantém entre modelos é mais confiável.', 'An effect that holds across models is more reliable.'), CAUSE()];
  },
  did(r) {
    const k = r.did.key, y = b(r._params.outcome), t = r.event_study.pre_test, out = [];
    if (!k) return [];
    out.push(k.p < 0.1 ? L(`Depois da mudança, ${y} ficou ${num(Math.abs(k.coef))} ${k.coef >= 0 ? 'acima' : 'abaixo'} do esperado no grupo tratado, em média.`, `After the change, ${y} was ${num(Math.abs(k.coef))} ${k.coef >= 0 ? 'above' : 'below'} what was expected in the treated group, on average.`) + ` ${ev(k.p)}` : L(`Os dados não mostram efeito claro da mudança sobre ${y}.`, `The data show no clear effect of the change on ${y}.`), ends(k.ci_low, k.ci_high));
    return [...out, ...pre(t?.p)];
  },
  cs(r) {
    const k = r.overall_att, y = b(r._y || 'Y'), out = [];
    if (k) out.push(k.p < 0.1 ? L(`Depois de entrar no tratamento, as unidades ficaram com ${y} ${num(Math.abs(k.coef))} ${k.coef >= 0 ? 'acima' : 'abaixo'} do esperado, em média.`, `After entering treatment, units had ${y} ${num(Math.abs(k.coef))} ${k.coef >= 0 ? 'above' : 'below'} what was expected, on average.`) + ` ${ev(k.p)}` : L(`Os dados não mostram efeito médio claro sobre ${y}.`, `The data show no clear average effect on ${y}.`), ends(k.ci_low, k.ci_high));
    const g = (r.by_group || []).filter(x => ok(x.coef));
    if (g.length > 1) { const s = [...g].sort((p, q) => q.coef - p.coef); out.push(L(`O efeito vai de ${num(s[s.length - 1].coef)} (início em ${b(s[s.length - 1].group)}) a ${num(s[0].coef)} (início em ${b(s[0].group)}).`, `The effect ranges from ${num(s[s.length - 1].coef)} (starting in ${b(s[s.length - 1].group)}) to ${num(s[0].coef)} (starting in ${b(s[0].group)}).`)); }
    return [...out, ...pre(r.pretest?.p)];
  },
  sc(r) {
    const p = r.placebo.p_value, out = [L(`Depois da mudança, ${b(r.treated_unit)} ficou ${num(Math.abs(r.att))} ${r.att >= 0 ? 'acima' : 'abaixo'} da sua versão sintética, em média.`, `After the change, ${b(r.treated_unit)} was ${num(Math.abs(r.att))} ${r.att >= 0 ? 'above' : 'below'} its synthetic version, on average.`)];
    if (ok(p)) out.push(p <= 0.1 ? L(`Poucas unidades sem mudança mostram diferença desse tamanho (p = ${num(p)}). Isso sustenta o efeito.`, `Few units without the change show a difference this large (p = ${num(p)}). This supports the effect.`) : L(`Diferenças desse tamanho também aparecem em unidades sem mudança (p = ${num(p)}). O efeito não é claro.`, `Differences this large also appear in units without the change (p = ${num(p)}). The effect is not clear.`));
    if (r.pre_rmspe > 0) out.push(r.rmspe_ratio < 2 ? L('A diferença depois é pequena perto do erro que já existia antes.', 'The difference afterwards is small compared with the error that already existed before.') : L(`O erro depois é ${num(r.rmspe_ratio)} vezes o de antes.`, `The error afterwards is ${num(r.rmspe_ratio)} times the one before.`));
    const w = [...r.weights].filter(x => x.weight > 0.01).sort((a, c) => c.weight - a.weight).slice(0, 3);
    if (w.length) out.push(L('A versão sintética é formada principalmente por ', 'The synthetic version is made mainly of ') + join(w.map(x => `${b(x.unit)} (${pct(x.weight)})`)) + '.');
    return [...out, L('Só vale se nada mais mudou nessa unidade na mesma data.', 'It only holds if nothing else changed in that unit at the same date.')];
  },
  rd(r) {
    const e = r.conv.est, p = r.rob.p, y = b(r.y), out = [];
    out.push(p < 0.1 ? L(`No corte, ${y} é ${num(Math.abs(e))} ${e >= 0 ? 'maior' : 'menor'} do lado do tratamento.`, `At the cutoff, ${y} is ${num(Math.abs(e))} ${e >= 0 ? 'higher' : 'lower'} on the treatment side.`) + ` ${ev(p)}` : L(`Não há salto claro de ${y} no corte.`, `There is no clear jump in ${y} at the cutoff.`));
    if (ok(r.rob.lo) && ok(r.rob.hi)) out.push(ends(r.rob.lo, r.rob.hi));
    const bad = [r.density?.p < 0.05 && L('as linhas se acumulam de um lado do corte', 'rows pile up on one side of the cutoff'), r.placebo.some(x => x.rob?.p < 0.05) && L('há salto em um corte falso', 'there is a jump at a false cutoff'), r.balance.some(x => x.h && x.rob?.p < 0.05) && L('outra característica também salta no corte', 'another characteristic also jumps at the cutoff')].filter(Boolean);
    out.push(bad.length ? L(`Desconfie: ${join(bad)}.`, `Be careful: ${join(bad)}.`) : L('As checagens não mostram problema.', 'The checks show no problem.'));
    return [...out, r.fuzzy ? L('Vale só para quem recebeu o tratamento por causa do corte.', 'It applies only to those who got the treatment because of the cutoff.') : L('Vale para quem está perto do corte, não para todos.', 'It applies to those near the cutoff, not to everyone.')];
  },
  pm(r) {
    const y = b(r.y), who = r.effect === 'att' ? L('em quem recebeu', 'for those who received it') : L('na média de todos', 'on average for everyone'), worst = Math.max(0, ...r.balance.map(x => (ok(x.after) ? Math.abs(x.after) : 0)));
    return [r.p < 0.1 ? L(`Entre linhas parecidas, o tratamento está ligado a ${y} ${num(Math.abs(r.est))} ${r.est >= 0 ? 'maior' : 'menor'}, ${who}.`, `Among similar rows, treatment is linked to ${y} ${num(Math.abs(r.est))} ${r.est >= 0 ? 'higher' : 'lower'}, ${who}.`) + ` ${ev(r.p)}` : L(`Entre linhas parecidas, não há diferença clara em ${y}.`, `Among similar rows, there is no clear difference in ${y}.`),
      ok(r.raw) && L(`Sem parear, a diferença seria de ${num(r.raw)}.`, `Without matching, the difference would be ${num(r.raw)}.`), worst > 0.1 ? L('Os grupos ainda diferem em alguma característica. Leia com cautela.', 'The groups still differ in some characteristic. Read with caution.') : L('Depois de parear, os grupos ficaram parecidos nas características usadas.', 'After matching, the groups are similar in the characteristics used.'),
      L('O que não está nos dados ainda pode explicar a diferença.', 'Whatever is not in the data may still explain the difference.')];
  },

  /* ───────── antitruste ───────── */
  hhi({ m, c, u, a, z, g }) {
    const out = [L(`Juntas, ${b(a)} e ${b(z)} teriam ${num(m.merged_share)}% do mercado.`, `Together, ${b(a)} and ${b(z)} would have ${num(m.merged_share)}% of the market.`),
      L(`A concentração (HHI) sobe ${num(m.delta)} pontos, de ${num(m.pre)} para ${num(m.post)}.`, `Concentration (HHI) rises by ${num(m.delta)} points, from ${num(m.pre)} to ${num(m.post)}.`),
      c.flag ? L('Pela régua do CADE, a operação pede análise aprofundada.', 'By the CADE thresholds, the merger calls for in-depth analysis.') : L('Pela régua do CADE, a estrutura sozinha não preocupa.', 'By the CADE thresholds, structure alone is not a concern.'),
      u.presumption ? L('Pela régua dos EUA, a operação é presumida prejudicial.', 'By the US thresholds, the merger is presumed harmful.') : L('Pela régua dos EUA, não há presunção de dano.', 'By the US thresholds, there is no presumption of harm.')];
    if (g) out.push(...press(g));
    return [...out, TRIAGE()];
  },
  mercados(rows) {
    const n = rows.length, hi = rows.filter(r => r.H > 2500), top = [...rows].sort((p, q) => q.H - p.H)[0], nm = r => b(r.tt === undefined ? r.mm : `${r.mm} (${r.tt})`);
    return n ? [L(`${hi.length} de ${n} mercados são altamente concentrados (HHI acima de 2.500).`, `${hi.length} of ${n} markets are highly concentrated (HHI above 2,500).`), L(`O mais concentrado é ${nm(top)}, com HHI de ${num(top.H)}. É como se tivesse ${num(top.neq)} empresas iguais.`, `The most concentrated is ${nm(top)}, with an HHI of ${num(top.H)}. It is as if it had ${num(top.neq)} equal firms.`), TRIAGE()] : [];
  },
  press: g => [...press(g), TRIAGE()],
  perda({ cl, loss, t }) {
    return [L(`Um aumento de ${pct(t, 1)} no preço deixa de compensar se as vendas caírem mais de ${pct(cl, 1)}.`, `A ${pct(t, 1)} price increase stops paying off if sales fall by more than ${pct(cl, 1)}.`),
      ok(loss) && (loss < cl ? L(`A queda estimada é menor (${pct(loss, 1)}): o aumento compensaria. O mercado testado pode ser o relevante.`, `The estimated fall is smaller (${pct(loss, 1)}): the increase would pay off. The tested market may be the relevant one.`) : L(`A queda estimada é de ${pct(loss, 1)}: o aumento não compensaria. O mercado testado é estreito demais.`, `The estimated fall is ${pct(loss, 1)}: the increase would not pay off. The tested market is too narrow.`)), TRIAGE()];
  },
  demanda({ res, merger: m, hmt, grid: g, coord: c, rem }) {
    const e = res.elasticity, out = [];
    if (ok(e.own_mean)) out.push(L(`Se o preço de um produto sobe 1%, as vendas dele ${e.own_mean <= 0 ? 'caem' : 'sobem'} ${num(Math.abs(e.own_mean))}%, em média.`, `If a product's price rises by 1%, its sales ${e.own_mean <= 0 ? 'fall' : 'rise'} by ${num(Math.abs(e.own_mean))}%, on average.`));
    if (e.own_mean > 0) out.push(L('Isso contraria o esperado. Falta tratar o preço como endógeno ou rever os dados.', 'This is contrary to what is expected. Treat price as endogenous or review the data.'));
    else if (e.inelastic_share > 0.05) out.push(L(`Em ${pct(e.inelastic_share)} dos casos a demanda reage pouco demais ao preço. Desconfie da estimativa.`, `In ${pct(e.inelastic_share)} of cases demand reacts too little to price. Be careful with the estimate.`));
    if (res.first_stage?.some(s => s.f < 10)) out.push(L('Os instrumentos do preço são fracos: o resultado é pouco confiável.', 'The price instruments are weak: the result is not very reliable.'));
    if (m) { // preço dos produtos das partes, ponderado pela venda de antes; a média do mercado mistura troca de produto com aumento
      const own = m.products.filter(x => x.merging), w = own.reduce((t, x) => t + x.share_pre, 0), up = own.reduce((t, x) => t + x.price_change_pct * x.share_pre, 0) / w, bad = m.delta_cs_per_consumer < 0;
      if (ok(up)) out.push(L(`Na simulação, a fusão de ${join(m.firms_merged.map(x => b(x)))} ${up >= 0 ? 'aumenta' : 'reduz'} o preço dos produtos delas em ${num(Math.abs(up))}%, em média. O consumidor ${bad ? 'perde' : 'não perde'}.`, `In the simulation, the merger of ${join(m.firms_merged.map(x => b(x)))} ${up >= 0 ? 'raises' : 'lowers'} the price of their products by ${num(Math.abs(up))}%, on average. Consumers ${bad ? 'lose' : 'do not lose'}.`));
      if (!m.converged) out.push(L('A simulação não chegou a um equilíbrio. Leia com cautela.', 'The simulation did not reach an equilibrium. Read with caution.'));
    }
    if (g) out.push(g.eff_required_price_pct === null ? L('Nem um corte de custo de 90% evitaria o aumento de preço.', 'Not even a 90% cost cut would prevent the price increase.') : L(`Para o preço não subir, o custo das empresas teria de cair ${num(g.eff_required_price_pct)}%.`, `For the price not to rise, the firms' cost would have to fall by ${num(g.eff_required_price_pct)}%.`));
    if (hmt) out.push(hmt.expansion.satisfied ? L(`Menor mercado que passa no teste: ${join(hmt.expansion.market.map(x => b(x)))}.`, `Smallest market that passes the test: ${join(hmt.expansion.market.map(x => b(x)))}.`) : L('Nem com todos os produtos da base o teste de mercado é satisfeito. Há substitutos fora dos dados.', 'Even with every product in the dataset the market test is not met. There are substitutes outside the data.'));
    if (c?.post) { const d = c.post.avg_delta - c.pre.avg_delta; out.push(d < -0.02 ? L('Depois da fusão, fica mais fácil para as empresas se coordenarem.', 'After the merger, it becomes easier for firms to coordinate.') : d > 0.02 ? L('Depois da fusão, fica mais difícil para as empresas se coordenarem.', 'After the merger, it becomes harder for firms to coordinate.') : L('A fusão quase não muda o incentivo à coordenação.', 'The merger barely changes the incentive to coordinate.')); }
    const best = rem?.rows?.filter(x => x.key !== 'none' && ok(x.cs_recovered_pct)).sort((p, q) => q.cs_recovered_pct - p.cs_recovered_pct)[0];
    if (best) out.push(L(`O cenário que mais protege o consumidor é ${b(best.name)}: evita ${num(best.cs_recovered_pct)}% do dano.`, `The scenario that best protects consumers is ${b(best.name)}: it avoids ${num(best.cs_recovered_pct)}% of the harm.`));
    return [...out, L('São números de um modelo. Dependem da demanda estimada e do tamanho de mercado informado.', 'These are model numbers. They depend on the estimated demand and on the market size entered.')];
  },
  precos({ pairs }) {
    const by = k => pairs.filter(p => p.v === k).map(p => `${b(p.a)} × ${b(p.b)}`), out = [], cut = a => join(a.length > 5 ? [...a.slice(0, 5), L(`mais ${a.length - 5}`, `${a.length - 5} more`)] : a);
    if (by('Forte').length) out.push(L(`Preços que andam juntos no longo prazo: ${cut(by('Forte'))}. É sinal de mesmo mercado.`, `Prices that move together in the long run: ${cut(by('Forte'))}. This is a sign of the same market.`));
    if (by('Parcial').length) out.push(L(`Ligação parcial: ${cut(by('Parcial'))}. Precisa de outras provas.`, `Partial link: ${cut(by('Parcial'))}. Other evidence is needed.`));
    if (by('Fraca').length) out.push(L(`Sem ligação clara: ${cut(by('Fraca'))}.`, `No clear link: ${cut(by('Fraca'))}.`));
    return [...out, L('Preços podem andar juntos por custos em comum. Isso não prova que o cliente troca um pelo outro.', 'Prices may move together because of shared costs. This does not prove that customers switch between them.')];
  },
  fluxo(r) {
    return [L(`Do que é consumido na região, ${pct(r.lifo)} é produzido nela.`, `Of what is consumed in the region, ${pct(r.lifo)} is produced there.`), L(`Do que é produzido na região, ${pct(r.lofi)} fica nela.`, `Of what is produced in the region, ${pct(r.lofi)} stays there.`),
      Math.min(r.lifo, r.lofi) >= 0.75 ? L('A região troca pouco com as vizinhas: pode ser um mercado próprio.', 'The region trades little with its neighbors: it may be a market of its own.') : L('Há muita troca com outras regiões: o mercado tende a ser maior.', 'There is a lot of trade with other regions: the market tends to be larger.'), TRIAGE()];
  },
  geo({ res, A, B, cat }) {
    const out = res.map(r => L(`Em ${num(r.R)} km, ${b(A)} e ${b(B)} se cruzam em ${r.n_overlap} de ${r.n_areas} áreas. Áreas que preocupam: ${r.n_flag}.`, `Within ${num(r.R)} km, ${b(A)} and ${b(B)} overlap in ${r.n_overlap} of ${r.n_areas} areas. Areas of concern: ${r.n_flag}.`)).slice(0, 4);
    if (cat?.pooled) { const i = cat.qs.findIndex(q => q >= 0.8); if (i >= 0) out.push(L(`${pct(cat.qs[i])} dos clientes vêm de até ${num(cat.pooled.q[i])} km.`, `${pct(cat.qs[i])} of customers come from within ${num(cat.pooled.q[i])} km.`)); }
    return [...out, L('O resultado muda com o raio. Compare os raios antes de concluir.', 'The result changes with the radius. Compare the radii before concluding.'), TRIAGE()];
  },
  entrada({ prov, temp, sufH, sufG, L: yrs, sa, mvs }) {
    const yn = v => (v ? L('sim', 'yes') : L('não', 'no'));
    return [`${L('Um novo concorrente teria lucro?', 'Would a new competitor be profitable?')} <b>${yn(prov)}</b>. ${L(`Ele precisa de ${pct(mvs, 1)} do mercado e alcançaria ${pct(sa, 1)}.`, `It needs ${pct(mvs, 1)} of the market and would reach ${pct(sa, 1)}.`)}`,
      `${L('Chegaria a tempo?', 'Would it arrive in time?')} <b>${yn(temp)}</b>. ${L(`Leva ${yrs} ${yrs === 1 ? 'ano' : 'anos'}; o usual é até 2.`, `It takes ${yrs} ${yrs === 1 ? 'year' : 'years'}; the usual limit is 2.`)}`,
      `${L('Bastaria para conter o efeito da fusão?', 'Would it be enough to offset the merger?')} <b>${yn(sufH && sufG)}</b>.`,
      prov && temp && sufH && sufG ? L('Nesses números, a entrada pode conter o aumento de preço.', 'With these numbers, entry may contain the price increase.') : L('Nesses números, não conte com a entrada para conter o aumento de preço.', 'With these numbers, do not count on entry to contain the price increase.'),
      L('Barreiras como marca, licença e distribuição não entram na conta.', 'Barriers such as brand, licenses and distribution are not included.')];
  },
  franja({ r, noF }) {
    const p = r.price_change_pct, q = noF.price_change_pct;
    return [L(`Com a reação dos concorrentes menores, o preço ${p >= 0 ? 'sobe' : 'cai'} ${num(Math.abs(p))}%.`, `With the reaction of smaller competitors, the price ${p >= 0 ? 'rises' : 'falls'} by ${num(Math.abs(p))}%.`), L(`Sem essa reação, ${q >= 0 ? 'subiria' : 'cairia'} ${num(Math.abs(q))}%.`, `Without that reaction, it would ${q >= 0 ? 'rise' : 'fall'} by ${num(Math.abs(q))}%.`), L('Supõe produtos iguais entre as empresas.', 'It assumes identical products across firms.')];
  },
  compra(r) {
    const p = r.price_change_pct;
    return [Math.abs(p) < 0.05 ? L('O preço pago ao fornecedor quase não muda.', 'The price paid to suppliers barely changes.') : L(`O preço pago ao fornecedor ${p < 0 ? 'cai' : 'sobe'} ${num(Math.abs(p))}%.`, `The price paid to suppliers ${p < 0 ? 'falls' : 'rises'} by ${num(Math.abs(p))}%.`), L(`A quantidade comprada ${r.quantity_change_pct < 0 ? 'cai' : 'sobe'} ${num(Math.abs(r.quantity_change_pct))}%.`, `The quantity bought ${r.quantity_change_pct < 0 ? 'falls' : 'rises'} by ${num(Math.abs(r.quantity_change_pct))}%.`),
      p < -0.05 && L('Quem perde é o fornecedor. Isso não quer dizer preço menor para o consumidor.', 'Suppliers are the ones who lose. This does not mean lower prices for consumers.')];
  },
  cartel(r) {
    const n = r.flags.length;
    return [n ? L(`Sinais de alerta na triagem: ${n}. Estão listados abaixo.`, `Warning signs in the screening: ${n}. They are listed below.`) : L('A triagem não acendeu sinal de alerta.', 'The screening raised no warning sign.'), ok(r.avg_corr_dlnp) && (r.avg_corr_dlnp > 0.6 ? L('Os preços das empresas mudam quase ao mesmo tempo.', 'The firms\' prices change almost at the same time.') : L('Os preços das empresas não mudam em sincronia forte.', 'The firms\' prices do not change in strong sync.')),
      L('Preços parecidos também surgem de custos em comum. Isso não prova combinação.', 'Similar prices also arise from shared costs. This does not prove collusion.')];
  },

  /* ───────── risco de crédito ───────── */
  credito({ r, el, cap }) {
    const t = r.test, m = t || r.train || {}, a = m.auc, out = [L(`O modelo dá a cada cliente uma chance de ${b(`${r.target} = ${r.event}`)}.`, `The model gives each customer a chance of ${b(`${r.target} = ${r.event}`)}.`)];
    if (ok(a)) { const w = a >= 0.8 ? L('muito bem', 'very well') : a >= 0.7 ? L('bem', 'well') : a >= 0.6 ? L('razoavelmente', 'reasonably well') : L('mal', 'poorly'); out.push(L(`Ele separa ${w} quem paga de quem não paga: em ${pct(a)} dos pares, o mau pagador recebe a nota pior.`, `It separates payers from defaulters ${w}: in ${pct(a)} of pairs, the defaulter gets the worse score.`)); }
    const sig = (r.coef || []).slice(1).filter(c => c.p < 0.05 && ok(c.b)).sort((x, y) => x.p - y.p), up = sig.filter(c => c.b > 0).slice(0, 4), dn = sig.filter(c => c.b < 0).slice(0, 4);
    if (up.length) out.push(`${L('Aumentam o risco', 'Raise the risk')}: ${join(up.map(c => b(c.label)))}.`);
    if (dn.length) out.push(`${L('Reduzem o risco', 'Lower the risk')}: ${join(dn.map(c => b(c.label)))}.`);
    if (!sig.length) out.push(L('Nenhuma variável tem efeito claro sobre o risco.', 'No variable has a clear effect on risk.'));
    if (ok(m.pdMean) && ok(m.rate)) out.push(L(`Previu ${pct(m.pdMean, 1)} de calote; ocorreram ${pct(m.rate, 1)}.`, `It predicted ${pct(m.pdMean, 1)} defaults; ${pct(m.rate, 1)} occurred.`) + (m.rate > 1.2 * m.pdMean ? L(' O modelo está otimista demais.', ' The model is too optimistic.') : m.rate < 0.8 * m.pdMean ? L(' O modelo está pessimista demais.', ' The model is too pessimistic.') : L(' O nível está próximo.', ' The level is close.')));
    if (!t) out.push(L('Não foi testado em clientes fora do ajuste. O desempenho real tende a ser pior.', 'It was not tested on customers outside the fit. Real performance tends to be worse.'));
    if (el?.total && ok(el.total.elRate)) out.push(L(`De cada 100 emprestados, espera-se perder ${num(100 * el.total.elRate)}.`, `Of every 100 lent, the expected loss is ${num(100 * el.total.elRate)}.`));
    const v = cap?.mc || cap?.formula;
    if (v && ok(v.var) && cap.ead > 0) out.push(L(`Em um cenário muito ruim, a perda chegaria a ${num(100 * v.var / cap.ead)} de cada 100.`, `In a very bad scenario, the loss would reach ${num(100 * v.var / cap.ead)} of every 100.`));
    return [...out, CAUSE()];
  },
};
function pre(p) {
  return [ok(p) && (p < 0.05 ? L('Antes da mudança, os grupos já seguiam caminhos diferentes. O efeito pode estar errado.', 'Before the change, the groups were already on different paths. The effect may be wrong.') : L('Antes da mudança, os grupos andavam de forma parecida. Isso ajuda, mas não prova.', 'Before the change, the groups moved in a similar way. This helps but does not prove it.')),
    L('Só vale se, sem a mudança, os grupos continuassem andando juntos.', 'It only holds if, without the change, the groups had kept moving together.')];
}
function press({ a, z, gA, gB, nA, nB }) {
  const hi = Math.max(nA, nB), who = nA >= nB ? a : z;
  return [L(`Incentivo a subir preço depois da fusão: ${b(a)} ${num(100 * nA)}% e ${b(z)} ${num(100 * nB)}%${nA !== gA || nB !== gB ? ', já descontada a eficiência' : ''}.`, `Incentive to raise price after the merger: ${b(a)} ${num(100 * nA)}% and ${b(z)} ${num(100 * nB)}%${nA !== gA || nB !== gB ? ', net of efficiencies' : ''}.`),
    hi > 0.05 ? L(`Passa de 5% em ${b(who)}, o que costuma preocupar.`, `It exceeds 5% for ${b(who)}, which usually raises concern.`) : L('Fica abaixo de 5%, o que costuma preocupar pouco.', 'It stays below 5%, which is usually a minor concern.')];
}
