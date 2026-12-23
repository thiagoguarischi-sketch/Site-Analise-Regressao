// Biblioteca do Excel (415 KB): só é baixada no primeiro uso, ou com a página parada.
import { L } from './utils.js';

let wait = null;
export function loadXLSX() {
  if (window.XLSX) return Promise.resolve();
  return wait ||= new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = 'vendor/xlsx-bundle.js'; s.onload = ok;
    s.onerror = () => { wait = null; s.remove(); no(new Error(L('Não foi possível carregar o Excel. Confira a conexão e tente de novo.', 'Could not load Excel support. Check your connection and try again.'))); };
    document.head.appendChild(s);
  });
}
