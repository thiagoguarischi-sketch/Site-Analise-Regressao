'use strict';
/**
 * Importação de dados abertos oficiais (BCB/SGS, IBGE/SIDRA, ANP, ANAC, dados.gov.br…).
 * Só baixa de domínios *.gov.br por HTTPS, bloqueia endereços internos (SSRF), limita tamanho e tempo,
 * e devolve texto CSV ou linhas já tabuladas. O navegador converte para a tabela de dados.
 */
const dns = require('dns').promises;
const net = require('net');
const { PanelError } = require('./panel');

const MAX_BYTES = 25 * 1024 * 1024;
const TIMEOUT_MS = 40000;
const ALLOWED = (host) => host === 'gov.br' || host.endsWith('.gov.br');

function privateIP(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224 || (a === 100 && b >= 64 && b <= 127);
  }
  const x = ip.toLowerCase();
  return x === '::1' || x === '::' || x.startsWith('fc') || x.startsWith('fd') || x.startsWith('fe80') || x.startsWith('::ffff:');
}
async function checkUrl(u) {
  let url; try { url = new URL(u); } catch (_) { throw new PanelError('URL inválida.'); }
  if (url.protocol !== 'https:') throw new PanelError('Use um endereço https://.');
  if (url.username || url.password) throw new PanelError('URL com credenciais não é aceita.');
  if (url.port && url.port !== '443') throw new PanelError('Porta não permitida.');
  const host = url.hostname.toLowerCase();
  if (net.isIP(host)) throw new PanelError('Endereços IP não são aceitos; use o domínio oficial.');
  if (!ALLOWED(host)) throw new PanelError(`Domínio "${host}" não permitido. Aceitamos apenas endereços *.gov.br (BCB, IBGE, ANP, ANAC, dados.gov.br…).`);
  let addrs; try { addrs = await dns.lookup(host, { all: true }); } catch (_) { throw new PanelError(`Não foi possível resolver ${host}.`); }
  if (!addrs.length || addrs.some((a) => privateIP(a.address))) throw new PanelError('Endereço de rede não permitido.');
  return url;
}

function decode(buf) {
  let text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  if (text.includes('\ufffd')) { try { text = new TextDecoder('windows-1252').decode(buf); } catch (_) { /* mantém utf-8 */ } }
  return text.replace(/^\ufeff/, '');
}

function jsonToRows(data) {
  if (data && !Array.isArray(data)) {
    const k = Object.keys(data).find((x) => Array.isArray(data[x]) && data[x].length && typeof data[x][0] === 'object');
    if (k) data = data[k];
  }
  if (!Array.isArray(data) || !data.length || typeof data[0] !== 'object' || data[0] === null) throw new PanelError('JSON em formato não reconhecido (esperado: lista de registros).');
  const keys = []; const seen = new Set();
  for (const r of data.slice(0, 2000)) for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); keys.push(k); }
  // SIDRA: a 1ª linha traz os rótulos das colunas (V = "Valor", D1N = "Brasil"…)
  const first = data[0];
  const sidra = keys.includes('V') && keys.includes('NC') && typeof first.V === 'string' && isNaN(Number(first.V));
  const cell = (v) => (v === null || v === undefined ? null : (typeof v === 'object' ? JSON.stringify(v) : v));
  if (sidra) {
    const cols = keys.filter((k) => /^(V|D\d+N|MN)$/.test(k));
    return [cols.map((k) => String(first[k] ?? k)), ...data.slice(1).map((r) => cols.map((k) => cell(r[k])))];
  }
  return [keys, ...data.map((r) => keys.map((k) => cell(r[k])))];
}

async function fetchOfficial(params = {}) {
  let url = await checkUrl(String(params.url || '').trim());
  if (typeof fetch !== 'function') throw new PanelError('Esta versão do Node não suporta download (use Node 18+).');
  let res; const ctrl = new AbortController(), to = setTimeout(() => ctrl.abort(), TIMEOUT_MS); // prazo único, do primeiro redirecionamento ao último byte
  try {
  for (let hop = 0; hop < 4; hop++) {
    try { res = await fetch(url, { redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': 'Slope/1.0 (dados abertos)', Accept: 'text/csv,application/json,text/plain,*/*' } }); }
    catch (_) { throw new PanelError('Falha ao baixar (tempo esgotado ou site indisponível).'); }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { url = await checkUrl(new URL(res.headers.get('location'), url).href); continue; }
    break;
  }
  if (!res.ok) throw new PanelError(`O site respondeu HTTP ${res.status}.${url.hostname === 'api.bcb.gov.br' ? (res.status === 404 ? ' Sem valores no período ou código inexistente.' : ' Em séries diárias, o Banco Central aceita no máximo 10 anos por consulta.') : ''}`);
  const len = Number(res.headers.get('content-length') || 0);
  if (len > MAX_BYTES) throw new PanelError('Arquivo grande demais (máx. 25 MB).');
  const chunks = []; let total = 0;
  for await (const c of res.body) { total += c.length; if (total > MAX_BYTES) throw new PanelError('Arquivo grande demais (máx. 25 MB).'); chunks.push(Buffer.from(c)); }
  const buf = Buffer.concat(chunks); const text = decode(buf); const head = text.trimStart().slice(0, 1);
  const ct = String(res.headers.get('content-type') || '');
  if (/zip|excel|spreadsheet|octet/i.test(ct) && !/csv|json|text/i.test(ct) && buf[0] === 0x50) throw new PanelError('O endereço aponta para um arquivo compactado/Excel. Baixe, abra e carregue na aba Dados.');
  if (head === '{' || head === '[') {
    let js; try { js = JSON.parse(text); } catch (_) { throw new PanelError('JSON inválido.'); }
    if (params.raw) return { json: js }; // uso interno (ibge.js): o JSON como veio
    return { kind: 'rows', rows: jsonToRows(js), bytes: total, host: url.hostname };
  }
  if (params.raw) throw new PanelError('O site respondeu em um formato inesperado. Tente de novo mais tarde.');
  if (head === '<') throw new PanelError('A resposta é uma página HTML, não um arquivo de dados. Copie o link direto do CSV/JSON.');
  return { kind: 'csv', text, bytes: total, host: url.hostname };
  } catch (e) { if (e.name === 'AbortError') throw new PanelError('Falha ao baixar (tempo esgotado ou site indisponível).'); throw e; } finally { clearTimeout(to); }
}

function sgsUrl({ code, from, to }) {
  const c = String(code || '').trim(); if (!/^\d{1,6}$/.test(c)) throw new PanelError('Código SGS inválido (apenas números).');
  const d = (s) => { const m = String(s || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/); if (!m) throw new PanelError('Datas no formato dd/mm/aaaa.'); return s; };
  return `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${c}/dados?formato=json&dataInicial=${d(from)}&dataFinal=${d(to)}`;
}

module.exports = { fetchOfficial, sgsUrl, _internals: { jsonToRows, checkUrl, privateIP, decode } };
