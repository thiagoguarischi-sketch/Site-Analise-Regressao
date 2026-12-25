'use strict';

// Modelos da aba Modelos (POST /api/analyze). Roda no processo de cálculo (operario.js);
// os limites de tamanho são conferidos antes, em routes/compute.js.

const { compute, computeMultiple, DataError, SE_TYPES } = require('./linear');
const { computeLogistic } = require('./logistic');
const { computePolynomial } = require('./polynomial');
const { computeAllQuantiles } = require('./quantile');
const { computeRidge, computeLasso, computeOLS_rr, rrLambdaSweep, crossValidate, suggestLambda, computeRegularizedMulti } = require('./regularized');
const { compareModels } = require('./compare');
const { stCompute, garchCompute, varCompute } = require('./timeSeries');
const { seasonalAdjust, structuralBreak } = require('./estudo');
const { capm, portfolio, eventStudy } = require('./financas');
const { withTimeLimit, sarimaCompute, autoSarima } = require('./sarima');
const { backtest } = require('./backtest');
const { tQ } = require('./statistics');

// Problema previsto nos dados: vira a resposta com este status
class Falha extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const falha = (status, msg) => { throw new Falha(status, msg); };
const validXY = (Xs, Y, max) => Array.isArray(Xs) && Array.isArray(Y) && Xs.length >= 1 && Xs.length <= max && Xs.every(x => x.length === Y.length);

