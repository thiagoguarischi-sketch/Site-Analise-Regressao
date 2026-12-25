// Recursos que dependem de tabelas criadas à parte no Supabase (seguranca/3-comentarios-e-relatos.sql).
// Sem elas, ou sem servidor, comentários e relatos ficam escondidos.
import { reach } from './supabaseService.js';
import { API_BASE } from '../config/constants.js';

const NONE = { comentarios: false, relatos: false };
let wait = null;
export const recursos = () => (wait ||= reach(`${API_BASE}/recursos`).then(r => (r.ok ? r.json() : NONE)).catch(() => NONE).then(r => { if (!r.comentarios && !r.relatos) wait = null; return r; }));
