import { createClient } from '@supabase/supabase-js';

const REMINDER_DAYS = 3;
const ALERT_KEY = 'contacerta.last-alert.v1';
const byId = (id) => document.getElementById(id);
const elements = {
  authScreen: byId('auth-screen'),
  appShell: byId('app-shell'),
  authMessage: byId('auth-message'),
  loginForm: byId('login-form'),
  loginButton: byId('login-button'),
  chargesList: byId('charges-list'),
  emptyState: byId('empty-state'),
  emptyTitle: byId('empty-title'),
  emptyDescription: byId('empty-description'),
  chargeDialog: byId('charge-dialog'),
  chargeForm: byId('charge-form'),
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
let charges = [];
let toastTimer;
let sessionGeneration = 0;
let activeUserId = null;
let loadingUserId = null;

function showAuthMessage(message, isError = false) {
  elements.authMessage.textContent = message;
  elements.authMessage.classList.toggle('error', isError);
}

function showInviteMessage(message, isError = false) {
  elements.inviteMessage.textContent = message;
  elements.inviteMessage.classList.toggle('error', isError);
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elements.toast.classList.remove('show'), 3000);
}

function dateFromInput(value) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function dateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function dayDifference(dateString) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((dateFromInput(dateString) - today) / 86400000);
}

function chargeState(charge) {
  if (charge.paid_at) return 'paid';
  const days = dayDifference(charge.due_date);
  if (days < 0) return 'late';
  if (days === 0) return 'due';
  if (days <= REMINDER_DAYS) return 'soon';
  return 'open';
}

function formatCurrency(amount) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(amount));
}

function formatDate(dateString) {
  return dateFromInput(dateString).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).replace('.', '');
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function initials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toLocaleUpperCase('pt-BR');
}

function dateCaption(charge, state) {
  const days = dayDifference(charge.due_date);
  if (state === 'paid') return 'Pagamento recebido';
  if (days < 0) return `${Math.abs(days)} ${Math.abs(days) === 1 ? 'dia' : 'dias'} em atraso`;
  if (days === 0) return 'Vence hoje';
  if (days <= REMINDER_DAYS) return `Vence em ${days} ${days === 1 ? 'dia' : 'dias'}`;
  return '';
}

function rowMarkup(charge) {
  const state = chargeState(charge);
  const stateLabel = { open: 'Em dia', soon: 'Vence em breve', due: 'Vence hoje', late: 'Em atraso', paid: 'Pago' }[state];
  const caption = dateCaption(charge, state);
  const toggleLabel = state === 'paid' ? 'Reabrir cobrança' : 'Marcar como paga';
  return `<tr class="charge-row-${state}">
    <td><div class="customer-cell"><span class="customer-initial">${escapeHtml(initials(charge.customer))}</span><span><span class="customer-name">${escapeHtml(charge.customer)}</span><span class="customer-meta">${state === 'paid' ? 'Cliente' : 'A receber'}</span></span></div></td>
    <td class="description-cell" title="${escapeHtml(charge.description || 'Cobrança')}">${escapeHtml(charge.description || 'Cobrança')}</td>
    <td><span class="due-date">${formatDate(charge.due_date)}</span>${caption ? `<span class="due-note">${escapeHtml(caption)}</span>` : ''}</td>
    <td class="amount-cell">${formatCurrency(charge.amount)}</td>
    <td><span class="status-pill status-${state}">${stateLabel}</span></td>
    <td><span class="row-actions">
      <button class="icon-button" type="button" data-action="toggle" data-id="${escapeHtml(charge.id)}" aria-label="${toggleLabel}" title="${toggleLabel}">${state === 'paid' ? '↶' : '✓'}</button>
      <button class="icon-button" type="button" data-action="edit" data-id="${escapeHtml(charge.id)}" aria-label="Editar cobrança" title="Editar">✎</button>
      <button class="icon-button delete" type="button" data-action="delete" data-id="${escapeHtml(charge.id)}" aria-label="Excluir cobrança" title="Excluir">×</button>
    </span></td>
  </tr>`;
}

