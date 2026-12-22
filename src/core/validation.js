// Parsing/validação de entrada de dados (CSV bruto e arquivos via FileReader).

import { parseDelimited, toNum } from '../ui/econometria.js';

// Detecta o separador (; , ou tab), respeita aspas e ignora linhas em branco.
export function parseCSVText(text) {
  return parseDelimited(text).filter(r => r.some(c => String(c).trim() !== ''));
}

// Número no formato brasileiro (1.234,56) ou internacional (1,234.56); NaN se não for número.
export function parseNumber(v) {
  if (v == null || String(v).trim() === '') return NaN;
  return toNum(String(v).replace(/^\s*(R\$|US\$|\$|€)\s*/, '').replace(/\s*%\s*$/, ''));
}

export function readFileAsArray(file) {
  return new Promise((resolve, reject) => {
    if (!file) { reject(new Error('Arquivo vazio.')); return; }
    const ext = file.name.split('.').pop().toLowerCase();
    const reader = new FileReader();
    if (ext === 'csv') {
      reader.onload = e => {
        try { resolve(parseCSVText(e.target.result)); }
        catch (err) { reject(err); }
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsText(file);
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
