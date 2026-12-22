'use strict';

const { mean, sum } = require('./utils');
const { matMul, matT, matInv, matLogDet } = require('./matrix');
const { chiCDF, fSF } = require('./statistics');
const { DataError } = require('./linear');

// ─── HELPERS ─────────────────────────────────────────────────────────────────

function computeACF(series, maxLag) {
  const n = series.length;
  const m = mean(series);
  const c0 = sum(series.map(v => (v - m) ** 2)) / n;
  if (c0 < 1e-12) return new Array(maxLag).fill(0);
  return Array.from({ length: maxLag }, (_, k) => {
    let ck = 0;
    for (let t = k + 1; t < n; t++) ck += (series[t] - m) * (series[t - k - 1] - m);
    return ck / (n * c0);
  });
}

function computePACF(series, maxLag) {
  const acfVals = [1, ...computeACF(series, maxLag)];
  return Array.from({ length: maxLag }, (_, k) => {
    const size = k + 1;
    const R = Array.from({ length: size }, (_, i) =>
      Array.from({ length: size }, (_, j) => acfVals[Math.abs(i - j)])
    );
    const r = Array.from({ length: size }, (_, i) => [acfVals[i + 1]]);
    try {
      const inv = matInv(R);
      if (!inv) return 0;
      return matMul(inv, r)[k][0];
    } catch { return 0; }
  });
}

function difference(series, d) {
  let s = [...series];
  const lastVals = [];
  for (let i = 0; i < d; i++) {
    lastVals.push(s[s.length - 1]);
    const ds = [];
    for (let j = 1; j < s.length; j++) ds.push(s[j] - s[j - 1]);
    s = ds;
  }
  return { w: s, lastVals };
}

function undifference(forecastW, lastVals, d) {
  let fc = [...forecastW];
  for (let i = d - 1; i >= 0; i--) {
    const out = [];
    let prev = lastVals[i];
    for (const w of fc) { prev += w; out.push(prev); }
    fc = out;
  }
  return fc;
}

function polyMul(a, b) {
  const res = new Array(a.length + b.length - 1).fill(0);
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) res[i + j] += a[i] * b[j];
  return res;
}

// Minimização BFGS com gradiente numérico central.
function bfgs(f, x0, maxIter = 150) {
  const n = x0.length;
  const grad = x => x.map((v, i) => {
    const h = 1e-5 * Math.max(1, Math.abs(v)), a = x.slice(), b = x.slice();
    a[i] = v + h; b[i] = v - h;
    return (f(a) - f(b)) / (2 * h);
  });
  let x = x0.slice(), fx = f(x), g = grad(x);
  const eye = () => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => +(i === j)));
  let H = eye(), fresh = true;
  for (let it = 0; it < maxIter && n; it++) {
    if (Math.max(...g.map(Math.abs)) < 1e-6) break;
    let d = H.map(r => -r.reduce((t, v, j) => t + v * g[j], 0));
    let gd = d.reduce((t, v, i) => t + v * g[i], 0);
    if (!(gd < 0)) { H = eye(); d = g.map(v => -v); gd = -g.reduce((t, v) => t + v * v, 0); fresh = true; }
    let a = fresh ? Math.min(1, 1 / Math.sqrt(-gd)) : 1, xn, fn, ok = false;
    for (let ls = 0; ls < 50; ls++, a /= 2) {
      xn = x.map((v, i) => v + a * d[i]); fn = f(xn);
      if (fn <= fx + 1e-4 * a * gd) { ok = true; break; }
    }
    if (!ok) { if (fresh) break; H = eye(); fresh = true; continue; }
    const gn = grad(xn), sk = xn.map((v, i) => v - x[i]), yk = gn.map((v, i) => v - g[i]);
    const sy = sk.reduce((t, v, i) => t + v * yk[i], 0), done = Math.abs(fx - fn) < 1e-12 * (1 + Math.abs(fx));
    if (sy > 1e-12) {
      const Hy = H.map(r => r.reduce((t, v, j) => t + v * yk[j], 0)), yHy = yk.reduce((t, v, i) => t + v * Hy[i], 0);
      H = H.map((r, i) => r.map((v, j) => v + (1 + yHy / sy) * sk[i] * sk[j] / sy - (Hy[i] * sk[j] + sk[i] * Hy[j]) / sy));
      fresh = false;
    }
    x = xn; fx = fn; g = gn;
    if (done) break;
  }
  return { x, fx };
}

