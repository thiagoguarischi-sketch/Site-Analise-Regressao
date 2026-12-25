// Centraliza constantes globais (Supabase, BFF, storage keys, paleta Excel BI).
// Credenciais e URLs são injetadas em tempo de execução via env-config.js
// (veja env-config.example.js). NUNCA hardcode chaves neste arquivo.

const _cfg = window.__RL_CONFIG__ || {};

function _required(key) {
  const v = _cfg[key];
  if (!v) throw new Error(`[Slope] "${key}" não configurado. Crie env-config.js a partir de env-config.example.js`);
  return v;
}

export const SUPABASE_URL      = _required('SUPABASE_URL');
export const SUPABASE_ANON_KEY = _required('SUPABASE_ANON_KEY');
// Aberto pelo celular na rede de casa, "localhost" seria o próprio celular: usa o endereço de onde a página veio.
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/, _api = _cfg.API_BASE || 'http://localhost:3000/api';
const _rede = /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\.[\d.]+$/.test(location.hostname);
export const API_BASE          = _rede && LOCAL.test(new URL(_api, location.href).hostname) ? `${location.origin}/api` : _api;
// Interpretação com IA: desligada até a função ai-insight existir no Supabase, exigir login e ter limite de uso.
export const AI_ENABLED        = false;
export const AI_EDGE_URL       = SUPABASE_URL + '/functions/v1/ai-insight';

// Vai no relato de problema: atualize a cada entrega
export const APP_VERSION = '2026.12.25.3';

export const STORAGE_KEY = (uid) => `rl_analyses_${uid}`;
export const SESSION_KEY = 'rl_session_v4';
export const USERS_KEY = 'rl_users_v4';

export const CHART_COLORS = {
  txt2: '#9B9AB8',
  txt3: '#5A5975',
  grid: '#1E1E2E',
  x: '#7B6FFF',
  y: '#00D4A0',
  acc: '#FF6B6B',
  acc2: '#FFB347',
  scatter: 'rgba(123,111,255,.7)',
  scatter2: 'rgba(0,212,160,.6)',
  ideal: 'rgba(0,212,160,.5)',
  diag: 'rgba(255,255,255,.2)',
};

export const QR_COLORS = {
  '0.1':  { line:'#FF6B6B' },
  '0.25': { line:'#FFB347' },
  '0.5':  { line:'#00D4A0' },
  '0.75': { line:'#7B6FFF' },
  '0.9':  { line:'#C864FF' },
};

// Paleta Excel BI (xlsx-js-style — RGB sem #)
export const XC = {
  H_DARK:   '1E1E2E',
  H_PURPLE: '7B6FFF',
  H_GREEN:  '00A87A',
  H_RED:    'C0392B',
  H_BLUE:   '1A5276',
  H_TEAL:   '117A65',
  H_ORANGE: 'B7770D',
  H_GRAY:   '2C3E50',
  WHITE:    'FFFFFF',
  LIGHT:    'ECF0F1',
  ROW_ALT:  'F2F4F8',
  ROW_BASE: 'FFFFFF',
  ROW_WARN: 'FEF9E7',
  ROW_CRIT: 'FDEDEC',
  ROW_GOOD: 'EAFAF1',
  KPI_BG:   'EBF5FB',
  SECTION:  'D6EAF8',
  BRD:      'BDC3C7',
};
