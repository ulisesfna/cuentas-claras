// Eventos compartidos (viajes, cenas, piso…): personas, gastos, quién debe a quién. Sección aparte: nada
// de lo que se apunta aquí cuenta en tus cuentas. La lógica está en js/core/projects.js.
import { COLORS, CURRENCIES } from '../core/constants.js';
import { esc, norm, parseMoney, plain, round2, todayISO, uid } from '../core/util.js';
import { curName, dayLabel, fmt, shortDate } from '../core/format.js';
import { balances, cents, EVENT_ICONS, eventTotal, expenseProblem, memberName, settleUp, shareOut, shareText, SPLIT_MODES, usesMember } from '../core/projects.js';
import { $, $$, closeSheet, confirmDialog, icon, openSheet, shake, toast } from './dom.js';
import { S, save, upsert } from './store.js';
import { refreshAll } from './screen.js';
import { sendText } from './native.js';

// Siempre se busca por su identificador: al sincronizar, las listas se sustituyen.
const live = (id) => S.projects.find((p) => p.id === id) || null;
const money = (p, c) => fmt(c / 100, p.currency);
const commit = (msg, action) => { save(); refreshAll(); if (msg) toast(msg, action); };
const byDate = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.createdAt - a.createdAt);
const titleOf = (p, e) => (e.kind === 'payment' ? `${memberName(p, e.payer)} pagó a ${memberName(p, e.to)}` : e.title || 'Gasto');

function avatar(p, id) {
  const i = Math.max(0, p.members.findIndex((m) => m.id === id));
  return `<span class="avatar" style="--c:${COLORS[(i * 5) % COLORS.length]}" aria-hidden="true">${esc([...memberName(p, id)][0].toUpperCase())}</span>`;
}
const nameHTML = (p, id) => `${esc(memberName(p, id))}${id === p.me ? ' <span class="pill">Tú</span>' : ''}`;

// Tu situación en el evento: «Te deben», «Debes» o «En paz».
function myStatus(p) {
  if (!p.expenses.length) return '<span class="s">Sin gastos</span>';
  const r = p.me && balances(p).find((x) => x.id === p.me);
  if (!r) return settleUp(p).length ? '<span class="s">Pagos pendientes</span>' : '<span class="s">En paz ✓</span>';
  if (!r.net) return '<span class="s">En paz ✓</span>';
  return r.net > 0 ? `<span class="ev-st"><small>Te deben</small><b class="income">${money(p, r.net)}</b></span>`
    : `<span class="ev-st"><small>Debes</small><b class="expense">${money(p, -r.net)}</b></span>`;
}

// ---------------------------------------------------------------------------
// Lista de eventos
// ---------------------------------------------------------------------------
export function openProjects() {
  const sh = openSheet({ title: 'Eventos compartidos', cls: 'sheet-tall' });
  const row = (p) => `<button class="list-row" data-p="${p.id}"><span class="acc-ico">${esc(p.icon)}</span>
    <span class="grow"><span class="t">${esc(p.name)}</span><span class="s">${p.members.length} personas · ${money(p, eventTotal(p))}</span></span>${myStatus(p)}</button>`;
  const draw = () => {
    const list = S.projects.slice().sort((a, b) => b.createdAt - a.createdAt);
    const active = list.filter((p) => !p.archived), old = list.filter((p) => p.archived);
    sh.body.innerHTML = `
      <p class="muted small">Para viajes, cenas o el piso: apunta quién paga cada cosa y la app calcula quién debe a quién. Va aparte de tus cuentas: no cambia tu balance ni tus presupuestos.</p>
      ${active.length ? `<div class="list">${active.map(row).join('')}</div>`
        : `<div class="empty"><div class="big">🎉</div><p><b>${old.length ? 'Ningún evento abierto' : 'Aún no hay eventos'}</b></p><p>Crea uno con las personas que comparten los gastos.</p></div>`}
      <button class="btn btn-primary btn-block" data-new>${icon('plus')} Nuevo evento</button>
      ${old.length ? `<h4 class="sub-h">Archivados</h4><div class="list">${old.map(row).join('')}</div>` : ''}`;
  };
  sh.refresh = draw;
  draw();
  sh.body.addEventListener('click', (e) => {
    if (e.target.closest('[data-new]')) { openProjectForm(null); return; }
    const b = e.target.closest('[data-p]');
    if (b) openProject(b.dataset.p);
  });
}

