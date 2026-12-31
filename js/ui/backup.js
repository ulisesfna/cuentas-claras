// Copias de seguridad (manual y automática), restaurar o combinar, y exportar a CSV.
import { BACKUP_WARN_DAYS, SCHEMA_VERSION } from '../core/constants.js';
import { esc, todayISO } from '../core/util.js';
import { dfShortY, relTime } from '../core/format.js';
import { periodISO, periodLabel } from '../core/periods.js';
import { isEnvelope, openEnvelope, seal } from '../core/crypto.js';
import { validateImport } from '../core/validate.js';
import { mergeData } from '../core/merge.js';
import { defaultState } from '../core/model.js';
import { generateRecurring } from '../core/recurring.js';
import { buildExportCSV } from '../core/csv.js';
import { closeSheet, confirmDialog, dialog, download, icon, openSheet, pickFile, promptSecret, stack, toast } from './dom.js';
import { cryptoOK, META, recoveryKeys, S, save, saveListeners, saveMeta, setS, setVault, vault } from './store.js';
import { idbDel, idbGet, idbSet } from './idb.js';
import { forgetSyncBase, syncStatus } from './sync.js';
import { backupOverdue, expanded, refreshAll, renderNotice } from './screen.js';
import { openCsvImport } from './importer.js';
import { deleteLocalBackup, listLocalBackups, NATIVE, readLocalBackup, saveLocalBackup } from './native.js';
import { BACKUPS_KEPT } from '../core/backups.js';

// Contenido de una copia: cifrada con el mismo código si los datos están cifrados.
export async function backupPayload() {
  const exportedAt = new Date().toISOString();
  if (vault) return JSON.stringify({ ...(await seal(vault, S)), exportedAt });
  return JSON.stringify({ app: 'cuentas-claras', exportedAt, ...S }, null, 2);
}
function markBackup() {
  META.lastBackupAt = Date.now();
  META.snoozeUntil = 0;
  saveMeta();
}
const LABEL = () => (vault ? 'Copia cifrada' : 'Copia');
// Un archivo descargado (web) o enviado con «Compartir» (app de Android).
async function exportBackup() {
  if (!(await download(`cuentas-claras-copia-${todayISO()}.json`, await backupPayload(), 'application/json'))) return;
  markBackup();
  refreshAll();
  toast(`${LABEL()} ${NATIVE ? 'enviada' : 'descargada'}`);
}
let saving = false;
/** Copia de seguridad: en la app de Android, en el propio móvil (se guardan las 2 últimas); en la web, descarga. */
export async function downloadBackup() {
  if (saving) return;
  saving = true;
  try {
    if (!NATIVE) { await exportBackup(); return; }
    try {
      const { place } = await saveLocalBackup(await backupPayload());
      markBackup();
      refreshAll();
      toast(`${LABEL()} guardada en ${place.label}`, null, 4000);
    } catch (e) {
      if (await confirmDialog('No se ha podido guardar la copia en el móvil. ¿Quieres enviarla a otro sitio (Drive, correo…)?', { ok: 'Enviar copia' })) await exportBackup();
    }
  } catch (e) { toast('No se pudo crear la copia'); } finally { saving = false; }
}

// Copia automática con la File System Access API (Chrome y Edge de escritorio).
// El archivo elegido se guarda en IndexedDB para reutilizarlo en cada visita.
const fsSupported = typeof window.showSaveFilePicker === 'function';
export const auto = { state: 'off', handle: null, timer: 0 };