// ─── MODEL: DECOMPOSIÇÃO CLÁSSICA ────────────────────────────────────────────

function stCompute(values, windowSize, futureN) {
  const n = values.length;
  const xs = Array.from({ length: n }, (_, i) => i + 1);
  const xm = mean(xs), ym = mean(values);
  const Sxx = sum(xs.map(x => (x - xm) ** 2));
  const Sxy = sum(xs.map((x, i) => (x - xm) * (values[i] - ym)));
  const b1 = Sxx ? Sxy / Sxx : 0, b0 = ym - b1 * xm;
  const trend = xs.map(x => b0 + b1 * x);

  const ma = Array.from({ length: n }, (_, i) => {
    if (i < windowSize - 1) return null;
    return sum(values.slice(i - windowSize + 1, i + 1)) / windowSize;
  });

  const detrended = values.map((v, i) => v - trend[i]);
  const period = Math.max(2, windowSize);
  const seasonIdx = Array.from({ length: period }, (_, p) => {
    const vals = detrended.filter((_, i) => i % period === p);
    return vals.length ? mean(vals) : 0;
  });
  const seasonMean = mean(seasonIdx);
  const seasonAdj = seasonIdx.map(s => s - seasonMean);
  const seasonal = values.map((_, i) => seasonAdj[i % period]);
  const residual = values.map((v, i) => v - trend[i] - seasonal[i]);

  const volWindow = Math.max(3, windowSize);
  const volatility = Array.from({ length: n }, (_, i) => {
    if (i < volWindow - 1) return null;
    const slice = values.slice(i - volWindow + 1, i + 1);
    const m = mean(slice);
    return Math.sqrt(sum(slice.map(v => (v - m) ** 2)) / volWindow);
  });

  const growthRates = [];
  for (let i = 1; i < n; i++) {
    if (values[i - 1] !== 0) growthRates.push((values[i] - values[i - 1]) / Math.abs(values[i - 1]) * 100);
  }
  const avgGrowth = growthRates.length ? mean(growthRates) : 0;

  const projValues = [], projTrend = [];
  for (let i = 1; i <= futureN; i++) {
    const t = n + i;
    projTrend.push(b0 + b1 * t);
    projValues.push(b0 + b1 * t + seasonAdj[(n + i - 1) % period]);
  }

  const stdev = Math.sqrt(sum(values.map(v => (v - ym) ** 2)) / n);
  const cv = ym !== 0 ? (stdev / Math.abs(ym)) * 100 : 0;

  return {
    model: 'classic',
    n, b0, b1, trend, ma, seasonal, residual, volatility,
    projValues, projTrend, avgGrowth, growthRates,
    maxVal: Math.max(...values), minVal: Math.min(...values),
    maxIdx: values.indexOf(Math.max(...values)), minIdx: values.indexOf(Math.min(...values)),
    ym, stdev, cv, windowSize, futureN, period,
  };
}

// ─── MODEL: ARIMA(p,d,q) ─────────────────────────────────────────────────────
// Máxima verossimilhança exata (filtro de Kalman). Com d = 0 estima também a média.

// Autocorrelações parciais em (-1, 1) → coeficientes AR estacionários (Monahan, 1984).
function pacfToAr(u) {
  let a = [];
  u.forEach((v, k) => {
    const r = v / Math.sqrt(1 + v * v);
    a = [...a.map((x, i) => x - r * a[k - 1 - i]), r];
  });
  return a;
}