function render() {
  const search = byId('search-input').value.trim().toLocaleLowerCase('pt-BR');
  const filter = byId('status-filter').value;
  const visibleCharges = charges
    .filter((charge) => !search || `${charge.customer} ${charge.description || ''}`.toLocaleLowerCase('pt-BR').includes(search))
    .filter((charge) => filter === 'all' ||
      (filter === 'open' ? !charge.paid_at :
        filter === 'late' ? ['due', 'late'].includes(chargeState(charge)) : chargeState(charge) === filter))
    .sort((a, b) => a.due_date.localeCompare(b.due_date));

  elements.chargesList.innerHTML = visibleCharges.map(rowMarkup).join('');
  elements.chargesList.closest('table').hidden = visibleCharges.length === 0;
  elements.emptyState.classList.toggle('visible', visibleCharges.length === 0);
  if (charges.length === 0) {
    elements.emptyTitle.textContent = 'Tudo pronto para começar';
    elements.emptyDescription.textContent = 'Adicione a primeira cobrança para acompanhar os pagamentos da equipe.';
    byId('empty-add-button').hidden = false;
  } else {
    elements.emptyTitle.textContent = search || filter !== 'all' ? 'Nenhuma cobrança encontrada' : 'Nenhuma cobrança por aqui';
    elements.emptyDescription.textContent = search || filter !== 'all' ? 'Tente ajustar a busca ou o filtro selecionado.' : 'Cadastre uma nova cobrança para acompanhar os recebimentos.';
    byId('empty-add-button').hidden = Boolean(search || filter !== 'all');
  }
  byId('results-count').textContent = `Mostrando ${visibleCharges.length} ${visibleCharges.length === 1 ? 'cobrança' : 'cobranças'}`;
  byId('nav-count').textContent = String(charges.filter((charge) => !charge.paid_at).length);
  renderStats();
  updateNotificationButton();
  checkReminders();
}

function renderStats() {
  const open = charges.filter((charge) => !charge.paid_at);
  const soon = open.filter((charge) => chargeState(charge) === 'soon');
  const late = open.filter((charge) => ['due', 'late'].includes(chargeState(charge)));
  const now = new Date();
  const paid = charges.filter((charge) => {
    if (!charge.paid_at) return false;
    const paidAt = new Date(charge.paid_at);
    return paidAt.getMonth() === now.getMonth() && paidAt.getFullYear() === now.getFullYear();
  });
  const total = (list) => list.reduce((sum, charge) => sum + Number(charge.amount), 0);
  byId('open-total').textContent = formatCurrency(total(open));
  byId('soon-total').textContent = formatCurrency(total(soon));
  byId('late-total').textContent = formatCurrency(total(late));
  byId('paid-total').textContent = formatCurrency(total(paid));
  byId('open-count').textContent = `${open.length} ${open.length === 1 ? 'cobrança' : 'cobranças'}`;
  byId('soon-count').textContent = `${soon.length} ${soon.length === 1 ? 'cobrança' : 'cobranças'}`;
  byId('late-count').textContent = `${late.length} ${late.length === 1 ? 'cobrança' : 'cobranças'}`;
  byId('paid-count').textContent = `${paid.length} ${paid.length === 1 ? 'pagamento' : 'pagamentos'}`;
}

function checkReminders() {
  const dueSoon = charges.filter((charge) => !charge.paid_at && chargeState(charge) === 'soon');
  const overdue = charges.filter((charge) => !charge.paid_at && ['due', 'late'].includes(chargeState(charge)));
  const banner = byId('reminder-banner');
  const visible = dueSoon.length + overdue.length > 0;
  banner.hidden = !visible || sessionStorage.getItem('contacerta.banner-dismissed') === dateKey(new Date());
  if (!visible) return;
  const parts = [];
  if (dueSoon.length) parts.push(`${dueSoon.length} ${dueSoon.length === 1 ? 'pagamento vence' : 'pagamentos vencem'} em até 3 dias`);
  if (overdue.length) parts.push(`${overdue.length} ${overdue.length === 1 ? 'cobrança vence hoje ou está' : 'cobranças vencem hoje ou estão'} em atraso`);
  byId('reminder-title').textContent = overdue.length ? 'Atenção às cobranças pendentes' : 'Lembrete de recebimento';
  byId('reminder-description').textContent = `${parts.join(' · ')}. Confira e entre em contato com seus clientes.`;
  sendBrowserReminder(dueSoon, overdue);
}

