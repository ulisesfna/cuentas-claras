// Importes escritos a mano y combinación de copias.
import { describe, test, assert } from './harness.js';
import { parseMoney, parseNum } from '../js/core/util.js';
import { mergeData } from '../js/core/merge.js';
import { validateImport } from '../js/core/validate.js';
import { prepareImport } from '../js/core/csv.js';
import { makeState, tx } from './fixtures.js';

describe('Importes escritos a mano', () => {
  const cases = [
    ['1.200', 1200], ['1.200,50', 1200.5], ['1,200.50', 1200.5], ['1.234.567', 1234567], ['12.5', 12.5], ['12,5', 12.5],
    ['0.125', 0.13], ['1200', 1200], ['1 200 €', 1200], ['-1.500', -1500], ['', 0], ['abc', 0], ['12.50', 12.5],
  ];
  for (const [text, value] of cases) test(`«${text}» → ${value}`, () => assert.equal(parseMoney(text), value));
  test('en los tipos de cambio, «1.085» sigue siendo un decimal', () => assert.equal(parseNum('1.085'), 1.085));
});

describe('Combinar copias: cuentas con el mismo nombre', () => {
  const clean = (S) => validateImport(JSON.parse(JSON.stringify(S))).data;
  test('dos cuentas de la copia que se llaman igual no se juntan en una', () => {
    const inc = makeState();
    inc.accounts = [{ ...inc.accounts[0], id: 'a1', name: 'Ahorro' }, { ...inc.accounts[0], id: 'a2', name: 'Ahorro' }];
    inc.transactions = [tx({ id: 't', type: 'transfer', categoryId: null, accountId: 'a1', toAccountId: 'a2', toAmount: 10, amount: 10 })];
    const { data } = mergeData(clean(makeState()), clean(inc));
    const t = data.transactions.find((x) => x.id === 't');
    assert.ok(t.accountId !== t.toAccountId);
    assert.equal(validateImport(data).errors, undefined);
  });
});

describe('Importar del banco: conceptos muy largos', () => {
  test('se reconocen como ya importados después de validar los datos', () => {
    const row = { line: 1, date: '2026-10-10', desc: 'PAGO '.repeat(100).trim(), amount: -10, error: null };
    const first = prepareImport(makeState(), [row], 'bank')[0];
    const S = makeState({ transactions: [tx({ id: 'x', amount: 10, importRef: first.ref })] });
    const saved = validateImport(JSON.parse(JSON.stringify(S))).data;
    assert.equal(prepareImport(saved, [row], 'bank')[0].dup, 'exact');
  });
});
