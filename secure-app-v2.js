import { createClient } from '@supabase/supabase-js';
import { filterCharges, getChargeState, getReminderGroups, validateChargeInput, validateClientInput } from './domain.js';

const byId = (id) => document.getElementById(id);
const element = {
  authScreen: byId('auth-screen'),
  appShell: byId('app-shell'),
  authMessage: byId('auth-message'),
  loginButton: byId('login-button'),
  chargeDialog: byId('charge-dialog'),
  chargeForm: byId('charge-form'),
  clientDialog: byId('client-dialog'),
  clientForm: byId('client-form'),
  teamDialog: byId('team-dialog'),
  inviteMessage: byId('invite-message'),
  inviteForm: byId('invite-form'),
  toast: byId('toast'),
};
const { VITE_SUPABASE_URL: supabaseUrl, VITE_SUPABASE_ANON_KEY: supabaseKey } = import.meta.env;
let supabase;
let session = null;
let workspaceId = null;
let workspaceName = 'Meu negócio';
let role = null;
let clients = [];
let charges = [];
let payments = [];
let toastTimer;
let sessionGeneration = 0;
let activeUserId = null;
let loadingUserId = null;
let dataGeneration = 0;
let authFailureMessage = '';

function showAuthMessage(message, isError = false) {
  element.authMessage.textContent = message;
  element.authMessage.classList.toggle('error', isError);
}

function showInviteMessage(message, isError = false) {
  element.inviteMessage.textContent = message;
  element.inviteMessage.classList.toggle('error', isError);
}

function showToast(message) {
  element.toast.textContent = message;
  element.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.toast.classList.remove('show'), 3000);
}

function dateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatCurrency(value) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value));
}

function formatDate(value, options = { day: '2-digit', month: 'short', year: 'numeric' }) {
  return new Date(`${value}T12:00:00`).toLocaleDateString('pt-BR', options).replace('.', '');
}

function formatTimestamp(value) {
  return new Date(value).toLocaleString('pt-BR', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).replace('.', '');
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function initials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toLocaleUpperCase('pt-BR');
}

function activeCharges() {
  return charges.filter((charge) => !charge.archived_at);
}

async function fetchRows(queryFactory, maxRows = Number.POSITIVE_INFINITY) {
  const pageSize = 500;
  const rows = [];
  while (rows.length < maxRows) {
    const requested = Math.min(pageSize, maxRows - rows.length);
    const { data, error } = await queryFactory().range(rows.length, rows.length + requested - 1);
    if (error) return { data: null, error };
    const page = data || [];
    rows.push(...page);
    if (page.length < requested) break;
  }
  return { data: rows, error: null };
}

function clientMap() {
  return new Map(clients.map((client) => [client.id, client]));
}

function clientName(charge) {
  return clientMap().get(charge.client_id)?.name || 'Cliente arquivado';
}

function rowMarkup(charge) {
  const state = getChargeState(charge);
  const label = { open: 'Em dia', soon: 'Vence em breve', due: 'Vence hoje', late: 'Em atraso', paid: 'Pago', invalid: 'Data inválida' }[state];
  const toggleLabel = charge.paid_at ? 'Reabrir cobrança' : 'Marcar como paga';
  return `<tr class="charge-row-${state}">
    <td><div class="customer-cell"><span class="customer-initial">${escapeHtml(initials(clientName(charge)))}</span><span><span class="customer-name">${escapeHtml(clientName(charge))}</span><span class="customer-meta">${charge.paid_at ? 'Cliente' : 'A receber'}</span></span></div></td>
    <td class="description-cell" title="${escapeHtml(charge.description)}">${escapeHtml(charge.description)}</td>
    <td><span class="due-date">${formatDate(charge.due_date)}</span>${state === 'late' ? `<span class="due-note">${Math.abs(Math.floor((Date.now() - new Date(`${charge.due_date}T12:00:00`)) / 86400000))} dias em atraso</span>` : state === 'due' ? '<span class="due-note">Vence hoje</span>' : state === 'soon' ? `<span class="due-note">Vence em ${Math.ceil((new Date(`${charge.due_date}T12:00:00`) - new Date(new Date().toDateString())) / 86400000)} dias</span>` : ''}</td>
    <td class="amount-cell">${formatCurrency(charge.amount)}</td>
    <td><span class="status-pill status-${state}">${label}</span></td>
    <td><span class="row-actions">
      <button class="icon-button" type="button" data-action="toggle-payment" data-id="${escapeHtml(charge.id)}" aria-label="${toggleLabel}" title="${toggleLabel}">${charge.paid_at ? '↶' : '✓'}</button>
      <button class="icon-button" type="button" data-action="edit-charge" data-id="${escapeHtml(charge.id)}" aria-label="Editar cobrança" title="Editar">✎</button>
      <button class="icon-button delete" type="button" data-action="archive-charge" data-id="${escapeHtml(charge.id)}" aria-label="Arquivar cobrança" title="Arquivar">×</button>
    </span></td>
  </tr>`;
}

