// Parecer técnico: gera minuta em Word (.docx real, OOXML) e LaTeX (.tex) a partir dos resultados na tela.
// Tudo local: nenhum dado sai do navegador. Gráficos não são incluídos (somente texto e tabelas).

import { en as tr, isEn } from '../core/en.js';

const en = (s) => (isEn() ? tr(s) : s);
/* ───────────── extração: HTML capturado → blocos ───────────── */
const BLOCK = new Set(['DIV', 'P', 'TABLE', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'SECTION', 'DETAILS', 'PRE', 'LI']);

// runs inline: [{t, b, sub, sup, i}]
function runsOf(node, st = {}, out = []) {
  node.childNodes.forEach((c) => {
    if (c.nodeType === 3) { const t = c.nodeValue.replace(/\s+/g, ' '); if (t) out.push({ t, ...st }); }
    else if (c.nodeType === 1) {
      const tg = c.tagName.toUpperCase(); // svg vem em minúsculas
      if (['SCRIPT', 'STYLE', 'CANVAS', 'IMG', 'BUTTON', 'SELECT', 'INPUT', 'SVG'].includes(tg) || (c.classList && c.classList.contains('card-title-icon'))) return;
      if (tg === 'BR') { out.push({ t: '\n', ...st }); return; }
      const s2 = { ...st };
      if (tg === 'B' || tg === 'STRONG') s2.b = true;
      if (tg === 'I' || tg === 'EM') s2.i = true;
      if (tg === 'SUB') s2.sub = true;
      if (tg === 'SUP') s2.sup = true;
      runsOf(c, s2, out);
    }
  });
  return out;
}
function trimRuns(r) {
  const a = r.map((x) => ({ ...x }));
  while (a.length && !a[0].t.trim()) a.shift();
  while (a.length && !a[a.length - 1].t.trim()) a.pop();
  if (a.length) { a[0].t = a[0].t.replace(/^\s+/, ''); a[a.length - 1].t = a[a.length - 1].t.replace(/\s+$/, ''); }
  return a;
}
const plain = (r) => r.map((x) => x.t).join('');

export function htmlToBlocks(html) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const blocks = [];
  const pushP = (runs, kind = 'p') => { const r = trimRuns(runs); if (r.length && plain(r).trim()) blocks.push({ k: kind, runs: r }); };
  const walk = (el) => {
    let buf = [];
    const flush = () => { if (buf.length) { pushP(buf); buf = []; } };
    el.childNodes.forEach((c) => {
      if (c.nodeType === 3) { const t = c.nodeValue.replace(/\s+/g, ' '); if (t.trim()) buf.push({ t }); return; }
      if (c.nodeType !== 1) return;
      const tg = c.tagName.toUpperCase(); // svg vem em minúsculas
      if (['SCRIPT', 'STYLE', 'CANVAS', 'IMG', 'BUTTON', 'SELECT', 'INPUT', 'SVG'].includes(tg) || (c.classList && c.classList.contains('card-title-icon'))) return;
      if (/^H[1-6]$/.test(tg)) { flush(); pushP(runsOf(c), 'h'); return; }
      if (tg === 'TABLE') {
        flush();
        const rows = [];
        c.querySelectorAll('tr').forEach((tr) => {
          const cells = [...tr.children].filter((x) => /^(TD|TH)$/.test(x.tagName)).map((x) => trimRuns(runsOf(x)));
          if (cells.length) rows.push({ head: !!tr.closest('thead') || [...tr.children].every((x) => x.tagName === 'TH'), cells });
        });
        if (rows.length) blocks.push({ k: 'table', rows });
        return;
      }
      if (tg === 'UL' || tg === 'OL') { flush(); c.querySelectorAll(':scope > li').forEach((li) => pushP(runsOf(li), 'li')); return; }
      if (c.classList && c.classList.contains('eco-kpis')) {
        flush();
        const parts = [...c.querySelectorAll('.eco-kpi')].map((k) => {
          const b = k.querySelector('b'), s = k.querySelector('span');
          return (b ? b.textContent.trim() : '') + ': ' + (s ? s.textContent.trim() : '');
        });
        if (parts.length) pushP([{ t: parts.join(' · ') }]);
        return;
      }
      const hasBlock = [...c.children].some((x) => BLOCK.has(x.tagName) || x.querySelector('table,ul,ol,h1,h2,h3,h4'));
      if (tg === 'DETAILS') { flush(); walk(c); return; }
      if (tg === 'SUMMARY') { flush(); pushP(runsOf(c), 'h'); return; }
      if (BLOCK.has(tg) && !hasBlock) { flush(); pushP(runsOf(c)); return; }
      if (hasBlock) { flush(); walk(c); return; }
      buf.push(...runsOf(c)); // inline
    });
    flush();
  };
  walk(doc.body);
  return blocks;
}

