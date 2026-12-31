// Eventos compartidos (viajes, cenas, pisos…): quién ha pagado qué, qué parte le toca a cada uno y
// cómo quedar en paz con el menor número de pagos. Van aparte de tus cuentas: no tocan el balance,
// los presupuestos ni el análisis.
//
// Evento: { id, name, icon, currency, members: [{ id, name }], me, archived, createdAt, expenses }
// Gasto:  { id, kind: 'expense', title, amount, payer, mode, parts: { miembro: valor }, date, createdAt }
//         mode 'equal' (valor 1), 'shares' (número de partes) o 'exact' (importe de cada uno)
// Pago:   { id, kind: 'payment', amount, payer (quien paga), to (quien cobra), title, date, createdAt }
// Los cálculos se hacen en céntimos enteros, para que todo cuadre siempre.
import { isNum, isStr, round2, validISO } from './util.js';

const CUR_RE = /^[A-Z]{3}$/;
export const EVENT_ICONS = '🎉 ✈️ 🏖️ 🏔️ 🏠 🍽️ 🍻 🎂 🚗 🏕️ ⛷️ 🎵 ⚽ 🎁 💍 👶 🛒 💼'.split(' ');
export const SPLIT_MODES = { equal: 'Iguales', shares: 'Por partes', exact: 'Importes' };

export const cents = (n) => Math.round((n + Number.EPSILON) * 100);
export const memberName = (p, id) => { const m = p.members.find((x) => x.id === id); return m ? m.name : '—'; };
const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

// Lo que le toca a cada uno de un gasto, en céntimos: { miembro: céntimos }. Los céntimos que sobran
// al dividir se reparten de uno en uno, empezando por alguien distinto en cada gasto. El orden no
// depende de cómo estén guardados los datos: todos los dispositivos calculan lo mismo.
export function shareOut(e) {
  const ids = Object.keys(e.parts || {}).filter((id) => e.parts[id] > 0).sort();
  const out = {};
  if (e.mode === 'exact') { ids.forEach((id) => { out[id] = cents(e.parts[id]); }); return out; }
  const total = cents(e.amount);
  const w = ids.map((id) => (e.mode === 'shares' ? cents(e.parts[id]) : 1));
  const sum = w.reduce((a, b) => a + b, 0);
  if (!sum) return out;
  const rows = ids.map((id, i) => ({ id, base: Math.floor((total * w[i]) / sum), rest: (total * w[i]) % sum, turn: (i + hash(e.id)) % ids.length }));
  let left = total - rows.reduce((s, r) => s + r.base, 0);
  rows.sort((a, b) => b.rest - a.rest || a.turn - b.turn);
  for (const r of rows) { out[r.id] = r.base + (left > 0 ? 1 : 0); left--; }
  return out;
}

// Cuentas de cada persona, en céntimos: lo que pagó, lo que le toca, los pagos entre personas y el
// saldo (`net` > 0: le deben dinero; < 0: debe).
export function balances(p) {
  const map = new Map(p.members.map((m) => [m.id, { id: m.id, paid: 0, share: 0, sent: 0, received: 0, net: 0 }]));
  const add = (id, k, v) => { const r = map.get(id); if (r) r[k] += v; };
  for (const e of p.expenses) {
    if (e.kind === 'payment') { add(e.payer, 'sent', cents(e.amount)); add(e.to, 'received', cents(e.amount)); continue; }
    add(e.payer, 'paid', cents(e.amount));
    for (const [id, v] of Object.entries(shareOut(e))) add(id, 'share', v);
  }
  const list = [...map.values()];
  list.forEach((r) => { r.net = r.paid - r.share + r.sent - r.received; });
  return list;
}
export const eventTotal = (p) => p.expenses.reduce((s, e) => s + (e.kind === 'payment' ? 0 : cents(e.amount)), 0);

// Pagos para quedar en paz: [{ from, to, amount (céntimos) }]. Primero se emparejan los saldos que se
// anulan exactamente; después, quien más debe paga a quien más le deben. Nunca hacen falta más
// pagos que personas menos una.
export function settleUp(p) {
  const rows = balances(p).filter((r) => r.net).map((r) => ({ id: r.id, net: r.net }));
  const out = [];
  const pay = (from, to, amount) => { out.push({ from: from.id, to: to.id, amount }); from.net += amount; to.net -= amount; };
  for (const d of rows) if (d.net < 0) { const c = rows.find((x) => x.net === -d.net); if (c) pay(d, c, -d.net); }
  const by = (a, b) => Math.abs(b.net) - Math.abs(a.net) || (a.id < b.id ? -1 : 1);
  for (;;) {
    const debt = rows.filter((r) => r.net < 0).sort(by)[0], cred = rows.filter((r) => r.net > 0).sort(by)[0];
    if (!debt || !cred) break;
    pay(debt, cred, Math.min(-debt.net, cred.net));
  }
  return out.sort((a, b) => b.amount - a.amount);
}

