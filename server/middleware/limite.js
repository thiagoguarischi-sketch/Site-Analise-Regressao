'use strict';

const rateLimit = require('express-rate-limit');

// Em produção (Render) as conexões chegam por um intermediário: sem isto todos os usuários
// dividiriam a mesma cota. O Cloudflare do Render preenche cf-connecting-ip com o IP real.
const proxied = !!process.env.RENDER || process.env.NODE_ENV === 'production';
const clientKey = req => (proxied && req.headers['cf-connecting-ip']) || req.ip;

module.exports = opts => rateLimit({ keyGenerator: clientKey, ...opts });
module.exports.proxied = proxied;