/* ───────────── modelo do parecer ───────────── */
const REC = {
  nenhuma: '',
  sem: 'Aprovação sem restrições',
  com: 'Aprovação com restrições (remédios)',
  rep: 'Reprovação',
  aprof: 'Aprofundar a instrução (não conclusivo)',
};
export const RECOMENDACOES = REC;

const REFS = [
  'CADE. Guia de Análise de Atos de Concentração Horizontal (Guia H). Brasília: CADE, 2016.',
  'U.S. Department of Justice; Federal Trade Commission. Merger Guidelines. 2023.',
  'Lei nº 12.529, de 30 de novembro de 2011 (Lei de Defesa da Concorrência).',
  'Berry, S. Estimating Discrete-Choice Models of Product Differentiation. RAND Journal of Economics, 25(2), 1994.',
  'Berry, S.; Levinsohn, J.; Pakes, A. Automobile Prices in Market Equilibrium. Econometrica, 63(4), 1995.',
  'Farrell, J.; Shapiro, C. Antitrust Evaluation of Horizontal Mergers: An Economic Alternative to Market Definition. B.E. Journal of Theoretical Economics, 10(1), 2010.',
  'Callaway, B.; Sant\'Anna, P. Difference-in-Differences with Multiple Time Periods. Journal of Econometrics, 225(2), 2021.',
  'Sun, L.; Abraham, S. Estimating Dynamic Treatment Effects in Event Studies with Heterogeneous Treatment Effects. Journal of Econometrics, 225(2), 2021.',
  'Anderson, T. W.; Rubin, H. Estimation of the Parameters of a Single Equation in a Complete System of Stochastic Equations. Annals of Mathematical Statistics, 20(1), 1949.',
];

const LIMITES = [
  'Os cálculos reproduzem pacotes de referência (statsmodels, linearmodels, pyblp, csdid, scipy) em dados simulados; validação numérica não é validação do modelo para o mercado em exame.',
  'Resultados dependem do mercado relevante e do tamanho de mercado assumidos, das margens, da diversão e dos instrumentos empregados.',
  'A triagem estrutural (HHI, ΔHHI) e os indicadores de pressão de preço (GUPPI, UPP) não substituem a análise de rivalidade, entrada, poder de compra e eficiências.',
  'Triagem de cartel e efeitos coordenados indicam padrões e incentivos; não provam conluio.',
  'Limiares do Guia H e das diretrizes dos EUA estão fixos no programa; confira a versão vigente.',
  'Antes de uso formal, replicar os resultados centrais em Stata, R ou Python e conferir contra os dados de origem.',
];

