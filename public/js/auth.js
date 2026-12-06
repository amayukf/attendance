(() => {
  const { renderIcons } = window.AppUtils;
  const api = window.AppApi;

  const loadingCard = document.getElementById('authLoadingCard');
  const setupCard = document.getElementById('setupCard');
  const loginCard = document.getElementById('loginCard');

  const setupForm = document.getElementById('setupForm');
  const setupAlert = document.getElementById('setupAlert');
  const setupAlertText = document.getElementById('setupAlertText');

  const loginForm = document.getElementById('loginForm');
  const loginAlert = document.getElementById('loginAlert');
  const loginAlertText = document.getElementById('loginAlertText');

  function redirectByRole(user) {
    if (user.role === 'admin') {
      window.location.replace('/admin');
    } else {
      window.location.replace('/participant');
    }
  }

  async function init() {
    renderIcons();
    try {
      // Check if user already has a valid session
      const me = await api.get('/api/auth/me');
      if (me && me.user) {
        redirectByRole(me.user);
        return;
      }
    } catch (_err) {
      // Not authenticated yet, proceed to setup/login check
    }

    try {
      const status = await api.get('/api/auth/setup-status');
      loadingCard.classList.add('hidden');
      if (status.needsAdminSetup) {
        setupCard.classList.remove('hidden');
      } else {
        loginCard.classList.remove('hidden');
      }
      renderIcons();
    } catch (err) {
      loadingCard.innerHTML = `<div class="alert alert-error"><span>Unable to connect to server: ${window.AppUtils.escapeHtml(err.message)}</span></div>`;
    }
  }

  setupForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    setupAlert.classList.add('hidden');

    const name = document.getElementById('setupName').value.trim();
    const email = document.getElementById('setupEmail').value.trim();
    const password = document.getElementById('setupPassword').value;
    const confirm = document.getElementById('setupConfirmPassword').value;

    if (password !== confirm) {
      setupAlertText.textContent = 'Passwords do not match.';
      setupAlert.classList.remove('hidden');
      return;
    }

    const btn = document.getElementById('setupSubmitBtn');
    btn.disabled = true;
    try {
      const res = await api.post('/api/auth/setup-admin', { name, email, password });
      redirectByRole(res.user);
    } catch (err) {
      setupAlertText.textContent = err.message;
      setupAlert.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  });

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginAlert.classList.add('hidden');

    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value;
    const btn = document.getElementById('loginSubmitBtn');
    btn.disabled = true;

    try {
      const res = await api.post('/api/auth/login', { email, password });
      redirectByRole(res.user);
    } catch (err) {
      loginAlertText.textContent = err.message;
      loginAlert.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  });

  init();
})();