function renderCharges() {
  const clientById = clientMap();
  const visible = filterCharges(activeCharges(), clientById, {
    search: byId('search-input').value,
    status: byId('status-filter').value,
    from: byId('period-from').value,
    to: byId('period-to').value,
  });
  byId('charges-list').innerHTML = visible.map(rowMarkup).join('');
  byId('charges-list').closest('table').hidden = visible.length === 0;
  byId('empty-state').classList.toggle('visible', visible.length === 0);
  byId('empty-title').textContent = charges.length === 0 ? 'Tudo pronto para começar' :
    byId('search-input').value || byId('status-filter').value !== 'all' ? 'Nenhuma cobrança encontrada' : 'Nenhuma cobrança por aqui';
  byId('empty-description').textContent = charges.length === 0
    ? 'Adicione clientes e cobranças para acompanhar os pagamentos da equipe.'
    : 'Tente ajustar a busca, o status ou o período selecionado.';
  byId('empty-add-button').hidden = false;
  byId('results-count').textContent = `Mostrando ${visible.length} ${visible.length === 1 ? 'cobrança' : 'cobranças'}`;
}

function renderClients() {
  const search = byId('client-search').value.trim().toLocaleLowerCase('pt-BR');
  const openCounts = new Map();
  for (const charge of activeCharges()) {
    if (!charge.paid_at) openCounts.set(charge.client_id, (openCounts.get(charge.client_id) || 0) + 1);
  }
  const visible = clients
    .filter((client) => !client.archived_at)
    .filter((client) => !search || `${client.name} ${client.email || ''} ${client.phone || ''}`.toLocaleLowerCase('pt-BR').includes(search))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  byId('clients-list').innerHTML = visible.map((client) => `<tr>
    <td><div class="customer-cell"><span class="customer-initial">${escapeHtml(initials(client.name))}</span><span class="customer-name">${escapeHtml(client.name)}</span></div></td>
    <td>${escapeHtml(client.email || '—')}</td><td>${escapeHtml(client.phone || '—')}</td>
    <td>${openCounts.get(client.id) || 0}</td>
    <td><span class="row-actions">
      <button class="icon-button" type="button" data-action="edit-client" data-id="${escapeHtml(client.id)}" aria-label="Editar cliente" title="Editar">✎</button>
      <button class="icon-button delete" type="button" data-action="archive-client" data-id="${escapeHtml(client.id)}" aria-label="Arquivar cliente" title="Arquivar">×</button>
    </span></td>
  </tr>`).join('');
  byId('clients-list').closest('table').hidden = visible.length === 0;
  byId('clients-empty-state').classList.toggle('visible', visible.length === 0);
  byId('clients-empty-title').textContent = search ? 'Nenhum cliente encontrado' : 'Nenhum cliente cadastrado';
  byId('clients-empty-description').textContent = search
    ? 'Tente outro nome, e-mail ou telefone.'
    : 'Cadastre um cliente para começar a criar cobranças.';
  byId('empty-new-client-button').hidden = search.length > 0;
  byId('clients-results-count').textContent = `${visible.length} ${visible.length === 1 ? 'cliente' : 'clientes'}`;
  byId('client-count').textContent = String(clients.filter((client) => !client.archived_at).length);
}

