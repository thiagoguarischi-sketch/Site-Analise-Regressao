// Mantém no index.html a lista de arquivos do site: os da abertura são pedidos de uma vez (sem ela, o navegador
// descobre um arquivo por vez) e os demais ficam anotados para a leitura sem internet (sw.js).
// Roda sozinho no build. Depois de criar ou apagar um arquivo em src/: node modulos.js
const fs = require('fs'), path = require('path');
const pagina = path.join(__dirname, 'index.html'), inicio = [], depois = new Set(['vendor/xlsx-bundle.js']);
const caminho = (de, para) => path.posix.join(path.posix.dirname(de), para);
function visita(arq, cedo) {
  if (inicio.includes(arq)) return;
  if (cedo) { inicio.push(arq); depois.delete(arq); } else { if (depois.has(arq)) return; depois.add(arq); }
  const txt = fs.readFileSync(path.join(__dirname, arq), 'utf8');
  for (const m of txt.matchAll(/^(?:import|export)\b[^;'"]*?from\s*'(\.[^']+)'|^import\s*'(\.[^']+)'/gm)) visita(caminho(arq, m[1] || m[2]), cedo);
  if (cedo) tarde.push(...[...txt.matchAll(/import\('(\.[^']+)'\)/g)].map(m => caminho(arq, m[1])));
}
const tarde = [];
visita('src/app.js', true);
tarde.forEach(a => visita(a, false));
const nl = fs.readFileSync(pagina, 'utf8').includes('\r\n') ? '\r\n' : '\n';
const bloco = ['<!-- modulos -->', ...inicio.map(a => `<link rel="modulepreload" href="${a}">`), `<!-- depois: ${[...depois].join(' ')} -->`, '<!-- /modulos -->'].join(nl);
const antes = fs.readFileSync(pagina, 'utf8'), novo = antes.replace(/<!-- modulos -->[\s\S]*?<!-- \/modulos -->/, () => bloco);
if (novo !== antes) fs.writeFileSync(pagina, novo, 'utf8');
console.log(`[modulos] ${inicio.length} na abertura, ${depois.size} depois.`);
