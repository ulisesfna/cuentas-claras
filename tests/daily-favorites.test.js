// «Hoy puedes gastar», favoritos y copias guardadas en el dispositivo.
import { describe, test, assert } from './harness.js';
import { dailyAllowance } from '../js/core/budget.js';
import { backupDate, backupName, backupsToDelete } from '../js/core/backups.js';
import { merge3, toPayload } from '../js/core/sync.js';
import { validateImport } from '../js/core/validate.js';
import { makeState, tx } from './fixtures.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const TODAY = '2026-10-22'; // quedan 10 días contando hoy
const rule = (o = {}) => ({ id: 'luz', freq: 'monthly', startDate: '2026-09-25', n: 1, active: true, skips: [],
  template: { type: 'expense', amount: 50, accountId: 'bank', categoryId: 'home', toAccountId: null, toAmount: null, note: 'Luz', tags: [] }, ...o });
const S = (o = {}) => makeState({ settings: { budget: 1000 }, ...o });

describe('Hoy puedes gastar', () => {
  test('sin presupuesto no hay cálculo', () => assert.equal(dailyAllowance(makeState(), TODAY), null));
  test('reparte lo que queda entre los días que faltan, contando hoy', () => {
    const a = dailyAllowance(S({ transactions: [tx({ amount: 400, date: '2026-10-05' })] }), TODAY);
    assert.equal(a.days, 10);
    assert.close(a.today, 60);
  });
  test('lo gastado hoy se resta de hoy, no de los demás días', () => {
    const a = dailyAllowance(S({ transactions: [tx({ amount: 400, date: '2026-10-05' }), tx({ amount: 15, date: TODAY })] }), TODAY);
    assert.close(a.perDay, 60);
    assert.close(a.today, 45);
    assert.close(a.next, 65);
  });
  test('aparta los recibos pendientes y los gastos con fecha futura', () => {
    const a = dailyAllowance(S({ transactions: [tx({ amount: 400, date: '2026-10-05' }), tx({ amount: 100, date: '2026-10-28' })], recurring: [rule()] }), TODAY);
    assert.close(a.reserved, 150);
    assert.close(a.today, 45);
  });
  test('un recibo omitido, o del mes siguiente, no se aparta', () => {
    const a = dailyAllowance(S({ recurring: [rule({ skips: ['2026-10-25'] })] }), TODAY);
    assert.close(a.reserved, 0);
    assert.close(a.today, 100);
  });
  test('un recibo cobrado hoy no se come lo del día', () => {
    const a = dailyAllowance(S({ transactions: [tx({ amount: 500, date: TODAY, recurringId: 'luz' })], recurring: [rule()] }), TODAY);
    assert.close(a.spentToday, 0);
    assert.close(a.today, 45);
  });
  test('si te pasas hoy, dice cuánto queda desde mañana', () => {
    const a = dailyAllowance(S({ transactions: [tx({ amount: 190, date: TODAY })] }), TODAY);
    assert.close(a.today, -90);
    assert.close(a.next, 90);
  });
  test('último día del mes y otras monedas', () => {
    const a = dailyAllowance(S({ transactions: [tx({ amount: 100, accountId: 'usd', date: '2026-10-02' })] }), '2026-10-31');
    assert.equal(a.days, 1);
    assert.equal(a.next, null);
    assert.close(a.today, 910);
  });
});

describe('Favoritos', () => {
  const fav = (o = {}, t = {}) => ({ id: 'cafe', name: 'Café', template: { type: 'expense', amount: 1.5, accountId: 'cash', categoryId: 'food', toAccountId: null, toAmount: null, note: 'Café', tags: [], ...t }, ...o });
  test('se validan; importe 0 significa «preguntar»', () => {
    const d = validateImport(makeState({ favorites: [fav(), fav({ id: 'super', name: 'Súper' }, { amount: 0 })] })).data;
    assert.deepEqual(d.favorites.map((f) => f.template.amount), [1.5, 0]);
  });
  test('uno estropeado se descarta sin rechazar la copia', () => {
    const r = validateImport(makeState({ favorites: [fav({}, { categoryId: 'nope' }), fav({ id: 'ok' })] }));
    assert.deepEqual(r.data.favorites.map((f) => f.id), ['ok']);
  });
  test('al sincronizar no resucitan una categoría borrada', () => {
    const P = (x) => toPayload(validateImport(clone(x)).data);
    const start = makeState(), A = clone(start), B = clone(start);
    A.categories = A.categories.filter((c) => c.id !== 'fun');
    B.favorites.push(fav({}, { categoryId: 'fun' }));
    const m = merge3(P(start), P(A), P(B));
    assert.equal(m.favorites.length, 0);
    assert.ok(!m.categories.some((c) => c.id === 'fun'));
  });
});

describe('Copias en el dispositivo', () => {
  const at = (d, h) => backupName(new Date(2026, 11, d, h, 5, 9));
  test('el nombre lleva la fecha y la hora', () => {
    assert.equal(at(31, 18), 'cuentas-claras-copia-2026-12-31_18-05-09.json');
    assert.equal(backupDate(at(31, 18)).getTime(), new Date(2026, 11, 31, 18, 5, 9).getTime());
  });
  test('con una tercera se borra la más antigua', () => assert.deepEqual(backupsToDelete([at(31, 9), at(2, 9), at(31, 18)]), [at(2, 9)]));
  test('con dos o menos no se borra nada', () => assert.deepEqual(backupsToDelete([at(1, 9), at(2, 9)]), []));
  test('nunca se tocan otros archivos', () => assert.deepEqual(backupsToDelete(['fotos.json', 'cuentas-claras-copia-2026-10-01.json', at(1, 1), at(2, 1), at(3, 1)]), [at(1, 1)]));
});