function sendBrowserReminder(dueSoon, overdue) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const today = dateKey(new Date());
  if (localStorage.getItem(ALERT_KEY) === today) return;
  const count = dueSoon.length + overdue.length;
  if (!count) return;
  try {
    new Notification(overdue.length ? 'Cobranças precisam de atenção' : 'Pagamentos vencem em breve', {
      body: `${count} ${count === 1 ? 'cliente precisa' : 'clientes precisam'} de acompanhamento. Abra o ContaCerta para conferir.`,
      tag: `contacerta-${today}`,
    });
    localStorage.setItem(ALERT_KEY, today);
  } catch (error) {
    console.error('Não foi possível exibir o aviso do navegador.', error);
  }
}

function updateNotificationButton() {
  const label = byId('notifications-label');
  const button = byId('notifications-button');
  if (!('Notification' in window)) {
    label.textContent = 'Avisos indisponíveis';
    button.disabled = true;
  } else if (Notification.permission === 'granted') {
    label.textContent = 'Avisos ativados';
  } else if (Notification.permission === 'denied') {
    label.textContent = 'Avisos bloqueados';
  } else {
    label.textContent = 'Ativar avisos';
  }
}

function showEmptyAuth(message = '') {
  session = null;
  workspaceId = null;
  role = null;
  charges = [];
  elements.appShell.hidden = true;
  elements.authScreen.hidden = false;
  showAuthMessage(message);
}

async function loadCharges() {
  if (!workspaceId) return false;
  const { data, error } = await supabase
    .from('charges')
    .select('id, workspace_id, customer, description, amount, due_date, paid_at, created_by, created_at')
    .eq('workspace_id', workspaceId)
    .order('due_date', { ascending: true });
  if (error) {
    console.error('Não foi possível carregar as cobranças.', error);
    showToast('Não foi possível atualizar as cobranças. Tente novamente.');
    return false;
  }
  charges = data || [];
  render();
  return true;
}

