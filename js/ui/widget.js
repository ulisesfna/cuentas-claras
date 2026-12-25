// Widget de Android (4×1): balance del mes con los botones − y +, que abren la app directamente en
// «añadir gasto» / «añadir ingreso». La parte nativa está en android-app/nativo/BalanceWidget.java;
// aquí se calcula lo que muestra y se le manda cada vez que cambian los datos.
import { LOCALE } from '../core/constants.js';
import { fmt } from '../core/format.js';
import { computeView } from '../core/ledger.js';
import { periodISO, periodLabel, shiftView } from '../core/periods.js';
import { fromISO, todayISO } from '../core/util.js';
import { META, S, saveListeners, saveMeta } from './store.js';
import { hasCode, lockEl } from './security.js';
import { NATIVE, onVisibility, onWidgetAction, updateWidget, widgetAction } from './native.js';
import { openTxSheet } from './tx-editor.js';

const dfMonthName = new Intl.DateTimeFormat(LOCALE, { month: 'long' });

/** ¿El widget enseña el saldo? Por defecto sí, salvo que la app tenga código (se ve «••••»). */
export const widgetShowsBalance = () => (typeof META.widgetShow === 'boolean' ? META.widgetShow : !hasCode());
export function setWidgetShowsBalance(v) {
  META.widgetShow = !!v;
  saveMeta();
  pushWidget(0);
}

// Balance de todas las cuentas en un período (como la pantalla principal con «Todas las cuentas»)
function periodData(view, show) {
  const d = computeView(S, view);
  const { from } = periodISO(view, S.settings);
  const titulo = S.settings.monthStart === 1
    ? `Balance de ${dfMonthName.format(fromISO(from))}`
    : `Balance · ${periodLabel(view, S.settings)}`;
  if (!show) return { desde: from, titulo, importe: '••••', signo: 0 };
  return { desde: from, titulo, importe: fmt(d.balance, d.cur), signo: d.balance > 0.004 ? 1 : d.balance < -0.004 ? -1 : 0 };
}

/** Lo que muestra el widget: el mes actual y el siguiente (por si cambia de mes sin abrir la app). */
export function widgetData() {
  const view = { type: 'month', anchor: todayISO(), from: null, to: null, account: 'all', tag: null };
  const show = widgetShowsBalance();
  const actual = periodData(view, show);
  shiftView(view, 1, S.settings);
  return { actual, siguiente: periodData(view, show) };
}

let timer = 0;
/** Manda los datos al widget (agrupando los guardados seguidos). */
export function pushWidget(delay = 800) {
  if (!NATIVE || !S) return;
  clearTimeout(timer);
  const send = () => { try { if (S) updateWidget(widgetData()); } catch (e) { /* el widget no frena la app */ } };
  if (delay) timer = setTimeout(send, delay); else send();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function runAction(a) {
  if (a !== 'gasto' && a !== 'ingreso') return;
  // Con código, primero hay que desbloquear (si se tarda demasiado, se abre la app sin más)
  for (let i = 0; (lockEl || !S) && i < 480; i++) await sleep(250);
  if (lockEl || !S) return;
  openTxSheet({ type: a === 'gasto' ? 'expense' : 'income' });
}

/** Se llama al arrancar, con los datos ya cargados (y desbloqueados). */
export function initWidget() {
  if (!NATIVE) return;
  saveListeners.add(() => pushWidget());
  onVisibility((visible) => { if (!visible) pushWidget(0); });
  onWidgetAction(runAction);
  pushWidget(0);
  widgetAction().then(runAction);
}