export const usesMember = (e, id) => e.payer === id || e.to === id || !!(e.parts && e.parts[id] > 0);

// Comprueba un gasto o pago ya rellenado. Devuelve el texto del problema o '' si está bien.
export function expenseProblem(e, ids) {
  const known = (id) => ids.has(id);
  if (!isNum(e.amount) || !(round2(e.amount) > 0)) return 'el importe debe ser mayor que cero';
  if (!validISO(e.date)) return 'la fecha no es válida';
  if (!known(e.payer)) return 'falta quién paga';
  if (e.kind === 'payment') return !known(e.to) || e.to === e.payer ? 'elige dos personas distintas' : '';
  if (!SPLIT_MODES[e.mode]) return 'el reparto no es válido';
  const parts = Object.entries(e.parts || {}).filter(([, v]) => v !== 0);
  if (!parts.length) return 'elige entre quién se reparte';
  if (parts.some(([id, v]) => !known(id) || !isNum(v) || v < 0 || (e.mode !== 'equal' && cents(v) < 1))) return 'el reparto no es válido';
  if (e.mode === 'exact' && parts.reduce((s, [, v]) => s + cents(v), 0) !== cents(e.amount)) return 'los importes de cada uno no suman el total';
  return '';
}

// Copia limpia de un evento leído de una copia o del servidor: { project } o { error }.
export function cleanProject(p) {
  if (!p || typeof p !== 'object' || !isStr(p.id, 64)) return { error: 'no tiene un formato válido' };
  if (!isStr(p.name, 80)) return { error: 'falta el nombre' };
  if (!CUR_RE.test(p.currency)) return { error: 'moneda no válida' };
  if (!Array.isArray(p.members) || !p.members.length || !Array.isArray(p.expenses)) return { error: 'faltan las personas o los gastos' };
  const ids = new Set();
  const members = [];
  for (const m of p.members) {
    if (!m || !isStr(m.id, 64) || ids.has(m.id) || !isStr(m.name, 60)) return { error: 'hay una persona sin nombre o repetida' };
    ids.add(m.id);
    members.push({ id: m.id, name: m.name.trim() });
  }
  const seen = new Set();
  const expenses = [];
  for (const [i, e] of p.expenses.entries()) {
    if (!e || typeof e !== 'object' || !isStr(e.id, 64) || seen.has(e.id)) return { error: `gasto ${i + 1}: identificador vacío o repetido` };
    seen.add(e.id);
    const problem = expenseProblem(e, ids);
    if (problem) return { error: `gasto ${i + 1}: ${problem}` };
    const c = { id: e.id, kind: e.kind === 'payment' ? 'payment' : 'expense', title: typeof e.title === 'string' ? e.title.trim().slice(0, 140) : '',
      amount: round2(e.amount), payer: e.payer, date: e.date, createdAt: isNum(e.createdAt) ? e.createdAt : 0 };
    if (c.kind === 'payment') c.to = e.to;
    else {
      c.mode = e.mode;
      c.parts = Object.fromEntries(Object.entries(e.parts).filter(([, v]) => v > 0).map(([id, v]) => [id, e.mode === 'equal' ? 1 : round2(v)]));
    }
    expenses.push(c);
  }
  return { project: { id: p.id, name: p.name.trim(), icon: isStr(p.icon, 16) ? p.icon : '🎉', currency: p.currency, members,
    me: ids.has(p.me) ? p.me : null, archived: p.archived === true, createdAt: isNum(p.createdAt) ? p.createdAt : 0, expenses } };
}

// Resumen en texto para enviarlo al grupo. `money(céntimos)` da formato al importe.
export function shareText(p, money) {
  const settle = settleUp(p);
  const lines = [`${p.icon} ${p.name}`, `Total: ${money(eventTotal(p))} entre ${p.members.length} personas`, '', 'Ha pagado cada uno:'];
  balances(p).forEach((r) => lines.push(`• ${memberName(p, r.id)}: ${money(r.paid)} (le tocan ${money(r.share)})`));
  const paid = p.expenses.filter((e) => e.kind === 'payment');
  if (paid.length) lines.push('', 'Pagos ya hechos:', ...paid.map((e) => `• ${memberName(p, e.payer)} → ${memberName(p, e.to)}: ${money(cents(e.amount))}`));
  lines.push('', settle.length ? 'Para quedar en paz:' : 'Todo está en paz ✓');
  settle.forEach((s) => lines.push(`• ${memberName(p, s.from)} → ${memberName(p, s.to)}: ${money(s.amount)}`));
  return lines.join('\n');
}
