require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const express = require('express');
const path = require('path');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('./middleware/limite');

const { authUnlessLocal } = require('./middleware/auth');
const analysesRoutes = require('./routes/analyses');
const accountRoutes  = require('./routes/account');
const computeRoutes  = require('./routes/compute');
const yahooRoutes    = require('./routes/yahoo');
const bcbRoutes      = require('./routes/bcb');
const socialRoutes   = require('./routes/social');
const recursosRoutes = require('./routes/recursos');
const econometriaRoutes = require('./routes/econometria');
const creditoRoutes  = require('./routes/credito');
const { prepara }    = require('./compute/fila');

const app = express();
if (rateLimit.proxied) app.set('trust proxy', 1);
app.set('query parser', 'simple'); // só texto na URL: dispensa o pacote qs
const PORT = process.env.PORT || 3000;

// Middlewares
// Cabeçalhos de segurança (HSTS, noSniff, frameguard, etc.).
// CORP cross-origin para a API poder ser consumida pelo frontend.
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  // CSP ajustada para o site local: scripts inline e handlers onclick; nenhum script de fora.
  contentSecurityPolicy: {
    directives: {
      defaultSrc:  ["'self'"],
      scriptSrc:   ["'self'", "'unsafe-inline'"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc:    ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc:     ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc:      ["'self'", 'data:', 'blob:', 'https:'],
      // docs.google.com e googleusercontent.com: importação de planilhas públicas do Google
      connectSrc:  ["'self'", 'https://*.supabase.co', 'wss://*.supabase.co', 'https://docs.google.com', 'https://*.googleusercontent.com'],
      workerSrc:   ["'self'", 'blob:'],
      objectSrc:   ["'none'"],
      upgradeInsecureRequests: null,
    },
  },
}));

// Teste no celular (iniciar-slope-celular.bat): abre o servidor para a rede de casa.
// Só no uso local; publicado, a opção é ignorada.
const CELULAR = process.env.SLOPE_CELULAR === '1' && !rateLimit.proxied;
const VIRTUAL = /virtual|vethernet|vmware|vbox|docker|wsl|hyper-v|loopback|vpn|tailscale|zerotier|hamachi/i;
const enderecos = !CELULAR ? [] : Object.entries(require('os').networkInterfaces())
  .flatMap(([nome, l]) => l.filter(i => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.')).map(i => ({ nome, url: `http://${i.address}:${PORT}` })))
  .sort((a, b) => VIRTUAL.test(a.nome) - VIRTUAL.test(b.nome));

// CORS — allowlist explícita (NUNCA '*' numa API autenticada).
// Produção: defina ALLOWED_ORIGIN no .env (lista separada por vírgula).
// Sem ALLOWED_ORIGIN (desenvolvimento): aceita apenas localhost/127.0.0.1.
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGIN || '')
  .split(',').map(s => s.trim()).filter(Boolean);
const _isLocalhost = o => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
app.use(cors({
  origin(origin, cb) {
    // Sem header Origin (curl, same-origin, apps nativas) é permitido.
    if (!origin) return cb(null, true);
    if (ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
    if (enderecos.some(e => e.url === origin)) return cb(null, true); // esta máquina, vista pelo celular
    if (ALLOWED_ORIGINS.length === 0 && _isLocalhost(origin)) return cb(null, true);
    cb(new Error('Origem não permitida pelo CORS.'));
  },
}));

// Rate limit global — antes de ler o corpo: um pedido bloqueado não gasta memória nem processador
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 min
  // O chat consulta a cada 4 s (225 chamadas em 15 min) e uma polinomial faz 7 chamadas.
  max: 1500,
  message: { error: 'Muitas requisições. Tente novamente.' },
});
app.use('/api/', limiter);

// Econometria (painel/DiD): corpo maior (tabelas de dados) — registrado antes do parser global de 1 MB.
app.use('/api/econometria', authUnlessLocal, express.json({ limit: '15mb' }), econometriaRoutes);
// Risco de crédito (PD): mesma razão.
app.use('/api/credito', authUnlessLocal, express.json({ limit: '15mb' }), creditoRoutes);

app.use(express.json({ limit: '1mb' }));

// Frontend
// Na pasta Slope, o site fica em "Site RL", ao lado do servidor; em uma cópia do GitHub, na pasta de cima.
// Publicado, o site é servido pela Vercel: a pasta de cima não entra.
const vizinha = path.join(__dirname, '..', 'Site RL');
const frontendPath = rateLimit.proxied || require('fs').existsSync(vizinha) ? vizinha : path.join(__dirname, '..');

// Só o que é do site: o código do servidor, os testes e a pasta .git nunca são entregues
const DO_SITE = /^\/(?:(?:src|vendor|icons|cursos|dados)\/[^\\]+|[\w-]+\.(?:html|js|svg|png|webmanifest))$/;
const estaticos = express.static(frontendPath, { index: false });
app.use((req, res, next) => {
  let p; try { p = decodeURIComponent(req.path); } catch { return next(); }
  return DO_SITE.test(p) && !p.includes('..') && !p.includes('/.') ? estaticos(req, res, next) : next();
});

app.get('/', (_, res) => {
  res.sendFile(path.join(frontendPath, 'landing.html'));
});

// Rate limit dedicado e mais estrito para os proxies externos (Yahoo/BCB).
// As rotas exigem autenticação (requireAuth); o limite extra protege contra
// abuso da cota das APIs externas mesmo por usuários autenticados.
const proxyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  message: { error: 'Muitas requisições a serviços externos. Tente novamente em instantes.' },
});
app.use('/api/yahoo', proxyLimiter);
app.use('/api/bcb', proxyLimiter);

// Routes
app.use('/api', analysesRoutes);
app.use('/api', accountRoutes);
app.use('/api', computeRoutes);
app.use('/api', yahooRoutes);
app.use('/api', bcbRoutes);
app.use('/api', socialRoutes);
app.use('/api', recursosRoutes);

// Health check
app.get('/health', (_, res) => res.json({ ok: true }));

// 404
app.use((_, res) => res.status(404).json({ error: 'Rota não encontrada.' }));

// Error handler
app.use((err, req, res, next) => {
  console.error('[ERROR]', err.message);
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Dados grandes demais para enviar (limite de 1 MB; 15 MB em Econometria e Crédito).' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Requisição inválida.' });
  res.status(500).json({ error: 'Erro interno do servidor.' });
});

// Uma falha não prevista em uma rota não pode derrubar o servidor de todos
process.on('unhandledRejection', err => console.error('[unhandledRejection]', err));

// No uso local, só esta máquina acessa: outros aparelhos da mesma rede não entram
const HOST = process.env.HOST || (rateLimit.proxied || CELULAR ? '0.0.0.0' : '127.0.0.1');
const servidor = app.listen(PORT, HOST, () => {
  console.log(`Server running on port ${PORT}`);
  prepara();
  if (!CELULAR) return;
  const reais = enderecos.filter(e => !VIRTUAL.test(e.nome)), lista = reais.length ? reais : enderecos;
  console.log(lista.length ? '\n  No celular, abra:\n' : '\n  Nenhuma rede encontrada. Conecte o computador ao Wi-Fi e abra de novo.\n');
  lista.forEach(e => console.log(`     ${e.url}     (${e.nome})`));
  console.log('');
});
servidor.on('error', err => {
  console.error(err.code === 'EADDRINUSE' ? `\nA porta ${PORT} já está em uso. Feche a outra janela do Slope e tente de novo.\n` : err.message);
  process.exit(1);
});