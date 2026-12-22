// Parsing/validação de entrada de dados (CSV bruto e arquivos via FileReader).

import { parseDelimited, readText, toNum, numReader } from '../ui/econometria.js';

// Detecta o separador (; , ou tab), respeita aspas e ignora linhas em branco.
export function parseCSVText(text) {
  return parseDelimited(text).filter(r => r.some(c => String(c).trim() !== ''));
}

// Número no formato brasileiro (1.234,56) ou internacional (1,234.56); NaN se não for número.
const bare = v => String(v).replace(/^\s*(R\$|US\$|\$|€)\s*/, '').replace(/\s*%\s*$/, '');
export function parseNumber(v, read = toNum) {
  if (v == null || String(v).trim() === '') return NaN;
  return read(bare(v));
}
// Leitor para uma coluna: usa os demais valores para saber se o ponto é milhar (1.100 junto de 950,50).
export function columnNumber(values) {
  const read = numReader(values.map(v => (v == null ? '' : bare(v))));
  return v => parseNumber(v, read);
}

export function readFileAsArray(file) {
  return new Promise((resolve, reject) => {
    if (!file) { reject(new Error('Arquivo vazio.')); return; }
    const ext = file.name.split('.').pop().toLowerCase();
    const reader = new FileReader();
    if (ext === 'csv') {
      // readText aceita UTF-8 e Windows-1252 (CSV salvo pelo Excel em português)
      readText(file).then(t => resolve(parseCSVText(t))).catch(reject);
    } else {
      reader.onload = e => {
        try {
          const wb = XLSX.read(e.target.result, { type: 'array' });
          const ws = wb.Sheets[wb.SheetNames[0]];
          resolve(XLSX.utils.sheet_to_json(ws, { header: 1 }));
        } catch (err) { reject(err); }
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(file);
    }
  });
}