export function collect(form, items, meta) {
  // form: {titulo, processo, partes, autor, orgao, objeto, mercado, resumo, conclusao, recomendacao, incLimites, incLog, incRefs}
  const secs = [];
  const nowTxt = new Date().toLocaleDateString(document.documentElement.lang || 'pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
  const ident = [
    ['Processo / caso', form.processo || '—'],
    ['Partes', form.partes || '—'],
    ['Elaborado por', [form.autor, form.orgao].filter(Boolean).join(' — ') || '—'],
    ['Data', nowTxt],
    ['Base de dados', meta.dados],
    ['SHA-256 dos dados', meta.hash],
    ['Software', meta.versao],
  ];
  secs.push({ title: 'Identificação', blocks: [{ k: 'kv', rows: ident }] });
  if (form.resumo && form.resumo.trim()) secs.push({ title: 'Sumário executivo', blocks: textBlocks(form.resumo) });
  if (form.objeto && form.objeto.trim()) secs.push({ title: 'Objeto da operação', blocks: textBlocks(form.objeto) });
  if (form.mercado && form.mercado.trim()) secs.push({ title: 'Mercado relevante', blocks: textBlocks(form.mercado) });
  items.forEach((it) => secs.push({ title: it.title, blocks: htmlToBlocks(it.html), analysis: true }));
  if (form.conclusao && form.conclusao.trim() || (form.recomendacao && REC[form.recomendacao])) {
    const b = textBlocks(form.conclusao || '');
    if (form.recomendacao && REC[form.recomendacao]) b.unshift({ k: 'p', runs: [{ t: 'Recomendação: ', b: true }, { t: REC[form.recomendacao] }] });
    secs.push({ title: 'Conclusão', blocks: b });
  }
  if (form.incLimites) secs.push({ title: 'Limitações e ressalvas', blocks: LIMITES.map((t) => ({ k: 'li', runs: [{ t }] })) });
  if (form.incLog && meta.log && meta.log.length) {
    const rows = [{ head: true, cells: ['Data/hora', 'Módulo', 'Linhas', 'SHA-256 (8)', 'Status'].map((t) => [{ t }]) }];
    meta.log.slice(-40).reverse().forEach((e) => rows.push({ head: false, cells: [new Date(e.t).toLocaleString(document.documentElement.lang || 'pt-BR'), e.path, String(e.rows), String(e.hash).slice(0, 8), e.ok ? 'ok' : 'erro'].map((t) => [{ t }]) }));
    secs.push({ title: 'Anexo A — Registro de execuções (reprodutibilidade)', blocks: [{ k: 'table', rows }] });
  }
  if (form.incRefs) secs.push({ title: 'Referências', blocks: REFS.map((t) => ({ k: 'li', runs: [{ t }] })) });
  return { titulo: form.titulo || 'Parecer técnico econômico', secs, minuta: true };
}
function textBlocks(txt) {
  return String(txt).split(/\n{2,}|\r?\n/).map((s) => s.trim()).filter(Boolean).map((s) => ({ k: 'p', runs: [{ t: s }] }));
}

/* ───────────── Word (.docx) ───────────── */
const xe = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

function wRuns(runs, extra = '') {
  return runs.map((r) => {
    const pr = (r.b ? '<w:b/>' : '') + (r.i ? '<w:i/>' : '') + (r.sub ? '<w:vertAlign w:val="subscript"/>' : '') + (r.sup ? '<w:vertAlign w:val="superscript"/>' : '') + extra;
    const parts = r.t.split('\n');
    return parts.map((p, i) => (i ? '<w:r><w:br/></w:r>' : '') + (p ? `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}<w:t xml:space="preserve">${xe(p)}</w:t></w:r>` : '')).join('');
  }).join('');
}
const wP = (runs, style, extraPPr = '') => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extraPPr}</w:pPr>${wRuns(runs)}</w:p>`;

function wTable(rows, kv) {
  const nCols = Math.max(...rows.map((r) => r.cells.length));
  const txtCol = Array.from({ length: nCols }, (_, j) => Math.max(...rows.map((r) => plain(r.cells[j] || []).length)) > 26);
  const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`).join('');
  let x = `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${border}</w:tblBorders><w:tblLayout w:type="autofit"/><w:tblCellMar><w:left w:w="70" w:type="dxa"/><w:right w:w="70" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${'<w:gridCol w:w="1800"/>'.repeat(nCols)}</w:tblGrid>`;
  rows.forEach((r) => {
    x += '<w:tr>' + (r.head ? '<w:trPr><w:tblHeader/></w:trPr>' : '<w:trPr><w:cantSplit/></w:trPr>');
    for (let i = 0; i < nCols; i++) {
      const c = r.cells[i] || [];
      const shade = r.head ? '<w:shd w:val="clear" w:color="auto" w:fill="E8E8E8"/>' : '';
      const jc = i === 0 || kv || txtCol[i] ? 'left' : 'right';
      const runs = (c.length ? c : [{ t: '' }]).map((q) => ({ ...q, b: q.b || r.head || (kv && i === 0) }));
      x += `<w:tc><w:tcPr>${shade}</w:tcPr><w:p><w:pPr><w:pStyle w:val="Tab"/><w:jc w:val="${jc}"/></w:pPr>${wRuns(runs)}</w:p></w:tc>`;
    }
    x += '</w:tr>';
  });
  return x + '</w:tbl>' + '<w:p><w:pPr><w:pStyle w:val="Tab"/></w:pPr></w:p>';
}