async function loadInvitations() {
  if (role !== 'owner' || !workspaceId) return;
  const list = byId('invite-list');
  const { data, error } = await supabase
    .from('workspace_invites')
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

async function syncSession(nextSession) {
  const nextUserId = nextSession?.user?.id || null;
  session = nextSession;
  if (!nextUserId) {
    sessionGeneration += 1;
    activeUserId = null;
    loadingUserId = null;
    showEmptyAuth();
    return;
  }
  if (nextUserId === activeUserId && workspaceId) return;
  if (nextUserId === loadingUserId) return;

  const generation = ++sessionGeneration;
  loadingUserId = nextUserId;
  elements.appShell.hidden = true;
  elements.authScreen.hidden = false;
  showAuthMessage('Verificando o acesso da sua equipe…');
  try {
    const { data: accepted, error: inviteError } = await supabase.rpc('accept_workspace_invite');
    if (inviteError) throw inviteError;
    if (generation !== sessionGeneration) return;
    if (accepted !== true) {
      await supabase.auth.signOut();
      if (generation === sessionGeneration) showAuthMessage('Este e-mail não foi autorizado. Peça ao administrador para convidá-lo.', true);
      return;
    }

    const { data: membership, error: memberError } = await supabase
      .from('workspace_members')
      .select('workspace_id, role')
      .eq('user_id', nextUserId)
      .limit(1)
      .maybeSingle();
    if (memberError) throw memberError;
    if (!membership) throw new Error('Membership not found after invitation acceptance.');
    if (generation !== sessionGeneration) return;

    workspaceId = membership.workspace_id;
    role = membership.role;
    activeUserId = nextUserId;
    loadingUserId = null;
    const { data: workspace, error: workspaceError } = await supabase
      .from('workspaces')
      .select('name')
      .eq('id', workspaceId)
      .single();
    if (workspaceError) throw workspaceError;
    workspaceName = workspace.name;
    byId('profile-name').textContent = workspaceName;
    byId('profile-email').textContent = nextSession.user.email || '';
    byId('team-button').hidden = role !== 'owner';
    elements.authScreen.hidden = true;
    elements.appShell.hidden = false;
    showAuthMessage('');
    await loadCharges();
    await loadInvitations();
  } catch (error) {
    console.error('Não foi possível validar o acesso à equipe.', error);
    if (generation !== sessionGeneration) return;
    loadingUserId = null;
    activeUserId = null;
    workspaceId = null;
    role = null;
    elements.appShell.hidden = true;
    elements.authScreen.hidden = false;
    showAuthMessage('Não foi possível validar o acesso. Verifique a configuração e tente novamente.', true);
  }
}

function openChargeForm(charge) {
  elements.chargeForm.reset();
  byId('charge-id').value = charge?.id || '';
  byId('dialog-title').textContent = charge ? 'Editar cobrança' : 'Nova cobrança';
  byId('save-charge-button').textContent = charge ? 'Salvar alterações' : 'Salvar cobrança';
  byId('customer-name').value = charge?.customer || '';
  byId('charge-description').value = charge?.description || '';
  byId('charge-amount').value = charge ? Number(charge.amount).toFixed(2) : '';
  byId('charge-due-date').value = charge?.due_date || dateKey(new Date());
  elements.chargeDialog.showModal();
  byId('customer-name').focus();
}

async function saveCharge(event) {
  event.preventDefault();
  if (!session || !workspaceId) return;
  const customer = byId('customer-name').value.trim();
  const description = byId('charge-description').value.trim();
  const amount = Number(byId('charge-amount').value);
  const dueDate = byId('charge-due-date').value;
  if (!customer || customer.length > 70 || description.length > 90 ||
      !Number.isFinite(amount) || amount <= 0 || amount > 999999999 || !dueDate) {
    showToast('Confira os dados da cobrança e tente novamente.');
    return;
  }
  const chargeId = byId('charge-id').value;
  const values = { customer, description, amount, due_date: dueDate };
  const result = chargeId
    ? await supabase.from('charges').update(values).eq('id', chargeId).eq('workspace_id', workspaceId)
    : await supabase.from('charges').insert({ ...values, workspace_id: workspaceId, created_by: session.user.id });
  if (result.error) {
    console.error('Não foi possível salvar a cobrança.', result.error);
    showToast('Não foi possível salvar. Verifique os dados e tente novamente.');
    return;
  }
  elements.chargeDialog.close();
  showToast(chargeId ? 'Cobrança atualizada.' : 'Cobrança cadastrada.');
  await loadCharges();
}

async function handleChargeAction(event) {
  const button = event.target.closest('button[data-action]');
  if (!button || !workspaceId) return;
  const charge = charges.find((item) => item.id === button.dataset.id);
  if (!charge) return;

  if (button.dataset.action === 'edit') {
    openChargeForm(charge);
    return;
  }
  if (button.dataset.action === 'delete' && !window.confirm(`Excluir a cobrança de ${charge.customer}?`)) return;

  let result;
  if (button.dataset.action === 'toggle') {
    result = await supabase.from('charges')
      .update({ paid_at: charge.paid_at ? null : new Date().toISOString() })
      .eq('id', charge.id)
      .eq('workspace_id', workspaceId);
  } else if (button.dataset.action === 'delete') {
    result = await supabase.from('charges')
      .delete()
      .eq('id', charge.id)
      .eq('workspace_id', workspaceId);
  } else {
    return;
  }
  if (result.error) {
    console.error('Não foi possível atualizar a cobrança.', result.error);
    showToast('Não foi possível atualizar a cobrança.');
    return;
  }
  showToast(button.dataset.action === 'delete' ? 'Cobrança excluída.' :
    charge.paid_at ? 'Cobrança reaberta.' : 'Pagamento marcado como recebido.');
  await loadCharges();
}

async function addInvite(event) {
  event.preventDefault();
  if (role !== 'owner' || !workspaceId || !session) return;
  const email = byId('invite-email').value.trim().toLocaleLowerCase('en-US');
  if (!email || email.length > 254 || !email.includes('@')) {
    showInviteMessage('Informe um e-mail válido.', true);
    return;
  }
  const { error } = await supabase.from('workspace_invites').insert({
    workspace_id: workspaceId,
    email,
    role: 'member',
    created_by: session.user.id,
  });
  if (error) {
    console.error('Não foi possível criar o convite.', error);
    showInviteMessage(error.code === '23505' ? 'Este e-mail já possui convite pendente.' : 'Não foi possível criar o convite.', true);
    return;
  }
  elements.inviteForm.reset();
  showInviteMessage('Convite registrado. Agora convide este e-mail em Autenticação → Usuários no Supabase.');
  await loadInvitations();
}

async function revokeInvite(event) {
  const button = event.target.closest('button[data-invite-id]');
  if (!button || role !== 'owner' || !workspaceId) return;
  const { error } = await supabase.from('workspace_invites')
    .delete()
    .eq('id', button.dataset.inviteId)
    .eq('workspace_id', workspaceId);
  if (error) {
    console.error('Não foi possível revogar o convite.', error);
    showInviteMessage('Não foi possível revogar o convite.', true);
    return;
  }
  showInviteMessage('Convite revogado.');
  await loadInvitations();
}

async function requestLoginLink(event) {
  event.preventDefault();
  if (!supabase) return;
  const email = byId('login-email').value.trim().toLocaleLowerCase('en-US');
  if (!email) return;
  elements.loginButton.disabled = true;
  showAuthMessage('Enviando link de acesso…');
  try {
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: window.location.origin,
        shouldCreateUser: false,
      },
    });
    if (error) throw error;
    showAuthMessage('Se a conta estiver ativa, você receberá um link seguro por e-mail.');
  } catch (error) {
    console.error('Não foi possível enviar o link de acesso.', error);
    showAuthMessage('Não foi possível enviar o link. Confirme se sua conta foi convidada e tente novamente.', true);
  } finally {
    elements.loginButton.disabled = false;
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
byId('close-dialog').addEventListener('click', () => elements.chargeDialog.close());
byId('cancel-dialog').addEventListener('click', () => elements.chargeDialog.close());
byId('search-input').addEventListener('input', render);
byId('status-filter').addEventListener('change', render);
byId('view-reminders').addEventListener('click', () => {
  byId('status-filter').value = 'soon';
  render();
  byId('cobrancas').scrollIntoView({ behavior: 'smooth' });
});
byId('dismiss-reminder').addEventListener('click', () => {
  sessionStorage.setItem('contacerta.banner-dismissed', dateKey(new Date()));
  byId('reminder-banner').hidden = true;
});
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
byId('login-form').addEventListener('submit', requestLoginLink);
elements.chargeForm.addEventListener('submit', saveCharge);
elements.chargesList.addEventListener('click', handleChargeAction);
byId('logout-button').addEventListener('click', signOut);
byId('team-button').addEventListener('click', async () => {
  if (role !== 'owner') return;
  showInviteMessage('');
  elements.teamDialog.showModal();
  await loadInvitations();
});
byId('close-team-dialog').addEventListener('click', () => elements.teamDialog.close());
elements.inviteForm.addEventListener('submit', addInvite);
byId('invite-list').addEventListener('click', revokeInvite);

if (!supabaseUrl || !supabaseKey) {
  elements.loginButton.disabled = true;
  showAuthMessage('O site ainda precisa ser configurado pelo administrador.', true);
} else {
  supabase = createClient(supabaseUrl, supabaseKey, {
    auth: {
      autoRefreshToken: true,
      detectSessionInUrl: true,
      persistSession: true,
    },
  });

  supabase.auth.onAuthStateChange((_event, nextSession) => {
    window.setTimeout(() => { void syncSession(nextSession); }, 0);
  });

  supabase.auth.getSession().then(({ data, error }) => {
    if (error) {
      console.error('Não foi possível recuperar a sessão.', error);
      showAuthMessage('Não foi possível verificar a sessão. Atualize a página.', true);
      return;
    }
    return syncSession(data.session);
  }).catch((error) => {
    console.error('Não foi possível iniciar a sessão.', error);
    showAuthMessage('Não foi possível iniciar. Atualize a página e tente novamente.', true);
  });

  window.setInterval(() => {
    if (workspaceId) void loadCharges();
  }, 30_000);
  window.setInterval(checkReminders, 60_000);
}
