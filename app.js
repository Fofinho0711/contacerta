(() => {
  const STORAGE_KEY = 'contacerta.charges.v1';
  const ALERT_KEY = 'contacerta.last-alert.v1';
  const REMINDER_DAYS = 3;
  const byId = (id) => document.getElementById(id);
  const elements = {
    chargesList: byId('charges-list'),
    emptyState: byId('empty-state'),
    emptyTitle: byId('empty-title'),
    emptyDescription: byId('empty-description'),
    dialog: byId('charge-dialog'),
    form: byId('charge-form'),
    toast: byId('toast'),
  };
  let charges = loadCharges();
  let toastTimer;

  function loadCharges() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      return Array.isArray(saved) ? saved.filter(isValidCharge) : [];
    } catch (error) {
      console.error('Não foi possível carregar as cobranças salvas.', error);
      return [];
    }
  }

  function isValidCharge(charge) {
    return charge && typeof charge.id === 'string' &&
      typeof charge.customer === 'string' && typeof charge.amount === 'number' &&
      Number.isFinite(charge.amount) && typeof charge.dueDate === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(charge.dueDate) &&
      (charge.status === 'open' || charge.status === 'paid');
  }

  function saveCharges() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(charges));
      render();
      checkReminders();
      return true;
    } catch (error) {
      console.error('Não foi possível salvar as cobranças.', error);
      showToast('Não foi possível salvar. Verifique o espaço disponível no navegador.');
      return false;
    }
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
    if (charge.status === 'paid') return 'paid';
    const days = dayDifference(charge.dueDate);
    if (days < 0) return 'late';
    if (days === 0) return 'due';
    if (days <= REMINDER_DAYS) return 'soon';
    return 'open';
  }

  function formatCurrency(amount) {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(amount);
  }

  function formatDate(dateString) {
    return dateFromInput(dateString).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).replace('.', '');
  }

  function dateCaption(charge, state) {
    const days = dayDifference(charge.dueDate);
    if (state === 'paid') return 'Pagamento recebido';
    if (days < 0) return `${Math.abs(days)} ${Math.abs(days) === 1 ? 'dia' : 'dias'} em atraso`;
    if (days === 0) return 'Vence hoje';
    if (days <= REMINDER_DAYS) return `Vence em ${days} ${days === 1 ? 'dia' : 'dias'}`;
    return '';
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[char]);
  }

  function initials(name) {
    return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toLocaleUpperCase('pt-BR');
  }

  function chargeRow(charge) {
    const state = chargeState(charge);
    const stateLabel = { open: 'Em dia', soon: 'Vence em breve', due: 'Vence hoje', late: 'Em atraso', paid: 'Pago' }[state];
    const caption = dateCaption(charge, state);
    const toggleLabel = state === 'paid' ? 'Reabrir cobrança' : 'Marcar como paga';
    return `<tr class="charge-row-${state}">
      <td><div class="customer-cell"><span class="customer-initial">${escapeHtml(initials(charge.customer))}</span><span><span class="customer-name">${escapeHtml(charge.customer)}</span><span class="customer-meta">${state === 'paid' ? 'Cliente' : 'A receber'}</span></span></div></td>
      <td class="description-cell" title="${escapeHtml(charge.description || 'Cobrança')}">${escapeHtml(charge.description || 'Cobrança')}</td>
      <td><span class="due-date">${formatDate(charge.dueDate)}</span>${caption ? `<span class="due-note">${escapeHtml(caption)}</span>` : ''}</td>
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
        (filter === 'open' ? charge.status === 'open' :
          filter === 'late' ? ['due', 'late'].includes(chargeState(charge)) : chargeState(charge) === filter))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

    elements.chargesList.innerHTML = visibleCharges.map(chargeRow).join('');
    elements.chargesList.closest('table').hidden = visibleCharges.length === 0;
    elements.emptyState.classList.toggle('visible', visibleCharges.length === 0);
    if (charges.length === 0) {
      elements.emptyTitle.textContent = 'Tudo pronto para começar';
      elements.emptyDescription.textContent = 'Adicione sua primeira cobrança para acompanhar os pagamentos e receber lembretes.';
      byId('empty-add-button').hidden = false;
    } else {
      elements.emptyTitle.textContent = search || filter !== 'all' ? 'Nenhuma cobrança encontrada' : 'Nenhuma cobrança por aqui';
      elements.emptyDescription.textContent = search || filter !== 'all' ? 'Tente ajustar a busca ou o filtro selecionado.' : 'Cadastre uma nova cobrança para acompanhar seus recebimentos.';
      byId('empty-add-button').hidden = Boolean(search || filter !== 'all');
    }
    byId('results-count').textContent = `Mostrando ${visibleCharges.length} ${visibleCharges.length === 1 ? 'cobrança' : 'cobranças'}`;
    byId('nav-count').textContent = String(charges.filter((charge) => charge.status === 'open').length);
    renderStats();
    updateNotificationButton();
  }

  function renderStats() {
    const open = charges.filter((charge) => charge.status === 'open');
    const soon = open.filter((charge) => chargeState(charge) === 'soon');
    const late = open.filter((charge) => ['due', 'late'].includes(chargeState(charge)));
    const now = new Date();
    const paid = charges.filter((charge) => {
      if (charge.status !== 'paid' || !charge.paidAt) return false;
      const paidAt = new Date(charge.paidAt);
      return paidAt.getMonth() === now.getMonth() && paidAt.getFullYear() === now.getFullYear();
    });
    const total = (list) => list.reduce((sum, charge) => sum + charge.amount, 0);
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
    const dueSoon = charges.filter((charge) => charge.status === 'open' && chargeState(charge) === 'soon');
    const overdue = charges.filter((charge) => charge.status === 'open' && ['due', 'late'].includes(chargeState(charge)));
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
    const title = overdue.length ? 'Cobranças precisam de atenção' : 'Pagamentos vencem em breve';
    try {
      new Notification(title, {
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
    if (!('Notification' in window)) {
      label.textContent = 'Avisos indisponíveis';
      byId('notifications-button').disabled = true;
      return;
    }
    if (Notification.permission === 'granted') label.textContent = 'Avisos ativados';
    else if (Notification.permission === 'denied') label.textContent = 'Avisos bloqueados';
    else label.textContent = 'Ativar avisos';
  }

  function showToast(message) {
    elements.toast.textContent = message;
    elements.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => elements.toast.classList.remove('show'), 2800);
  }

  function openForm(charge) {
    elements.form.reset();
    byId('charge-id').value = charge?.id || '';
    byId('dialog-title').textContent = charge ? 'Editar cobrança' : 'Nova cobrança';
    byId('save-charge-button').textContent = charge ? 'Salvar alterações' : 'Salvar cobrança';
    byId('customer-name').value = charge?.customer || '';
    byId('charge-description').value = charge?.description || '';
    byId('charge-amount').value = charge ? charge.amount.toFixed(2) : '';
    byId('charge-due-date').value = charge?.dueDate || dateKey(new Date());
    elements.dialog.showModal();
    byId('customer-name').focus();
  }

  byId('new-charge-button').addEventListener('click', () => openForm());
  byId('empty-add-button').addEventListener('click', () => openForm());
  byId('close-dialog').addEventListener('click', () => elements.dialog.close());
  byId('cancel-dialog').addEventListener('click', () => elements.dialog.close());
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

  elements.form.addEventListener('submit', (event) => {
    event.preventDefault();
    const customer = byId('customer-name').value.trim();
    const description = byId('charge-description').value.trim();
    const amount = Number(byId('charge-amount').value);
    const dueDate = byId('charge-due-date').value;
    if (!customer || !Number.isFinite(amount) || amount <= 0 || !dueDate) {
      showToast('Confira os dados da cobrança e tente novamente.');
      return;
    }
    const id = byId('charge-id').value;
    const existing = charges.find((charge) => charge.id === id);
    const updated = {
      id: id || (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`),
      customer,
      description,
      amount,
      dueDate,
      status: existing?.status || 'open',
      paidAt: existing?.paidAt || null,
    };
    if (existing) charges = charges.map((charge) => charge.id === id ? updated : charge);
    else charges.push(updated);
    if (saveCharges()) {
      elements.dialog.close();
      showToast(existing ? 'Cobrança atualizada.' : 'Cobrança cadastrada.');
    }
  });

  elements.chargesList.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const charge = charges.find((item) => item.id === button.dataset.id);
    if (!charge) return;
    if (button.dataset.action === 'edit') {
      openForm(charge);
    } else if (button.dataset.action === 'toggle') {
      if (charge.status === 'open') {
        charge.status = 'paid';
        charge.paidAt = new Date().toISOString();
        showToast('Pagamento marcado como recebido.');
      } else {
        charge.status = 'open';
        charge.paidAt = null;
        showToast('Cobrança reaberta.');
      }
      saveCharges();
    } else if (button.dataset.action === 'delete') {
      if (!window.confirm(`Excluir a cobrança de ${charge.customer}?`)) return;
      charges = charges.filter((item) => item.id !== charge.id);
      if (saveCharges()) showToast('Cobrança excluída.');
    }
  });

  const now = new Date();
  byId('today-label').textContent = now.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }).toLocaleUpperCase('pt-BR');
  render();
  checkReminders();
  window.setInterval(checkReminders, 60_000);
})();
