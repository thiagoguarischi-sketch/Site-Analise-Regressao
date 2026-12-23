// Salvar uma análise que já está na conta: atualizar a mesma ou guardar como nova.
import { setOver } from '../services/analysisService.js';
import { isAuthenticated } from '../services/supabaseService.js';
import { sheet } from './folha.js';
import { L } from '../core/utils.js';

export const SAVE = { simples: 'saveAnalysis', multipla: 'mSaveAnalysis', logistica: 'lgSaveAnalysis', polinomial: 'poSaveAnalysis', serie: 'stSaveAnalysis', quantilica: 'qrSaveAnalysis', regularizada: 'rrSaveAnalysis' };
const open = {}; // tipo → { id, nome } da análise da conta que está na aba
export const keepOpen = a => { if (a?.id && a.tipo !== 'construtor') open[a.tipo] = { id: String(a.id), nome: a.nome || '' }; };
export const forgetOpen = tipo => { delete open[tipo]; };
export const openOf = tipo => open[tipo];

// 'over' = atualizar, 'new' = nova, null = desistiu
export async function saveMode(tipo) {
  const o = open[tipo]; setOver(null);
  if (!o || !await isAuthenticated()) return 'new';
  const m = await new Promise(ok => sheet(L('Salvar análise', 'Save analysis'), [
    ['🔄', L(`Atualizar "${o.nome}"`, `Update "${o.nome}"`), () => ok('over')], ['➕', L('Salvar como nova', 'Save as new'), () => ok('new')]],
  L('Atualizar troca os dados e o resultado que estavam salvos.', 'Updating replaces the saved data and result.'), () => ok(null)));
  if (m === 'over') setOver(o.id);
  return m;
}

export function initSalvar() {
  for (const [tipo, fn] of Object.entries(SAVE)) {
    const save = window[fn];
    window[fn] = async mode => { mode = typeof mode === 'string' ? mode : await saveMode(tipo); if (!mode) return; try { await save(); } finally { setOver(null); } };
  }
  document.addEventListener('slope:saved', ({ detail: d }) => keepOpen(d));
  document.addEventListener('slope:deleted', ({ detail: id }) => { for (const t in open) if (open[t].id === String(id)) delete open[t]; });
  // Exemplo ou tabela limpa: o que vem depois já é outra análise
  for (const [p, tipo] of [['', 'simples'], ['m', 'multipla'], ['lg', 'logistica'], ['po', 'polinomial'], ['st', 'serie'], ['var', 'serie'], ['qr', 'quantilica'], ['rr', 'regularizada']])
    for (const k of ['ClearRows', 'LoadExample']) { const n = p ? p + k : k[0].toLowerCase() + k.slice(1), f = window[n]; window[n] = (...a) => { forgetOpen(tipo); return f(...a); }; }
}