function renderPayments() {
  const chargeById = new Map(charges.map((charge) => [charge.id, charge]));
  const clientById = clientMap();
  const rows = payments.map((payment) => {
    const charge = chargeById.get(payment.charge_id);
    const client = charge && clientById.get(charge.client_id);
    return `<tr>
      <td>${formatTimestamp(payment.occurred_at)}</td>
      <td>${escapeHtml(client?.name || 'Cliente arquivado')}</td>
      <td>${escapeHtml(charge?.description || 'Cobrança arquivada')}</td>
      <td><span class="status-pill ${payment.event_type === 'payment_received' ? 'status-paid' : 'status-late'}">${payment.event_type === 'payment_received' ? 'Pagamento recebido' : 'Pagamento estornado'}</span></td>
      <td class="amount-cell">${payment.event_type === 'payment_reversed' ? '−' : ''}${formatCurrency(payment.amount)}</td>
    </tr>`;
  }).join('');
  byId('payments-list').innerHTML = rows;
  byId('payments-list').closest('table').hidden = payments.length === 0;
  byId('payments-empty-state').classList.toggle('visible', payments.length === 0);
  byId('payments-results-count').textContent = `${payments.length} ${payments.length === 1 ? 'evento' : 'eventos'}`;
}

function renderStats() {
  const active = activeCharges();
  const open = active.filter((charge) => !charge.paid_at);
  const soon = open.filter((charge) => getChargeState(charge) === 'soon');
  const urgent = open.filter((charge) => ['due', 'late'].includes(getChargeState(charge)));
  const currentMonth = new Date();
  const paid = charges.filter((charge) => {
    if (!charge.paid_at) return false;
    const paidAt = new Date(charge.paid_at);
    return paidAt.getMonth() === currentMonth.getMonth() && paidAt.getFullYear() === currentMonth.getFullYear();
  });
  const total = (list) => list.reduce((sum, charge) => sum + Number(charge.amount), 0);
  byId('open-total').textContent = formatCurrency(total(open));
  byId('soon-total').textContent = formatCurrency(total(soon));
  byId('late-total').textContent = formatCurrency(total(urgent));
  byId('paid-total').textContent = formatCurrency(total(paid));
  byId('open-count').textContent = `${open.length} ${open.length === 1 ? 'cobrança' : 'cobranças'}`;
  byId('soon-count').textContent = `${soon.length} ${soon.length === 1 ? 'cobrança' : 'cobranças'}`;
  byId('late-count').textContent = `${urgent.length} ${urgent.length === 1 ? 'cobrança' : 'cobranças'}`;
  byId('paid-count').textContent = `${paid.length} ${paid.length === 1 ? 'pagamento' : 'pagamentos'}`;
}

function renderClientOptions(selectedId = '') {
  const available = clients
    .filter((client) => !client.archived_at || client.id === selectedId)
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  byId('charge-client').innerHTML = '<option value="">Selecione um cliente</option>' +
    available.map((client) => `<option value="${escapeHtml(client.id)}">${escapeHtml(client.name)}${client.archived_at ? ' (arquivado)' : ''}</option>`).join('');
  byId('charge-client').value = selectedId;
}

function render() {
  renderCharges();
  renderClients();
  renderPayments();
  renderStats();
  renderClientOptions(byId('charge-client').value);
  updateNotificationButton();
  checkReminders();
}

function checkReminders() {
  const { dueSoon, urgent } = getReminderGroups(activeCharges());
  const banner = byId('reminder-banner');
  const hasReminders = dueSoon.length + urgent.length > 0;
  const dismissedKey = `contacerta.banner-dismissed:${workspaceId}`;
  banner.hidden = !hasReminders || sessionStorage.getItem(dismissedKey) === dateKey(new Date());
  if (!hasReminders) return;
  const parts = [];
  if (dueSoon.length) parts.push(`${dueSoon.length} ${dueSoon.length === 1 ? 'pagamento vence' : 'pagamentos vencem'} em até 3 dias`);
  if (urgent.length) parts.push(`${urgent.length} ${urgent.length === 1 ? 'cobrança vence hoje ou está' : 'cobranças vencem hoje ou estão'} em atraso`);
  byId('reminder-title').textContent = urgent.length ? 'Atenção às cobranças pendentes' : 'Lembrete de recebimento';
  byId('reminder-description').textContent = `${parts.join(' · ')}. Confira e entre em contato com seus clientes.`;
  sendBrowserReminder(dueSoon, urgent);
}

function sendBrowserReminder(dueSoon, urgent) {
  if (!('Notification' in window) || Notification.permission !== 'granted' || !workspaceId) return;
  const key = `contacerta.last-alert:${workspaceId}`;
  const today = dateKey(new Date());
  if (localStorage.getItem(key) === today) return;
  const count = dueSoon.length + urgent.length;
  if (!count) return;
  try {
    new Notification(urgent.length ? 'Cobranças precisam de atenção' : 'Pagamentos vencem em breve', {
      body: `${count} ${count === 1 ? 'cliente precisa' : 'clientes precisam'} de acompanhamento. Abra o ContaCerta para conferir.`,
      tag: `contacerta-${workspaceId}-${today}`,
    });
    localStorage.setItem(key, today);
  } catch (error) {
    console.error('Não foi possível exibir o aviso do navegador.', error);
  }
}

