// Fusión de datos entre dispositivos (lógica pura, sin red ni cifrado).
//
// Se usa una fusión "a tres bandas": para cada elemento se compara la versión de este dispositivo
// (local), la del servidor (remota) y la última que ambos compartieron (base, lo último sincronizado).
// Así se sabe quién cambió qué, y también se propagan los borrados, sin necesitar marcas de tiempo:
//   · si solo cambió un lado, gana ese cambio;
//   · si los dos cambiaron, se mezclan campo a campo (las etiquetas y las omisiones se unen);
//     si tocaron el mismo campo, gana este dispositivo (el último en sincronizar);
//   · borrado en un lado y modificado en el otro → se conserva el modificado (no perder datos).
// Sin base (primera vez o base perdida) solo se suman cosas: nunca se borra nada.
import { DEFAULT_SETTINGS } from './constants.js';
import { round2 } from './util.js';
import { occurrenceDate, occurrenceId } from './recurring.js';

// Ajustes que viajan entre dispositivos. El resto (tema, código de bloqueo, vista…) es de cada dispositivo.
export const SYNCED_SETTINGS = ['currency', 'weekStart', 'monthStart', 'carryOver', 'budgetEnabled', 'budget', 'csvProfiles'];
const LISTS = ['accounts', 'categories', 'transactions', 'recurring', 'rules', 'favorites', 'projects'];

// Parte compartida de un estado ya validado (validateImport().data).
export function toPayload(data) {
  const settings = {};
  for (const k of SYNCED_SETTINGS) settings[k] = data.settings[k];
  return {
    accounts: data.accounts, categories: data.categories, transactions: data.transactions,
    recurring: data.recurring, rules: data.rules || [], favorites: data.favorites || [], projects: data.projects || [], rates: data.rates, settings,
  };
}
// Estado completo a partir de una carga, para poder validarla con validateImport.
export function payloadState(p, version) {
  return {
    version, accounts: p.accounts, categories: p.categories, transactions: p.transactions,
    recurring: p.recurring || [], rules: p.rules || [], favorites: p.favorites || [], projects: p.projects || [],
    rates: p.rates || {}, settings: { ...DEFAULT_SETTINGS, ...(p.settings || {}) },
  };
}

// JSON que no depende del orden de las claves.
function stable(v) {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])]));
  return v;
}
export const canon = (v) => JSON.stringify(stable(v));
const eq = (a, b) => (a === undefined || b === undefined ? a === b : canon(a) === canon(b));
const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const byId = (list) => [...(list || [])].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));

// ¿Mismo contenido? (el orden de las listas no cuenta: cada dispositivo puede guardarlas en otro orden)
export function samePayload(a, b) {
  if (!a || !b) return a === b;
  const norm = (p) => ({ ...Object.fromEntries(LISTS.map((k) => [k, byId(p[k])])), rates: p.rates || {}, settings: p.settings || {} });
  return canon(norm(a)) === canon(norm(b));
}

// Conjunto a tres bandas: lo que quedó en ambos + lo añadido en cada lado (lo quitado en uno, se quita).
function mergeSet(b, l, r) {
  const base = new Set((b || []).map(canon));
  const lc = new Set(l.map(canon)), rc = new Set(r.map(canon));
  const out = [];
  const seen = new Set();
  for (const x of [...l, ...r]) {
    const k = canon(x);
    if (seen.has(k)) continue;
    const keep = base.has(k) ? lc.has(k) && rc.has(k) : true;
    if (keep) { seen.add(k); out.push(x); }
  }
  return out;
}