// ---------------------------------------------------------------------------
// Un evento: gastos, saldos y resumen
// ---------------------------------------------------------------------------
const TABS = { list: 'Gastos', balance: 'Saldos', summary: 'Resumen' };

function expensesHTML(p) {
  if (!p.expenses.length) return '<div class="empty"><div class="big">🧾</div><p><b>Todavía no hay gastos</b></p><p>Añade el primero: qué ha sido, quién lo ha pagado y entre quién se reparte.</p></div>';
  let html = '', day = null;
  for (const e of p.expenses.slice().sort(byDate)) {
    if (e.date !== day) { html += `${day ? '</div></section>' : ''}<section class="list-sec"><h3><span>${esc(dayLabel(e.date))}</span></h3><div class="day-items">`; day = e.date; }
    const n = e.kind === 'payment' ? 0 : Object.keys(e.parts).length;
    const mine = n && p.me ? shareOut(e)[p.me] : 0;
    const sub = e.kind === 'payment' ? e.title || 'Pago entre personas' : `Pagó ${memberName(p, e.payer)} · ${n === p.members.length ? 'entre todos' : n === 1 ? `para ${memberName(p, Object.keys(e.parts)[0])}` : `entre ${n}`}`;
    html += `<button class="tx-row" data-e="${e.id}">${e.kind === 'payment' ? '<span class="cat-ico" style="--c:#7b8794">⇄</span>' : avatar(p, e.payer)}
      <span class="tx-main"><span class="tx-title">${esc(titleOf(p, e))}</span><span class="tx-sub">${esc(sub)}</span></span>
      <span class="ev-amt"><span class="amt${e.kind === 'payment' ? ' neutral' : ''}">${money(p, cents(e.amount))}</span>${mine ? `<small>tu parte ${money(p, mine)}</small>` : ''}</span></button>`;
  }
  return `<div class="ev-list">${html}</div></section></div>`;
}

function balanceHTML(p) {
  const settle = settleUp(p);
  const rows = balances(p);
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.net)));
  return `<h4 class="sub-h first">Quién debe a quién</h4>
    ${settle.length ? `<div class="list">${settle.map((s, i) => `<div class="list-row pay-row${s.from === p.me || s.to === p.me ? ' mine' : ''}">${avatar(p, s.from)}
        <span class="grow"><span class="pay-names"><b>${esc(s.from === p.me ? 'Tú' : memberName(p, s.from))}</b> → <b>${esc(s.to === p.me ? 'ti' : memberName(p, s.to))}</b></span><span class="amt">${money(p, s.amount)}</span></span>
        <button class="btn sm" data-settle="${i}">${icon('check')} Pagado</button></div>`).join('')}</div>
      <p class="muted small">Son los pagos mínimos para quedar en paz. Al pulsar «Pagado» se registra el pago y los saldos se ajustan.</p>`
      : `<div class="status-card ok"><b>${icon('check')} ${p.expenses.length ? 'Todo está en paz: nadie debe nada' : 'Aún no hay gastos'}</b></div>`}
    <h4 class="sub-h">Saldo de cada uno</h4>
    <div class="list">${rows.map((r) => `<div class="list-row">${avatar(p, r.id)}<span class="grow"><span class="t">${nameHTML(p, r.id)}</span>
      <span class="net-bar"><i class="${r.net < 0 ? 'neg' : 'pos'}" style="width:${(Math.abs(r.net) / max) * 50}%"></i></span></span>
      <span class="ev-st"><small>${r.net > 0 ? 'le deben' : r.net < 0 ? 'debe' : 'en paz'}</small><b class="${r.net > 0 ? 'income' : r.net < 0 ? 'expense' : ''}">${money(p, Math.abs(r.net))}</b></span></div>`).join('')}</div>`;
}

