'use strict';

const { mean, sum } = require('./utils');

function lgamma(x) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.001208650973866179, -5.395239384953e-6];
  let y = x, t = x + 5.5; t -= (x + 0.5) * Math.log(t);
  let s = 1.000000000190015;
  for (let j = 0; j < 6; j++) s += c[j] / ++y;
  return -t + Math.log(2.5066282746310005 * s / x);
}

function logBeta(a, b) {
  return lgamma(a) + lgamma(b) - lgamma(a + b);
}

function betaCF(x, a, b) {
  const MAXIT = 200, EPS = 1e-15;
  const qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - qab * x / qap; if (Math.abs(d) < 1e-30) d = 1e-30;
  d = 1 / d; let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    let m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d; let del = d * c; h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

function incompleteBeta(x, a, b) {
  if (x < 0 || x > 1) return 0;
  if (x === 0) return 0;
  if (x === 1) return 1;
  const lbeta = logBeta(a, b);
  const bt = Math.exp(Math.log(x) * a + Math.log(1 - x) * b - lbeta);
  if (x < (a + 1) / (a + b + 2)) return bt * betaCF(x, a, b) / a;
  return 1 - bt * betaCF(1 - x, b, a) / b;
}

function tCDF(t, df) {
  const tail = 0.5 * incompleteBeta(df / (df + t * t), df / 2, 0.5);
  return t < 0 ? tail : 1 - tail;
}

// Quantil da t por bisseção: robusto para qualquer grau de liberdade.
function tQ(p, df) {
  if (!(df > 0) || !(p > 0 && p < 1)) return NaN;
  if (p < 0.5) return -tQ(1 - p, df);
  let lo = 0, hi = 1;
  while (tCDF(hi, df) < p && hi < 1e12) hi *= 2;
  for (let i = 0; i < 100 && hi - lo > 1e-14 * hi; i++) {
    const m = (lo + hi) / 2;
    if (tCDF(m, df) < p) lo = m; else hi = m;
  }
  return (lo + hi) / 2;
}

// Cauda superior da F: P(F > f). É o p-valor do teste F.
function fSF(f, d1, d2) {
  if (Number.isNaN(f)) return NaN;
  if (f === Infinity) return 0;
  if (!(f > 0)) return 1;
  return incompleteBeta(d2 / (d2 + d1 * f), d2 / 2, d1 / 2);
}

function fCDF(f, d1, d2) {
  return 1 - fSF(f, d1, d2);
}

// p-valor bicaudal da t: P(|T| > |t|)
function tP2(t, df) {
  if (Number.isNaN(t)) return NaN;
  return Math.abs(t) === Infinity ? 0 : incompleteBeta(df / (df + t * t), df / 2, 0.5);
}

// erf por série de termos positivos (precisão de máquina); satura em |x| >= 6.
function erf(x) {
  const a = Math.abs(x);
  if (a >= 6) return Math.sign(x);
  let term = a, s = a;
  for (let n = 1; n < 300 && term > s * 1e-17; n++) { term *= 2 * a * a / (2 * n + 1); s += term; }
  return Math.sign(x) * Math.min(1, 2 / Math.sqrt(Math.PI) * Math.exp(-a * a) * s);
}

function normalQ(p) {
  if (p <= 0) return -5;
  if (p >= 1) return 5;
  let x = 0;
  for (let i = 0; i < 50; i++) {
    const fx = 0.5 * (1 + erf(x / Math.sqrt(2))) - p;
    const fpx = Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
    x -= fx / fpx;
  }
  return x;
}

// Gama incompleta regularizada P(a, x): série para x < a + 1; fração contínua (Lentz) acima disso.
function regularizedGamma(a, x) {
  if (!(x > 0)) return Number.isNaN(x) ? NaN : 0;
  if (x === Infinity) return 1;
  const front = Math.exp(-x + a * Math.log(x) - lgamma(a));
  if (x < a + 1) {
    let s = 1 / a, t = s;
    for (let n = 1; n < 10000; n++) { t *= x / (a + n); s += t; if (t < s * 1e-16) break; }
    return Math.min(1, s * front);
  }
  const tiny = 1e-300;
  let b = x + 1 - a, c = 1 / tiny, d = 1 / b, h = d;
  for (let i = 1; i < 10000; i++) {
    const an = -i * (i - a); b += 2;
    d = an * d + b; if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c; if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const del = d * c; h *= del;
    if (Math.abs(del - 1) < 1e-15) break;
  }
  return Math.max(0, 1 - front * h);
}

function chiCDF(x, k) {
  return regularizedGamma(k / 2, x / 2);
}

function sigmoid(z) {
  return 1 / (1 + Math.exp(-Math.max(-500, Math.min(500, z))));
}

// Shapiro-Wilk pelo algoritmo AS R94 (Royston, 1995), o mesmo de R e scipy. Válido para 3 <= n <= 5000.
function shapiroWilk(x) {
  const n = x.length;
  if (n < 3) return { W: 1, p: 1 };
  const xs = [...x].sort((a, b) => a - b);
  const xm = mean(xs);
  const SS = sum(xs.map(v => (v - xm) ** 2));
  if (!(SS > 0)) return { W: 1, p: 1 };
  const poly = (c, v) => c.reduceRight((s, k) => s * v + k, 0);

  let a;
  if (n === 3) a = [-Math.SQRT1_2, 0, Math.SQRT1_2];
  else {
    const m = xs.map((_, i) => normalQ((i + 1 - 0.375) / (n + 0.25)));
    const mm = sum(m.map(v => v * v)), rs = Math.sqrt(mm), u = 1 / Math.sqrt(n);
    const an = poly([m[n - 1] / rs, 0.221157, -0.147981, -2.07119, 4.434685, -2.706056], u);
    if (n > 5) {
      const an1 = poly([m[n - 2] / rs, 0.042981, -0.293762, -1.752461, 5.682633, -3.582633], u);
      const phi = (mm - 2 * m[n - 1] ** 2 - 2 * m[n - 2] ** 2) / (1 - 2 * an ** 2 - 2 * an1 ** 2);
      a = m.map(v => v / Math.sqrt(phi));
      a[1] = -an1; a[n - 2] = an1;
    } else {
      const phi = (mm - 2 * m[n - 1] ** 2) / (1 - 2 * an ** 2);
      a = m.map(v => v / Math.sqrt(phi));
    }
    a[0] = -an; a[n - 1] = an;
  }

  const W = Math.min(1, sum(a.map((v, i) => v * (xs[i] - xm))) ** 2 / SS);
  if (n === 3) {
    const p3 = 6 / Math.PI * (Math.asin(Math.sqrt(W)) - Math.asin(Math.sqrt(0.75)));
    return { W, p: Math.max(0, Math.min(1, p3)) };
  }
  let y = Math.log(1 - W), mu, sigma;
  const L = Math.log(n);
  if (n <= 11) {
    const g = -2.273 + 0.459 * n;
    if (y >= g) return { W, p: 0 };
    y = -Math.log(g - y);
    mu = poly([0.544, -0.39978, 0.025054, -6.714e-4], n);
    sigma = Math.exp(poly([1.3822, -0.77857, 0.062767, -0.0020322], n));
  } else {
    mu = poly([-1.5861, -0.31082, -0.083751, 0.0038915], L);
    sigma = Math.exp(poly([-0.4803, -0.082676, 0.0030302], L));
  }
  const z = (y - mu) / sigma;
  return { W, p: Math.max(0, Math.min(1, 0.5 * (1 - erf(z / Math.SQRT2)))) };
}

function breuschPagan(xs, resids) {
  const n = xs.length;
  const e2 = resids.map(r => r ** 2);
  const e2m = mean(e2);
  const xm = mean(xs);
  const Sxx = sum(xs.map(x => (x - xm) ** 2));
  const Sxy = sum(xs.map((x, i) => (x - xm) * (e2[i] - e2m)));
  const b1 = Sxy / Sxx, b0 = e2m - b1 * xm;
  const fitted = xs.map(x => b0 + b1 * x);
  const SSR = sum(fitted.map(f => (f - e2m) ** 2));
  const SSE = sum(e2.map((e, i) => (e - fitted[i]) ** 2));
  const R2 = SSR / (SSR + SSE);
  const LM = n * R2;
  const p = 1 - chiCDF(LM, 1);
  return { stat: LM, p };
}

module.exports = {
  tCDF, tQ, tP2, fCDF, fSF, erf, normalQ, lgamma, logBeta, incompleteBeta, betaCF,
  regularizedGamma, chiCDF, sigmoid, shapiroWilk, breuschPagan,
};