export function mergeValue(b, l, r, key) {
  if (eq(l, r)) return l;
  if (eq(l, b)) return r; // solo cambió (o se borró) en el servidor
  if (eq(r, b)) return l; // solo cambió (o se borró) aquí
  // Cambiaron los dos lados.
  if (l === undefined) return r; // borrado frente a modificado: se conserva el modificado
  if (r === undefined) return l;
  if (key === 'n' && typeof l === 'number' && typeof r === 'number') return Math.max(l, r); // repeticiones ya generadas
  if ((key === 'tags' || key === 'skips') && Array.isArray(l) && Array.isArray(r)) return mergeSet(b, l, r);
  if ((key === 'members' || key === 'expenses') && Array.isArray(l) && Array.isArray(r)) return mergeById(b, l, r, key === 'expenses' ? fixExpense : null);
  if (isRecord(l) && isRecord(r) && isRecord(b)) return mergeRecord(b, l, r);
  return l; // el mismo dato cambiado en los dos: gana este dispositivo
}
export function mergeRecord(b, l, r) {
  const out = {};
  for (const k of new Set([...Object.keys(l || {}), ...Object.keys(r || {})])) {
    const v = mergeValue(b ? b[k] : undefined, l ? l[k] : undefined, r ? r[k] : undefined, k);
    if (v !== undefined) out[k] = v;
  }
  return out;
}
// `fix(v, l, r)` puede retocar el resultado de los elementos que están en los dos lados.
export function mergeById(B, L, R, fix = null) {
  const map = (list) => new Map((list || []).map((x) => [x.id, x]));
  const bm = map(B), lm = map(L), rm = map(R);
  const ids = [...new Set([...(L || []).map((x) => x.id), ...(R || []).map((x) => x.id)])];
  return ids.map((id) => {
    const l = lm.get(id), r = rm.get(id);
    const v = mergeValue(bm.get(id), l, r);
    return fix && l && r ? fix(v, l, r) : v;
  }).filter((x) => x !== undefined);
}

// Campos de un movimiento que dependen unos de otros: al mezclarlos por separado podrían no cuadrar
// (un importe nuevo con la división antigua, una transferencia a la misma cuenta…).
const MONEY = ['type', 'amount', 'accountId', 'toAccountId', 'toAmount', 'categoryId', 'splits'];
const pick = (t, keys) => canon(Object.fromEntries(keys.map((k) => [k, t[k]])));
function coherent(v, l, r) {
  if (l.type !== r.type) return false;
  if (v.type === 'transfer') return v.accountId !== v.toAccountId && [l, r, v].every((t) => t.amount === t.toAmount);
  if (!Array.isArray(v.splits)) return true;
  return Math.abs(round2(v.splits.reduce((s, p) => s + p.amount, 0)) - v.amount) < 0.005 && v.splits.some((p) => p.categoryId === v.categoryId);
}
// Si la mezcla no cuadra, esos campos se toman en bloque de este dispositivo.
function fixMove(v, l, r) {
  if (v === l || v === r) return v;
  const m = pick(v, MONEY);
  if (m === pick(l, MONEY) || m === pick(r, MONEY) || coherent(v, l, r)) return v;
  const out = { ...v };
  for (const k of MONEY) if (l[k] === undefined) delete out[k]; else out[k] = l[k];
  return out;
}

// Eventos compartidos: el importe, quién paga y el reparto van juntos.
const SHARED = ['kind', 'amount', 'payer', 'to', 'mode', 'parts'];
function fixExpense(v, l, r) {
  if (v === l || v === r) return v;
  const m = pick(v, SHARED);
  if (m === pick(l, SHARED) || m === pick(r, SHARED)) return v;
  if (l.kind === r.kind && l.kind === 'expense' && l.mode === r.mode && l.mode !== 'exact' && Object.keys(v.parts).length) return v;
  const out = { ...v };
  for (const k of SHARED) if (l[k] === undefined) delete out[k]; else out[k] = l[k];
  return out;
}
// Si un lado quitó a una persona y el otro la usó en un gasto, se recupera.
function fixProject(v, l, r) {
  if (v === l || v === r) return v;
  const have = new Set(v.members.map((m) => m.id));
  const need = new Set(v.expenses.flatMap((e) => [e.payer, e.to, ...Object.keys(e.parts || {})]).filter((id) => id && !have.has(id)));
  if (!need.size) return v;
  const back = [...need].map((id) => [...l.members, ...r.members].find((m) => m.id === id)).filter(Boolean);
  return { ...v, members: [...v.members, ...back] };
}

