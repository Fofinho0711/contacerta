(() => {
  const message = document.getElementById('export-message');
  let charges;
  try {
    const stored = localStorage.getItem('contacerta.charges.v1');
    charges = stored ? JSON.parse(stored) : [];
    if (!Array.isArray(charges)) throw new Error('Stored data is not a list.');
  } catch (error) {
    console.error('Could not read the local billing backup.', error);
    message.textContent = 'Não foi possível ler os dados deste navegador. Nenhuma informação foi alterada.';
    message.classList.add('error');
  }

  document.getElementById('export-button').addEventListener('click', () => {
    if (!charges) return;
    const payload = {
      format: 'contacerta-legacy-v1',
      exportedAt: new Date().toISOString(),
      charges,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `contacerta-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    message.classList.remove('error');
    message.textContent = `${charges.length} cobranças exportadas. Os dados originais continuam neste navegador.`;
  });
})();
