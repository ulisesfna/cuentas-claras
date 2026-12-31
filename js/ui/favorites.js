// Favoritos: gastos o ingresos de siempre («Café», «Metro») que se apuntan con un toque.
import { esc, parseMoney, plain, round2, todayISO, uid } from '../core/util.js';
import { fmt } from '../core/format.js';
import { accCur, accName, convert, getAccount, getCategory, sortedCats, txParts } from '../core/ledger.js';
import { budgetAlert } from '../core/budget.js';
import { cloneTemplate } from '../core/recurring.js';
import { $, $$, catIcon, closeSheet, confirmDialog, icon, openSheet, shake, toast, TRANSFER_ICO } from './dom.js';
import { S, save, upsert } from './store.js';
import { refreshAll } from './screen.js';
import { openTxSheet } from './tx-editor.js';
import { mountTagInput } from './tags.js';

// Un doble toque sin querer no apunta el gasto dos veces.
let last = { id: null, at: 0 };

/** Apunta el favorito con fecha de hoy. Con `edit` (o si no tiene importe fijo) abre el editor relleno. */
export function useFavorite(id, { edit = false } = {}) {
  const f = S.favorites.find((x) => x.id === id);
  if (!f) return;
  const t = cloneTemplate(f.template);
  if (edit || !(t.amount > 0)) { openTxSheet({ template: t }); return; }
  if (last.id === id && Date.now() - last.at < 700) return;
  last = { id, at: Date.now() };
  if (t.type === 'transfer') t.toAmount = round2(convert(S, t.amount, accCur(S, t.accountId), accCur(S, t.toAccountId)));
  const tx = { ...t, id: uid(), date: todayISO(), createdAt: Date.now() };
  S.transactions.push(tx);
  save();
  refreshAll();
  const alert = budgetAlert(S, tx);
  toast(`${f.name}: ${fmt(tx.amount, accCur(S, tx.accountId))} apuntado${alert ? `. ⚠️ ${alert}` : ''}`, {
    label: 'Deshacer',
    run: () => { S.transactions = S.transactions.filter((x) => x.id !== tx.id); save(); refreshAll(); },
  }, alert ? 8000 : 0);
}

const favIcon = (t) => (t.type === 'transfer' ? TRANSFER_ICO : catIcon(getCategory(S, txParts(t)[0].categoryId)));

export function openFavorites() {
  const sh = openSheet({ title: 'Favoritos' });
  const draw = () => {
    const list = S.favorites;
    sh.body.innerHTML = `
      <p class="muted small">Lo que apuntas a menudo, con un toque: aparecen en la pantalla principal, debajo de los botones Gasto e Ingreso. Si dejas el importe vacío (el súper, la gasolina), al tocarlo solo te pide el importe.</p>
      ${list.length ? `<div class="list">${list.map((f, i) => {
        const t = f.template;
        const where = t.type === 'transfer' ? `${accName(S, t.accountId)} → ${accName(S, t.toAccountId)}` : `${txParts(t).map((p) => getCategory(S, p.categoryId).name).join(' + ')} · ${accName(S, t.accountId)}`;
        return `<div class="list-row"><button class="grow-btn" data-edit="${f.id}">${favIcon(t)}<span class="grow"><span class="t">${esc(f.name)}</span><span class="s">${t.amount > 0 ? fmt(t.amount, accCur(S, t.accountId)) : 'Pregunta el importe'} · ${esc(where)}</span></span></button>
          <button class="icon-btn sm" data-mv="-1" data-id="${f.id}" ${i ? '' : 'disabled'} aria-label="Subir">${icon('up')}</button>
          <button class="icon-btn sm" data-mv="1" data-id="${f.id}" ${i < list.length - 1 ? '' : 'disabled'} aria-label="Bajar">${icon('down')}</button></div>`;
      }).join('')}</div>` : '<div class="empty"><div class="big">⭐</div><p><b>Aún no tienes favoritos</b></p><p>Crea uno aquí o pulsa la estrella al apuntar o editar un movimiento.</p></div>'}
      <button class="btn btn-primary btn-block" data-new>${icon('plus')} Nuevo favorito</button>`;
  };
  sh.refresh = draw;
  draw();
  sh.body.addEventListener('click', (e) => {
    if (e.target.closest('[data-new]')) { openFavoriteForm(null); return; }
    const ed = e.target.closest('[data-edit]');
    if (ed) { openFavoriteForm(S.favorites.find((f) => f.id === ed.dataset.edit)); return; }
    const mv = e.target.closest('[data-mv]');
    if (!mv || mv.disabled) return;
    const i = S.favorites.findIndex((f) => f.id === mv.dataset.id), j = i + Number(mv.dataset.mv);
    if (i < 0 || !S.favorites[j]) return;
    [S.favorites[i], S.favorites[j]] = [S.favorites[j], S.favorites[i]];
    save();
    refreshAll();
  });
}