export async function initAutoBackup() {
  saveListeners.add(scheduleAutoBackup);
  if (!fsSupported) return;
  try {
    const h = await idbGet('backupHandle');
    if (!h) return;
    auto.handle = h;
    auto.state = (await h.queryPermission({ mode: 'readwrite' })) === 'granted' ? 'active' : 'paused';
    if (auto.state === 'active') await writeAutoBackup();
  } catch (e) { auto.state = 'off'; }
  renderNotice();
}
export async function writeAutoBackup() {
  if (auto.state !== 'active' || !auto.handle || !S) return;
  try {
    const w = await auto.handle.createWritable();
    await w.write(await backupPayload());
    await w.close();
    META.auto = { name: auto.handle.name, lastAt: Date.now(), error: null };
    markBackup();
  } catch (e) {
    auto.state = e && e.name === 'NotAllowedError' ? 'paused' : 'error';
    META.auto = { ...(META.auto || {}), name: auto.handle.name, error: e && e.message ? e.message : 'Error desconocido' };
    saveMeta();
  }
  renderNotice();
  stack.forEach((s) => s.autoRefresh && s.autoRefresh());
}
function scheduleAutoBackup() {
  if (auto.state !== 'active') return;
  clearTimeout(auto.timer);
  auto.timer = setTimeout(writeAutoBackup, 1500);
}
async function enableAutoBackup() {
  try {
    const h = await window.showSaveFilePicker({
      suggestedName: 'cuentas-claras-autocopia.json',
      types: [{ description: 'Copia de Cuentas Claras', accept: { 'application/json': ['.json'] } }],
    });
    auto.handle = h;
    auto.state = 'active';
    await idbSet('backupHandle', h);
    await writeAutoBackup();
    if (auto.state === 'active') toast(`Copia automática activada en «${h.name}»`);
  } catch (e) {
    if (e && e.name !== 'AbortError') toast('No se pudo activar la copia automática');
  }
}
export async function resumeAutoBackup() {
  if (!auto.handle) return;
  try {
    if ((await auto.handle.requestPermission({ mode: 'readwrite' })) === 'granted') {
      auto.state = 'active';
      await writeAutoBackup();
      toast('Copia automática reanudada');
    }
  } catch (e) { toast('No se pudo reanudar la copia automática'); }
  renderNotice();
}
async function disableAutoBackup() {
  clearTimeout(auto.timer);
  auto.handle = null;
  auto.state = 'off';
  delete META.auto;
  saveMeta();
  try { await idbDel('backupHandle'); } catch (e) { /* ignorar */ }
  renderNotice();
}

// Lee, descifra si hace falta, valida y aplica (reemplazar o combinar) una copia. `read` da su texto.
async function restoreFrom(read, sh) {
  let text;
  try { text = await read(); } catch (e) { toast('No se pudo leer el archivo'); return; }
  let obj;
  try { obj = JSON.parse(text); } catch (e) { await dialog({ title: 'Archivo no válido', message: 'El archivo no es una copia de Cuentas Claras (no es JSON válido).', buttons: [{ label: 'Entendido', value: true, cls: 'btn-primary' }] }); return; }
  let fromVault = null;
  if (isEnvelope(obj)) {
    if (!cryptoOK) { toast('Esta copia está cifrada y este navegador no puede descifrarla (hace falta https)'); return; }
    for (;;) {
      const secret = await promptSecret(`La copia está cifrada. Escribe el ${obj.lock === 'pin' ? 'PIN' : 'código o contraseña'} con el que se creó.`, { title: 'Copia cifrada', ok: 'Descifrar' });
      if (secret == null) return;
      try { const r = await openEnvelope(obj, secret); obj = r.obj; fromVault = r.vault; break; } catch (e) { toast('Código incorrecto'); }
    }
  }
  const res = validateImport(obj);
  if (res.errors) {
    await dialog({
      title: 'La copia tiene errores',
      html: `<p>No se ha cambiado nada. Estos son los problemas encontrados:</p><ul class="err-list">${res.errors.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>${res.more ? `<p class="muted small">…y ${res.more} más.</p>` : ''}`,
      buttons: [{ label: 'Entendido', value: true, cls: 'btn-primary' }],
    });
    return;
  }
  const inc = res.data;
  const mode = await dialog({
    title: 'Restaurar copia',
    html: `<p>La copia contiene <b>${inc.transactions.length}</b> movimientos, <b>${inc.accounts.length}</b> cuentas, <b>${inc.categories.length}</b> categorías y <b>${inc.projects.length}</b> evento(s) compartido(s).</p>
      <p><b>Combinar</b> añade lo que falte sin tocar tus datos actuales. <b>Reemplazar</b> borra lo actual y deja solo la copia.</p>`,
    buttons: [{ label: 'Cancelar', value: null }, { label: 'Reemplazar todo', value: 'replace', cls: 'btn-danger' }, { label: 'Combinar', value: 'merge', cls: 'btn-primary' }],
  });
  if (!mode) return;
  if (mode === 'merge') {
    const { data, stats } = mergeData(S, inc);
    const added = [stats.transactions && `${stats.transactions} movimiento(s)`, stats.accounts && `${stats.accounts} cuenta(s)`,
      stats.categories && `${stats.categories} categoría(s)`, stats.recurring && `${stats.recurring} regla(s) recurrente(s)`,
      stats.rules && `${stats.rules} regla(s) de categorización`, stats.favorites && `${stats.favorites} favorito(s)`,
      stats.projects && `${stats.projects} evento(s) nuevos o con gastos nuevos`, stats.rates && `${stats.rates} tipo(s) de cambio`].filter(Boolean);
    if (!added.length) { toast(`No hay nada nuevo que añadir (${stats.existing} movimientos ya estaban)`); return; }
    const ok = await confirmDialog(`Se añadirán ${added.join(', ')}.${stats.existing ? ` ${stats.existing} movimiento(s) ya existían y se omitirán.` : ''}${stats.ratesSkipped ? ' Algunos tipos de cambio no se pudieron convertir: revísalos en Monedas.' : ''}`, { ok: 'Combinar' });
    if (!ok) return;
    setS(data);
  } else {
    if (!(await confirmDialog('Se borrarán tus datos actuales y se sustituirán por los de la copia. ¿Continuar?', { ok: 'Reemplazar', danger: true }))) return;
    const keepView = S.view;
    // La seguridad sigue siendo la de este dispositivo; si no tenía código, se adopta el de la copia cifrada.
    if (vault) inc.settings.pinHash = null;
    else if (fromVault) { setVault(fromVault); inc.settings.pinHash = null; }
    inc.view = { ...keepView, account: 'all', tag: null, anchor: todayISO() };
    setS(inc);
    // Con sincronización, restaurar una copia antigua no debe borrar lo más nuevo de los otros
    // dispositivos: la siguiente sincronización solo sumará lo que falte.
    await forgetSyncBase();
  }
  generateRecurring(S);
  save();
  expanded.clear();
  if (sh) closeSheet();
  refreshAll();
  toast(mode === 'merge' ? 'Copia combinada con tus datos' : 'Copia restaurada');
}