function updateNotificationButton() {
  const button = byId('notifications-button');
  const label = byId('notifications-label');
  if (!('Notification' in window)) {
    button.disabled = true;
    label.textContent = 'Avisos indisponíveis';
  } else if (Notification.permission === 'granted') {
    label.textContent = 'Avisos ativados';
  } else if (Notification.permission === 'denied') {
    label.textContent = 'Avisos bloqueados';
  } else {
    label.textContent = 'Ativar avisos';
  }
}

async function loadData() {
  if (!workspaceId) return false;
  const generation = ++dataGeneration;
  const [clientsResult, chargesResult, paymentsResult] = await Promise.all([
    fetchRows(() => supabase.from('clients')
      .select('id, workspace_id, name, email, phone, archived_at, created_by, created_at')
      .eq('workspace_id', workspaceId)
      .order('name', { ascending: true })),
    fetchRows(() => supabase.from('charges')
      .select('id, workspace_id, client_id, description, amount, due_date, paid_at, archived_at, legacy_source_id, created_by, created_at')
      .eq('workspace_id', workspaceId)
      .order('due_date', { ascending: true })),
    fetchRows(() => supabase.from('payment_history')
      .select('id, workspace_id, charge_id, event_type, amount, occurred_at, created_by')
      .eq('workspace_id', workspaceId)
      .order('occurred_at', { ascending: false }), 2000),
  ]);
  if (generation !== dataGeneration) return false;
  const failure = clientsResult.error || chargesResult.error || paymentsResult.error;
  if (failure) {
    console.error('Não foi possível carregar os dados do negócio.', failure);
    showToast('Não foi possível atualizar. Confira o Supabase e tente novamente.');
    return false;
  }
  clients = clientsResult.data || [];
  charges = chargesResult.data || [];
  payments = paymentsResult.data || [];
  render();
  return true;
}

async function loadInvitations() {
  if (role !== 'owner' || !workspaceId) return;
  const list = byId('invite-list');
  const { data, error } = await supabase.from('workspace_invites')
    .select('id, email, created_at')
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: true });
  if (error) {
    console.error('Não foi possível carregar os convites.', error);
    showInviteMessage('Não foi possível carregar os convites.', true);
    return;
  }
  list.replaceChildren();
  if (!data?.length) {
    const empty = document.createElement('p');
    empty.className = 'invite-empty';
    empty.textContent = 'Não há convites pendentes.';
    list.append(empty);
    return;
  }
  for (const invite of data) {
    const item = document.createElement('div');
    item.className = 'invite-item';
    const email = document.createElement('span');
    email.textContent = invite.email;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.dataset.inviteId = invite.id;
    remove.textContent = 'Revogar';
    remove.setAttribute('aria-label', `Revogar convite para ${invite.email}`);
    item.append(email, remove);
    list.append(item);
  }
}

function showSignedOut(message = '', isError = false) {
  session = null;
  workspaceId = null;
  role = null;
  activeUserId = null;
  loadingUserId = null;
  dataGeneration += 1;
  clients = [];
  charges = [];
  payments = [];
  element.appShell.hidden = true;
  element.authScreen.hidden = false;
  const displayMessage = message || authFailureMessage;
  const displayError = isError || Boolean(authFailureMessage);
  authFailureMessage = '';
  showAuthMessage(displayMessage, displayError);
}

