const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');

const BCB_HEADERS = {
  'Accept': 'application/json',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
};

const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hora
const _cache = new Map(); // key → { data, expiresAt }

function _cacheGet(key) {
  const entry = _cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) { _cache.delete(key); return null; }
  return entry.data;
}

function _cacheSet(key, data) {
  if (_cache.size >= 300) _cache.delete(_cache.keys().next().value); // limite de memória
  _cache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

// Aceita apenas datas ISO estritas (YYYY-MM-DD). Impede que caracteres como
// '-' ou '&' em `from`/`to` injetem parâmetros extras na URL da API do BCB.
function _isIsoDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function _fmtDate(dateStr) {
  const parts = (dateStr || '').split('-');
  if (parts.length !== 3) return '';
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function _parseVal(valStr) {
  if (valStr == null || valStr === '') return null;
  const n = parseFloat(String(valStr).replace(',', '.'));
  return isNaN(n) ? null : +n.toFixed(6);
}

function _parseBcbDate(dateStr) {
  const parts = dateStr.split('/');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
}

// GET /api/bcb/search?q=selic
router.get('/bcb/search', requireAuth, async (req, res) => {
  const query = String(req.query.q ?? '').trim();
  if (!query) return res.json({ series: [] });

  try {
    // Código numérico direto: verifica se a série existe
    if (/^\d+$/.test(query)) {
      const url = `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${query}/dados/ultimos/1?formato=json`;
      const r = await fetch(url, { headers: BCB_HEADERS, signal: AbortSignal.timeout(25000) });
      if (r.ok) {
        const data = await r.json();
        if (Array.isArray(data) && data.length) {
          return res.json({ series: [{ codigo: query, nome: `Série BCB nº ${query}`, periodicidade: '', unidade: '' }] });
        }
      }
      return res.json({ series: [] });
    }

    // Busca textual via portal de dados abertos do BCB (CKAN)
    const url = `https://dadosabertos.bcb.gov.br/api/3/action/package_search?q=${encodeURIComponent(query)}&rows=10`;
    const r = await fetch(url, { headers: BCB_HEADERS, signal: AbortSignal.timeout(25000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();

    const results = data.result?.results || [];
    const seen = new Set();
    const series = [];

    for (const pkg of results) {
      for (const resource of (pkg.resources || [])) {
        const match = (resource.url || '').match(/bcdata\.sgs\.(\d+)/);
        if (match && !seen.has(match[1])) {
          seen.add(match[1]);
          series.push({
            codigo: match[1],
            nome: pkg.title || `Série ${match[1]}`,
            periodicidade: '',
            unidade: '',
          });
          break;
        }
      }
    }

    res.json({ series: series.slice(0, 8) });
  } catch (e) {
    console.error('[BCB search]', e.message);
    res.status(502).json({ error: 'Erro ao buscar no Banco Central.' });
  }
});

// GET /api/bcb/ultimos?codigos=432,433 — data do último valor de cada série (aviso de dado novo)
router.get('/bcb/ultimos', requireAuth, async (req, res) => {
  const codigos = [...new Set(String(req.query.codigos || '').split(','))];
  if (!codigos.length || codigos.length > 20 || !codigos.every(c => /^\d{1,6}$/.test(c))) return res.status(400).json({ error: 'Informe de 1 a 20 códigos de série.' });
  const ultimos = {};
  await Promise.all(codigos.map(async c => {
    const key = `ultimo:${c}`, tem = _cacheGet(key);
    if (tem) { ultimos[c] = tem; return; }
    try {
      const r = await fetch(`https://api.bcb.gov.br/dados/serie/bcdata.sgs.${c}/dados/ultimos/1?formato=json`, { headers: BCB_HEADERS, signal: AbortSignal.timeout(15000) });
      const j = r.ok ? await r.json() : null, d = Array.isArray(j) && _parseBcbDate(j[j.length - 1]?.data);
      if (_isIsoDate(d)) { ultimos[c] = d; _cacheSet(key, d); }
    } catch (e) { console.error('[BCB ultimos]', c, e.message); } // uma série fora do ar não derruba o aviso das outras
  }));
  res.json({ ultimos });
});

// GET /api/bcb/serie?codigo=432&from=2024-01-01&to=2024-12-31
router.get('/bcb/serie', requireAuth, async (req, res) => {
  const [codigo, from, to] = ['codigo', 'from', 'to'].map(k => (req.query[k] == null ? '' : String(req.query[k])));
  if (!codigo || !/^\d+$/.test(codigo)) {
    return res.status(400).json({ error: 'Parâmetro "codigo" inválido.' });
  }
  if ((from && !_isIsoDate(from)) || (to && !_isIsoDate(to))) {
    return res.status(400).json({ error: 'Datas devem estar no formato AAAA-MM-DD.' });
  }

  const cacheKey = `serie:${codigo}:${from || ''}:${to || ''}`;
  const cached = _cacheGet(cacheKey);
  if (cached) return res.json(cached);

  try {
    const get = async (d1, d2) => {
      let url = `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${codigo}/dados?formato=json`;
      if (d1) url += `&dataInicial=${_fmtDate(d1)}`;
      if (d2) url += `&dataFinal=${_fmtDate(d2)}`;
      const r = await fetch(url, { headers: BCB_HEADERS, signal: AbortSignal.timeout(25000) });
      if (r.status === 404) return []; // sem valores no período
      if (!r.ok) { const e = new Error(`HTTP ${r.status}`); e.http = r.status; throw e; }
      return r.json();
    };
    // Séries diárias: o BCB aceita no máximo 10 anos por consulta. Período maior é pedido em partes.
    const last = to || new Date().toISOString().slice(0, 10);
    const add10 = d => `${Number(d.slice(0, 4)) + 10}${d.slice(4)}`;
    const next = d => new Date(Date.parse(`${d}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
    let raw;
    try { raw = await get(from, to); }
    catch (e) {
      if (!(e.http >= 400 && e.http < 500) || !from || add10(from) > last) throw e;
      raw = [];
      for (let a = from; a <= last;) {
        const lim = new Date(Date.parse(`${add10(a).replace(/-02-29$/, '-02-28')}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
        const end = lim < last ? lim : last;
        const part = await get(a, end);
        if (!Array.isArray(part)) throw e;
        raw.push(...part); a = next(end);
      }
    }

    if (!Array.isArray(raw)) return res.status(404).json({ error: 'Série não encontrada.' });

    const rows = raw
      .map((item, i) => ({
        date:  _parseBcbDate(item.data),
        index: i + 1,
        valor: _parseVal(item.valor),
      }))
      .filter(row => row.valor != null);

    const payload = { codigo, rows };
    _cacheSet(cacheKey, payload);
    res.json(payload);
  } catch (e) {
    console.error('[BCB serie]', e.message);
    res.status(502).json({ error: 'Erro ao buscar dados do Banco Central.' });
  }
});

module.exports = router;
