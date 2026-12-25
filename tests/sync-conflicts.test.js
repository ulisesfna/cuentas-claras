// Conflictos de sincronización que podían perder cambios o dejar datos no válidos.
import { describe, test, assert } from './harness.js';
import { merge3, toPayload } from '../js/core/sync.js';
import { generateRecurring } from '../js/core/recurring.js';
import { validateImport } from '../js/core/validate.js';
import { SCHEMA_VERSION } from '../js/core/constants.js';
import { payloadState } from '../js/core/sync.js';
import { makeState, tx } from './fixtures.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const P = (S) => toPayload(validateImport(clone(S)).data);
const errorsOf = (p) => validateImport(payloadState(clone(p), SCHEMA_VERSION)).errors;
const rent = () => ({ id: 'alquiler', freq: 'monthly', startDate: '2026-09-01', n: 1, active: true, skips: [],
  template: { type: 'expense', amount: 650, accountId: 'bank', categoryId: 'food', toAccountId: null, toAmount: null, note: 'Alquiler', tags: [] } });
const XID = 'alquiler@2026-10-01';

describe('Sincronización: recibos generados en dos dispositivos', () => {
  // Los dos parten de lo mismo; el otro dispositivo genera el recibo, lo cambia y sincroniza antes.
  const setup = (change) => {
    const start = makeState({ recurring: [rent()] });
    const base = P(start), A = clone(start), B = clone(start);
    generateRecurring(A, '2026-10-14');
    generateRecurring(B, '2026-10-14');
    change(B);
    return { base, a: P(A), b: P(B) };
  };
  test('el recibo editado en el otro dispositivo no lo pisa el recién generado aquí', () => {
    const { base, a, b } = setup((B) => { B.transactions[0].amount = 700; });
    assert.equal(merge3(base, a, b).transactions.find((t) => t.id === XID).amount, 700);
    assert.equal(merge3(base, b, a).transactions.find((t) => t.id === XID).amount, 700, 'y al revés');
  });
  test('el recibo borrado en el otro dispositivo no reaparece', () => {
    const { base, a, b } = setup((B) => { B.transactions = []; });
    assert.equal(merge3(base, a, b).transactions.length, 0);
    assert.equal(merge3(base, b, a).transactions.length, 0, 'y al revés');
  });
  test('un recibo que el otro dispositivo aún no ha generado se conserva', () => {
    const start = makeState({ recurring: [rent()] });
    const A = clone(start);
    generateRecurring(A, '2026-10-14');
    assert.equal(merge3(P(start), P(A), P(start)).transactions.length, 1);
    assert.equal(merge3(P(start), P(start), P(A)).transactions.length, 1);
  });
  test('sin base (primera vez) no se quita nada', () => {
    const { a, b } = setup((B) => { B.transactions = []; });
    assert.equal(merge3(null, a, b).transactions.length, 1);
  });
});

describe('Sincronización: el mismo movimiento cambiado en dos sitios', () => {
  const both = (first, changeA, changeB) => {
    const start = makeState({ transactions: [tx({ id: 'x', amount: 10, ...first })] });
    const A = clone(start), B = clone(start);
    changeA(A.transactions[0]);
    changeB(B.transactions[0]);
    return merge3(P(start), P(A), P(B));
  };
  test('importe en uno y división en el otro: el resultado cuadra', () => {
    const p = both({}, (t) => { t.amount = 20; }, (t) => { t.splits = [{ categoryId: 'food', amount: 6 }, { categoryId: 'fun', amount: 4 }]; });
    assert.equal(errorsOf(p), undefined);
    assert.equal(p.transactions[0].amount, 20);
  });
  test('división cambiada en los dos: el resultado cuadra', () => {
    const split = (a, b) => [{ categoryId: 'food', amount: a }, { categoryId: 'fun', amount: b }];
    const p = both({ splits: split(6, 4) }, (t) => { t.amount = 12; t.splits = split(7, 5); }, (t) => { delete t.splits; });
    assert.equal(errorsOf(p), undefined);
    assert.equal(p.transactions[0].amount, 12);
  });
  test('transferencia: no puede acabar con la misma cuenta en los dos lados', () => {
    const p = both({ type: 'transfer', categoryId: null, toAccountId: 'cash', toAmount: 10 }, (t) => { t.accountId = 'usd'; }, (t) => { t.toAccountId = 'usd'; });
    assert.equal(errorsOf(p), undefined);
  });
  test('convertido en transferencia aquí y con otro importe allí: origen y destino coinciden', () => {
    const p = both({}, (t) => { Object.assign(t, { type: 'transfer', categoryId: null, toAccountId: 'cash', toAmount: 10 }); }, (t) => { t.amount = 12; });
    const t = p.transactions[0];
    assert.equal(errorsOf(p), undefined);
    assert.equal(t.amount, t.toAmount);
  });
  test('un gasto normal sigue juntando campos distintos', () => {
    const p = both({}, (t) => { t.categoryId = 'fun'; }, (t) => { t.amount = 12; t.note = 'cine'; });
    assert.equal(p.transactions[0].categoryId, 'fun');
    assert.equal(p.transactions[0].amount, 12);
    assert.equal(p.transactions[0].note, 'cine');
  });
});
