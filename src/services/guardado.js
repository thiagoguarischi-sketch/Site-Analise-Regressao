// Análises guardadas neste aparelho para ler sem internet. Só leitura: o original continua no Supabase.
// Risco de Crédito fica de fora (dados sensíveis). Tudo é apagado ao sair da conta.
const MAX = 30, FORA = ['risco_credito', 'base'];
export const canKeep = a => !FORA.includes(a?.tipo);
let open = null;
const db = () => open ||= new Promise((ok, no) => {
  const r = indexedDB.open('slope-leitura', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('itens', { keyPath: 'k' }); r.result.createObjectStore('listas', { keyPath: 'k' }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => { open = null; no(r.error); };
});
async function tx(store, mode, f) {
  const t = (await db()).transaction(store, mode), q = f(t.objectStore(store));
  return new Promise((ok, no) => { t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error); });
}
const quiet = async (f, d = null) => { try { return await f() ?? d; } catch (e) { console.warn('leitura sem internet:', e?.message || e); return d; } }; // armazenamento bloqueado ou cheio não atrapalha o site
const mine = uid => IDBKeyRange.bound(`${uid}/`, `${uid}/\uffff`);

export const keepList = (uid, list) => quiet(async () => {
  await tx('listas', 'readwrite', s => s.put({ k: uid, list: list.filter(canKeep) }));
  const ids = new Set(list.map(a => String(a.id))), all = await tx('itens', 'readonly', s => s.getAllKeys(mine(uid)));
  const gone = all.filter(k => !ids.has(k.slice(uid.length + 1)));
  if (gone.length) await tx('itens', 'readwrite', s => { gone.forEach(k => s.delete(k)); });
});
// Sem internet, a lista mostra só o que dá para abrir
export const readList = uid => quiet(async () => {
  const l = await tx('listas', 'readonly', s => s.get(uid)), k = new Set(await tx('itens', 'readonly', s => s.getAllKeys(mine(uid))));
  return l ? l.list.filter(a => k.has(`${uid}/${a.id}`)) : null;
});
export const keepItem = (uid, a, x) => quiet(async () => {
  if (!canKeep(a)) return;
  await tx('itens', 'readwrite', s => s.put({ k: `${uid}/${a.id}`, id: String(a.id), at: a.created_at, saved: Date.now(), a, x: x ? { kind: x.kind, res: x.res, models: x.models } : null }));
  const all = await tx('itens', 'readonly', s => s.getAll(mine(uid)));
  if (all.length > MAX) { const old = all.sort((p, q) => Date.parse(q.at) - Date.parse(p.at)).slice(MAX); await tx('itens', 'readwrite', s => { old.forEach(o => s.delete(o.k)); }); }
});
export const readItem = (uid, id) => quiet(() => tx('itens', 'readonly', s => s.get(`${uid}/${id}`)));
export const dropItem = (uid, id) => quiet(() => tx('itens', 'readwrite', s => s.delete(`${uid}/${id}`)));
export const keptDates = uid => quiet(async () => new Map((await tx('itens', 'readonly', s => s.getAll(mine(uid)))).map(i => [i.id, i.at])), new Map());
export const clearKept = () => quiet(async () => { await tx('itens', 'readwrite', s => s.clear()); await tx('listas', 'readwrite', s => s.clear()); });
