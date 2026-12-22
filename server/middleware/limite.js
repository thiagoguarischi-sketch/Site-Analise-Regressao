'use strict';

const rateLimit = require('express-rate-limit');

// Em produção (Render) as conexões chegam por um intermediário: sem isto todos os usuários
// dividiriam a mesma cota. O Cloudflare do Render preenche cf-connecting-ip com o IP real.
const proxied = !!process.env.RENDER || process.env.NODE_ENV === 'production';
// IPv6: conta a rede (/64), porque uma só pessoa dispõe de trilhões de endereços dentro dela
const net = ip => { const s = String(ip || ''); if (!s.includes(':') || s.includes('.')) return s; const [a, b] = s.split('::'), x = a ? a.split(':') : [], y = b ? b.split(':') : []; return [...x, ...Array(s.includes('::') ? 8 - x.length - y.length : 0).fill('0'), ...y].slice(0, 4).map(h => parseInt(h, 16).toString(16)).join(':'); };
const clientKey = req => net((proxied && req.headers['cf-connecting-ip']) || req.ip);

module.exports = opts => rateLimit({ keyGenerator: clientKey, ...opts });
module.exports.proxied = proxied;
module.exports.clientKey = clientKey;