// Los recibos de los recurrentes los crea cada dispositivo por su cuenta con el mismo identificador.
// Uno recién generado, sin tocar, no es un cambio del usuario: no puede pisar la edición del otro
// dispositivo ni resucitar lo que allí se borró.
const TEMPLATE = [...MONEY, 'note', 'tags'];
function untouched(t, rules) {
  const r = t && t.recurringId ? rules.get(t.recurringId) : null;
  return !!r && t.id === occurrenceId(r, t.date) && pick(t, TEMPLATE) === pick(r.template, TEMPLATE);
}
function mergeTransactions(base, local, remote) {
  const rulesOf = (p) => new Map(((p && p.recurring) || []).map((r) => [r.id, r]));
  const br = rulesOf(base), lr = rulesOf(local), rr = rulesOf(remote);
  const inBase = new Set(((base && base.transactions) || []).map((t) => t.id));
  const lm = new Map(local.transactions.map((t) => [t.id, t])), rm = new Map(remote.transactions.map((t) => [t.id, t]));
  // ¿El otro dispositivo ya pasó por esa fecha después de la última sincronización y no la tiene?
  const removedIn = (rules, t) => {
    const b = br.get(t.recurringId), o = rules.get(t.recurringId);
    return !!b && !!o && occurrenceDate(b, b.n) <= t.date && occurrenceDate(o, o.n) > t.date;
  };
  const L = local.transactions.filter((t) => {
    if (inBase.has(t.id) || !untouched(t, lr)) return true;
    return rm.has(t.id) ? false : !removedIn(rr, t);
  });
  const R = remote.transactions.filter((t) => inBase.has(t.id) || lm.has(t.id) || !untouched(t, rr) || !removedIn(lr, t));
  return mergeById(base ? base.transactions : null, L, R, fixMove);
}

// Fusiona las tres versiones. `base` puede ser null.
export function merge3(base, local, remote) {
  const out = {};
  for (const k of ['accounts', 'categories', 'rules']) out[k] = mergeById(base ? base[k] : null, local[k], remote[k]);
  out.transactions = mergeTransactions(base, local, remote);
  out.recurring = mergeById(base ? base.recurring : null, local.recurring, remote.recurring, (v, l, r) => {
    const template = fixMove(v.template, l.template, r.template);
    return template === v.template ? v : { ...v, template };
  });
  out.favorites = mergeById(base ? base.favorites : null, local.favorites, remote.favorites, (v, l, r) => {
    const template = fixMove(v.template, l.template, r.template);
    return template === v.template ? v : { ...v, template };
  });
  out.projects = mergeById(base ? base.projects : null, local.projects, remote.projects, fixProject);
  out.rates = mergeRecord(base ? base.rates : null, local.rates || {}, remote.rates || {});
  out.settings = mergeRecord(base ? base.settings : null, local.settings || {}, remote.settings || {});
  return repairRefs(out, [local, remote, base]);
}

// Si un lado borró una cuenta o categoría mientras el otro la usaba en un movimiento nuevo,
// se recupera para no dejar el movimiento sin cuenta o sin categoría.
export function repairRefs(p, sources) {
  const find = (list, id) => { for (const s of sources) { const x = s && (s[list] || []).find((e) => e.id === id); if (x) return x; } return null; };
  const ensure = (list, id) => {
    if (!id || p[list].some((e) => e.id === id)) return;
    const x = find(list, id);
    if (x) p[list].push({ ...x, archived: false });
  };
  const moves = [...p.transactions, ...p.recurring.map((r) => r.template)];
  for (const t of moves) {
    ensure('accounts', t.accountId);
    if (t.toAccountId) ensure('accounts', t.toAccountId);
    if (t.categoryId) ensure('categories', t.categoryId);
    (t.splits || []).forEach((s) => ensure('categories', s.categoryId));
  }
  // Las reglas y los favoritos de algo que ya no existe se quitan (no lo resucitan).
  const has = (list, id) => p[list].some((x) => x.id === id);
  p.rules = p.rules.filter((r) => has('categories', r.categoryId));
  p.favorites = (p.favorites || []).filter(({ template: t }) => has('accounts', t.accountId) && (t.type === 'transfer' ? has('accounts', t.toAccountId)
    : has('categories', t.categoryId) && (t.splits || []).every((s) => has('categories', s.categoryId))));
  return p;
}
