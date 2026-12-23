// Conclusão em linguagem simples, por regras (sem IA e sem enviar nada). Um cartão no topo de cada resultado.
// Regra de escrita: fala em associação, nunca em causa; diz a força da evidência e até onde a conta vale.
import { esc, L, timeOrdered } from '../core/utils.js';
import { modelName } from './comparar.js';

const lang = () => (localStorage.getItem('slope-lang') === 'en' ? 'en-US' : 'pt-BR');
export const num = v => (v == null || !Number.isFinite(v) ? '—' : v.toLocaleString(lang(), Math.abs(v) >= 1000 ? { maximumFractionDigits: 0 } : { maximumSignificantDigits: 3 }));
export const pct = (v, d = 0) => (v * 100).toLocaleString(lang(), { maximumFractionDigits: d }) + '%';
export const part100 = r2 => (r2 > 0.995 ? L('mais de 99%', 'more than 99%') : r2 < 0.005 ? L('menos de 1%', 'less than 1%') : pct(r2));
export const b = s => `<b>${esc(s)}</b>`;
export const join = a => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + L(' e ', ' and ') + a[a.length - 1]);

// Passo que faz sentido na escala de X: 1 na maioria; 100 se X vai de 0 a 5.000; 0,01 se vai de 0 a 0,5
function step(xs) {
  let lo = Infinity, hi = -Infinity; const u = new Set();
  for (const x of xs) { if (x < lo) lo = x; if (x > hi) hi = x; if (u.size < 3) u.add(x); }
  const range = hi - lo;
  if (u.size === 2 && u.has(0) && u.has(1)) return { size: 1, binary: true, lo, hi };
  return { size: range >= 200 || range <= 2 ? 10 ** Math.floor(Math.log10((range || 1) / 10)) : 1, lo, hi };
}
const when = (name, s) => (s.binary ? L(`Quando ${b(name)} passa de 0 para 1`, `When ${b(name)} goes from 0 to 1`) : L(`Quando ${b(name)} aumenta ${num(s.size)}`, `When ${b(name)} increases by ${num(s.size)}`));
export const evidence = p => (p < 0.01 ? L('forte', 'strong') : p < 0.05 ? L('moderada', 'moderate') : L('fraca', 'weak'));
export const CAUSE = () => L('Associação não prova causa.', 'Association does not prove causation.');
const effect = (y, v) => L(`${b(y)} ${v >= 0 ? 'aumenta' : 'diminui'} ${num(Math.abs(v))}, em média`, `${b(y)} ${v >= 0 ? 'increases' : 'decreases'} by ${num(Math.abs(v))}, on average`);
const between = (lo, hi) => L(`entre ${num(Math.min(lo, hi))} e ${num(Math.max(lo, hi))}`, `between ${num(Math.min(lo, hi))} and ${num(Math.max(lo, hi))}`);
export const small = n => (n < 20 ? [L(`São só ${n} observações. Use como indício, não como prova.`, `There are only ${n} observations. Treat it as a clue, not as proof.`)] : []);
const ROBUST = r => (r.seType ? [L(`Margens e evidência calculadas com erros robustos (${r.seType.toUpperCase()}).`, `Margins and evidence use robust errors (${r.seType.toUpperCase()}).`)] : r.bp?.p <= 0.05 ? [L('A dispersão muda ao longo dos dados. Use erros robustos para conferir as margens.', 'The spread changes along the data. Use robust errors to check the margins.')] : []);
const EXACT = () => L('Todos os pontos caem exatamente sobre o modelo. Confira se Y não foi calculado a partir de X.', 'Every point lies exactly on the model. Check whether Y was computed from X.');