function docxXML(P) {
  let b = '';
  b += wP([{ t: P.titulo }], 'Title');
  if (P.minuta) b += wP([{ t: en('MINUTA — sujeita à revisão técnica e jurídica antes de qualquer uso formal.'), i: true }], 'Sub');
  P.secs.forEach((s, i) => {
    b += wP([{ t: `${i + 1}. ${s.title}` }], 'Heading1');
    s.blocks.forEach((k) => {
      if (k.k === 'p') b += wP(k.runs, 'Normal');
      else if (k.k === 'h') b += wP(k.runs, 'Heading2');
      else if (k.k === 'li') b += wP([{ t: '• ' }, ...k.runs], 'Normal', '<w:ind w:left="360" w:hanging="240"/>');
      else if (k.k === 'table') b += wTable(k.rows, false);
      else if (k.k === 'kv') b += wTable(k.rows.map((r) => ({ head: false, cells: r.map((t) => [{ t }]) })), true);
    });
  });
  const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const sect = '<w:sectPr><w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1134" w:bottom="1417" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${ns}><w:body>${b}${sect}</w:body></w:document>`;
}
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:lang w:val="pt-BR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:jc w:val="both"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:jc w:val="center"/><w:spacing w:before="0" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Sub"><w:name w:val="Sub"/><w:basedOn w:val="Normal"/><w:pPr><w:jc w:val="center"/></w:pPr><w:rPr><w:color w:val="666666"/><w:sz w:val="20"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:jc w:val="left"/><w:spacing w:before="320" w:after="120"/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="2" w:color="333333"/></w:pBdr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:jc w:val="left"/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Tab"><w:name w:val="Tab"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="left"/></w:pPr><w:rPr><w:sz w:val="18"/></w:rPr></w:style>
</w:styles>`;
const FOOTER = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">Página </w:t></w:r><w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t>1</w:t></w:r><w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`;
const CT = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>`;
const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
const DOCRELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/></Relationships>`;

/* zip mínimo (sem compressão) */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
export function zipStore(files) { // files: [{name, data(Uint8Array)}]
  const enc = new TextEncoder(); const parts = []; const central = []; let off = 0;
  const d = new Date(); const dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff; const dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
  files.forEach((f) => {
    const nm = enc.encode(f.name), crc = crc32(f.data), n = f.data.length;
    const lh = new DataView(new ArrayBuffer(30)); lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true); lh.setUint16(10, dt, true); lh.setUint16(12, dd, true); lh.setUint32(14, crc, true); lh.setUint32(18, n, true); lh.setUint32(22, n, true); lh.setUint16(26, nm.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), nm, f.data);
    const ch = new DataView(new ArrayBuffer(46)); ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, dt, true); ch.setUint16(14, dd, true); ch.setUint32(16, crc, true); ch.setUint32(20, n, true); ch.setUint32(24, n, true); ch.setUint16(28, nm.length, true); ch.setUint32(42, off, true);
    central.push(new Uint8Array(ch.buffer), nm);
    off += 30 + nm.length + n;
  });
  const csz = central.reduce((s, a) => s + a.length, 0);
  const end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, csz, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}
