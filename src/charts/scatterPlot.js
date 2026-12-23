// Dispersões básicas e dispersão+linha de regressão (linear simples e múltipla obs vs ajuste).

import { L } from '../core/utils.js';
import { C, axis, legendStyle } from './baseChart.js';

export function createScatterWithLine(canvasId, xs, ys, lineX, lineY, labelX, labelY) {
  return new Chart(document.getElementById(canvasId), {
    data: {
      datasets: [
        {
          type: 'scatter', label: L('Dados', 'Observations'),
          data: xs.map((x, i) => ({ x, y: ys[i] })),
          backgroundColor: C.scatter, pointRadius: 5, rows: true,
        },
        {
          type: 'line', label: 'Regressão',
          data: lineX.map((x, i) => ({ x, y: lineY[i] })),
          borderColor: C.y, borderWidth: 2, pointRadius: 0, fill: false,
        },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: legendStyle(11),
      },
      scales: {
        x: axis(labelX, C.x),
        y: axis(labelY, C.y),
      },
    },
  });
}

export function createObsVsFitChart(canvasId, observed, fitted, labelY) {
  const minV = Math.min(...observed, ...fitted);
  const maxV = Math.max(...observed, ...fitted);
  return new Chart(document.getElementById(canvasId), {
    data: {
      datasets: [
        {
          type: 'scatter', label: L('Dados', 'Observations'),
          data: observed.map((y, i) => ({ x: fitted[i], y })),
          backgroundColor: C.scatter, pointRadius: 4, rows: true,
        },
        {
          type: 'line', label: 'Linha ideal',
          data: [{ x: minV, y: minV }, { x: maxV, y: maxV }],
          borderColor: C.ideal, borderWidth: 1.5, pointRadius: 0,
        },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: axis('Ŷ (Ajustado)'),
        y: axis(`${labelY} (Observado)`),
      },
    },
  });
}