export async function exportCSV(onlyPeriod) {
  const { from, to } = onlyPeriod ? periodISO(S.view, S.settings) : { from: null, to: null };
  const { csv, count } = buildExportCSV(S, from, to);
  try {
    if (await download(`cuentas-claras-${from ? `${from}_${to}` : 'todo'}.csv`, csv, 'text/csv;charset=utf-8')) toast(`${count} movimiento(s) exportados`);
  } catch (e) { toast('No se pudo exportar'); }
}

// Copias guardadas en el móvil (solo app de Android).
function localHTML(list) {
  if (!list) return '<p class="muted small">Buscando copias…</p>';
  if (!list.length) return '<p class="muted small">Aún no hay copias guardadas en este móvil.</p>';
  const when = (d) => `${dfShortY.format(d)}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const size = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round((n || 0) / 1024))} kB`);
  return `<div class="list">${list.map((b, i) => `<div class="list-row">${icon('file')}<span class="grow"><span class="t">${esc(when(b.date))}</span><span class="s">${i ? '' : 'La más reciente · '}${size(b.size)}</span></span>
      <button class="btn sm" data-a="local-restore" data-n="${esc(b.name)}">Restaurar</button>
      <button class="icon-btn sm" data-a="local-del" data-n="${esc(b.name)}" aria-label="Borrar la copia del ${esc(when(b.date))}">${icon('trash')}</button></div>`).join('')}</div>
    <p class="muted small">Están en <b>${esc(list[0].place.label)}</b>${list[0].place.survives ? ' y siguen ahí aunque desinstales la app' : ', que se borra si desinstalas la app: envía también una copia fuera'}. Se guardan las ${BACKUPS_KEPT} últimas: al hacer otra, se borra la más antigua.</p>`;
}