function summaryHTML(p) {
  const total = eventTotal(p);
  const mine = p.me ? balances(p).find((r) => r.id === p.me) : null;
  const spend = p.expenses.filter((e) => e.kind !== 'payment').sort(byDate);
  return `<div class="total-card"><span>Total del evento</span><strong>${money(p, total)}</strong>
      <div class="mini-stats"><div class="mini-stat"><span>Por persona (media)</span><b>${money(p, Math.round(total / p.members.length))}</b></div>
      ${mine ? `<div class="mini-stat"><span>Has pagado</span><b>${money(p, mine.paid)}</b></div><div class="mini-stat"><span>Te corresponde</span><b>${money(p, mine.share)}</b></div>` : ''}</div></div>
    <h4 class="sub-h">Quién ha gastado en qué</h4>
    ${balances(p).map((r) => {
      const paid = spend.filter((e) => e.payer === r.id);
      const parts = spend.map((e) => [e, shareOut(e)[r.id] || 0]).filter(([, c]) => c);
      const lines = (list) => `<ul class="ev-lines">${list.map(([e, c]) => `<li><span>${esc(titleOf(p, e))} <small>${esc(shortDate(e.date))}</small></span><b>${money(p, c)}</b></li>`).join('')}</ul>`;
      return `<details class="help-sec ev-person"><summary>${avatar(p, r.id)}<span class="grow"><span>${nameHTML(p, r.id)}</span><small>Ha pagado ${money(p, r.paid)} · le tocan ${money(p, r.share)}</small></span>${icon('chevD')}</summary>
        <div class="help-body"><b>Lo que ha pagado</b>${paid.length ? lines(paid.map((e) => [e, cents(e.amount)])) : '<p class="muted">Nada todavía.</p>'}
        <b>Lo que le toca</b>${parts.length ? lines(parts) : '<p class="muted">No participa en ningún gasto.</p>'}</div></details>`;
    }).join('')}`;
}

export function openProject(id) {
  let tab = 'list';
  const first = live(id);
  if (!first) return;
  const sh = openSheet({ title: `${first.icon} ${first.name}`, cls: 'sheet-tall', actions: `
    <button class="icon-btn" data-share aria-label="Enviar resumen" title="Enviar resumen">${icon('share')}</button>
    <button class="icon-btn" data-edit aria-label="Personas y ajustes del evento" title="Personas y ajustes">${icon('users')}</button>` });
  const draw = () => {
    const p = live(id);
    if (!p) { sh.body.innerHTML = '<div class="empty"><p><b>Este evento ya no existe</b></p></div>'; return; }
    $('.sheet-head h2', sh.el).textContent = `${p.icon} ${p.name}`;
    const open = new Set($$('.ev-person', sh.body).map((d, i) => (d.open ? i : -1)));
    sh.body.innerHTML = `
      <div class="seg full" role="tablist">${Object.entries(TABS).map(([k, l]) => `<button data-tab="${k}" role="tab" class="${k === tab ? 'active' : ''}" aria-selected="${k === tab}">${l}</button>`).join('')}</div>
      <div class="ev-body">${tab === 'list' ? expensesHTML(p) : tab === 'balance' ? balanceHTML(p) : summaryHTML(p)}</div>
      <div class="sticky-actions btn-row"><button class="btn btn-primary grow" data-add>${icon('plus')} Añadir gasto</button><button class="btn" data-pay>${icon('transfer')} Pago</button></div>`;
    $$('.ev-person', sh.body).forEach((d, i) => { d.open = open.has(i); });
  };
  sh.refresh = draw;
  draw();
  sh.el.addEventListener('click', async (e) => {
    const p = live(id);
    if (!p) return;
    const t = e.target.closest('[data-tab]');
    if (t) { tab = t.dataset.tab; draw(); sh.body.scrollTop = 0; return; }
    if (e.target.closest('[data-edit]')) { openProjectForm(p); return; }
    if (e.target.closest('[data-share]')) {
      const how = await sendText(p.name, shareText(p, (c) => money(p, c))).catch(() => 'error');
      if (how === 'copied') toast('Resumen copiado: pégalo en el grupo');
      else if (how === 'error') toast('No se pudo enviar el resumen');
      return;
    }
    if (e.target.closest('[data-add]')) { openExpenseForm(id, null); return; }
    if (e.target.closest('[data-pay]')) {
      if (p.members.length < 2) { toast('Hacen falta al menos dos personas'); return; }
      openPaymentForm(id, null, {});
      return;
    }
    const st = e.target.closest('[data-settle]');
    if (st) {
      const s = settleUp(p)[+st.dataset.settle];
      if (s) openPaymentForm(id, null, { payer: s.from, to: s.to, amount: s.amount / 100 });
      return;
    }
    const row = e.target.closest('[data-e]');
    const ex = row && p.expenses.find((x) => x.id === row.dataset.e);
    if (ex) (ex.kind === 'payment' ? openPaymentForm : openExpenseForm)(id, ex, {});
  });
}