/** Crear (a partir de `tpl`, si viene del editor) o editar un favorito. */
export function openFavoriteForm(fav, tpl = null) {
  const isNew = !fav;
  const acc = getAccount(S, S.settings.lastAccount) || S.accounts[0];
  const t = cloneTemplate(fav ? fav.template : tpl || { type: 'expense', amount: 0, accountId: acc.id, toAccountId: null, toAmount: null, categoryId: null, note: '', tags: [] });
  const cat = S.categories.find((c) => c.id === t.categoryId);
  let type = t.type;
  const accOptions = S.accounts.map((a) => `<option value="${a.id}">${esc(a.icon)} ${esc(a.name)}</option>`).join('');
  const sh = openSheet({ title: isNew ? 'Nuevo favorito' : 'Editar favorito' });
  sh.body.innerHTML = `
    <div class="seg full" data-types>${[['expense', 'Gasto'], ['income', 'Ingreso'], ['transfer', 'Transferencia']].map(([k, l]) => `<button data-v="${k}" ${k === 'transfer' && S.accounts.length < 2 ? 'disabled' : ''}>${l}</button>`).join('')}</div>
    <div class="row2 mt">
      <label class="field"><span>Nombre</span><input data-name maxlength="60" value="${esc(fav ? fav.name : t.note || (tpl && cat ? cat.name : ''))}" placeholder="p. ej. Café" autocomplete="off"><small class="muted">También será la nota.</small></label>
      <label class="field"><span>Importe</span><input data-amt inputmode="decimal" value="${t.amount > 0 ? plain(t.amount) : ''}" placeholder="Preguntar"><small class="muted">Vacío: te lo pide cada vez.</small></label>
    </div>
    <div class="row2">
      <label class="field"><span data-from>Cuenta</span><select data-acc>${accOptions}</select></label>
      <label class="field" data-catbox><span>Categoría</span><select data-cat></select></label>
      <label class="field" data-tobox><span>Hacia</span><select data-to>${accOptions}</select></label>
    </div>
    <div class="field"><span>Etiquetas</span><div class="tags-host"></div></div>
    <div class="form-actions">${isNew ? '' : `<button class="btn btn-danger-ghost" data-del>${icon('trash')} Eliminar</button>`}
      <span class="grow"></span><button class="btn btn-primary" data-save>Guardar</button></div>`;
  const q = (sel) => $(sel, sh.body);
  q('[data-acc]').value = t.accountId;
  q('[data-to]').value = t.toAccountId || (S.accounts.find((a) => a.id !== t.accountId) || S.accounts[0]).id;
  const tags = mountTagInput(q('.tags-host'), t.tags || []);
  const paint = () => {
    $$('[data-types] button', sh.body).forEach((b) => b.classList.toggle('active', b.dataset.v === type));
    q('[data-from]').textContent = type === 'transfer' ? 'Desde' : 'Cuenta';
    q('[data-catbox]').hidden = type === 'transfer';
    q('[data-tobox]').hidden = type !== 'transfer';
    if (type === 'transfer') return;
    const cats = sortedCats(S, type);
    if (cat && cat.type === type && !cats.includes(cat)) cats.unshift(cat);
    const split = t.splits && t.type === type;
    q('[data-cat]').innerHTML = `<option value="">Elige…</option>${split ? `<option value="__split">Dividido: ${esc(t.splits.map((p) => getCategory(S, p.categoryId).name).join(' + '))}</option>` : ''}${cats.map((c) => `<option value="${c.id}">${esc(c.icon)} ${esc(c.name)}</option>`).join('')}`;
    q('[data-cat]').value = split ? '__split' : cat && cat.type === type ? cat.id : '';
  };
  paint();
  sh.body.addEventListener('click', async (e) => {
    const ty = e.target.closest('[data-types] button');
    if (ty && !ty.disabled) { type = ty.dataset.v; paint(); return; }
    if (e.target.closest('[data-save]')) {
      const name = q('[data-name]').value.trim();
      if (!name) { shake(q('[data-name]')); toast('Escribe un nombre'); return; }
      const amount = Math.max(0, parseMoney(q('[data-amt]').value));
      const accountId = q('[data-acc]').value;
      const template = { type, amount, accountId, toAccountId: null, toAmount: null, categoryId: null, note: name, tags: tags.get() };
      if (type === 'transfer') {
        template.toAccountId = q('[data-to]').value;
        if (template.toAccountId === accountId) { toast('Elige dos cuentas distintas'); return; }
        template.toAmount = round2(convert(S, amount, accCur(S, accountId), accCur(S, template.toAccountId)));
      } else {
        const v = q('[data-cat]').value;
        if (!v) { shake(q('[data-cat]')); toast('Elige una categoría'); return; }
        if (v === '__split') {
          const sum = round2(t.splits.reduce((s, p) => s + p.amount, 0));
          if (sum !== amount) { shake(q('[data-amt]')); toast(`Las partes suman ${fmt(sum, accCur(S, accountId))}: deja ese importe o elige una sola categoría`, null, 5000); return; }
          template.splits = t.splits;
          template.categoryId = t.splits.slice().sort((a, b) => b.amount - a.amount)[0].categoryId;
        } else template.categoryId = v;
      }
      upsert('favorites', { id: fav ? fav.id : uid(), name, template });
      save();
      closeSheet();
      refreshAll();
      toast(isNew ? 'Favorito creado: lo tienes en la pantalla principal' : 'Favorito guardado');
      return;
    }
    if (e.target.closest('[data-del]')) {
      if (!(await confirmDialog(`¿Eliminar el favorito «${fav.name}»? Lo que ya apuntaste con él se conserva.`, { ok: 'Eliminar', danger: true }))) return;
      S.favorites = S.favorites.filter((x) => x.id !== fav.id);
      save();
      closeSheet();
      refreshAll();
    }
  });
}
