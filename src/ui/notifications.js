// Toasts e indicador de salvamento na nuvem.

// action: { label, run } põe um botão no aviso (ex.: Desfazer) e o deixa mais tempo na tela
export function showToast(msg, type = 'ok', action) {
  const t = document.getElementById('toast');
  const icon = document.getElementById('toast-icon');
  document.getElementById('toast-msg').textContent = msg;
  t.className = 'show ' + type;
  icon.textContent = type === 'ok' ? '✓' : type === 'err' ? '✗' : 'ℹ';
  t.querySelector('.toast-act')?.remove();
  if (action) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'toast-act'; b.textContent = action.label;
    b.onclick = () => { b.remove(); t.classList.remove('show'); action.run(); };
    t.appendChild(b);
  }
  const ms = action ? 9000 : 3000;
  t.style.setProperty('--toast-dur', `${ms}ms`);
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), ms);
}

export function showCloudSaving(show) {
  const el = document.getElementById('cloud-saving');
  if (el) el.style.display = show ? 'flex' : 'none';
}