// Guarda o borra un gasto o pago en el evento tal como está ahora mismo.
function putExpense(pid, e, msg) {
  const p = live(pid);
  if (!p) { toast('Este evento ya no existe'); return false; }
  const problem = expenseProblem(e, new Set(p.members.map((m) => m.id)));
  if (problem) { toast(problem.charAt(0).toUpperCase() + problem.slice(1)); return false; }
  const i = p.expenses.findIndex((x) => x.id === e.id);
  if (i >= 0) p.expenses[i] = e; else p.expenses.push(e);
  closeSheet();
  commit(msg);
  return true;
}
async function removeExpense(pid, e) {
  if (!(await confirmDialog(e.kind === 'payment' ? '¿Eliminar este pago?' : `¿Eliminar «${e.title || 'Gasto'}»?`, { ok: 'Eliminar', danger: true }))) return;
  const p = live(pid);
  if (p) p.expenses = p.expenses.filter((x) => x.id !== e.id);
  closeSheet();
  commit('Eliminado', { label: 'Deshacer', run: () => { const q = live(pid); if (q && !q.expenses.some((x) => x.id === e.id)) { q.expenses.push(e); commit(); } } });
}
const memberOptions = (p, sel) => p.members.map((m) => `<option value="${m.id}" ${m.id === sel ? 'selected' : ''}>${esc(m.name)}${m.id === p.me ? ' (tú)' : ''}</option>`).join('');

