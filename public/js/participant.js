(() => {
  const api = window.AppApi;
  const {
    escapeHtml,
    formatDate,
    formatTime,
    formatDateTime,
    formatCountdown,
    statusBadgeHtml,
    renderIcons,
    showToast,
    dayName
  } = window.AppUtils;

  const state = {
    user: null,
    participant: null,
    activeSession: null,
    myRecord: null,
    serverOffsetMs: 0,
    bannerTimer: null,
    html5QrCode: null,
    isScanning: false,
    isSubmittingScan: false
  };

  function syncServerTime(serverTimeIso) {
    if (!serverTimeIso) return;
    const ms = new Date(serverTimeIso).getTime();
    if (!Number.isNaN(ms)) state.serverOffsetMs = ms - Date.now();
  }

  function serverNowMs() {
    return Date.now() + state.serverOffsetMs;
  }

  // --- Load Dashboard Data ---
  async function loadDashboard() {
    try {
      const [myData, statusData] = await Promise.all([
        api.get('/api/attendance/my'),
        api.get('/api/sessions/current-status')
      ]);

      syncServerTime(statusData.serverTime);
      state.participant = myData.participant;
      state.activeSession = statusData.activeSession;
      state.myRecord = statusData.myRecord;

      renderProfileAndWelcome(myData.participant, myData.program);
      renderSummary(myData.summary);
      renderProgramInfo(myData.program);
      renderHistory(myData.history);
      renderLiveSessionBanner();
      renderIcons();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderProfileAndWelcome(p, program) {
    document.getElementById('headerOrgName').textContent = program.organizationName || 'WeeklyQR';
    document.getElementById('welcomeHeading').textContent = `Welcome, ${p.fullName}`;
    document.getElementById('welcomeSub').textContent =
      `You are enrolled in ${program.programName}. Scan the session QR code within 10 minutes of start to be marked Present.`;
    document.getElementById('badgeParticipantCode').textContent = p.participantCode;
    document.getElementById('badgeDepartment').textContent = p.department || 'General';

    document.getElementById('profileInfoBody').innerHTML = `
      <div class="detail-row">
        <span class="detail-key">Full Name</span>
        <span class="detail-value">${escapeHtml(p.fullName)}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Participant ID</span>
        <span class="detail-value mono">${escapeHtml(p.participantCode)}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Email</span>
        <span class="detail-value">${escapeHtml(p.email)}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Department / Group</span>
        <span class="detail-value">${p.department ? escapeHtml(p.department) : '—'}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Account Status</span>
        <span class="detail-value"><span class="badge badge-present">Active</span></span>
      </div>
    `;
  }

  function renderSummary(s) {
    document.getElementById('sumPresent').textContent = s.present;
    document.getElementById('sumLate').textContent = s.late;
    document.getElementById('sumAbsent').textContent = s.absent;
    document.getElementById('sumRate').textContent = s.attendanceRate !== null ? `${s.attendanceRate}%` : '—';
  }

  function renderProgramInfo(program) {
    document.getElementById('programInfoBody').innerHTML = `
      <div class="detail-row">
        <span class="detail-key">Program</span>
        <span class="detail-value">${escapeHtml(program.programName)}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Weekly Schedule</span>
        <span class="detail-value">Every ${dayName(program.scheduledDay)} at ${escapeHtml(program.scheduledTime)}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Next Session</span>
        <span class="detail-value">${formatDateTime(program.nextSessionAt)}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Location</span>
        <span class="detail-value">${escapeHtml(program.location || 'Main Hall')}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Attendance Window</span>
        <span class="detail-value">0–10m Present &middot; 10–20m Late</span>
      </div>
    `;
  }

  function renderHistory(records) {
    const wrap = document.getElementById('participantHistoryWrap');
    document.getElementById('historyCountBadge').textContent = `${records.length} session(s)`;

    if (!records || records.length === 0) {
      wrap.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><i data-lucide="calendar-check"></i></div>
          <h3>No Attendance Records Yet</h3>
          <p style="margin-bottom:0;">Your weekly attendance history will appear here after you scan your first session QR code.</p>
        </div>
      `;
      return;
    }

    wrap.innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Session</th>
            <th>Status</th>
            <th>Scan Time</th>
          </tr>
        </thead>
        <tbody>
          ${records.map((r) => `
            <tr>
              <td>${formatDate(r.session?.startedAt || r.createdAt)}</td>
              <td>
                <div style="font-weight:500;">${escapeHtml(r.session?.title || 'Weekly Session')}</div>
                <div class="mono text-muted" style="font-size:11px;">${escapeHtml(r.session?.sessionCode || '')}</div>
              </td>
              <td>${statusBadgeHtml(r.status)}</td>
              <td class="text-secondary">${r.scanTimestamp ? formatTime(r.scanTimestamp) : 'Not scanned'}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  }

  function renderLiveSessionBanner() {
    if (state.bannerTimer) {
      clearInterval(state.bannerTimer);
      state.bannerTimer = null;
    }

    const banner = document.getElementById('liveSessionBanner');
    const session = state.activeSession;

    if (!session) {
      banner.classList.add('hidden');
      return;
    }

    banner.classList.remove('hidden');
    document.getElementById('bannerSessionCode').textContent = session.sessionCode;
    document.getElementById('bannerSessionTitle').textContent = session.title;

    const badge = document.getElementById('bannerSessionBadge');
    badge.className = `badge ${session.displayStatus === 'Closing Soon' ? 'badge-closing' : 'badge-active'}`;
    badge.textContent = session.displayStatus;

    const actionArea = document.getElementById('bannerActionArea');
    if (state.myRecord) {
      actionArea.innerHTML = `
        <div style="display:flex; align-items:center; gap:8px;">
          <span class="text-secondary" style="font-size:12px;">Checked in:</span>
          ${statusBadgeHtml(state.myRecord.status)}
        </div>
      `;
    } else {
      actionArea.innerHTML = `
        <button id="bannerScanBtn" class="btn btn-primary">
          <i data-lucide="camera"></i>
          <span>Scan Session QR</span>
        </button>
      `;
      document.getElementById('bannerScanBtn').addEventListener('click', openScannerModal);
    }

    const updateBannerTick = () => {
      const remaining = Math.max(0, new Date(session.expiresAt).getTime() - serverNowMs());
      if (remaining <= 0) {
        clearInterval(state.bannerTimer);
        state.bannerTimer = null;
        loadDashboard();
        return;
      }
      document.getElementById('bannerSessionTimeText').textContent =
        `Session closes in ${formatCountdown(remaining)} (${formatDateTime(session.expiresAt)})`;
    };

    updateBannerTick();
    state.bannerTimer = setInterval(updateBannerTick, 1000);
  }

  // --- Camera QR Scanner & Confirmation Screens ---
  const scannerModal = document.getElementById('scannerModal');
  const cameraView = document.getElementById('cameraView');
  const scanResultPanel = document.getElementById('scanResultPanel');
  const cameraErrorAlert = document.getElementById('cameraErrorAlert');
  const cameraErrorText = document.getElementById('cameraErrorText');
  const cameraSelectWrap = document.getElementById('cameraSelectWrap');
  const cameraSelect = document.getElementById('cameraSelect');

  async function stopCamera() {
    if (state.html5QrCode && state.isScanning) {
      try {
        await state.html5QrCode.stop();
      } catch (_err) {}
    }
    state.isScanning = false;
  }

  async function startCameraWithDevice(cameraIdOrConfig) {
    await stopCamera();
    cameraErrorAlert.classList.add('hidden');

    if (!state.html5QrCode) {
      state.html5QrCode = new window.Html5Qrcode('qr-reader');
    }

    try {
      await state.html5QrCode.start(
        cameraIdOrConfig,
        {
          fps: 10,
          qrbox: { width: 240, height: 240 },
          aspectRatio: 1.0
        },
        onQrDecoded,
        () => {}
      );
      state.isScanning = true;
    } catch (err) {
      cameraErrorText.textContent =
        err && err.message
          ? `Camera unavailable: ${err.message}. Please allow camera access in your browser.`
          : 'Unable to access device camera. Please grant camera permission and try again.';
      cameraErrorAlert.classList.remove('hidden');
    }
  }

  async function openScannerModal() {
    state.isSubmittingScan = false;
    cameraView.classList.remove('hidden');
    scanResultPanel.classList.add('hidden');
    cameraErrorAlert.classList.add('hidden');
    document.getElementById('scannerModalTitle').textContent = 'Scan Session QR Code';
    scannerModal.classList.remove('hidden');
    renderIcons();

    if (typeof window.Html5Qrcode !== 'function') {
      cameraErrorText.textContent = 'QR scanner library failed to load.';
      cameraErrorAlert.classList.remove('hidden');
      return;
    }

    try {
      const devices = await window.Html5Qrcode.getCameras();
      if (!devices || devices.length === 0) {
        cameraErrorText.textContent = 'No camera detected on this device.';
        cameraErrorAlert.classList.remove('hidden');
        return;
      }

      if (devices.length > 1) {
        cameraSelect.innerHTML = devices
          .map((d, i) => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.label || `Camera ${i + 1}`)}</option>`)
          .join('');
        // Prefer back/environment camera if labeled
        const backCam = devices.find((d) => /back|rear|environment/i.test(d.label || ''));
        if (backCam) cameraSelect.value = backCam.id;
        cameraSelectWrap.classList.remove('hidden');
      } else {
        cameraSelectWrap.classList.add('hidden');
      }

      const selectedId = cameraSelect.value || devices[0].id;
      await startCameraWithDevice(selectedId);
    } catch (err) {
      // Fallback to facingMode environment if getCameras fails before permission
      await startCameraWithDevice({ facingMode: 'environment' });
    }
  }

  cameraSelect.addEventListener('change', () => {
    if (cameraSelect.value) {
      startCameraWithDevice(cameraSelect.value);
    }
  });

  async function closeScannerModal() {
    await stopCamera();
    scannerModal.classList.add('hidden');
  }

  document.getElementById('openScannerBtn').addEventListener('click', openScannerModal);
  document.getElementById('closeScannerModalBtn').addEventListener('click', closeScannerModal);
  document.getElementById('doneResultBtn').addEventListener('click', closeScannerModal);
  document.getElementById('scanAgainBtn').addEventListener('click', openScannerModal);

  async function onQrDecoded(decodedText) {
    if (state.isSubmittingScan) return;
    state.isSubmittingScan = true;
    await stopCamera();

    try {
      const res = await api.post('/api/attendance/scan', { qrPayload: decodedText });
      showOutcomeScreen(res.status === 'Late' ? 'late' : 'present', {
        title: `Attendance Recorded — ${res.status}`,
        message: res.status === 'Present'
          ? 'You scanned within the 10-minute on-time window.'
          : 'You scanned after 10 minutes and before the 20-minute session deadline.',
        meta: `${res.record.sessionTitle} • ${formatTime(res.record.scanTimestamp)}`,
        allowRetry: false
      });
      await loadDashboard();
    } catch (err) {
      const code = err.data?.code;
      if (code === 'ALREADY_REGISTERED') {
        showOutcomeScreen('already', {
          title: 'Your attendance has already been recorded',
          message: err.data?.record?.status
            ? `Your attendance for this session was already recorded as ${err.data.record.status}.`
            : 'Duplicate attendance submissions are not permitted for the same session.',
          meta: err.data?.record?.scanTimestamp ? `Recorded at ${formatTime(err.data.record.scanTimestamp)}` : '',
          allowRetry: false
        });
        await loadDashboard();
      } else if (code === 'SESSION_CLOSED') {
        showOutcomeScreen('closed', {
          title: 'This attendance session has ended',
          message: 'The 20-minute QR availability window has closed. Participants who did not scan before the deadline are marked Absent.',
          meta: err.data?.session?.title || '',
          allowRetry: false
        });
        await loadDashboard();
      } else {
        showOutcomeScreen('invalid', {
          title: 'Invalid QR Code',
          message: err.message || 'The scanned QR code is not a valid session code.',
          meta: '',
          allowRetry: true
        });
      }
    }
  }

  function showOutcomeScreen(variant, { title, message, meta, allowRetry }) {
    cameraView.classList.add('hidden');
    scanResultPanel.classList.remove('hidden');
    document.getElementById('scannerModalTitle').textContent = 'Scan Result';

    const iconEl = document.getElementById('scanResultIcon');
    iconEl.className = `confirm-icon ${variant}`;

    const iconMap = {
      present: 'check-circle-2',
      late: 'clock',
      already: 'info',
      closed: 'x-circle',
      invalid: 'alert-triangle'
    };
    iconEl.innerHTML = `<i data-lucide="${iconMap[variant] || 'info'}"></i>`;

    document.getElementById('scanResultTitle').textContent = title;
    document.getElementById('scanResultMessage').textContent = message;
    document.getElementById('scanResultMeta').textContent = meta || '';
    document.getElementById('scanAgainBtn').classList.toggle('hidden', !allowRetry);

    renderIcons();
  }

  // --- Password & Logout ---
  const passModal = document.getElementById('participantPasswordModal');
  document.getElementById('openPasswordModalBtn').addEventListener('click', () => {
    document.getElementById('participantPasswordForm').reset();
    passModal.classList.remove('hidden');
  });
  document.getElementById('closePassModalBtn').addEventListener('click', () => passModal.classList.add('hidden'));
  document.getElementById('cancelPassModalBtn').addEventListener('click', () => passModal.classList.add('hidden'));

  document.getElementById('participantPasswordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api.put('/api/auth/change-password', {
        currentPassword: document.getElementById('partCurrPass').value,
        newPassword: document.getElementById('partNewPass').value
      });
      passModal.classList.add('hidden');
      showToast('Password updated successfully.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('participantLogoutBtn').addEventListener('click', async () => {
    await stopCamera();
    await api.post('/api/auth/logout');
    window.location.replace('/');
  });

  // --- Socket.IO Real-Time (with polling fallback for serverless hosts) ---
  let participantSocket = null;
  function initSocket() {
    setInterval(() => {
      if (participantSocket && participantSocket.connected) return;
      loadDashboard();
    }, 10000);
    if (typeof window.io !== 'function') return;
    participantSocket = window.io({ transports: ['websocket', 'polling'] });
    participantSocket.on('session:started', () => loadDashboard());
    participantSocket.on('session:closed', () => loadDashboard());
  }

  // --- Bootstrap ---
  async function init() {
    try {
      const me = await api.get('/api/auth/me');
      if (!me.user || me.user.role !== 'participant') {
        window.location.replace('/');
        return;
      }
      state.user = me.user;
      initSocket();
      await loadDashboard();
    } catch (_err) {
      window.location.replace('/');
    }
  }

  init();
})();
