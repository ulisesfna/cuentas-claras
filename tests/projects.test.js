// Eventos compartidos: reparto, saldos, quién paga a quién, validación, copias y sincronización.
import { describe, test, assert } from './harness.js';
import { balances, cleanProject, eventTotal, settleUp, shareOut, shareText } from '../js/core/projects.js';
import { merge3, toPayload } from '../js/core/sync.js';
import { mergeData } from '../js/core/merge.js';
import { validateImport } from '../js/core/validate.js';
import { makeState } from './fixtures.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
let n = 0;
const exp = (amount, payer, parts, o = {}) => ({ id: 'e' + (n++), kind: 'expense', title: 'x', amount, payer, mode: 'equal',
  parts: Array.isArray(parts) ? Object.fromEntries(parts.map((p) => [p, 1])) : parts, date: '2026-10-10', createdAt: 1, ...o });
const pay = (amount, payer, to) => ({ id: 'e' + (n++), kind: 'payment', title: '', amount, payer, to, date: '2026-10-11', createdAt: 1 });
const event = (expenses = [], members = ['ana', 'luis', 'eva']) => ({ id: 'roma', name: 'Roma', icon: '✈️', currency: 'EUR',
  members: members.map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1) })), me: 'ana', archived: false, createdAt: 1, expenses });
const net = (p) => Object.fromEntries(balances(p).map((r) => [r.id, r.net]));
const total = (o) => Object.values(o).reduce((a, b) => a + b, 0);

describe('Eventos: reparto', () => {
  test('partes iguales: los céntimos sobrantes se reparten y todo suma', () => {
    const s = shareOut(exp(10, 'ana', ['ana', 'luis', 'eva']));
    assert.equal(total(s), 1000);
    assert.deepEqual(Object.values(s).sort(), [333, 333, 334]);
  });
  test('el resultado no depende del orden en que estén guardadas las personas', () => {
    const e = exp(10, 'ana', { ana: 1, luis: 1, eva: 1 });
    assert.deepEqual(shareOut({ ...e, parts: { eva: 1, luis: 1, ana: 1 } }), shareOut(e));
  });
  test('por partes (una pareja cuenta doble)', () => assert.deepEqual(shareOut(exp(90, 'ana', { ana: 2, luis: 1 }, { mode: 'shares' })), { ana: 6000, luis: 3000 }));
  test('importes exactos', () => assert.deepEqual(shareOut(exp(30, 'ana', { ana: 12.35, luis: 17.65 }, { mode: 'exact' })), { ana: 1235, luis: 1765 }));
  test('1000 repartos al azar siempre suman el total', () => {
    for (let i = 0; i < 1000; i++) {
      const amount = Math.round(Math.random() * 1e6) / 100 + 0.01;
      const e = exp(amount, 'a', { a: 1 + (i % 3), b: 1, c: 0.5, d: 1 + (i % 7) }, { mode: 'shares' });
      assert.equal(total(shareOut(e)), Math.round(amount * 100));
    }
  });
});

describe('Eventos: saldos y pagos', () => {
  test('quién ha pagado y quién debe', () => {
    const p = event([exp(90, 'ana', ['ana', 'luis', 'eva']), exp(30, 'luis', ['luis', 'eva'])]);
    assert.deepEqual(net(p), { ana: 6000, luis: -1500, eva: -4500 });
    assert.equal(eventTotal(p), 12000);
    assert.deepEqual(settleUp(p), [{ from: 'eva', to: 'ana', amount: 4500 }, { from: 'luis', to: 'ana', amount: 1500 }]);
  });
  test('después de pagar, en paz; los pagos no cuentan en el total', () => {
    const p = event([exp(90, 'ana', ['ana', 'luis', 'eva']), pay(30, 'luis', 'ana'), pay(30, 'eva', 'ana')]);
    assert.deepEqual(settleUp(p), []);
    assert.equal(eventTotal(p), 9000);
  });
  test('como mucho, personas menos una transferencias, y dejan todo a cero', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    for (let i = 0; i < 200; i++) {
      const p = event(Array.from({ length: 8 }, (_, k) => exp(Math.round(Math.random() * 20000) / 100 + 1, ids[(i + k) % 6], ids.filter((_, j) => (i + k + j) % 3))), ids);
      const s = settleUp(p);
      assert.ok(s.length <= 5);
      assert.ok(s.every((x) => x.amount > 0 && x.from !== x.to));
      p.expenses.push(...s.map((x) => pay(x.amount / 100, x.from, x.to)));
      assert.ok(balances(p).every((r) => r.net === 0));
    }
  });
  test('los saldos que se anulan entre sí se emparejan', () => {
    const p = event([exp(20, 'a', ['b']), exp(50, 'c', ['d'])], ['a', 'b', 'c', 'd']);
    assert.deepEqual(settleUp(p), [{ from: 'd', to: 'c', amount: 5000 }, { from: 'b', to: 'a', amount: 2000 }]);
  });
  test('resumen para enviar', () => {
    const text = shareText(event([exp(90, 'ana', ['ana', 'luis', 'eva'])]), (c) => (c / 100).toFixed(2));
    assert.ok(/Total: 90\.00 entre 3/.test(text) && /Luis → Ana: 30\.00/.test(text), text);
  });
});