// ---------------------------------------------------------------------------
// Gasto: qué, cuánto, quién paga y entre quién
// ---------------------------------------------------------------------------
function openExpenseForm(pid, ex) {
  const p = live(pid);
  const isNew = !ex;
  const e = ex ? { ...ex, parts: { ...ex.parts } } : { id: uid(), kind: 'expense', title: '', amount: 0, payer: p.me || p.members[0].id, mode: 'equal',
    parts: Object.fromEntries(p.members.map((m) => [m.id, 1])), date: todayISO(), createdAt: Date.now() };
  const vals = { equal: null, shares: null, exact: null };
  vals[e.mode] = e.parts;
  const sh = openSheet({ title: isNew ? 'Nuevo gasto' : 'Editar gasto', cls: 'sheet-tall',
    actions: isNew ? '' : `<button class="icon-btn" data-del aria-label="Eliminar gasto" title="Eliminar">${icon('trash')}</button>` });
  sh.body.innerHTML = `
    <label class="field"><span>¿Qué ha sido?</span><input data-title maxlength="140" value="${esc(e.title)}" placeholder="p. ej. Cena del viernes" autocomplete="off"></label>
    <div class="row2">
      <label class="field"><span>Importe (${esc(p.currency)})</span><input data-amt inputmode="decimal" value="${e.amount ? plain(e.amount) : ''}" placeholder="0,00" autocomplete="off"></label>
      <label class="field"><span>Fecha</span><input type="date" data-date value="${e.date}"></label>
    </div>
    <label class="field"><span>¿Quién ha pagado?</span><select data-payer>${memberOptions(p, e.payer)}</select></label>
    <div class="field"><span>¿Entre quién se reparte?</span>
      <div class="seg full" data-modes>${Object.entries(SPLIT_MODES).map(([k, l]) => `<button type="button" data-v="${k}">${l}</button>`).join('')}</div></div>
    <div class="list" data-people></div>
    <div class="split-left" data-left hidden></div>
    <div class="form-actions"><span class="grow"></span><button class="btn btn-primary" data-save>Guardar</button></div>`;
  const q = (s) => $(s, sh.body);
  const paint = () => {
    e.parts = vals[e.mode];
    const out = e.amount > 0 || e.mode === 'exact' ? shareOut(e) : {};
    $$('[data-out]', sh.body).forEach((el) => { el.textContent = out[el.dataset.out] ? money(p, out[el.dataset.out]) : '—'; });
    const box = q('[data-left]');
    box.hidden = e.mode !== 'exact';
    if (e.mode !== 'exact') return;
    const left = cents(e.amount) - Object.values(out).reduce((a, b) => a + b, 0);
    box.className = `split-left ${!left ? 'ok' : left < 0 ? 'over' : ''}`;
    box.innerHTML = !left ? '✓ Todo repartido' : left > 0 ? `Falta por repartir: <b>${money(p, left)}</b>` : `Os pasáis en <b>${money(p, -left)}</b>`;
  };
  const draw = () => {
    const v = vals[e.mode];
    $$('[data-modes] button', sh.body).forEach((b) => b.classList.toggle('active', b.dataset.v === e.mode));
    q('[data-people]').innerHTML = p.members.map((m) => {
      const n = v[m.id] || 0;
      const who = `${avatar(p, m.id)}<span class="grow"><span class="t">${nameHTML(p, m.id)}</span></span>`;
      if (e.mode === 'equal') return `<label class="list-row">${who}<span class="amt" data-out="${m.id}"></span><input type="checkbox" class="chk" data-m="${m.id}" ${n ? 'checked' : ''} aria-label="Incluir a ${esc(m.name)}"></label>`;
      if (e.mode === 'shares') return `<div class="list-row">${who}<span class="amt" data-out="${m.id}"></span><span class="stepper"><button type="button" data-step="-1" data-m="${m.id}" aria-label="Menos partes para ${esc(m.name)}">−</button><b>${plain(n)}</b><button type="button" data-step="1" data-m="${m.id}" aria-label="Más partes para ${esc(m.name)}">+</button></span></div>`;
      return `<label class="list-row">${who}<span class="bud-input"><input inputmode="decimal" data-exact="${m.id}" value="${n ? plain(n) : ''}" placeholder="0,00" aria-label="Importe de ${esc(m.name)}"></span></label>`;
    }).join('');
    paint();
  };
  // Al cambiar de forma de reparto se parte de lo que ya había.
  const setMode = (mode) => {
    if (!vals[mode]) {
      const now = Object.keys(vals[e.mode]).filter((k) => vals[e.mode][k] > 0);
      const out = shareOut({ ...e, parts: vals[e.mode] });
      vals[mode] = Object.fromEntries(now.map((k) => [k, mode === 'exact' ? (out[k] || 0) / 100 : 1]));
    }
    e.mode = mode;
    draw();
  };
  draw();
  sh.body.addEventListener('input', (ev) => {
    const el = ev.target;
    if (el.matches('[data-title]')) e.title = el.value;
    else if (el.matches('[data-amt]')) { e.amount = Math.max(0, parseMoney(el.value)); paint(); }
    else if (el.dataset.exact) { vals.exact[el.dataset.exact] = Math.max(0, parseMoney(el.value)); paint(); }
  });
  sh.body.addEventListener('change', (ev) => {
    const el = ev.target;
    if (el.matches('[data-payer]')) e.payer = el.value;
    else if (el.matches('[data-date]')) { if (el.value) e.date = el.value; else el.value = e.date; }
    else if (el.matches('.chk')) { vals.equal[el.dataset.m] = el.checked ? 1 : 0; paint(); }
  });
  const doSave = () => {
    if (!(e.amount > 0)) { shake(q('[data-amt]')); toast('Escribe el importe'); return; }
    const parts = Object.fromEntries(Object.entries(vals[e.mode]).filter(([, v]) => v > 0));
    putExpense(pid, { ...e, title: e.title.trim(), amount: round2(e.amount), parts }, isNew ? 'Gasto añadido al evento' : 'Gasto guardado');
  };
  sh.el.addEventListener('click', (ev) => {
    const md = ev.target.closest('[data-modes] button');
    if (md) { if (md.dataset.v !== e.mode) setMode(md.dataset.v); return; }
    const st = ev.target.closest('[data-step]');
    if (st) { const k = st.dataset.m; vals.shares[k] = Math.min(99, Math.max(0, (vals.shares[k] || 0) + Number(st.dataset.step))); draw(); return; }
    if (ev.target.closest('[data-del]')) { removeExpense(pid, ex); return; }
    if (ev.target.closest('[data-save]')) doSave();
  });
  sh.onKey = (ev) => { if (ev.key !== 'Enter' || !ev.target.matches('input:not([type=checkbox])')) return false; doSave(); return true; };
}

