// Copias guardadas en el dispositivo (app de Android): nombres y cuáles sobran.
import { pad, toISO } from './util.js';

export const BACKUPS_KEPT = 2;
const NAME = /^cuentas-claras-copia-(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})\.json$/;

// La fecha y la hora van en el nombre, así que ordenarlos por nombre es ordenarlos por antigüedad.
export const backupName = (d = new Date()) => `cuentas-claras-copia-${toISO(d)}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}.json`;
export function backupDate(name) {
  const m = NAME.exec(name);
  if (!m) return null;
  const [y, mo, d] = m[1].split('-').map(Number);
  return new Date(y, mo - 1, d, +m[2], +m[3], +m[4]);
}
/** De la más nueva a la más antigua; se ignora cualquier archivo que no sea una copia de la app. */
export const sortBackups = (names) => names.filter((n) => NAME.test(n)).sort().reverse();
/** Las que sobran: todas menos las más nuevas. */
export const backupsToDelete = (names, keep = BACKUPS_KEPT) => sortBackups(names).slice(keep);