// ARMA em espaço de estados (Harvey). Devolve inovações, variâncias relativas e o estado final.
// Matrizes r × r em vetores planos: esta função roda milhares de vezes por ajuste.
function armaFilter(w, phi, theta) {
  const r = Math.max(phi.length, theta.length + 1), n = w.length, rr = r * r;
  const ph = new Float64Array(r), R = new Float64Array(r);
  phi.forEach((v, i) => { ph[i] = v; });
  R[0] = 1; theta.forEach((v, i) => { R[i + 1] = v; });
  const mul = (A, B, C, trans) => {
    for (let i = 0; i < r; i++) for (let j = 0; j < r; j++) {
      let t = 0;
      for (let k = 0; k < r; k++) t += A[i * r + k] * (trans ? B[j * r + k] : B[k * r + j]);
      C[i * r + j] = t;
    }
  };
  // Variância inicial: soma de T^k RR' T'^k, por duplicação
  let P = new Float64Array(rr), T = new Float64Array(rr), T2 = new Float64Array(rr);
  const X = new Float64Array(rr), Y = new Float64Array(rr);
  for (let i = 0; i < r; i++) {
    for (let j = 0; j < r; j++) P[i * r + j] = R[i] * R[j];
    T[i * r] = ph[i];
    if (i + 1 < r) T[i * r + i + 1] += 1;
  }
  for (let k = 0; k < 60; k++) {
    mul(T, P, X); mul(X, T, Y, true);
    let big = 0;
    for (let i = 0; i < rr; i++) { P[i] += Y[i]; const b = Math.abs(Y[i]); if (b > big) big = b; }
    if (!Number.isFinite(big) || P[0] > 1e12) return null;
    if (big < 1e-14 * P[0]) break;
    mul(T, T, T2); const sw = T; T = T2; T2 = sw;
  }
  let N = new Float64Array(rr);
  const a = new Float64Array(r), K = new Float64Array(r), Pf = new Float64Array(rr);
  let steady = false, F = 0, ssq = 0, logF = 0;
  const v = new Array(n);
  for (let t = 0; t < n; t++) {
    if (!steady) {
      const F0 = F;
      F = P[0];
      for (let i = 0; i < r; i++) K[i] = P[i * r] / F;
      for (let i = 0; i < r; i++) for (let j = 0; j < r; j++) Pf[i * r + j] = P[i * r + j] - K[i] * P[j * r];
      for (let i = 0; i < r; i++) for (let j = 0; j < r; j++) {
        let q = ph[i] * ph[j] * Pf[0] + R[i] * R[j];
        if (j + 1 < r) q += ph[i] * Pf[j + 1];
        if (i + 1 < r) q += ph[j] * Pf[(i + 1) * r];
        if (i + 1 < r && j + 1 < r) q += Pf[(i + 1) * r + j + 1];
        N[i * r + j] = q;
      }
      const sw = P; P = N; N = sw;
      if (t > r && Math.abs(F - F0) < 1e-13 * F && Math.abs(F - 1) < 1e-9) steady = true;
    }
    const e = w[t] - a[0];
    v[t] = e;
    ssq += e * e / F; logF += Math.log(F);
    const a0 = a[0] + K[0] * e;
    for (let i = 0; i < r; i++) a[i] = ph[i] * a0 + (i + 1 < r ? a[i + 1] + K[i + 1] * e : 0);
  }
  return { v, ssq, logF, a: Array.from(a), ph: Array.from(ph) };
}

function fitArma(w, p, q, withMean) {
  const n = w.length, m0 = withMean ? mean(w) : 0;
  const sd = Math.sqrt(sum(w.map(x => (x - m0) ** 2)) / n);
  const read = z => ({ phi: pacfToAr(z.slice(0, p)), theta: pacfToAr(z.slice(p, p + q)).map(x => -x), mu: withMean ? m0 + sd * z[p + q] : 0 });
  const nll = z => {
    if (z.some(x => Math.abs(x) > 30)) return 1e10;
    const { phi, theta, mu } = read(z);
    const k = armaFilter(w.map(x => x - mu), phi, theta);
    return k && k.ssq > 0 ? 0.5 * (n * Math.log(k.ssq / n) + k.logF) : 1e10;
  };
  const dim = p + q + (withMean ? 1 : 0);
  const zero = new Array(dim).fill(0);
  const starts = [zero];
  if (p + q) {
    const ac = computePACF(w.map(x => x - m0), Math.max(p, 1));
    const arU = ac.slice(0, p).map(x => { const c = Math.max(-0.9, Math.min(0.9, x)); return c / Math.sqrt(1 - c * c); });
    starts.push(zero.map((_, i) => (i < p ? arU[i] : 0)));
    if (q) [0.5, -0.5].forEach(th => starts.push(zero.map((_, i) => (i < p ? arU[i] : i === p ? th : 0))));
  }
  let best = null;
  starts.forEach(z => { const r = bfgs(nll, z); if (!best || r.fx < best.fx - 1e-9) best = r; });
  const { phi, theta, mu } = read(best.x);
  const k = armaFilter(w.map(x => x - mu), phi, theta);
  const sigma2 = k.ssq / n;
  return { phi, theta, mu, sigma2, k, ll: -n / 2 * (Math.log(2 * Math.PI) + 1 + Math.log(sigma2)) - k.logF / 2 };
}