async function handleSession(nextSession) {
  const userId = nextSession?.user?.id || null;
  session = nextSession;
  if (!userId) {
    sessionGeneration += 1;
    showSignedOut();
    return;
  }
  if (userId === activeUserId && workspaceId) return;
  if (userId === loadingUserId) return;
  const generation = ++sessionGeneration;
  loadingUserId = userId;
  element.appShell.hidden = true;
  element.authScreen.hidden = false;
  showAuthMessage('Verificando o acesso da sua equipe…');
  try {
    const { data: accepted, error: inviteError } = await supabase.rpc('accept_workspace_invite');
    if (inviteError) throw inviteError;
    if (generation !== sessionGeneration) return;
    if (accepted !== true) {
      loadingUserId = null;
      authFailureMessage = 'Este e-mail não foi autorizado ou ainda não foi verificado.';
      const { error } = await supabase.auth.signOut();
      if (error) {
        console.error('Não foi possível encerrar uma sessão sem autorização.', error);
        showSignedOut(authFailureMessage, true);
      }
      return;
    }

    const { data: membership, error: memberError } = await supabase.from('workspace_members')
      .select('workspace_id, role')
      .eq('user_id', userId)
      .limit(1)
      .maybeSingle();
    if (memberError) throw memberError;
    if (!membership) throw new Error('Membership missing after invitation acceptance.');
    if (generation !== sessionGeneration) return;
    workspaceId = membership.workspace_id;
    role = membership.role;
    activeUserId = userId;
    loadingUserId = null;
    const { data: workspace, error: workspaceError } = await supabase.from('workspaces')
      .select('name')
      .eq('id', workspaceId)
      .single();
    if (workspaceError) throw workspaceError;
    workspaceName = workspace.name;
    byId('profile-name').textContent = workspaceName;
    byId('profile-email').textContent = nextSession.user.email || '';
    byId('workspace-crumb').textContent = workspaceName;
    byId('team-button').hidden = role !== 'owner';
    element.authScreen.hidden = true;
    element.appShell.hidden = false;
    showAuthMessage('');
    await loadData();
    await loadInvitations();
  } catch (error) {
    console.error('Não foi possível validar o acesso à equipe.', error);
    if (generation !== sessionGeneration) return;
    showSignedOut('Não foi possível validar o acesso. Verifique a configuração e tente novamente.', true);
  }
}

function openClientForm(client) {
  element.clientForm.reset();
  byId('client-id').value = client?.id || '';
  byId('client-dialog-title').textContent = client ? 'Editar cliente' : 'Novo cliente';
  byId('save-client-button').textContent = client ? 'Salvar alterações' : 'Salvar cliente';
  byId('client-name').value = client?.name || '';
  byId('client-email').value = client?.email || '';
  byId('client-phone').value = client?.phone || '';
  element.clientDialog.showModal();
  byId('client-name').focus();
}

function openChargeForm(charge) {
  if (!charge && !clients.some((client) => !client.archived_at)) {
    showToast('Cadastre um cliente ativo antes de criar uma cobrança.');
    location.hash = '#clientes';
    return;
  }
  element.chargeForm.reset();
  byId('charge-id').value = charge?.id || '';
  byId('dialog-title').textContent = charge ? 'Editar cobrança' : 'Nova cobrança';
  byId('save-charge-button').textContent = charge ? 'Salvar alterações' : 'Salvar cobrança';
  byId('charge-description').value = charge?.description || '';
  byId('charge-amount').value = charge ? Number(charge.amount).toFixed(2) : '';
  byId('charge-due-date').value = charge?.due_date || dateKey(new Date());
  renderClientOptions(charge?.client_id || '');
  const locked = Boolean(charge?.paid_at);
  byId('charge-client').disabled = locked;
  byId('charge-amount').readOnly = locked;
  byId('charge-form-note').textContent = locked
    ? 'Para alterar o cliente ou valor de uma cobrança paga, reabra-a primeiro.'
    : 'Você receberá um lembrete neste painel até 3 dias antes do vencimento.';
  element.chargeDialog.showModal();
  byId('charge-description').focus();
}

async function saveClient(event) {
  event.preventDefault();
  if (!session || !workspaceId) return;
  const input = {
    name: byId('client-name').value.trim(),
    email: byId('client-email').value.trim().toLocaleLowerCase('en-US') || null,
    phone: byId('client-phone').value.trim() || null,
  };
  const validation = validateClientInput(input);
  if (validation) {
    showToast(validation);
    return;
  }
  const id = byId('client-id').value;
  const result = id
    ? await supabase.from('clients').update(input).eq('id', id).eq('workspace_id', workspaceId).select('id').maybeSingle()
    : await supabase.from('clients').insert({ ...input, workspace_id: workspaceId, created_by: session.user.id });
  if (result.error) {
    console.error('Não foi possível salvar o cliente.', result.error);
    showToast('Não foi possível salvar o cliente.');
    return;
  }
  if (id && !result.data) {
    showToast('O cliente não foi encontrado ou o acesso foi revogado.');
    return;
  }
  element.clientDialog.close();
  showToast(id ? 'Cliente atualizado.' : 'Cliente cadastrado.');
  await loadData();
}