// ---------------------------------------------------------------------------
// Pago entre dos personas
// ---------------------------------------------------------------------------
function openPaymentForm(pid, ex, preset) {
  const p = live(pid);
  const isNew = !ex;
  const payer = preset.payer || p.me || p.members[0].id;
  const e = ex ? { ...ex } : { id: uid(), kind: 'payment', title: '', amount: 0, payer, to: (p.members.find((m) => m.id !== payer) || {}).id, date: todayISO(), createdAt: Date.now(), ...preset };
  const sh = openSheet({ title: isNew ? 'Registrar un pago' : 'Editar pago',
    actions: isNew ? '' : `<button class="icon-btn" data-del aria-label="Eliminar pago" title="Eliminar">${icon('trash')}</button>` });
  sh.body.innerHTML = `
    <p class="muted small">Cuando alguien devuelve dinero a otra persona. No es un gasto del evento: solo ajusta los saldos.</p>
    <div class="row2"><label class="field"><span>Paga</span><select data-payer>${memberOptions(p, e.payer)}</select></label>
      <label class="field"><span>Recibe</span><select data-to>${memberOptions(p, e.to)}</select></label></div>
    <div class="row2"><label class="field"><span>Importe (${esc(p.currency)})</span><input data-amt inputmode="decimal" value="${e.amount ? plain(e.amount) : ''}" placeholder="0,00" autocomplete="off"></label>
      <label class="field"><span>Fecha</span><input type="date" data-date value="${e.date}"></label></div>
    <div class="form-actions"><span class="grow"></span><button class="btn btn-primary" data-save>${isNew ? 'Registrar pago' : 'Guardar'}</button></div>`;
  const q = (s) => $(s, sh.body);
  const doSave = () => {
    const amount = Math.max(0, parseMoney(q('[data-amt]').value));
    if (!amount) { shake(q('[data-amt]')); toast('Escribe el importe'); return; }
    putExpense(pid, { ...e, amount, payer: q('[data-payer]').value, to: q('[data-to]').value, date: q('[data-date]').value || e.date }, isNew ? 'Pago registrado' : 'Pago guardado');
  };
  sh.el.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-del]')) removeExpense(pid, ex);
    else if (ev.target.closest('[data-save]')) doSave();
  });
  sh.onKey = (ev) => { if (ev.key !== 'Enter' || !ev.target.matches('input')) return false; doSave(); return true; };
}