const RULES = {
  nova(r) {
    if (r.perfect) return [EXACT()];
    const s = step(r.xs), out = [];
    if (r.p_b1 < 0.1) {
      const se = r.t95 * r.se_b1;
      out.push(`${when(r.labelX, s)}, ${effect(r.labelY, r.b1 * s.size)}. ${L('Evidência', 'Evidence:')} ${evidence(r.p_b1)}.`);
      out.push(L(`O efeito provável fica ${between((r.b1 - se) * s.size, (r.b1 + se) * s.size)} (95% de confiança).`, `The likely effect is ${between((r.b1 - se) * s.size, (r.b1 + se) * s.size)} (95% confidence).`));
    } else out.push(L(`Os dados não mostram relação clara entre ${b(r.labelX)} e ${b(r.labelY)}.`, `The data show no clear relationship between ${b(r.labelX)} and ${b(r.labelY)}.`));
    out.push(L(`${b(r.labelX)} acompanha ${part100(r.r2)} da variação de ${b(r.labelY)}.`, `${b(r.labelX)} accounts for ${part100(r.r2)} of the variation in ${b(r.labelY)}.`));
    out.push(L(`Vale para ${b(r.labelX)} ${between(s.lo, s.hi)}. Fora disso, é palpite.`, `Valid for ${b(r.labelX)} ${between(s.lo, s.hi)}. Outside that range it is a guess.`));
    if (r.curve && r.curve.p < 0.05 && r.curve.partial >= 0.1) out.push(L('Há sinal de curva: a reta não conta tudo. Compare com a polinomial.', 'There are signs of a curve: the line does not tell the whole story. Compare with the polynomial.'));
    return [...out, ...ROBUST(r), ...small(r.n), CAUSE()];
  },
  multipla(r) {
    if (r.perfect) return [EXACT()];
    const sd = a => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };
    const v = r.varNames.map((name, i) => ({ name, i, b: r.beta[i + 1], p: r.p_beta[i + 1], w: Math.abs(r.beta[i + 1]) * sd(r.Xs[i]) }));
    const yes = v.filter(x => x.p < 0.05).sort((x, y) => y.w - x.w), no = v.filter(x => !(x.p < 0.05)), out = [];
    yes.slice(0, 4).forEach(x => { const s = step(r.Xs[x.i]); out.push(`${when(x.name, s)}, ${effect(r.labelY, x.b * s.size)}, ${L('com as outras variáveis paradas', 'holding the other variables fixed')}. ${L('Evidência', 'Evidence:')} ${evidence(x.p)}.`); });
    if (yes.length > 1) out.push(L(`A variável de maior peso é ${b(yes[0].name)}.`, `The variable with the largest weight is ${b(yes[0].name)}.`));
    if (no.length) out.push(L(`Sem evidência clara de efeito próprio: ${join(no.map(x => b(x.name)))}.`, `No clear evidence of an effect of its own: ${join(no.map(x => b(x.name)))}.`));
    const vif = v.filter(x => r.vif[x.i] > 10);
    if (vif.length) out.push(L(`${join(vif.map(x => b(x.name)))} ${vif.length > 1 ? 'andam' : 'anda'} muito junto com outras variáveis. O efeito separado é pouco confiável.`, `${join(vif.map(x => b(x.name)))} ${vif.length > 1 ? 'move' : 'moves'} closely with other variables. The separate effect is not very reliable.`));
    out.push(L(`Juntas, as variáveis acompanham ${part100(r.r2)} da variação de ${b(r.labelY)}.`, `Together, the variables account for ${part100(r.r2)} of the variation in ${b(r.labelY)}.`));
    return [...out, ...ROBUST(r), ...small(r.n), CAUSE()];
  },
  logistica(r) {
    const out = [], ev = / = /.test(r.labelY) ? b(r.labelY) : `${b(r.labelY)} = 1`;
    if (r.collinear) return [L('Há variáveis repetidas ou quase iguais. Tire uma delas para o modelo valer.', 'Some variables are repeated or nearly identical. Remove one for the model to be valid.')];
    if (r.separation) out.push(L('Alguma variável separa quase por completo os casos 0 e 1. Os efeitos abaixo são aproximados.', 'Some variable separates the 0 and 1 cases almost completely. The effects below are approximate.'));
    const v = r.varNames.map((name, i) => ({ name, i, b: r.beta[i + 1], p: r.pZ[i + 1] })), yes = v.filter(x => x.p < 0.05).sort((x, y) => x.p - y.p), no = v.filter(x => !(x.p < 0.05));
    yes.slice(0, 4).forEach(x => { const s = step(r.Xs[x.i]), k = Math.exp(x.b * s.size); out.push(`${when(x.name, s)}, ${L(`a chance de ${ev} é multiplicada por ${num(k)}`, `the odds of ${ev} are multiplied by ${num(k)}`)}. ${L('Evidência', 'Evidence:')} ${evidence(x.p)}.`); });
    if (r.separation && !yes.length) out.push(L('Com essa separação, não dá para medir o efeito de cada variável.', 'With this separation, the effect of each variable cannot be measured.'));
    else if (no.length) out.push(L(`Sem evidência clara de efeito: ${join(no.map(x => b(x.name)))}.`, `No clear evidence of an effect: ${join(no.map(x => b(x.name)))}.`));
    const a = r.auc, q = a >= 0.9 ? L('muito bem', 'very well') : a >= 0.8 ? L('bem', 'well') : a >= 0.7 ? L('razoavelmente', 'reasonably well') : a >= 0.6 ? L('mal', 'poorly') : L('quase como um sorteio', 'almost like a coin toss');
    out.push(L(`O modelo separa os casos 0 e 1 ${q} (AUC ${num(a)}). Em dados novos, costuma ser um pouco pior.`, `The model separates 0 and 1 cases ${q} (AUC ${num(a)}). On new data it is usually a bit worse.`));
    if (yes.length) out.push(L('Chance é a razão entre acontecer e não acontecer. Não é a probabilidade.', 'Odds are the ratio of happening to not happening. They are not the probability.'));
    return [...out, ...small(r.n), CAUSE()];
  },
  polinomial(r) {
    const out = [], x = b(r.labelX), y = b(r.labelY), s = step(r.xs), d = r.degree;
    if (r.perfect) return [EXACT()];
    if (d === 1 && !(r.p_beta[1] < 0.1)) out.push(L(`Os dados não mostram relação clara, em linha reta, entre ${x} e ${y}. Teste o grau 2: pode haver uma curva.`, `The data show no clear straight-line relationship between ${x} and ${y}. Try degree 2: there may be a curve.`));
    else if (d === 2 && r.p_beta[2] < 0.05) {
      const top = -r.beta[1] / (2 * r.beta[2]), peak = r.beta[2] < 0;
      if (top > s.lo && top < s.hi) out.push(peak ? L(`${y} sobe até ${x} chegar perto de ${num(top)} e depois cai.`, `${y} rises until ${x} is near ${num(top)}, then falls.`) : L(`${y} cai até ${x} chegar perto de ${num(top)} e depois sobe.`, `${y} falls until ${x} is near ${num(top)}, then rises.`));
      else { const up = r.beta[1] + 2 * r.beta[2] * (s.lo + s.hi) / 2 > 0, faster = up === r.beta[2] > 0; out.push(L(`${y} ${up ? 'sobe' : 'cai'} com ${x}, cada vez mais ${faster ? 'rápido' : 'devagar'}.`, `${y} ${up ? 'rises' : 'falls'} with ${x}, at an ${faster ? 'increasing' : 'ever slower'} pace.`)); }
    } else if (d > 1 && !(r.p_beta[d] < 0.05)) out.push(L(`O termo de grau ${d} não melhora o ajuste de forma clara. Tente um grau menor.`, `The degree ${d} term does not clearly improve the fit. Try a lower degree.`));
    else out.push(d === 1 ? L(`Grau 1 é uma reta: ${effect(r.labelY, r.beta[1] * s.size)}, a cada ${num(s.size)} em ${x}.`, `Degree 1 is a straight line: ${effect(r.labelY, r.beta[1] * s.size)}, for each ${num(s.size)} in ${x}.`) : L(`A relação entre ${x} e ${y} muda de ritmo ao longo dos dados. Leia pelo gráfico, não pelos coeficientes.`, `The relationship between ${x} and ${y} changes pace along the data. Read the chart, not the coefficients.`));
    out.push(L(`A curva acompanha ${part100(r.r2)} da variação de ${y}.`, `The curve accounts for ${part100(r.r2)} of the variation in ${y}.`));
    if (d >= 4 || r.n < 5 * (d + 1)) out.push(L('Curva flexível para poucos dados: pode estar seguindo o acaso.', 'A flexible curve for few data points: it may be following noise.'));
    out.push(L(`Vale para ${x} ${between(s.lo, s.hi)}.${d > 1 ? ' Fora disso, a curva dispara.' : ' Fora disso, é palpite.'}`, `Valid for ${x} ${between(s.lo, s.hi)}.${d > 1 ? ' Outside that range the curve blows up.' : ' Outside that range it is a guess.'}`));
    return [...out, CAUSE()];
  },
  serie(r) {
    const y = b(r.labelY), out = [];
    if (r.model === 'var') {
      const g = r.granger.filter(x => x.pval < 0.05).sort((p, q) => p.pval - q.pval), nm = i => b(r.varNames[i]);
      g.slice(0, 5).forEach(x => out.push(L(`O passado de ${nm(x.from)} ajuda a prever ${nm(x.to)}. Evidência ${evidence(x.pval)}.`, `Past values of ${nm(x.from)} help predict ${nm(x.to)}. Evidence: ${evidence(x.pval)}.`)));
      if (!g.length) out.push(L('Nenhuma série ajuda a prever a outra de forma clara.', 'No series clearly helps predict another.'));
      out.push(`${L('Próximo período', 'Next period')}: ${join(r.forecast[0].map((v, i) => `${nm(i)} ${num(v)}`))}.`);
      return [...out, L('Ajudar a prever (Granger) não é causar.', 'Helping to predict (Granger) is not causing.')];
    }
    if (r.model === 'arima') {
      const h = r.forecastY.length - 1, last = r.values[r.values.length - 1];
      out.push(L(`Próximo período: ${y} perto de ${num(r.forecastY[0])}, ${between(r.ciLower[0], r.ciUpper[0])} com 95% de confiança.`, `Next period: ${y} near ${num(r.forecastY[0])}, ${between(r.ciLower[0], r.ciUpper[0])} with 95% confidence.`));
      if (h) out.push(L(`Em ${h + 1} períodos: ${num(r.forecastY[h])} (hoje: ${num(last)}). A faixa vai ${between(r.ciLower[h], r.ciUpper[h]).replace('entre', 'de').replace(' e ', ' a ')}.`, `In ${h + 1} periods: ${num(r.forecastY[h])} (today: ${num(last)}). The range is ${between(r.ciLower[h], r.ciUpper[h])}.`));
      if (r.ljungBoxP != null) out.push(r.ljungBoxP < 0.05 ? L('Ainda sobra padrão que o modelo não captou. Tente outras ordens ou o modo automático.', 'Some pattern is still left over. Try other orders or automatic mode.') : L('O modelo captou o padrão da série: o que sobrou parece acaso.', 'The model captured the pattern: what is left looks like noise.'));
      return [...out, ...small(r.n), L('Previsão supõe que o futuro repita o padrão do passado.', 'Forecasts assume the future repeats the past pattern.')];
    }
    if (r.model === 'garch') {
      const now = r.sigma[r.sigma.length - 1], next = r.sigmaForecast[r.sigmaForecast.length - 1], mean = Math.sqrt(r.uncondVar);
      if (r.persistence < 0.98) out.push(L(`A oscilação atual de ${y} está ${now > mean * 1.1 ? 'acima' : now < mean * 0.9 ? 'abaixo' : 'perto'} do normal (${num(now)}; o normal é ${num(mean)}).`, `Current volatility of ${y} is ${now > mean * 1.1 ? 'above' : now < mean * 0.9 ? 'below' : 'near'} normal (${num(now)}; normal is ${num(mean)}).`));
      out.push(L(`Em ${r.sigmaForecast.length} períodos, deve ficar perto de ${num(next)}.`, `In ${r.sigmaForecast.length} periods it should be near ${num(next)}.`));
      out.push(r.persistence > 0.95 ? L('Um susto demora muito a passar.', 'A shock takes a long time to fade.') : L(`Metade do efeito de um susto some em cerca de ${num(Math.max(1, Math.round(r.halfLife)))} período(s).`, `Half of a shock fades in about ${num(Math.max(1, Math.round(r.halfLife)))} period(s).`));
      return [...out, ...(r.n < 200 ? [L(`GARCH pede séries longas. Com ${r.n} períodos, a estimativa é instável.`, `GARCH needs long series. With ${r.n} periods the estimate is unstable.`)] : []), L('O modelo fala do tamanho da oscilação, não da direção.', 'The model describes the size of swings, not their direction.')];
    }
    const flat = Math.abs(r.b1 * r.n) < 0.5 * r.stdev;
    out.push(flat ? L(`${y} não tem tendência clara no período.`, `${y} has no clear trend over the period.`) : L(`${y} ${r.b1 > 0 ? 'cresce' : 'cai'} cerca de ${num(Math.abs(r.b1))} por período.`, `${y} ${r.b1 > 0 ? 'grows' : 'falls'} about ${num(Math.abs(r.b1))} per period.`));
    out.push(L(`Se o ritmo continuar, o próximo período fica perto de ${num(r.projValues[0])}.`, `If the pace continues, the next period will be near ${num(r.projValues[0])}.`));
    out.push(L(`Maior valor: ${b(r.labels[r.maxIdx])} (${num(r.maxVal)}). Menor: ${b(r.labels[r.minIdx])} (${num(r.minVal)}).`, `Highest: ${b(r.labels[r.maxIdx])} (${num(r.maxVal)}). Lowest: ${b(r.labels[r.minIdx])} (${num(r.minVal)}).`));
    return [...out, L('É uma descrição simples, sem margem de erro. Para prever com faixa, use o ARIMA.', 'This is a simple description, with no margin of error. To forecast with a range, use ARIMA.')];
  },
  quantilica(r) {
    const t = [...r.taus].sort((p, q) => p - q), at = q => r.quantileResults[q].b1, s = step(r.xs), lo = t[0], hi = t[t.length - 1], mid = t.includes(0.5) ? 0.5 : t[Math.floor(t.length / 2)];
    const part = q => (q === 0.5 ? L('no meio (mediana)', 'in the middle (median)') : q < 0.5 ? L(`entre os ${pct(q)} menores valores`, `among the lowest ${pct(q)} of values`) : L(`entre os ${pct(1 - q)} maiores valores`, `among the highest ${pct(1 - q)} of values`));
    const out = [`${when(r.lx, s)}, ${b(r.ly)} ${at(mid) >= 0 ? L('aumenta', 'increases by') : L('diminui', 'decreases by')} ${num(Math.abs(at(mid) * s.size))} ${part(mid)}.`];
    if (t.length > 1) {
      out.push(L(`O efeito é ${num(at(lo) * s.size)} ${part(lo)} e ${num(at(hi) * s.size)} ${part(hi)}.`, `The effect is ${num(at(lo) * s.size)} ${part(lo)} and ${num(at(hi) * s.size)} ${part(hi)}.`));
      const gap = Math.abs(at(hi) - at(lo)), ref = Math.max(Math.abs(at(lo)), Math.abs(at(hi)));
      out.push(gap > 0.25 * ref ? L('O efeito muda bastante ao longo de Y: a média esconderia isso.', 'The effect changes a lot along Y: an average would hide it.') : L('O efeito é parecido em toda a faixa de Y. A regressão linear conta quase a mesma história.', 'The effect is similar across Y. Linear regression tells almost the same story.'));
    }
    return [...out, L('Esta aba não calcula margem de erro. Para isso, use a quantílica do Construtor.', 'This tab does not compute a margin of error. For that, use the quantile model in the Builder.'), ...small(r.xs.length), CAUSE()];
  },
  regularizada(r) {
    if (r.names) {
      const k = r.type === 'ridge' ? 'ridge' : 'lasso', m = r[k], nm = k === 'ridge' ? 'Ridge' : 'Lasso', by = r.names.map((n, i) => ({ n, i, w: Math.abs(m.std[i]) })).sort((x, y) => y.w - x.w), on = by.filter(x => x.w > 0), off = by.filter(x => !x.w), out = [];
      const list = a => (a.length > 6 ? a.slice(0, 6).map(x => b(x.n)).join(', ') + L(` e mais ${a.length - 6}`, ` and ${a.length - 6} more`) : join(a.map(x => b(x.n))));
      if (!on.length) out.push(L(`Com λ = ${num(r.lambda)}, o Lasso zerou tudo. Diminua o λ.`, `With λ = ${num(r.lambda)}, Lasso set everything to zero. Lower λ.`));
      else if (off.length) out.push(L(`O ${nm} ficou com ${on.length} de ${by.length} variáveis: ${list(on)}.`, `${nm} kept ${on.length} of ${by.length} variables: ${list(on)}.`), L(`Fora do modelo: ${list(off)}.`, `Left out: ${list(off)}.`));
      if (on.length) { const x = on[0], s = step(r.Xs[x.i]); out.push(L(`Maior peso: ${b(x.n)}. ${when(x.n, s)}, ${effect(r.ly, m.betas[x.i] * s.size)}.`, `Largest weight: ${b(x.n)}. ${when(x.n, s)}, ${effect(r.ly, m.betas[x.i] * s.size)}.`)); }
      const good = [['Ridge', r.best.ridge], ['Lasso', r.best.lasso]].filter(x => x[1]);
      if (r.cv.ols == null) out.push(L(`OLS não tem solução aqui. Menor erro em linhas novas: ${good.map(([n, x]) => `${n} com λ = ${num(x.lambda)}`).join(L(' e ', ' and '))}.`, `OLS has no solution here. Lowest error on new rows: ${good.map(([n, x]) => `${n} with λ = ${num(x.lambda)}`).join(' and ')}.`));
      else out.push(good.length ? L(`Em linhas novas, a penalidade ajuda: ${join(good.map(([n, x]) => `${n} com λ = ${num(x.lambda)}`))}.`, `On new rows, the penalty helps: ${join(good.map(([n, x]) => `${n} with λ = ${num(x.lambda)}`))}.`) : L('Nenhum λ testado previu melhor que a regressão múltipla comum.', 'No tested λ predicted better than ordinary multiple regression.'));
      out.push(L('Os efeitos são encolhidos de propósito. Não há p-valor nem margem de erro.', 'Effects are shrunk on purpose. There is no p-value or margin of error.'));
      if (off.length) out.push(L('Entre variáveis parecidas, o Lasso escolhe uma. A que saiu pode importar.', 'Among similar variables, Lasso picks one. The one left out may matter.'));
      return [...out, ...small(r.Y.length), CAUSE()];
    }
    const s = step(r.xs), out = [L(`Sem penalidade, ${b(r.ly)} ${r.ols.b1 >= 0 ? 'aumenta' : 'diminui'} ${num(Math.abs(r.ols.b1 * s.size))} a cada ${num(s.size)} em ${b(r.lx)}.`, `Without a penalty, ${b(r.ly)} ${r.ols.b1 >= 0 ? 'increases' : 'decreases'} by ${num(Math.abs(r.ols.b1 * s.size))} for each ${num(s.size)} in ${b(r.lx)}.`)];
    const show = (n, m) => out.push(m.b1 === 0 ? L(`O ${n} zerou o efeito com λ = ${num(r.lambda)}.`, `${n} set the effect to zero with λ = ${num(r.lambda)}.`) : L(`Com ${n} e λ = ${num(r.lambda)}, o efeito vai a ${num(m.b1 * s.size)}.`, `With ${n} and λ = ${num(r.lambda)}, the effect becomes ${num(m.b1 * s.size)}.`));
    if (r.type !== 'lasso') show('Ridge', r.ridge);
    if (r.type !== 'ridge') show('Lasso', r.lasso);
    const good = [['Ridge', r.best?.ridge], ['Lasso', r.best?.lasso]].filter(x => x[1]);
    out.push(good.length ? L(`Em dados fora da amostra, a penalidade ajuda: ${join(good.map(([n, x]) => `${n} com λ = ${num(x.lambda)}`))}.`, `Out of sample, the penalty helps: ${join(good.map(([n, x]) => `${n} with λ = ${num(x.lambda)}`))}.`) : L('Nenhuma penalidade testada previu melhor. A regressão linear basta aqui.', 'No tested penalty predicted better. Linear regression is enough here.'));
    return [...out, ...small(r.xs.length), CAUSE()];
  },
  comparar(r) {
    const ok = r.models.filter(m => !m.failed), best = ok.find(m => m.best), pk = ok.find(m => m.pick), nm = m => b(modelName(m, r.names)), y = b(r.yName), out = [];
    if (pk.id === 'mean') out.push(L(`Nenhum modelo prevê ${y} com folga sobre a média. Essas variáveis dizem pouco sobre ele.`, `No model clearly beats the mean when predicting ${y}. These variables say little about it.`));
    else out.push(L(`Indicado: ${nm(pk)}. Em linhas novas, erra perto de ${num(pk.rmse)} em ${y}, ${pct(pk.gain)} menos que chutar a média.`, `Suggested: ${nm(pk)}. On new rows it misses ${y} by about ${num(pk.rmse)}, ${pct(pk.gain)} less than guessing the mean.`));
    if (pk !== best) out.push(L(`O menor erro é de ${nm(best)} (${num(best.rmse)}), mas a diferença é pequena. No empate, vale o mais simples.`, `The lowest error is from ${nm(best)} (${num(best.rmse)}), but the difference is small. In a tie, the simpler one wins.`));
    else { const t = ok.filter(m => m.tie && m !== best); if (t.length) out.push(L(`Empate com ele: ${join(t.slice(0, 4).map(nm))}.`, `Tied with it: ${join(t.slice(0, 4).map(nm))}.`)); }
    if (timeOrdered(r.names, r.Xs)) out.push(L('As linhas estão em ordem de tempo. Para prever o futuro, o erro real tende a ser maior.', 'Rows are in time order. When forecasting the future, the real error tends to be larger.'));
    out.push(L(`Foram ${ok.length} modelos em ${r.n} linhas. Escolher entre muitos deixa o vencedor um pouco otimista.`, `${ok.length} models on ${r.n} rows. Choosing among many makes the winner look slightly optimistic.`));
    return [...out, ...small(r.n), L('Prever bem não prova causa.', 'Predicting well does not prove causation.')];
  },
};

// Frases da conclusão, em HTML; vazio se algo falhar
export function plainLines(kind, res) { try { return RULES[kind](res); } catch (e) { console.warn('conclusão:', e); return []; } }

// Cartão no topo do bloco de resultados. Uma falha aqui nunca derruba a análise.
export const lastOf = {}; // último resultado desenhado em cada aba (o celular o mostra em tela cheia)
export function plainCard(kind, res, boxId) {
  lastOf[kind] = res;
  const box = document.getElementById(boxId);
  if (!box) return;
  box.querySelector(':scope > .plain-card')?.remove();
  try {
    const card = document.createElement('div');
    card.className = 'card plain-card';
    card.innerHTML = `<div class="card-title">💬 ${L('Em poucas palavras', 'In a few words')}</div><ul class="plain-list">${RULES[kind](res).map(t => `<li>${t}</li>`).join('')}</ul>`;
    box.prepend(card);
  } catch (e) { console.warn('conclusão:', e); }
}