async function saveCharge(event) {
  event.preventDefault();
  if (!session || !workspaceId) return;
  const input = {
    clientId: byId('charge-client').value,
    description: byId('charge-description').value.trim(),
    amount: byId('charge-amount').value,
    dueDate: byId('charge-due-date').value,
  };
  const validation = validateChargeInput(input);
  if (validation) {
    showToast(validation);
    return;
  }
  const id = byId('charge-id').value;
  const values = {
    client_id: input.clientId,
    description: input.description,
    amount: Number(input.amount),
    due_date: input.dueDate,
  };
  const existing = charges.find((charge) => charge.id === id);
  if (existing?.paid_at) {
    values.client_id = existing.client_id;
    values.amount = existing.amount;
  }
  const result = id
    ? await supabase.from('charges').update(values).eq('id', id).eq('workspace_id', workspaceId).select('id').maybeSingle()
    : await supabase.from('charges').insert({ ...values, workspace_id: workspaceId, created_by: session.user.id });
  if (result.error) {
    console.error('Não foi possível salvar a cobrança.', result.error);
    showToast('Não foi possível salvar. Verifique os dados e tente novamente.');
    return;
  }
  if (id && !result.data) {
    showToast('A cobrança não foi encontrada ou o acesso foi revogado.');
    return;
  }
  element.chargeDialog.close();
  showToast(id ? 'Cobrança atualizada.' : 'Cobrança cadastrada.');
  await loadData();
}

async function handleChargeAction(event) {
  const button = event.target.closest('button[data-action]');
  if (!button || !workspaceId) return;
  const charge = charges.find((item) => item.id === button.dataset.id);
  if (!charge) return;
  if (button.dataset.action === 'edit-charge') {
    openChargeForm(charge);
    return;
  }
  if (button.dataset.action === 'archive-charge' &&
      !window.confirm(`Arquivar a cobrança de ${clientName(charge)}? O histórico será preservado.`)) return;
  const action = button.dataset.action;
  const result = action === 'toggle-payment'
    ? await supabase.from('charges').update({ paid_at: charge.paid_at ? null : new Date().toISOString() })
      .eq('id', charge.id).eq('workspace_id', workspaceId).select('id').maybeSingle()
    : action === 'archive-charge'
      ? await supabase.from('charges').update({ archived_at: new Date().toISOString() })
        .eq('id', charge.id).eq('workspace_id', workspaceId).select('id').maybeSingle()
      : null;
  if (!result) return;
  if (result.error) {
    console.error('Não foi possível atualizar a cobrança.', result.error);
    showToast('Não foi possível atualizar a cobrança.');
    return;
  }
  if (!result.data) {
    showToast('A cobrança não foi encontrada ou o acesso foi revogado.');
    return;
  }
  showToast(action === 'archive-charge' ? 'Cobrança arquivada.' :
    charge.paid_at ? 'Cobrança reaberta; estorno registrado no histórico.' : 'Pagamento marcado como recebido.');
  await loadData();
}

async function handleClientAction(event) {
  const button = event.target.closest('button[data-action]');
  if (!button || !workspaceId) return;
  const client = clients.find((item) => item.id === button.dataset.id);
  if (!client) return;
  if (button.dataset.action === 'edit-client') {
    openClientForm(client);
    return;
  }
  if (button.dataset.action !== 'archive-client' ||
      !window.confirm(`Arquivar ${client.name}? As cobranças e o histórico serão preservados.`)) return;
  const { data, error } = await supabase.from('clients')
    .update({ archived_at: new Date().toISOString() })
    .eq('id', client.id)
    .eq('workspace_id', workspaceId)
    .select('id')
    .maybeSingle();
  if (error) {
    console.error('Não foi possível arquivar o cliente.', error);
    showToast('Não foi possível arquivar o cliente.');
    return;
  }
  if (!data) {
    showToast('O cliente não foi encontrado ou o acesso foi revogado.');
    return;
  }
  showToast('Cliente arquivado.');
  await loadData();
}