function arimaCompute(values, p, d, q, futureN) {
  const n = values.length;
  const ym = mean(values);
  const stdev = Math.sqrt(sum(values.map(v => (v - ym) ** 2)) / n);
  const cv = ym !== 0 ? stdev / Math.abs(ym) * 100 : 0;

  const { w, lastVals } = difference(values, d);
  const nw = w.length;
  const wm = mean(w), wsd = Math.sqrt(sum(w.map(v => (v - wm) ** 2)) / nw);
  if (!(wsd > 1e-10 * Math.max(1e-300, Math.abs(wm), stdev))) {
    throw new DataError(d ? `Após ${d} diferença(s), a série fica constante. Use d menor.` : 'A série não varia. Não há modelo a estimar.');
  }

  const withMean = d === 0;
  const { phi, theta, mu, sigma2, k, ll } = fitArma(w, p, q, withMean);
  const sigma = Math.sqrt(sigma2);
  const validEps = k.v;
  const nEff = nw;
  const fittedW = w.map((v, t) => v - validEps[t]);
  const fittedOrig = new Array(n).fill(NaN);
  for (let t = 0; t < nw; t++) fittedOrig[t + d] = values[t + d] - validEps[t];

  // Parâmetros: AR, MA, média (se d = 0) e variância
  const kParams = p + q + (withMean ? 1 : 0) + 1;
  const aic = -2 * ll + 2 * kParams;
  const bic = -2 * ll + kParams * Math.log(nEff);

  let phi_poly = [1];
  for (let i = 0; i < d; i++) phi_poly = polyMul(phi_poly, [1, -1]);
  phi_poly = polyMul(phi_poly, [1, ...phi.map(v => -v)]);
  const bigPhi = phi_poly.slice(1).map(v => -v);

  const psi = [1];
  for (let j = 1; j <= futureN; j++) {
    let psij = j <= q ? (theta[j - 1] || 0) : 0;
    for (let i = 1; i <= Math.min(j, bigPhi.length); i++) psij += bigPhi[i - 1] * (psi[j - i] || 0);
    psi.push(psij);
  }
  const cumPsi2 = [];
  let csum = 0;
  for (let h = 0; h < futureN; h++) { csum += psi[h] ** 2; cumPsi2.push(csum); }

  const forecastW = [];
  let st = k.a;
  for (let h = 0; h < futureN; h++) {
    forecastW.push(mu + st[0]);
    st = st.map((_, i) => k.ph[i] * st[0] + (st[i + 1] || 0));
  }

  const forecastY = undifference(forecastW, lastVals, d);
  const ciHalf = cumPsi2.map(v => 1.96 * sigma * Math.sqrt(v));
  const ciLower = forecastY.map((v, h) => v - ciHalf[h]);
  const ciUpper = forecastY.map((v, h) => v + ciHalf[h]);

  const acfLags = Math.min(15, Math.floor(nEff / 3));
  const acfResid = acfLags > 0 ? computeACF(validEps, acfLags) : [];
  const pacfResid = acfLags > 0 ? computePACF(validEps, acfLags) : [];
  const lbLags = Math.min(10, acfLags);
  const ljungBoxQ = lbLags > 0
    ? nEff * (nEff + 2) * sum(acfResid.slice(0, lbLags).map((r, k) => r ** 2 / (nEff - k - 1)))
    : 0;
  const lbDf = lbLags - p - q;
  const ljungBoxP = lbDf > 0 ? 1 - chiCDF(ljungBoxQ, lbDf) : null;

  return {
    model: 'arima', p, d, q,
    phi, theta, mu: withMean ? mu : null, sigma, sigma2, aic, bic, ll,
    w, nw, fittedW, fittedOrig, resid: validEps,
    forecastW, forecastY, ciLower, ciUpper,
    acfResid, pacfResid, ljungBoxQ, ljungBoxP, lbLags,
    futureN, n, ym, stdev, cv,
    maxVal: Math.max(...values), minVal: Math.min(...values),
    maxIdx: values.indexOf(Math.max(...values)),
    minIdx: values.indexOf(Math.min(...values)),
  };
}

// ─── MODEL: GARCH(1,1) ───────────────────────────────────────────────────────

