export const REMINDER_DAYS = 3;

function isoDayNumber(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return Number.NaN;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return Number.NaN;
  }
  return Math.floor(date.getTime() / 86400000);
}

export function getChargeState(charge, today = new Date()) {
  if (charge.paid_at) return 'paid';
  const due = isoDayNumber(charge.due_date);
  const current = Math.floor(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 86400000);
  const difference = due - current;
  if (!Number.isFinite(due)) return 'invalid';
  if (difference < 0) return 'late';
  if (difference === 0) return 'due';
  if (difference <= REMINDER_DAYS) return 'soon';
  return 'open';
}

export function filterCharges(charges, clientsById, options = {}) {
  const search = (options.search || '').trim().toLocaleLowerCase('pt-BR');
  const status = options.status || 'all';
  return charges
    .filter((charge) => {
      if (!search) return true;
      const client = clientsById.get(charge.client_id);
      return `${client?.name || ''} ${client?.email || ''} ${charge.description || ''}`
        .toLocaleLowerCase('pt-BR')
        .includes(search);
    })
    .filter((charge) => {
      if (options.from && charge.due_date < options.from) return false;
      if (options.to && charge.due_date > options.to) return false;
      const state = getChargeState(charge, options.today);
      if (status === 'all') return true;
      if (status === 'open') return !charge.paid_at;
      if (status === 'late') return state === 'due' || state === 'late';
      if (status === 'attention') return state === 'soon' || state === 'due' || state === 'late';
      return state === status;
    })
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
}

export function getReminderGroups(charges, today = new Date()) {
  const dueSoon = [];
  const urgent = [];
  for (const charge of charges) {
    const state = getChargeState(charge, today);
    if (state === 'soon') dueSoon.push(charge);
    if (state === 'due' || state === 'late') urgent.push(charge);
  }
  return { dueSoon, urgent };
}

export function validateChargeInput(input) {
  const amount = Number(input.amount);
  if (!input.clientId) return 'Selecione um cliente.';
  if (!input.description || input.description.length > 90) return 'Informe uma descrição de até 90 caracteres.';
  if (!Number.isFinite(amount) || amount <= 0 || amount > 999999999) return 'Informe um valor válido.';
  if (!Number.isFinite(isoDayNumber(input.dueDate))) return 'Informe uma data de vencimento válida.';
  return null;
}

export function validateClientInput(input) {
  const name = input.name?.trim() || '';
  const email = input.email?.trim() || '';
  const phone = input.phone?.trim() || '';
  if (!name || name.length > 100) return 'Informe o nome do cliente (até 100 caracteres).';
  if (email.length > 254 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return 'Informe um e-mail válido.';
  if (phone.length > 30) return 'O telefone deve ter até 30 caracteres.';
  return null;
}