async function addInvite(event) {
  event.preventDefault();
  if (role !== 'owner' || !workspaceId || !session) return;
  const email = byId('invite-email').value.trim().toLocaleLowerCase('en-US');
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    showInviteMessage('Informe um e-mail válido.', true);
    return;
  }
  const { error } = await supabase.from('workspace_invites').insert({
    workspace_id: workspaceId, email, role: 'member', created_by: session.user.id,
  });
  if (error) {
    console.error('Não foi possível criar o convite.', error);
    showInviteMessage(error.code === '23505' ? 'Este e-mail já possui convite pendente.' : 'Não foi possível criar o convite.', true);
    return;
  }
  element.inviteForm.reset();
  showInviteMessage('Convite registrado. Agora convide este e-mail em Autenticação → Usuários no Supabase.');
  await loadInvitations();
}

async function revokeInvite(event) {
  const button = event.target.closest('button[data-invite-id]');
  if (!button || role !== 'owner' || !workspaceId) return;
  const { error } = await supabase.from('workspace_invites').delete()
    .eq('id', button.dataset.inviteId).eq('workspace_id', workspaceId);
  if (error) {
    console.error('Não foi possível revogar o convite.', error);
    showInviteMessage('Não foi possível revogar o convite.', true);
    return;
  }
  showInviteMessage('Convite revogado.');
  await loadInvitations();
}

function validateLegacyRecords(value) {
  const rows = Array.isArray(value) ? value : value?.format === 'contacerta-legacy-v1' ? value.charges : null;
  if (!Array.isArray(rows) || rows.length > 1000) throw new Error('Arquivo inválido ou com mais de 1000 cobranças.');
  return rows.map((row) => {
    if (!row || typeof row.id !== 'string' || row.id.length > 120 ||
        typeof row.customer !== 'string' || !row.customer.trim() || row.customer.length > 100 ||
        !Number.isFinite(Number(row.amount)) || Number(row.amount) <= 0 ||
        typeof row.dueDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.dueDate) ||
        !['open', 'paid'].includes(row.status)) {
      throw new Error('O arquivo contém uma cobrança inválida; nada foi importado.');
    }
    if (row.paidAt && !Number.isFinite(Date.parse(row.paidAt))) throw new Error('O arquivo contém uma data de pagamento inválida.');
    return {
      id: row.id,
      customer: row.customer.trim(),
      description: typeof row.description === 'string' ? row.description.trim().slice(0, 90) : '',
      amount: Number(row.amount),
      dueDate: row.dueDate,
      status: row.status,
      paidAt: row.paidAt || null,
    };
  });
}

async function importLegacyFile(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file || !workspaceId) return;
  if (file.size > 2 * 1024 * 1024) {
    showToast('O arquivo deve ter no máximo 2 MB.');
    return;
  }
  try {
    const legacyCharges = validateLegacyRecords(JSON.parse(await file.text()));
    if (legacyCharges.length === 0) {
      showToast('O arquivo não contém cobranças para importar.');
      return;
    }
    if (!window.confirm(`Importar até ${legacyCharges.length} cobranças? Os dados antigos não serão apagados. Reimportações ignoram IDs já importados.`)) return;
    const { data, error } = await supabase.rpc('import_legacy_charges', {
      target_workspace: workspaceId,
      payload: legacyCharges,
    });
    if (error) throw error;
    showToast(`${Number(data)} cobranças importadas; os dados locais foram preservados.`);
    await loadData();
  } catch (error) {
    console.error('Não foi possível importar o arquivo de backup.', error);
    showToast(error.message === 'Unexpected end of JSON input' ? 'O arquivo JSON está incompleto ou inválido.' : error.message || 'Falha ao importar o arquivo.');
  }
}

async function requestLoginLink(event) {
  event.preventDefault();
  if (!supabase) return;
  const email = byId('login-email').value.trim().toLocaleLowerCase('en-US');
  element.loginButton.disabled = true;
  showAuthMessage('Enviando link de acesso…');
  try {
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: new URL(import.meta.env.BASE_URL, window.location.origin).href,
        shouldCreateUser: false,
      },
    });
    if (error) throw error;
    showAuthMessage('Se a conta estiver ativa, você receberá um link seguro por e-mail.');
  } catch (error) {
    console.error('Não foi possível enviar o link de acesso.', error);
    showAuthMessage('Não foi possível enviar o link. Confirme se sua conta está ativa e tente novamente.', true);
  } finally {
    element.loginButton.disabled = false;
  }
}

async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) {
    console.error('Não foi possível encerrar a sessão.', error);
    showToast('Não foi possível encerrar a sessão.');
  }
}