describe('Eventos: validación y copias', () => {
  test('un evento correcto pasa sin cambios', () => {
    const p = event([exp(9, 'ana', ['ana', 'eva']), pay(2, 'eva', 'ana')]);
    assert.deepEqual(cleanProject(clone(p)).project, p);
    assert.deepEqual(validateImport(makeState({ projects: [p] })).data.projects, [p]);
  });
  test('se rechazan importes que no suman, personas desconocidas y pagos a uno mismo', () => {
    const bad = (e) => !!cleanProject(event([e])).error;
    assert.ok(bad(exp(30, 'ana', { ana: 10, luis: 10 }, { mode: 'exact' })));
    assert.ok(bad(exp(30, 'pepe', ['ana'])));
    assert.ok(bad(exp(30, 'ana', ['pepe'])));
    assert.ok(bad(exp(30, 'ana', [])));
    assert.ok(bad(pay(5, 'ana', 'ana')));
  });
  test('combinar una copia añade los gastos que faltan sin duplicar', () => {
    const e1 = exp(9, 'ana', ['ana', 'eva']), e2 = exp(4, 'eva', ['ana', 'eva']);
    const { data, stats } = mergeData(makeState({ projects: [event([e1])] }), makeState({ projects: [event([e1, e2]), { ...event([]), id: 'otro' }] }));
    assert.deepEqual(data.projects.map((p) => p.expenses.length), [2, 0]);
    assert.equal(stats.projects, 2);
  });
});

describe('Eventos: sincronización', () => {
  const sync = (start, changeA, changeB) => {
    const A = clone(start), B = clone(start);
    changeA(A.projects[0], A);
    changeB(B.projects[0], B);
    const P = (S) => toPayload(validateImport(clone(S)).data);
    const m = merge3(P(start), P(A), P(B));
    assert.equal(validateImport(clone({ ...makeState(), ...m })).errors, undefined);
    return m;
  };
  const base = () => makeState({ projects: [event([exp(30, 'ana', ['ana', 'luis', 'eva'], { id: 'cena' })])] });
  test('gastos añadidos en dos dispositivos: se conservan los dos', () => {
    const m = sync(base(), (p) => p.expenses.push(exp(5, 'ana', ['luis'], { id: 'a' })), (p) => p.expenses.push(exp(6, 'eva', ['ana'], { id: 'b' })));
    assert.deepEqual(m.projects[0].expenses.map((e) => e.id).sort(), ['a', 'b', 'cena']);
  });
  test('un gasto borrado en uno y otro añadido en el otro', () => {
    const m = sync(base(), (p) => { p.expenses = []; }, (p) => p.expenses.push(exp(6, 'eva', ['ana'], { id: 'b' })));
    assert.deepEqual(m.projects[0].expenses.map((e) => e.id), ['b']);
  });
  test('importe en uno y reparto exacto en el otro: el resultado cuadra', () => {
    const m = sync(base(), (p) => { p.expenses[0].amount = 40; }, (p) => { Object.assign(p.expenses[0], { mode: 'exact', parts: { ana: 10, luis: 20 } }); });
    assert.equal(m.projects[0].expenses[0].amount, 40);
  });
  test('una persona quitada en uno y usada en el otro se recupera', () => {
    const start = makeState({ projects: [event([])] });
    const m = sync(start, (p) => { p.members.pop(); }, (p) => p.expenses.push(exp(6, 'eva', ['ana'], { id: 'b' })));
    assert.ok(m.projects[0].members.some((x) => x.id === 'eva'));
  });
  test('evento eliminado en uno sin cambios en el otro: se elimina', () => {
    assert.equal(sync(base(), (p, S) => { S.projects = []; }, () => {}).projects.length, 0);
  });
});