// Máxima verossimilhança com média, ω, α e β estimados em conjunto (erros normais).
function garchCompute(values, futureN) {
  const n = values.length;
  const m0 = mean(values);
  const s0 = Math.sqrt(sum(values.map(v => (v - m0) ** 2)) / n);
  if (!(s0 > 1e-12 * Math.abs(m0))) throw new DataError('A série não varia. Não há volatilidade a estimar.');
  const y = values.map(v => (v - m0) / s0);

  // u = [média, log ω, a, b]; α e β por softmax garantem α, β > 0 e α + β < 1
  const read = u => {
    const ea = Math.exp(u[2]), eb = Math.exp(u[3]), t = 1 + ea + eb;
    return { mu: u[0], om: Math.exp(u[1]), al: ea / t, be: eb / t };
  };
  const path = ({ mu, om, al, be }) => {
    const e2 = y.map(v => (v - mu) ** 2), h = new Array(n);
    h[0] = sum(e2) / n;
    for (let t = 1; t < n; t++) h[t] = om + al * e2[t - 1] + be * h[t - 1];
    return { e2, h };
  };
  const nll = u => {
    if (u.some(v => Math.abs(v) > 40)) return 1e10;
    const { e2, h } = path(read(u));
    let t = 0;
    for (let i = 0; i < n; i++) t += Math.log(h[i]) + e2[i] / h[i];
    return Number.isFinite(t) ? t / 2 : 1e10;
  };
  let bestFit = null;
  [[0.05, 0.9], [0.1, 0.8], [0.3, 0.4], [0.6, 0.2], [0.02, 0.2]].forEach(([a, b]) => {
    const r = bfgs(nll, [0, Math.log(1 - a - b), Math.log(a / (1 - a - b)), Math.log(b / (1 - a - b))]);
    if (!bestFit || r.fx < bestFit.fx) bestFit = r;
  });
  const est = read(bestFit.x), fitP = path(est);
  const alpha = est.al, beta = est.be, omega = est.om * s0 * s0, mu = m0 + s0 * est.mu;
  const eps = values.map(v => v - mu), eps2 = eps.map(e => e ** 2), varEps = sum(eps2) / n;
  const h = fitP.h.map(v => v * s0 * s0);
  const sigma = h.map(Math.sqrt);

  const persistence = alpha + beta;
  const uncondVar = omega / (1 - persistence);
  const halfLife = Math.log(0.5) / Math.log(persistence);

  const ll = -bestFit.fx - n * Math.log(s0) - n / 2 * Math.log(2 * Math.PI);
  const aic = -2 * ll + 2 * 4;
  const bic = -2 * ll + 4 * Math.log(n);

  const zStd = eps.map((e, t) => sigma[t] > 1e-10 ? e / sigma[t] : 0);

  // Um passo à frente usa o último choque; depois a variância converge para a incondicional
  const h1 = omega + alpha * eps2[n - 1] + beta * h[n - 1];
  const hForecast = Array.from({ length: futureN }, (_, k) => uncondVar + persistence ** k * (h1 - uncondVar));
  const sigmaForecast = hForecast.map(v => Math.sqrt(Math.max(0, v)));
  const ciLower = sigmaForecast.map(s => mu - 1.96 * s);
  const ciUpper = sigmaForecast.map(s => mu + 1.96 * s);

  const acfZ2Lags = Math.min(12, Math.floor(n / 3));
  const acfZ2 = acfZ2Lags > 0 ? computeACF(zStd.map(z => z ** 2), acfZ2Lags) : [];

  const ym = mu;
  const stdev = Math.sqrt(varEps);
  const cv = mu !== 0 ? stdev / Math.abs(mu) * 100 : 0;

  return {
    model: 'garch', omega, alpha, beta, persistence, halfLife,
    h, sigma, zStd, eps, eps2, mu, varEps, uncondVar,
    hForecast, sigmaForecast, ciLower, ciUpper,
    acfZ2, ll, aic, bic, futureN, n, ym, stdev, cv,
    maxVal: Math.max(...values), minVal: Math.min(...values),
    maxIdx: values.indexOf(Math.max(...values)),
    minIdx: values.indexOf(Math.min(...values)),
  };
}

// ─── MODEL: VAR(p) ───────────────────────────────────────────────────────────