byId('today-label').textContent = new Date().toLocaleDateString('pt-BR', {
  weekday: 'long', day: 'numeric', month: 'long',
}).toLocaleUpperCase('pt-BR');
byId('new-charge-button').addEventListener('click', () => openChargeForm());
byId('empty-add-button').addEventListener('click', () => openChargeForm());
byId('new-client-button').addEventListener('click', () => openClientForm());
byId('empty-new-client-button').addEventListener('click', () => openClientForm());
byId('close-dialog').addEventListener('click', () => element.chargeDialog.close());
byId('cancel-dialog').addEventListener('click', () => element.chargeDialog.close());
byId('close-client-dialog').addEventListener('click', () => element.clientDialog.close());
byId('cancel-client-dialog').addEventListener('click', () => element.clientDialog.close());
byId('search-input').addEventListener('input', renderCharges);
byId('status-filter').addEventListener('change', renderCharges);
byId('period-from').addEventListener('change', renderCharges);
byId('period-to').addEventListener('change', renderCharges);
byId('client-search').addEventListener('input', renderClients);
byId('dismiss-reminder').addEventListener('click', () => {
  sessionStorage.setItem(`contacerta.banner-dismissed:${workspaceId}`, dateKey(new Date()));
  byId('reminder-banner').hidden = true;
});
byId('view-reminders').addEventListener('click', () => {
  byId('status-filter').value = 'attention';
  renderCharges();
  byId('cobrancas').scrollIntoView({ behavior: 'smooth' });
});
byId('charges-list').addEventListener('click', handleChargeAction);
byId('clients-list').addEventListener('click', handleClientAction);
element.chargeForm.addEventListener('submit', saveCharge);
element.clientForm.addEventListener('submit', saveClient);
byId('logout-button').addEventListener('click', signOut);
byId('login-form').addEventListener('submit', requestLoginLink);
byId('team-button').addEventListener('click', async () => {
  if (role !== 'owner') return;
  showInviteMessage('');
  element.teamDialog.showModal();
  await loadInvitations();
});
byId('close-team-dialog').addEventListener('click', () => element.teamDialog.close());
element.inviteForm.addEventListener('submit', addInvite);
byId('invite-list').addEventListener('click', revokeInvite);
byId('legacy-import-button').addEventListener('click', () => byId('legacy-import-file').click());
byId('legacy-import-file').addEventListener('change', importLegacyFile);
byId('notifications-button').addEventListener('click', async () => {
  if (!('Notification' in window)) {
    showToast('Este navegador não oferece avisos de notificação.');
    return;
  }
  if (Notification.permission === 'denied') {
    showToast('Avisos bloqueados. Altere a permissão nas configurações do navegador.');
    return;
  }
  try {
    const permission = await Notification.requestPermission();
    updateNotificationButton();
    if (permission === 'granted') {
      showToast('Avisos ativados neste navegador.');
      checkReminders();
    } else {
      showToast('Permissão para avisos não concedida.');
    }
  } catch (error) {
    console.error('Não foi possível solicitar permissão para avisos.', error);
    showToast('Não foi possível ativar os avisos neste navegador.');
  }
});

for (const link of document.querySelectorAll('.nav-link')) {
  link.addEventListener('click', () => {
    document.querySelectorAll('.nav-link').forEach((item) => item.classList.remove('active'));
    link.classList.add('active');
  });
}

if (!supabaseUrl || !supabaseKey) {
  element.loginButton.disabled = true;
  showAuthMessage('O site ainda precisa ser configurado pelo administrador.', true);
} else {
  supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { autoRefreshToken: true, detectSessionInUrl: true, persistSession: true },
  });
  supabase.auth.onAuthStateChange((_event, nextSession) => {
    window.setTimeout(() => { void handleSession(nextSession); }, 0);
  });
  supabase.auth.getSession().then(({ data, error }) => {
    if (error) {
      console.error('Não foi possível recuperar a sessão.', error);
      showAuthMessage('Não foi possível verificar a sessão. Atualize a página.', true);
      return;
    }
    return handleSession(data.session);
  }).catch((error) => {
    console.error('Não foi possível iniciar a sessão.', error);
    showAuthMessage('Não foi possível iniciar. Atualize a página e tente novamente.', true);
  });
  window.setInterval(() => { if (workspaceId) void loadData(); }, 30_000);
  window.setInterval(checkReminders, 60_000);
}