export function buildDocx(P) {
  const enc = new TextEncoder();
  const f = (name, s) => ({ name, data: enc.encode(s) });
  const blob = zipStore([f('[Content_Types].xml', CT), f('_rels/.rels', RELS), f('word/document.xml', docxXML(P)), f('word/styles.xml', STYLES), f('word/footer1.xml', FOOTER), f('word/_rels/document.xml.rels', DOCRELS)]);
  return new Blob([blob], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

/* ───────────── LaTeX ───────────── */
const GREEK = { Δ: '\\Delta', δ: '\\delta', α: '\\alpha', β: '\\beta', γ: '\\gamma', σ: '\\sigma', Σ: '\\Sigma', λ: '\\lambda', μ: '\\mu', π: '\\pi', Π: '\\Pi', ρ: '\\rho', τ: '\\tau', ε: '\\varepsilon', χ: '\\chi', θ: '\\theta', ω: '\\omega', η: '\\eta', ξ: '\\xi', φ: '\\varphi', ψ: '\\psi', κ: '\\kappa', ν: '\\nu', ζ: '\\zeta', '≥': '\\geq', '≤': '\\leq', '≠': '\\neq', '≈': '\\approx', '×': '\\times', '·': '\\cdot', '−': '-', '∑': '\\sum', '∞': '\\infty', '→': '\\rightarrow', '←': '\\leftarrow', '±': '\\pm', '∈': '\\in', '√': '\\sqrt{}', '²': '^{2}', '³': '^{3}', '¹': '^{1}' };
function texEsc(s) {
  let o = '';
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    if (GREEK[ch]) o += `$${GREEK[ch]}$`;
    else if (ch === '\\') o += '\\textbackslash{}';
    else if ('&%$#_{}'.includes(ch)) o += '\\' + ch;
    else if (ch === '~') o += '\\textasciitilde{}';
    else if (ch === '^') o += '\\textasciicircum{}';
    else if (ch === '\u00a0' || ch === '\u202f' || ch === '\u2009') o += '~';
    else if (ch === '\u2013') o += '--';
    else if (ch === '\u2014') o += '---';
    else if (ch === '\u2018' || ch === '\u2019') o += "'";
    else if (ch === '\u201c' || ch === '\u201d') o += '"';
    else if (ch === '•') o += '\\textbullet{}';
    else if (ch === '\n') o += '\\\\ ';
    else if (c < 0x250 || ch === '€') o += ch;
    else if (/\p{L}/u.test(ch)) o += '?'; // letra fora do Latin: não suportada em pdfLaTeX
  }
  return o;
}
function brk(t) { return t.replace(/[^\s]{28,}/g, (w) => w.replace(/(.{10})/g, '$1\\allowbreak{}')); }
function tRuns(runs) {
  return runs.map((r) => {
    let s = brk(texEsc(r.t));
    if (!s.trim() && s !== ' ') return s;
    if (r.sub) s = `\\textsubscript{${s}}`;
    if (r.sup) s = `\\textsuperscript{${s}}`;
    if (r.b) s = `\\textbf{${s}}`;
    if (r.i) s = `\\textit{${s}}`;
    return s;
  }).join('');
}
function tTable(rows, kv) {
  const n = Math.max(...rows.map((r) => r.cells.length));
  const body = rows.filter((r) => !r.head); const src = body.length ? body : rows;
  const len = Array.from({ length: n }, (_, j) => Math.min(70, Math.max(...src.map((r) => plain(r.cells[j] || []).length))));
  const wid = Array.from({ length: n }, (_, j) => Math.max(len[j], ...rows.filter((r) => r.head).map((r) => plain(r.cells[j] || []).length)));
  const textCol = len.map((l) => l > 20);
  const nText = textCol.filter(Boolean).length;
  let spec, wrap = false;
  if (kv) spec = '>{\\raggedright\\arraybackslash}p{4.2cm}>{\\raggedright\\arraybackslash}p{10.4cm}';
  else if (nText) {
    const avail = Math.max(0.35, 0.9 - 0.16 * (n - nText)); const tot = len.reduce((s, l, j) => s + (textCol[j] ? l : 0), 0);
    spec = len.map((l, j) => (textCol[j] ? `>{\\raggedright\\arraybackslash}p{${(avail * l / tot).toFixed(3)}\\linewidth}` : (j === 0 ? 'l' : 'r'))).join('');
  } else { spec = 'l' + 'r'.repeat(n - 1); wrap = n > 5 || wid.reduce((a, b) => a + b, 0) > 95; }
  let t = `\\begin{table}[H]\n\\centering\\small\n` + (wrap ? '\\resizebox{\\linewidth}{!}{%\n' : '') + `\\begin{tabular}{${spec}}\n\\toprule\n`;
  rows.forEach((r, i) => {
    const cells = []; for (let j = 0; j < n; j++) { const c = r.cells[j] || []; cells.push(kv && j === 0 ? `\\textbf{${tRuns(c)}}` : (r.head ? `\\textbf{${tRuns(c)}}` : tRuns(c))); }
    t += cells.join(' & ') + ' \\\\\n';
    if (r.head && (i === 0 || !rows[i + 1] || !rows[i + 1].head)) t += '\\midrule\n';
  });
  t += '\\bottomrule\n\\end{tabular}' + (wrap ? '}' : '') + '\n\\end{table}\n';
  return t;
}
export function buildLatex(P, form) {
  let t = `% Minuta de parecer gerada por Slope. Compile com pdfLaTeX (ou Overleaf).\n\\documentclass[12pt,a4paper]{article}\n\\usepackage[utf8]{inputenc}\n\\usepackage[T1]{fontenc}\n\\usepackage[${document.documentElement.lang === 'en' ? 'english' : 'brazil'}]{babel}\n\\usepackage[a4paper,margin=2.5cm]{geometry}\n\\usepackage{booktabs,array,graphicx,float,amsmath,amssymb,fancyhdr,parskip,hyperref}\n\\setlength{\\parindent}{0pt}\n\\pagestyle{fancy}\\fancyhf{}\\fancyfoot[C]{\\thepage}\\renewcommand{\\headrulewidth}{0pt}\n\\hypersetup{hidelinks}\n\\title{${texEsc(P.titulo)}}\n\\author{${texEsc([form.autor, form.orgao].filter(Boolean).join(' --- ') || '')}}\n\\date{\\today}\n\\begin{document}\n\\maketitle\n`;
  if (P.minuta) t += '\\begin{center}\\textit{\\small ' + en('Minuta --- sujeita à revisão técnica e jurídica antes de qualquer uso formal.') + '}\\end{center}\n';
  P.secs.forEach((s) => {
    t += `\n\\section{${texEsc(s.title)}}\n`;
    let inList = false;
    const closeList = () => { if (inList) { t += '\\end{itemize}\n'; inList = false; } };
    s.blocks.forEach((k) => {
      if (k.k === 'li') { if (!inList) { t += '\\begin{itemize}\n'; inList = true; } t += `\\item ${tRuns(k.runs)}\n`; return; }
      closeList();
      if (k.k === 'p') t += `${tRuns(k.runs)}\n\n`;
      else if (k.k === 'h') t += `\\subsection*{${tRuns(k.runs)}}\n`;
      else if (k.k === 'table') t += tTable(k.rows, false);
      else if (k.k === 'kv') t += tTable(k.rows.map((r) => ({ head: false, cells: r.map((x) => [{ t: x }]) })), true);
    });
    closeList();
  });
  t += '\n\\end{document}\n';
  return t;
}
