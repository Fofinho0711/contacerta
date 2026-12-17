import test from 'node:test';
import assert from 'node:assert/strict';
import { filterCharges, getChargeState, getReminderGroups, validateChargeInput, validateClientInput } from '../domain.js';

const today = new Date(2026, 11, 17);
const makeCharge = (id, dueDate, paidAt = null, clientId = 'client-1') => ({
  id,
  client_id: clientId,
  due_date: dueDate,
  paid_at: paidAt,
  description: `Cobrança ${id}`,
  amount: 100,
});

test('classifies paid, upcoming, due-today, overdue, and invalid dates', () => {
  assert.equal(getChargeState(makeCharge('paid', '2026-12-10', '2026-12-10T12:00:00Z'), today), 'paid');
  assert.equal(getChargeState(makeCharge('open', '2026-12-22'), today), 'open');
  assert.equal(getChargeState(makeCharge('soon', '2026-12-20'), today), 'soon');
  assert.equal(getChargeState(makeCharge('due', '2026-12-17'), today), 'due');
  assert.equal(getChargeState(makeCharge('late', '2026-12-16'), today), 'late');
  assert.equal(getChargeState(makeCharge('invalid', '2026-02-31'), today), 'invalid');
});

test('filters by client or description, status, and due-date range', () => {
  const charges = [
    makeCharge('1', '2026-12-17', null, 'client-1'),
    makeCharge('2', '2026-12-20', null, 'client-2'),
    makeCharge('3', '2026-12-22', '2026-12-16T12:00:00Z', 'client-1'),
  ];
  const clients = new Map([
    ['client-1', { name: 'Ana Souza', email: 'ana@example.test' }],
    ['client-2', { name: 'Bruno Lima', email: 'bruno@example.test' }],
  ]);
  assert.deepEqual(filterCharges(charges, clients, { search: 'ana', today }).map((charge) => charge.id), ['1', '3']);
  assert.deepEqual(filterCharges(charges, clients, { status: 'open', today }).map((charge) => charge.id), ['1', '2']);
  assert.deepEqual(filterCharges(charges, clients, { status: 'late', today }).map((charge) => charge.id), ['1']);
  assert.deepEqual(filterCharges(charges, clients, { status: 'attention', today }).map((charge) => charge.id), ['1', '2']);
  assert.deepEqual(filterCharges(charges, clients, { from: '2026-12-18', to: '2026-12-21', today }).map((charge) => charge.id), ['2']);
});

test('groups reminders without including paid charges', () => {
  const charges = [
    makeCharge('soon', '2026-12-20'),
    makeCharge('due', '2026-12-17'),
    makeCharge('late', '2026-12-16'),
    makeCharge('paid', '2026-12-17', '2026-12-17T10:00:00Z'),
  ];
  const groups = getReminderGroups(charges, today);
  assert.deepEqual(groups.dueSoon.map((charge) => charge.id), ['soon']);
  assert.deepEqual(groups.urgent.map((charge) => charge.id), ['due', 'late']);
});

test('validates client and charge form input', () => {
  assert.equal(validateClientInput({ name: '  Ana  ', email: 'ana@example.test', phone: '11999990000' }), null);
  assert.notEqual(validateClientInput({ name: '  ', email: '' }), null);
  assert.equal(validateChargeInput({ clientId: 'client-1', description: 'Mensalidade', amount: '25.50', dueDate: '2026-12-20' }), null);
  assert.notEqual(validateChargeInput({ clientId: '', description: '', amount: '-1', dueDate: 'invalid' }), null);
});