function analisar({ tipo, params, dados, budget }) {
  let result;
  switch (tipo) {
    case 'linear': {
      const { xs, ys } = dados;
      if (!xs || !ys || xs.length < 3) return falha(400, 'Dados insuficientes para regressão linear.');
      result = compute(xs, ys, SE_TYPES.includes(params.se) ? params.se : 'classic');
      break;
    }

    case 'multiple': {
      const { Xs, Y } = dados;
      if (!Xs || !Y) return falha(400, 'Dados inválidos para regressão múltipla.');
      result = computeMultiple(Xs, Y, SE_TYPES.includes(params.se) ? params.se : 'classic');
      if (!result) return falha(422, 'Matriz singular. Verifique multicolinearidade.');
      break;
    }

    case 'logistic': {
      const { Xs, Y } = dados;
      if (!Xs || !Y) return falha(400, 'Dados inválidos para regressão logística.');
      result = computeLogistic(Xs, Y);
      break;
    }

    case 'polynomial': {
      const { xs, ys } = dados;
      const degree = params.degree || 2;
      if (!xs || !ys || xs.length < degree + 2) return falha(400, 'Dados insuficientes para regressão polinomial.');
      result = computePolynomial(xs, ys, degree);
      if (!result) return falha(422, 'Não foi possível ajustar o polinômio.');
      break;
    }

    case 'quantile': {
      const { xs, ys } = dados;
      const { taus } = params;
      if (!xs || !ys) return falha(400, 'Dados inválidos para regressão quantílica.');
      result = computeAllQuantiles(xs, ys, taus || [0.1, 0.25, 0.5, 0.75, 0.9]);
      break;
    }

    case 'ridge': {
      const { xs, ys } = dados;
      const lambda = params.lambda ?? 0.1;
      if (!xs || !ys || xs.length < 3) return falha(400, 'Dados insuficientes.');
      result = computeRidge(xs, ys, lambda);
      break;
    }

    case 'lasso': {
      const { xs, ys } = dados;
      const { lambda = 0.1 } = params;
      if (!xs || !ys || xs.length < 3) return falha(400, 'Dados insuficientes.');
      result = computeLasso(xs, ys, lambda);
      break;
    }

    case 'regularized': {
      const { xs, ys } = dados;
      const { lambda = 0.1, type = 'ridge' } = params;
      if (dados.Xs) {
        const { Xs, Y } = dados;
        if (!validXY(Xs, Y, 20)) return falha(400, 'Dados inválidos. Use até 20 variáveis X.');
        if (Y.length < 5) return falha(400, 'São necessárias ao menos 5 linhas.');
        if (!(Number(lambda) >= 0)) return falha(400, 'λ deve ser zero ou maior.');
        result = computeRegularizedMulti(Xs, Y, Number(lambda));
        break;
      }
      if (!xs || !ys || xs.length < 3) return falha(400, 'Dados insuficientes.');
      if (new Set(xs).size < 2 || new Set(ys).size < 2) throw new DataError('X e Y precisam variar.');
      const ridge = computeRidge(xs, ys, lambda);
      const lasso = computeLasso(xs, ys, lambda);
      const ols = computeOLS_rr(xs, ys);
      const sweepRidge = rrLambdaSweep(xs, ys, 'ridge'), sweepLasso = rrLambdaSweep(xs, ys, 'lasso');
      result = { ridge, lasso, ols, sweep: type === 'lasso' ? sweepLasso : sweepRidge, sweepRidge, sweepLasso, cv: crossValidate(xs, ys, lambda), best: suggestLambda(xs, ys) };
      break;
    }

    case 'compare': {
      const { Xs, Y } = dados;
      if (!validXY(Xs, Y, 8)) return falha(400, 'Dados inválidos. Use de 1 a 8 variáveis X.');
      result = compareModels(Xs, Y);
      break;
    }

    case 'serie': {
      const { values, labels } = dados;
      const { windowSize = 3, futureN = 6 } = params;
      if (!values || values.length < 6) return falha(400, 'Mínimo 6 períodos para série temporal.');
      result = stCompute(values, windowSize, futureN);
      if (labels) result.labels = labels;
      break;
    }

    case 'arima': {
      const { values, labels } = dados;
      const { auto = false, futureN = 6, ...orders } = params;
      if (!Array.isArray(values) || !values.every(Number.isFinite)) return falha(400, 'Dados inválidos para ARIMA.');
      result = withTimeLimit(budget, () => (auto ? autoSarima(values, { s: orders.s || 1, log: !!orders.log }, futureN) : sarimaCompute(values, orders, futureN)));
      if (labels) result.labels = labels;
      break;
    }

    case 'backtest': {
      if (!Array.isArray(dados.values) || !dados.values.every(Number.isFinite)) return falha(400, 'Dados inválidos para o teste.');
      result = withTimeLimit(budget, () => backtest(dados.values, params));
      break;
    }

    case 'garch': {
      const { values, labels } = dados;
      const { futureN = 6 } = params;
      if (!values || values.length < 10) return falha(400, 'GARCH requer pelo menos 10 períodos.');
      result = garchCompute(values, futureN);
      if (labels) result.labels = labels;
      break;
    }

    case 'var': {
      const { matrix, labelsList } = dados;
      const { futureN = 6, varNames } = params;
      const p = Math.max(1, params.p || 1);
      if (!matrix || !matrix.length) return falha(400, 'Dados inválidos para VAR.');
      result = varCompute(matrix, labelsList || [], p, futureN, varNames);
      if (!result) return falha(422, 'Matriz singular — reduza p ou adicione mais dados.');
      break;
    }

    case 'linear_pred': {
      const { xNew, conf = 0.95, b0, b1, se, n, xm, Sxx } = params;
      if (xNew === undefined || !isFinite(xNew)) return falha(400, 'xNew inválido.');
      const alpha = 1 - conf;
      const tVal = tQ(1 - alpha / 2, n - 2);
      const yhat = b0 + b1 * xNew;
      const seIC = se * Math.sqrt(1 / n + (xNew - xm) ** 2 / Sxx);
      const seIP = se * Math.sqrt(1 + 1 / n + (xNew - xm) ** 2 / Sxx);
      result = {
        yhat,
        icLo: yhat - tVal * seIC, icHi: yhat + tVal * seIC,
        ipLo: yhat - tVal * seIP, ipHi: yhat + tVal * seIP,
        tVal, conf,
      };
      break;
    }

    case 'multiple_pred': {
      const { xVals, conf = 0.95, beta, se, df_resid, XtXinv } = params;
      if (!xVals || !beta || !XtXinv) return falha(400, 'Parâmetros inválidos.');
      const alpha = 1 - conf;
      const tVal = tQ(1 - alpha / 2, df_resid);
      const xRow = [1, ...xVals];
      // Com erros robustos, V já é a covariância (colunas centradas nas médias) e entra no lugar de se²·(X'X)⁻¹
      const { V, means } = params, row = V && means ? [1, ...xVals.map((v, j) => v - means[j])] : xRow, M = V && means ? V : XtXinv;
      let varMean = 0;
      row.forEach((xi, i) => row.forEach((xj, j) => { varMean += xi * M[i][j] * xj; }));
      if (M === V) varMean /= se * se;
      const yhat = xRow.reduce((s, v, j) => s + v * beta[j], 0);
      result = {
        yhat,
        icLo: yhat - tVal * se * Math.sqrt(varMean),
        icHi: yhat + tVal * se * Math.sqrt(varMean),
        ipLo: yhat - tVal * se * Math.sqrt(1 + varMean),
        ipHi: yhat + tVal * se * Math.sqrt(1 + varMean),
        tVal, conf,
      };
      break;
    }

    case 'poly_pred': {
      // Com center/scale os coeficientes são os da variável padronizada (previsão sem perda de precisão)
      const { xNew, beta, se, df_resid, degree, XtXinv, center = 0, scale = 1 } = params;
      if (xNew === undefined || !beta || !XtXinv) return falha(400, 'Parâmetros inválidos.');
      const tVal = tQ(0.975, df_resid);
      const u = (xNew - center) / scale;
      const yhat = beta.reduce((s, b, j) => s + b * Math.pow(u, j), 0);
      const xRow = Array.from({ length: degree + 1 }, (_, j) => Math.pow(u, j));
      let varMean = 0;
      xRow.forEach((xi, i) => xRow.forEach((xj, j) => { varMean += xi * XtXinv[i][j] * xj; }));
      result = {
        yhat,
        ipLo: yhat - tVal * se * Math.sqrt(1 + varMean),
        ipHi: yhat + tVal * se * Math.sqrt(1 + varMean),
        tVal,
      };
      break;
    }

    case 'capm': result = capm(dados, params); break;
    case 'carteira': result = portfolio(dados, params); break;
    case 'evento': result = eventStudy(dados, params); break;
    case 'sazonal': result = seasonalAdjust(dados, params); break;
    case 'quebra': result = structuralBreak(dados, params); break;

    default:
      return falha(400, `Tipo de análise desconhecido: ${tipo}`);
  }
  return result;
}

module.exports = { analisar };