function varCompute(matrix, labelsList, p, futureN, varNamesParam) {
  const T = matrix.length;
  const k = matrix[0].length;
  const m = k * p + 1;
  const nObs = T - p;

  if (nObs < m + 1) return null;

  const Z = [], Y_mat = [];
  for (let t = p; t < T; t++) {
    const zt = [];
    for (let l = 1; l <= p; l++) for (let j = 0; j < k; j++) zt.push(matrix[t - l][j]);
    zt.push(1);
    Z.push(zt);
    Y_mat.push([...matrix[t]]);
  }

  const ZT = matT(Z);
  const ZTZ_inv = matInv(matMul(ZT, Z));
  if (!ZTZ_inv) return null;
  const B = matMul(ZTZ_inv, matMul(ZT, Y_mat));

  const A = Array.from({ length: p }, (_, l) =>
    Array.from({ length: k }, (_, i) =>
      Array.from({ length: k }, (_, j) => B[l * k + j][i])
    )
  );
  const cVec = Array.from({ length: k }, (_, i) => B[m - 1][i]);

  const Yhat = matMul(Z, B);
  const E = Y_mat.map((row, t) => row.map((v, j) => v - Yhat[t][j]));

  const dof = nObs - m;
  const ETE = matMul(matT(E), E);
  const Sigma = ETE.map(row => row.map(v => v / dof));

  // AIC/BIC usam a covariância de máxima verossimilhança (divisor nObs), como em Lütkepohl
  const logDetSigma = matLogDet(ETE.map(row => row.map(v => v / nObs)));
  const nParams = k * k * p + k;
  const aic = logDetSigma + 2 * nParams / nObs;
  const bic = logDetSigma + Math.log(nObs) * nParams / nObs;

  const H = futureN + 10;
  const Ik = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => +(i === j)));
  const Phi = [Ik];
  for (let h = 1; h <= H; h++) {
    const Ph = Array.from({ length: k }, () => new Array(k).fill(0));
    for (let l = 1; l <= Math.min(h, p); l++) {
      const Al = A[l - 1], Phhl = Phi[h - l];
      for (let i = 0; i < k; i++)
        for (let j = 0; j < k; j++)
          for (let r = 0; r < k; r++) Ph[i][j] += Al[i][r] * Phhl[r][j];
    }
    Phi.push(Ph);
  }

  const history = matrix.slice(T - p).map(r => [...r]);
  const forecast = [];
  for (let h = 0; h < futureN; h++) {
    const yhat = [...cVec];
    for (let l = 0; l < p; l++) {
      const Yl = history[history.length - 1 - l];
      for (let i = 0; i < k; i++)
        for (let j = 0; j < k; j++) yhat[i] += A[l][i][j] * Yl[j];
    }
    forecast.push(yhat);
    history.push([...yhat]);
  }

  const granger = [];
  for (let i = 0; i < k; i++) {
    const RSS_U = E.reduce((s, row) => s + row[i] ** 2, 0);
    for (let j = 0; j < k; j++) {
      if (i === j) continue;
      const keepCols = [];
      for (let c = 0; c < m - 1; c++) if (c % k !== j) keepCols.push(c);
      keepCols.push(m - 1);
      const ZR = Z.map(row => keepCols.map(c => row[c]));
      const ZRT = matT(ZR);
      const ZRTZRinv = matInv(matMul(ZRT, ZR));
      let fStat = NaN, pval = NaN, sig = '';
      if (ZRTZRinv) {
        const yi = Y_mat.map(row => [row[i]]);
        const BR = matMul(ZRTZRinv, matMul(ZRT, yi));
        const YRhat = matMul(ZR, BR);
        const RSS_R = yi.reduce((s, [v], t) => s + (v - YRhat[t][0]) ** 2, 0);
        fStat = ((RSS_R - RSS_U) / p) / (RSS_U / dof);
        pval = fSF(fStat, p, dof);
        sig = pval < 0.01 ? '***' : pval < 0.05 ? '**' : pval < 0.10 ? '*' : '';
      }
      granger.push({ from: j, to: i, fStat, pval, sig });
    }
  }

  const ymArr = Array.from({ length: k }, (_, j) => mean(matrix.map(r => r[j])));
  const sdArr = Array.from({ length: k }, (_, j) => {
    const mj = ymArr[j];
    return Math.sqrt(sum(matrix.map(r => (r[j] - mj) ** 2)) / T);
  });

  const varNames = (varNamesParam && varNamesParam.length >= k)
    ? varNamesParam.slice(0, k)
    : Array.from({ length: k }, (_, i) => `V${i + 1}`);

  return {
    model: 'var', k, p, T, nObs, dof, labelsList, futureN,
    matrix, forecast, Phi, A, cVec, Sigma,
    aic, bic, granger, E, Yhat,
    ymArr, sdArr, varNames,
  };
}

module.exports = {
  stCompute, arimaCompute, garchCompute, varCompute,
  computeACF, computePACF,
};
