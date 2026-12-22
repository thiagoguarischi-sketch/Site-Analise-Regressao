// Chamado por sarima_cmp.py: ajusta os modelos pedidos em sarima_in.json
const fs = require('fs'), path = require('path');
const { sarimaCompute, autoSarima, kpss, seasonalStrength } = require(path.join(__dirname, '..', 'server', 'compute', 'sarima'));
const D = JSON.parse(fs.readFileSync(path.join(__dirname, 'sarima_in.json')));
const time = f => { const t = Date.now(), r = f(); r.ms = Date.now() - t; return r; };
fs.writeFileSync(path.join(__dirname, 'sarima_out.json'), JSON.stringify({
  fits: D.fits.map(([k, o]) => time(() => sarimaCompute(D.series[k], o, 12))),
  autos: D.autos.map(([k, o]) => time(() => autoSarima(D.series[k], o, 12))),
  kpss: Object.values(D.series).map(kpss), strength: Object.fromEntries(Object.entries(D.series).map(([k, v]) => [k, seasonalStrength(v, 12)])),
}));