// ---------------------------------------------------------------------------
// Crear o editar un evento y sus personas
// ---------------------------------------------------------------------------
export function openProjectForm(proj) {
  const isNew = !proj;
  const d = proj ? { ...proj, members: proj.members.map((m) => ({ ...m })) }
    : { id: uid(), name: '', icon: EVENT_ICONS[0], currency: S.settings.currency, members: [{ id: uid(), name: 'Yo' }, { id: uid(), name: '' }, { id: uid(), name: '' }], me: null };
  if (isNew) d.me = d.members[0].id;
  const removed = new Set();
  const curs = CURRENCIES.includes(d.currency) ? CURRENCIES : [d.currency, ...CURRENCIES];
  const sh = openSheet({ title: isNew ? 'Nuevo evento' : 'Personas y ajustes', cls: 'sheet-tall' });
  sh.body.innerHTML = `
    <label class="field"><span>Nombre</span><input data-name maxlength="80" value="${esc(d.name)}" placeholder="p. ej. Viaje a Roma" autocomplete="off"></label>
    <div class="field"><span>Personas</span><div class="members" data-members></div>
      <small class="muted">Marca <b>Soy yo</b> en tu nombre para ver lo que debes o te deben.</small></div>
    <button class="btn sm" data-addm>${icon('plus')} Añadir persona</button>
    <div class="field mt"><span>Icono</span><div class="emoji-grid">${EVENT_ICONS.map((x) => `<button type="button" data-emoji="${x}" class="${x === d.icon ? 'sel' : ''}">${x}</button>`).join('')}</div></div>
    <label class="field"><span>Moneda</span><select data-cur>${curs.map((c) => `<option value="${c}" ${c === d.currency ? 'selected' : ''}>${c} · ${esc(curName(c))}</option>`).join('')}</select>
      ${isNew || !proj.expenses.length ? '' : '<small class="muted">Cambiarla no convierte los importes ya apuntados.</small>'}</label>
    <div class="form-actions">${isNew ? '' : `<button class="btn" data-archive>${proj.archived ? 'Reabrir' : 'Archivar'}</button><button class="btn btn-danger-ghost" data-del>${icon('trash')} Eliminar</button>`}
      <span class="grow"></span><button class="btn btn-primary" data-save>${isNew ? 'Crear evento' : 'Guardar'}</button></div>`;
  const q = (s) => $(s, sh.body);
  const draw = () => {
    q('[data-members]').innerHTML = d.members.map((m, i) => `<div class="member-row"><input data-m="${m.id}" maxlength="60" value="${esc(m.name)}" placeholder="Persona ${i + 1}" aria-label="Nombre de la persona ${i + 1}" autocomplete="off">
      <button type="button" class="btn sm me-btn${m.id === d.me ? ' on' : ''}" data-me="${m.id}" aria-pressed="${m.id === d.me}">Soy yo</button>
      <button type="button" class="icon-btn sm" data-rm="${m.id}" aria-label="Quitar a ${esc(m.name || `la persona ${i + 1}`)}">${icon('close')}</button></div>`).join('');
  };
  draw();
  const addMember = () => { d.members.push({ id: uid(), name: '' }); draw(); $$('[data-m]', sh.body).pop().focus(); };
  const doSave = () => {
    d.name = q('[data-name]').value.trim();
    if (!d.name) { shake(q('[data-name]')); toast('Escribe un nombre para el evento'); return; }
    const p = isNew ? null : live(d.id);
    if (!isNew && !p) { toast('Este evento ya no existe'); return; }
    const members = d.members.map((m) => ({ id: m.id, name: m.name.trim() }));
    // Una casilla vacía se ignora, salvo que sea de alguien que ya estaba.
    const blank = members.find((m) => !m.name && p && p.members.some((x) => x.id === m.id));
    if (blank) { toast('Hay una persona sin nombre'); return; }
    const named = members.filter((m) => m.name);
    // Personas añadidas desde otro dispositivo con este formulario abierto: se conservan.
    if (p) p.members.forEach((m) => { if (!named.some((x) => x.id === m.id) && !removed.has(m.id)) named.push(m); });
    if (named.length < 2) { toast('Añade al menos dos personas'); return; }
    const names = named.map((m) => norm(m.name));
    if (new Set(names).size !== names.length) { toast('Hay dos personas con el mismo nombre: añade un apellido o una inicial'); return; }
    if (p && [...removed].some((id) => p.expenses.some((e) => usesMember(e, id)))) { toast('Una de las personas que quitas ya tiene gastos'); return; }
    const me = named.some((m) => m.id === d.me) ? d.me : null;
    upsert('projects', { id: d.id, name: d.name, icon: d.icon, currency: q('[data-cur]').value, members: named, me, ...(isNew ? { archived: false, createdAt: Date.now(), expenses: [] } : {}) });
    closeSheet(isNew ? () => openProject(d.id) : null);
    commit(isNew ? 'Evento creado' : 'Evento guardado');
  };
  sh.body.addEventListener('input', (e) => { const m = d.members.find((x) => x.id === e.target.dataset.m); if (m) m.name = e.target.value; });
  sh.body.addEventListener('click', async (e) => {
    if (e.target.closest('[data-addm]')) { addMember(); return; }
    const em = e.target.closest('[data-emoji]');
    if (em) { d.icon = em.dataset.emoji; $$('[data-emoji]', sh.body).forEach((b) => b.classList.toggle('sel', b === em)); return; }
    const me = e.target.closest('[data-me]');
    if (me) { d.me = d.me === me.dataset.me ? null : me.dataset.me; draw(); return; }
    const rm = e.target.closest('[data-rm]');
    if (rm) {
      const p = live(d.id), id = rm.dataset.rm;
      if (p && p.expenses.some((x) => usesMember(x, id))) { toast(`${memberName(p, id)} ya tiene gastos o pagos: bórralos o repártelos antes de quitar a esa persona`, null, 5000); return; }
      removed.add(id);
      d.members = d.members.filter((m) => m.id !== id);
      draw();
      return;
    }
    if (e.target.closest('[data-archive]')) {
      const p = live(d.id);
      if (p) p.archived = !p.archived;
      closeSheet();
      commit(p && p.archived ? 'Evento archivado' : 'Evento reabierto');
      return;
    }
    if (e.target.closest('[data-del]')) {
      const n = proj.expenses.length;
      if (!(await confirmDialog(`Se eliminará «${proj.name}»${n ? ` con sus ${n} gasto(s) y pago(s)` : ''}. No se puede deshacer; si solo quieres quitarlo de en medio, archívalo.`, { ok: 'Eliminar', danger: true }))) return;
      S.projects = S.projects.filter((x) => x.id !== d.id);
      closeSheet(() => closeSheet()); // el formulario y el evento que hay debajo
      commit('Evento eliminado');
      return;
    }
    if (e.target.closest('[data-save]')) doSave();
  });
  sh.onKey = (e) => {
    if (e.key !== 'Enter' || !e.target.matches('input')) return false;
    if (e.target.dataset.m) { const all = $$('[data-m]', sh.body), i = all.indexOf(e.target); if (all[i + 1]) all[i + 1].focus(); else addMember(); } else doSave();
    return true;
  };
  if (isNew) setTimeout(() => q('[data-name]').focus(), 250);
}