export function openData() {
  const sh = openSheet({ title: 'Exportar y copias', cls: 'sheet-tall' });
  let local = null;
  const loadLocal = async () => {
    if (!NATIVE) return;
    local = await listLocalBackups().catch(() => []);
    if (stack.includes(sh)) draw();
  };
  const draw = () => {
    const overdue = backupOverdue();
    const last = META.lastBackupAt
      ? `<b>Última copia:</b> ${esc(relTime(META.lastBackupAt))} (${esc(dfShortY.format(new Date(META.lastBackupAt)))})`
      : '<b>Todavía no has hecho ninguna copia</b> en este dispositivo.';
    let autoHTML;
    if (NATIVE) {
      autoHTML = `<p class="muted small">En la app de Android la copia se hace a mano con el botón de arriba (te avisamos a los ${BACKUP_WARN_DAYS} días). Si pierdes el móvil, se pierden también sus copias: activa la <b>sincronización</b> o envía una copia fuera de vez en cuando.</p>`;
    } else if (!fsSupported) {
      autoHTML = '<p class="muted small">La copia automática en un archivo solo está disponible en Chrome y Edge de ordenador. Aquí, descarga la copia a mano de vez en cuando.</p>';
    } else if (auto.state === 'off') {
      autoHTML = `<p class="muted small">Elige un archivo (por ejemplo, dentro de una carpeta sincronizada con Drive, OneDrive o Dropbox) y la app lo actualizará sola cada vez que cambies algo.</p>
        <button class="btn" data-a="auto-on">${icon('file')} Elegir archivo de copia automática</button>`;
    } else {
      const a = META.auto || {};
      const st = auto.state === 'active' ? `Activa · guardada ${a.lastAt ? esc(relTime(a.lastAt)) : 'pendiente'}`
        : auto.state === 'paused' ? 'En pausa: el navegador necesita tu permiso otra vez' : `Error: ${esc(a.error || '')}`;
      autoHTML = `<div class="status-card ${auto.state === 'active' ? 'ok' : 'warn'}"><b>${icon('file')} ${esc(a.name || (auto.handle && auto.handle.name) || 'Archivo')}</b><span>${st}</span></div>
        <div class="btn-row">${auto.state !== 'active' ? '<button class="btn btn-primary" data-a="auto-resume">Reanudar</button>' : '<button class="btn" data-a="auto-now">Guardar ahora</button>'}
        <button class="btn" data-a="auto-on">Cambiar archivo</button><button class="btn btn-danger-ghost" data-a="auto-off">Desactivar</button></div>`;
    }
    const rec = recoveryKeys();
    sh.body.innerHTML = `
      <div class="status-card ${overdue ? 'warn' : META.lastBackupAt ? 'ok' : ''}">
        <span>${last}</span>
        ${overdue ? `<span>⚠ Han pasado más de ${BACKUP_WARN_DAYS} días. Si se borran los datos ${NATIVE ? 'de la app' : 'del navegador'}, perderías lo apuntado desde entonces.</span>` : ''}
      </div>
      <p class="muted small">Tus datos se guardan solo en ${NATIVE ? 'esta app (si la desinstalas, se borran)' : 'este navegador'}. Las copias sirven para recuperarlos y para pasarlos a otro dispositivo.${vault ? ' Como tus datos están cifrados, las copias también lo están: necesitarás tu código para restaurarlas.' : ''}</p>
      <h4 class="sub-h">Copia de seguridad</h4>
      <div class="btn-col">
        <button class="btn btn-primary" data-a="backup">${icon('download')} ${NATIVE ? `Guardar copia${vault ? ' cifrada' : ''} en el móvil` : `Descargar copia${vault ? ' cifrada' : ''} (.json)`}</button>
        ${NATIVE ? `<button class="btn" data-a="share">${icon('share')} Enviar copia a otro sitio (Drive, correo…)</button>` : ''}
        <button class="btn" data-a="restore">${icon('upload')} Restaurar o combinar desde archivo</button>
      </div>
      ${NATIVE ? `<h4 class="sub-h">Copias en este móvil</h4>${localHTML(local)}` : '<p class="muted small">Se guarda en la carpeta de descargas. El navegador no deja que la app borre las copias antiguas: puedes borrarlas tú.</p>'}
      <h4 class="sub-h">Copia automática</h4>
      ${autoHTML}
      <h4 class="sub-h">Importar del banco</h4>
      <button class="btn" data-a="import">${icon('inbox')} Importar movimientos desde un CSV del banco</button>
      <h4 class="sub-h">Exportar a hoja de cálculo (CSV)</h4>
      <div class="btn-col">
        <button class="btn" data-a="csv-period">${icon('download')} Período visible · ${esc(periodLabel(S.view, S.settings))}</button>
        <button class="btn" data-a="csv-all">${icon('download')} Todos los movimientos</button>
      </div>
      ${vault ? '<p class="muted small">El CSV no va cifrado: guárdalo en un lugar seguro.</p>' : ''}
      ${rec.length ? `<h4 class="sub-h">Datos recuperados</h4><p class="muted small">En algún momento los datos guardados no se pudieron leer y se apartaron para no perderlos.</p>
        <button class="btn" data-a="recovery">${icon('download')} Descargar datos apartados (${rec.length})</button>` : ''}
      <h4 class="sub-h">Zona peligrosa</h4>
      <button class="btn btn-danger-ghost" data-a="wipe">${icon('trash')} Borrar todos los datos</button>
      <p class="muted small mt">${S.transactions.length} movimientos · ${S.accounts.length} cuentas · ${S.categories.length} categorías · formato de datos v${SCHEMA_VERSION}</p>`;
  };
  sh.refresh = draw;
  sh.autoRefresh = draw;
  draw();
  loadLocal();
  sh.body.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]');
    if (!a) return;
    const act = a.dataset.a;
    if (act === 'csv-period') await exportCSV(true);
    else if (act === 'csv-all') await exportCSV(false);
    else if (act === 'backup') { await downloadBackup(); await loadLocal(); }
    else if (act === 'share') await exportBackup().catch(() => toast('No se pudo enviar la copia'));
    else if (act === 'restore') {
      const file = await pickFile('application/json,.json');
      if (file) await restoreFrom(() => file.text(), stack.includes(sh) ? sh : null);
    }
    else if (act === 'local-restore' || act === 'local-del') {
      const b = (local || []).find((x) => x.name === a.dataset.n);
      if (!b) return;
      if (act === 'local-restore') await restoreFrom(() => readLocalBackup(b), sh);
      else if (await confirmDialog('¿Borrar esta copia del móvil? Tus datos actuales no cambian.', { ok: 'Borrar', danger: true })) {
        await deleteLocalBackup(b).then(() => toast('Copia borrada'), () => toast('No se pudo borrar la copia'));
        await loadLocal();
      }
    }
    else if (act === 'import') { openCsvImport(); return; }
    else if (act === 'auto-on') await enableAutoBackup();
    else if (act === 'auto-resume') await resumeAutoBackup();
    else if (act === 'auto-now') { await writeAutoBackup(); toast('Copia guardada'); }
    else if (act === 'auto-off') { await disableAutoBackup(); toast('Copia automática desactivada'); }
    else if (act === 'recovery') {
      const dump = {};
      recoveryKeys().forEach((k) => { try { dump[k] = localStorage.getItem(k); } catch (err) { /* ignorar */ } });
      await download(`cuentas-claras-datos-apartados-${todayISO()}.json`, JSON.stringify(dump, null, 2), 'application/json').catch(() => toast('No se pudo guardar el archivo'));
    } else if (act === 'wipe') {
      const synced = syncStatus().enabled;
      const msg = synced
        ? 'Se borrarán las cuentas, categorías y movimientos de este dispositivo. Como la sincronización está activa, volverán a descargarse de tu servidor: si quieres que este dispositivo empiece de cero, desconecta antes la sincronización. ¿Continuar?'
        : 'Se borrarán todas las cuentas, categorías y movimientos de este dispositivo. ¿Has descargado una copia?';
      if (!(await confirmDialog(msg, { ok: 'Borrar todo', danger: true }))) return;
      const theme = S.settings.theme;
      const fresh = defaultState();
      fresh.settings.theme = theme;
      setS(fresh);
      await forgetSyncBase();
      save();
      expanded.clear();
      closeSheet();
      refreshAll();
      toast('Datos borrados');
      return;
    }
    draw();
  });
}
