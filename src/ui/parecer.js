// Relatório em Word (.docx real, OOXML) e LaTeX (.tex, ou .zip com as figuras quando há gráficos).
// Tudo local: nenhum dado sai do navegador.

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
      if (tg === 'IMG' && /^data:image\/png/.test(c.src)) { flush(); blocks.push({ k: 'img', src: c.src, part: Math.min(1, Math.max(0.4, (Number(c.dataset.w) || 700) / 620)) }); return; }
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
      const hasBlock = [...c.children].some((x) => BLOCK.has(x.tagName) || x.tagName === 'IMG' || x.querySelector('table,ul,ol,h1,h2,h3,h4,img'));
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

/* ───────────── seções do relatório → blocos ───────────── */
// doc: { titulo, minuta, secs: [{ title, kv | text | list | table | html }] }
const BODY = {
  kv: (x) => [{ k: 'kv', rows: x }],
  text: (x) => String(x).split(/\n{2,}|\r?\n/).map((t) => t.trim()).filter(Boolean).map((t) => ({ k: 'p', runs: [{ t }] })),
  list: (x) => x.map((t) => ({ k: 'li', runs: [{ t }] })),
  table: (x) => [{ k: 'table', rows: x.map((r, i) => ({ head: !i, cells: r.map((t) => [{ t }]) })) }],
  html: htmlToBlocks,
};
export const toBlocks = (doc) => ({ titulo: doc.titulo, minuta: doc.minuta, secs: doc.secs.map((x) => ({ title: x.title, blocks: Object.keys(BODY).filter((k) => x[k]).flatMap((k) => BODY[k](x[k])) })) });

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

// PNG em data URL → bytes e tamanho na página (até 16 cm de largura e 20 de altura)
function picture(src, part = 1) { // part: fração da largura da página
  const data = Uint8Array.from(atob(src.split(',')[1]), (ch) => ch.charCodeAt(0)), dv = new DataView(data.buffer);
  const w = dv.getUint32(16), h = dv.getUint32(20), cm = 360000, f = Math.min(16 * part * cm / w, 20 * cm / h);
  return { data, cx: Math.round(w * f), cy: Math.round(h * f) };
}
const wPic = (p, n) => `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${p.cx}" cy="${p.cy}"/><wp:docPr id="${n}" name="Fig ${n}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${n}" name="fig${n}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rImg${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${p.cx}" cy="${p.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;

function docxXML(P, pics) {
  let b = '';
  b += wP([{ t: P.titulo }], 'Title');
  if (P.minuta) b += wP([{ t: en('MINUTA — sujeita à revisão técnica e jurídica antes de qualquer uso formal.'), i: true }], 'Sub');
  P.secs.forEach((s, i) => {
    b += wP([{ t: `${i + 1}. ${s.title}` }], 'Heading1');
    s.blocks.forEach((k) => {
      if (k.k === 'p') b += wP(k.runs, 'Normal');
      else if (k.k === 'h') b += wP(k.runs, 'Heading2');
      else if (k.k === 'li') b += wP([{ t: '• ' }, ...k.runs], 'Normal', '<w:ind w:left="360" w:hanging="240"/>');
      else if (k.k === 'img') { const p = picture(k.src, k.part); pics.push(p); b += wPic(p, pics.length); }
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
const CT = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>`;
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
  const pics = [], body = docxXML(P, pics);
  const rels = DOCRELS.replace('</Relationships>', pics.map((_, i) => `<Relationship Id="rImg${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/fig${i + 1}.png"/>`).join('') + '</Relationships>');
  const lang = isEn() ? 'en-US' : 'pt-BR';
  const blob = zipStore([f('[Content_Types].xml', CT), f('_rels/.rels', RELS), f('word/document.xml', body), f('word/styles.xml', STYLES.replace('w:lang w:val="pt-BR"', `w:lang w:val="${lang}"`)), f('word/footer1.xml', FOOTER.replace('Página ', `${en('Página')} `)), f('word/_rels/document.xml.rels', rels),
    ...pics.map((p, i) => ({ name: `word/media/fig${i + 1}.png`, data: p.data }))]);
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
// Devolve { tex, zip }: zip só existe quando há gráficos (relatorio.tex + fig1.png…, pronto para o Overleaf)
export function buildLatex(P, form) {
  const pics = [];
  let t = `% ${en('Relatório gerado pelo Slope.')} ${en('Compile com pdfLaTeX ou no Overleaf.')}\n\\documentclass[12pt,a4paper]{article}\n\\usepackage[utf8]{inputenc}\n\\usepackage[T1]{fontenc}\n\\usepackage[${document.documentElement.lang === 'en' ? 'english' : 'brazil'}]{babel}\n\\usepackage[a4paper,margin=2.5cm]{geometry}\n\\usepackage{booktabs,array,graphicx,float,amsmath,amssymb,fancyhdr,parskip,hyperref}\n\\setlength{\\parindent}{0pt}\n\\pagestyle{fancy}\\fancyhf{}\\fancyfoot[C]{\\thepage}\\renewcommand{\\headrulewidth}{0pt}\n\\hypersetup{hidelinks}\n\\title{${texEsc(P.titulo)}}\n\\author{${texEsc([form.autor, form.orgao].filter(Boolean).join(' --- ') || '')}}\n\\date{\\today}\n\\begin{document}\n\\maketitle\n`;
  if (P.minuta) t += '\\begin{center}\\textit{\\small ' + en('Minuta --- sujeita à revisão técnica e jurídica antes de qualquer uso formal.') + '}\\end{center}\n';
  P.secs.forEach((s) => {
    t += `\n\\section{${texEsc(s.title)}}\n`;
    let inList = false;
    const closeList = () => { if (inList) { t += '\\end{itemize}\n'; inList = false; } };
    s.blocks.forEach((k) => {
      if (k.k === 'li') { if (!inList) { t += '\\begin{itemize}\n'; inList = true; } t += `\\item ${tRuns(k.runs)}\n`; return; }
      closeList();
      if (k.k === 'p') t += `${tRuns(k.runs)}\n\n`;
      else if (k.k === 'img') { pics.push(picture(k.src).data); t += `\\begin{center}\\includegraphics[width=${(k.part || 1).toFixed(2)}\\linewidth]{fig${pics.length}.png}\\end{center}\n\n`; }
      else if (k.k === 'h') t += `\\subsection*{${tRuns(k.runs)}}\n`;
      else if (k.k === 'table') t += tTable(k.rows, false);
      else if (k.k === 'kv') t += tTable(k.rows.map((r) => ({ head: false, cells: r.map((x) => [{ t: x }]) })), true);
    });
    closeList();
  });
  t += '\n\\end{document}\n';
  const enc = new TextEncoder();
  return { tex: t, zip: pics.length ? zipStore([{ name: 'relatorio.tex', data: enc.encode(t) }, ...pics.map((data, i) => ({ name: `fig${i + 1}.png`, data }))]) : null };
}
