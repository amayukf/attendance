(() => {
  const api = window.AppApi;
  const {
    escapeHtml,
    formatDate,
    formatTime,
    formatShortTime,
    formatDateTime,
    formatCountdown,
    getInitials,
    statusBadgeHtml,
    renderIcons,
    showToast,
    dayName
  } = window.AppUtils;

  const VIEW_TITLES = {
    overview: 'Overview',
    participants: 'Participants',
    live: 'Live Attendance',
    sessions: 'Attendance Sessions',
    history: 'Attendance History',
    reports: 'Reports',
    settings: 'Settings'
  };

  const state = {
    user: null,
    currentView: 'overview',
    activeSession: null,
    recentScans: [],
    serverOffsetMs: 0,
    countdownInterval: null,
    socket: null,
    participantsCache: [],
    sessionsCache: [],
    historyPage: 1,
    confirmCallback: null
  };

  // --- Navigation & Modals ---
  function openModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('hidden');
    renderIcons();
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  }

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
  });

  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.classList.add('hidden');
    });
  });

  function showConfirm(title, message, proceedLabel, onProceed) {
    document.getElementById('confirmTitle').textContent = title;
    document.getElementById('confirmMessage').textContent = message;
    const btn = document.getElementById('confirmProceedBtn');
    btn.textContent = proceedLabel || 'Confirm';
    state.confirmCallback = onProceed;
    openModal('confirmModal');
  }

  document.getElementById('confirmProceedBtn').addEventListener('click', async () => {
    const cb = state.confirmCallback;
    state.confirmCallback = null;
    closeModal('confirmModal');
    if (typeof cb === 'function') await cb();
  });

  function switchView(viewName) {
    if (!VIEW_TITLES[viewName]) viewName = 'overview';
    state.currentView = viewName;
    window.location.hash = viewName;

    document.querySelectorAll('.nav-item').forEach((item) => {
      item.classList.toggle('active', item.getAttribute('data-view') === viewName);
    });

    document.querySelectorAll('.view-section').forEach((sec) => {
      sec.classList.toggle('hidden', sec.id !== `view-${viewName}`);
    });

    document.getElementById('topbarTitle').textContent = VIEW_TITLES[viewName];

    // Close mobile sidebar if open
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('sidebarBackdrop').classList.remove('open');

    // Load view data
    if (viewName === 'overview') loadOverview();
    else if (viewName === 'participants') loadParticipants();
    else if (viewName === 'live') loadLiveSession();
    else if (viewName === 'sessions') loadSessions();
    else if (viewName === 'history') loadHistoryView();
    else if (viewName === 'reports') loadReportsView();
    else if (viewName === 'settings') loadSettings();
  }

  document.querySelectorAll('.nav-item').forEach((item) => {
    item.addEventListener('click', () => switchView(item.getAttribute('data-view')));
  });

  document.getElementById('mobileMenuBtn').addEventListener('click', () => {
    document.getElementById('sidebar').classList.add('open');
    document.getElementById('sidebarBackdrop').classList.add('open');
  });

  document.getElementById('sidebarBackdrop').addEventListener('click', () => {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('sidebarBackdrop').classList.remove('open');
  });

  // --- Server-synced Clock Helpers ---
  function syncServerTime(serverTimeIso) {
    if (!serverTimeIso) return;
    const serverMs = new Date(serverTimeIso).getTime();
    if (!Number.isNaN(serverMs)) {
      state.serverOffsetMs = serverMs - Date.now();
    }
  }

  function serverNowMs() {
    return Date.now() + state.serverOffsetMs;
  }

  // --- Overview ---
  async function loadOverview() {
    try {
      const data = await api.get('/api/dashboard/overview');
      syncServerTime(data.serverTime);

      const { stats, activeSession, upcomingSession, trends, recentActivity } = data;

      document.getElementById('kpiTotalParticipants').textContent = stats.totalParticipants;
      document.getElementById('kpiInactiveNote').textContent = stats.inactiveParticipants > 0
        ? `${stats.inactiveParticipants} deactivated`
        : 'Active enrolled members';
      document.getElementById('kpiPresentToday').textContent = stats.presentToday;
      document.getElementById('kpiPresentSub').textContent = stats.hasSessionToday
        ? 'Within 0–10 min window'
        : 'No session run today';
      document.getElementById('kpiLateToday').textContent = stats.lateToday;
      document.getElementById('kpiAbsentToday').textContent = stats.absentToday;
      document.getElementById('kpiAttendanceRate').textContent =
        stats.attendanceRate !== null ? `${stats.attendanceRate}%` : '—';
      document.getElementById('kpiRateSub').textContent =
        stats.totalSessions > 0 ? `Across ${stats.totalSessions} session(s)` : 'No sessions yet';

      if (upcomingSession?.organizationName) {
        document.getElementById('sidebarOrgName').textContent = upcomingSession.organizationName;
      }

      renderOverviewCurrentSession(activeSession);
      renderOverviewUpcoming(upcomingSession);
      renderTrendsChart(trends);
      renderRecentActivity(recentActivity);
      updateTopbarSessionState(activeSession);
      renderIcons();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderOverviewCurrentSession(active) {
    const badge = document.getElementById('overviewSessionBadge');
    const body = document.getElementById('overviewCurrentSessionBody');

    if (!active) {
      badge.className = 'badge badge-neutral';
      badge.textContent = 'No Active Session';
      body.innerHTML = `
        <p class="text-secondary" style="font-size:13px; margin-bottom:14px;">
          There is no attendance session currently running. Start a weekly session to generate a 20-minute QR code.
        </p>
        <button class="btn btn-primary" id="overviewStartBtn" style="width:100%;">
          <i data-lucide="play"></i>
          <span>Start Attendance Session</span>
        </button>
      `;
      document.getElementById('overviewStartBtn').addEventListener('click', () => openModal('startSessionModal'));
      return;
    }

    badge.className = `badge ${active.displayStatus === 'Closing Soon' ? 'badge-closing' : 'badge-active'}`;
    badge.textContent = active.displayStatus;
    body.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:10px;">
        <div>
          <div style="font-weight:600; font-size:14px;">${escapeHtml(active.title)}</div>
          <div class="mono text-muted" style="font-size:12px;">${escapeHtml(active.sessionCode)} &middot; Started ${formatShortTime(active.startedAt)}</div>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <span class="badge badge-present">${active.counts.present} Present</span>
          <span class="badge badge-late">${active.counts.late} Late</span>
          <span class="badge badge-neutral">${active.counts.pending} Pending</span>
        </div>
        <button class="btn btn-primary" id="overviewOpenLiveBtn" style="width:100%; margin-top:4px;">
          <i data-lucide="radio"></i>
          <span>Open Live QR &amp; Monitor</span>
        </button>
      </div>
    `;
    document.getElementById('overviewOpenLiveBtn').addEventListener('click', () => switchView('live'));
  }

  function renderOverviewUpcoming(up) {
    const body = document.getElementById('overviewUpcomingBody');
    if (!up) {
      body.innerHTML = '<p class="text-muted">No schedule configured.</p>';
      return;
    }
    body.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:8px; font-size:13px;">
        <div style="font-weight:600;">${escapeHtml(up.programName)}</div>
        <div class="text-secondary">
          Every <strong>${dayName(up.scheduledDay)}</strong> at <strong>${escapeHtml(up.scheduledTime)}</strong>
        </div>
        <div class="text-muted">Next scheduled: ${formatDateTime(up.nextSessionAt)}</div>
        ${up.location ? `<div class="text-muted">Venue: ${escapeHtml(up.location)}</div>` : ''}
      </div>
    `;
  }

  function renderTrendsChart(trends) {
    const wrap = document.getElementById('trendsChartWrap');
    if (!trends || trends.length === 0) {
      wrap.innerHTML = `
        <div class="empty-state" style="padding:36px 16px;">
          <div class="empty-state-icon"><i data-lucide="bar-chart-3"></i></div>
          <h3>No Session Data Yet</h3>
          <p style="margin-bottom:0;">Attendance trends will appear here once your first weekly session has records.</p>
        </div>
      `;
      return;
    }

    const width = 680;
    const height = 240;
    const pad = { top: 16, right: 16, bottom: 38, left: 36 };
    const chartW = width - pad.left - pad.right;
    const chartH = height - pad.top - pad.bottom;

    const maxTotal = Math.max(
      5,
      ...trends.map((t) => t.present + t.late + t.absent)
    );

    const slotW = chartW / trends.length;
    const barW = Math.min(34, Math.max(14, slotW * 0.52));

    let gridLines = '';
    const ticks = 4;
    for (let i = 0; i <= ticks; i++) {
      const val = Math.round((maxTotal / ticks) * i);
      const y = pad.top + chartH - (chartH * i) / ticks;
      gridLines += `
        <line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}" stroke="#e2e8f0" stroke-dasharray="${i === 0 ? '' : '3 3'}" />
        <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="#64748b">${val}</text>
      `;
    }

    let bars = '';
    trends.forEach((t, idx) => {
      const cx = pad.left + slotW * idx + slotW / 2;
      const x = cx - barW / 2;
      const pH = (t.present / maxTotal) * chartH;
      const lH = (t.late / maxTotal) * chartH;
      const aH = (t.absent / maxTotal) * chartH;

      const yP = pad.top + chartH - pH;
      const yL = yP - lH;
      const yA = yL - aH;

      const shortLabel = formatDate(t.startedAt).replace(/,\s*\d{4}$/, '');

      bars += `
        <g class="trend-bar-group" data-idx="${idx}" style="cursor:pointer;">
          <rect x="${cx - slotW / 2}" y="${pad.top}" width="${slotW}" height="${chartH}" fill="transparent" />
          ${pH > 0 ? `<rect x="${x}" y="${yP}" width="${barW}" height="${pH}" fill="#16a34a" rx="1" />` : ''}
          ${lH > 0 ? `<rect x="${x}" y="${yL}" width="${barW}" height="${lH}" fill="#d97706" rx="1" />` : ''}
          ${aH > 0 ? `<rect x="${x}" y="${yA}" width="${barW}" height="${aH}" fill="#dc2626" rx="1" />` : ''}
          <text x="${cx}" y="${height - 14}" text-anchor="middle" font-size="11" fill="#64748b">${escapeHtml(shortLabel)}</text>
        </g>
      `;
    });

    wrap.innerHTML = `
      <svg viewBox="0 0 ${width} ${height}" width="100%" height="240" preserveAspectRatio="xMidYMid meet">
        ${gridLines}
        ${bars}
      </svg>
    `;

    const tooltip = document.getElementById('chartTooltip');
    wrap.querySelectorAll('.trend-bar-group').forEach((grp) => {
      grp.addEventListener('mousemove', (e) => {
        const idx = Number(grp.getAttribute('data-idx'));
        const t = trends[idx];
        tooltip.innerHTML = `
          <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(t.title)}</div>
          <div>Present: <strong>${t.present}</strong> &middot; Late: <strong>${t.late}</strong> &middot; Absent: <strong>${t.absent}</strong></div>
          <div>Rate: <strong>${t.rate}%</strong></div>
        `;
        tooltip.style.left = `${e.clientX + 12}px`;
        tooltip.style.top = `${e.clientY - 12}px`;
        tooltip.classList.remove('hidden');
      });
      grp.addEventListener('mouseleave', () => tooltip.classList.add('hidden'));
    });
  }

  function renderRecentActivity(items) {
    const container = document.getElementById('overviewRecentActivity');
    if (!items || items.length === 0) {
      container.innerHTML = `
        <div class="empty-state" style="padding:36px 20px;">
          <div class="empty-state-icon"><i data-lucide="clipboard-list"></i></div>
          <h3>No Attendance Activity Yet</h3>
          <p style="margin-bottom:0;">Recent participant check-ins and session records will appear here automatically.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Participant</th>
              <th>Session</th>
              <th>Status</th>
              <th>Timestamp</th>
            </tr>
          </thead>
          <tbody>
            ${items.map((r) => `
              <tr>
                <td>
                  <div style="font-weight:500;">${escapeHtml(r.participant?.fullName || 'Removed Participant')}</div>
                  <div class="mono text-muted" style="font-size:11px;">${escapeHtml(r.participant?.participantCode || '')}</div>
                </td>
                <td>
                  <div>${escapeHtml(r.session?.title || '—')}</div>
                  <div class="mono text-muted" style="font-size:11px;">${escapeHtml(r.session?.sessionCode || '')}</div>
                </td>
                <td>${statusBadgeHtml(r.status)}</td>
                <td class="text-secondary">${r.scanTimestamp ? formatDateTime(r.scanTimestamp) : 'Closed (No Scan)'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  document.getElementById('viewAllHistoryBtn').addEventListener('click', () => switchView('history'));

  // --- Topbar & Live Session Indicator ---
  function updateTopbarSessionState(active) {
    const pill = document.getElementById('topbarSessionPill');
    const pillText = document.getElementById('topbarSessionText');
    const startBtn = document.getElementById('topbarStartBtn');
    const liveDot = document.getElementById('navLiveDot');

    if (active) {
      pill.classList.remove('hidden');
      pillText.textContent = `${active.displayStatus}: ${active.sessionCode}`;
      startBtn.classList.add('hidden');
      liveDot.classList.remove('hidden');
    } else {
      pill.classList.add('hidden');
      startBtn.classList.remove('hidden');
      liveDot.classList.add('hidden');
    }
  }

  document.getElementById('topbarSessionPill').addEventListener('click', () => switchView('live'));
  document.getElementById('topbarStartBtn').addEventListener('click', () => openModal('startSessionModal'));
  document.getElementById('liveStartSessionBtn').addEventListener('click', () => openModal('startSessionModal'));
  document.getElementById('sessionsStartBtn').addEventListener('click', () => openModal('startSessionModal'));

  document.getElementById('startSessionForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('confirmStartSessionBtn');
    btn.disabled = true;
    try {
      const title = document.getElementById('sessionTitleInput').value.trim();
      const notes = document.getElementById('sessionNotesInput').value.trim();
      await api.post('/api/sessions/start', { title, notes });
      document.getElementById('startSessionForm').reset();
      closeModal('startSessionModal');
      showToast('Attendance session started & QR generated.', 'success');
      switchView('live');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // --- Participants Management ---
  async function loadParticipants() {
    try {
      const search = document.getElementById('participantSearchInput').value.trim();
      const status = document.getElementById('participantStatusFilter').value;
      const dept = document.getElementById('participantDeptFilter').value;

      const qs = new URLSearchParams({ search, status, department: dept }).toString();
      const data = await api.get(`/api/participants?${qs}`);
      state.participantsCache = data.participants;

      // Populate department filter once/refresh
      const deptSelect = document.getElementById('participantDeptFilter');
      const currentDept = deptSelect.value;
      deptSelect.innerHTML = '<option value="all">All Departments</option>' +
        data.departments.map((d) => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');
      if ([...deptSelect.options].some((o) => o.value === currentDept)) {
        deptSelect.value = currentDept;
      }

      renderParticipantsTable(data.participants);
      renderIcons();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderParticipantsTable(list) {
    const wrap = document.getElementById('participantsTableWrap');
    if (!list || list.length === 0) {
      wrap.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><i data-lucide="users"></i></div>
          <h3>No Participants Found</h3>
          <p>Register participants so they can log in and scan weekly QR codes.</p>
          <button class="btn btn-primary" id="emptyAddPartBtn">
            <i data-lucide="user-plus"></i>
            <span>Register First Participant</span>
          </button>
        </div>
      `;
      const btn = document.getElementById('emptyAddPartBtn');
      if (btn) btn.addEventListener('click', openAddParticipantModal);
      return;
    }

    wrap.innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th>ID</th>
            <th>Participant</th>
            <th>Department</th>
            <th>Status</th>
            <th>Attendance (P / L / A)</th>
            <th>Rate</th>
            <th style="text-align:right;">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${list.map((p) => `
            <tr>
              <td class="mono">${escapeHtml(p.participantCode)}</td>
              <td>
                <div style="font-weight:500;">${escapeHtml(p.fullName)}</div>
                <div class="text-muted" style="font-size:12px;">${escapeHtml(p.email)}</div>
              </td>
              <td>${p.department ? escapeHtml(p.department) : '<span class="text-muted">—</span>'}</td>
              <td>
                ${p.isActive
                  ? '<span class="badge badge-present">Active</span>'
                  : '<span class="badge badge-closed">Deactivated</span>'}
              </td>
              <td class="mono" style="font-size:12px;">
                <span style="color:var(--present-text);">${p.stats.present}</span> /
                <span style="color:var(--late-text);">${p.stats.late}</span> /
                <span style="color:var(--absent-text);">${p.stats.absent}</span>
              </td>
              <td>${p.stats.attendanceRate !== null ? `<strong>${p.stats.attendanceRate}%</strong>` : '<span class="text-muted">—</span>'}</td>
              <td style="text-align:right;">
                <div style="display:inline-flex; gap:6px;">
                  <button class="btn btn-secondary btn-sm" data-action="edit-part" data-id="${p._id}">Edit</button>
                  <button class="btn btn-secondary btn-sm" data-action="toggle-part" data-id="${p._id}" data-active="${p.isActive}">
                    ${p.isActive ? 'Deactivate' : 'Activate'}
                  </button>
                  <button class="btn btn-ghost btn-sm" style="color:var(--absent-text);" data-action="delete-part" data-id="${p._id}" data-name="${escapeHtml(p.fullName)}">
                    Remove
                  </button>
                </div>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;

    wrap.querySelectorAll('[data-action="edit-part"]').forEach((btn) => {
      btn.addEventListener('click', () => openEditParticipantModal(btn.getAttribute('data-id')));
    });
    wrap.querySelectorAll('[data-action="toggle-part"]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const currentlyActive = btn.getAttribute('data-active') === 'true';
        try {
          await api.patch(`/api/participants/${id}/status`, { isActive: !currentlyActive });
          showToast(`Participant ${currentlyActive ? 'deactivated' : 'activated'}.`, 'success');
          loadParticipants();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
    wrap.querySelectorAll('[data-action="delete-part"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const name = btn.getAttribute('data-name');
        showConfirm(
          'Remove Participant',
          `Permanently delete ${name} and all of their attendance records? Use Deactivate instead if you want to preserve historical records.`,
          'Remove Permanently',
          async () => {
            try {
              await api.del(`/api/participants/${id}`);
              showToast('Participant removed.', 'success');
              loadParticipants();
            } catch (err) {
              showToast(err.message, 'error');
            }
          }
        );
      });
    });
  }

  function openAddParticipantModal() {
    document.getElementById('participantModalTitle').textContent = 'Register Participant';
    document.getElementById('participantForm').reset();
    document.getElementById('partEditId').value = '';
    document.getElementById('partPasswordLabel').textContent = 'Initial Password *';
    document.getElementById('partPassword').required = true;
    document.getElementById('partPassword').placeholder = 'Min 6 characters';
    openModal('participantModal');
  }

  function openEditParticipantModal(id) {
    const p = state.participantsCache.find((item) => item._id === id);
    if (!p) return;

    document.getElementById('participantModalTitle').textContent = 'Edit Participant';
    document.getElementById('partEditId').value = p._id;
    document.getElementById('partFullName').value = p.fullName;
    document.getElementById('partCode').value = p.participantCode;
    document.getElementById('partEmail').value = p.email;
    document.getElementById('partPhone').value = p.phone || '';
    document.getElementById('partDepartment').value = p.department || '';
    document.getElementById('partNotes').value = p.notes || '';
    document.getElementById('partPassword').value = '';
    document.getElementById('partPassword').required = false;
    document.getElementById('partPasswordLabel').textContent = 'Reset Password (Optional)';
    document.getElementById('partPassword').placeholder = 'Leave blank to keep current';
    openModal('participantModal');
  }

  document.getElementById('addParticipantBtn').addEventListener('click', openAddParticipantModal);

  document.getElementById('participantForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = document.getElementById('partEditId').value;
    const btn = document.getElementById('saveParticipantBtn');
    btn.disabled = true;

    const payload = {
      fullName: document.getElementById('partFullName').value.trim(),
      participantCode: document.getElementById('partCode').value.trim(),
      email: document.getElementById('partEmail').value.trim(),
      phone: document.getElementById('partPhone').value.trim(),
      department: document.getElementById('partDepartment').value.trim(),
      notes: document.getElementById('partNotes').value.trim()
    };

    const pass = document.getElementById('partPassword').value;

    try {
      if (editId) {
        if (pass) payload.newPassword = pass;
        await api.put(`/api/participants/${editId}`, payload);
        showToast('Participant updated.', 'success');
      } else {
        payload.password = pass;
        await api.post('/api/participants', payload);
        showToast('Participant registered.', 'success');
      }
      closeModal('participantModal');
      loadParticipants();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  let partSearchTimer = null;
  document.getElementById('participantSearchInput').addEventListener('input', () => {
    clearTimeout(partSearchTimer);
    partSearchTimer = setTimeout(loadParticipants, 250);
  });
  document.getElementById('participantStatusFilter').addEventListener('change', loadParticipants);
  document.getElementById('participantDeptFilter').addEventListener('change', loadParticipants);

  // --- Live Attendance & Fullscreen Presentation Mode ---
  async function loadLiveSession() {
    try {
      const data = await api.get('/api/sessions/active');
      syncServerTime(data.serverTime);
      state.activeSession = data.activeSession;
      state.recentScans = data.recentScans || [];
      renderLiveSession();
      updateTopbarSessionState(state.activeSession);
      renderIcons();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderLiveSession() {
    const empty = document.getElementById('liveEmptyState');
    const activeWrap = document.getElementById('liveActiveContainer');

    if (state.countdownInterval) {
      clearInterval(state.countdownInterval);
      state.countdownInterval = null;
    }

    const session = state.activeSession;
    if (!session) {
      empty.classList.remove('hidden');
      activeWrap.classList.add('hidden');
      return;
    }

    empty.classList.add('hidden');
    activeWrap.classList.remove('hidden');

    document.getElementById('liveSessionCode').textContent = session.sessionCode;
    document.getElementById('liveSessionTitle').textContent = session.title;
    document.getElementById('liveStartedAt').textContent = formatTime(session.startedAt);
    document.getElementById('livePresentDeadline').textContent = formatShortTime(session.presentDeadline);
    document.getElementById('liveExpiresAt').textContent = formatShortTime(session.expiresAt);
    if (session.qr && session.qr.dataUrl) {
      document.getElementById('liveQrImage').src = session.qr.dataUrl;
      document.getElementById('presQrImage').src = session.qr.dataUrl;
    }

    document.getElementById('presTitle').textContent = session.title;
    document.getElementById('presCode').textContent = session.sessionCode;
    document.getElementById('presPresentDeadline').textContent = formatShortTime(session.presentDeadline);
    document.getElementById('presExpiresAt').textContent = formatShortTime(session.expiresAt);

    updateLiveCountsUI(session.counts);
    renderLiveScanFeed();
    tickLiveCountdown();

    state.countdownInterval = setInterval(tickLiveCountdown, 1000);
  }

  function updateLiveCountsUI(counts) {
    if (!counts) return;
    document.getElementById('livePresentCount').textContent = counts.present;
    document.getElementById('liveLateCount').textContent = counts.late;
    document.getElementById('livePendingCount').textContent = counts.pending;
    document.getElementById('liveScannedFraction').textContent = `${counts.scanned} / ${counts.totalParticipants} scanned`;

    document.getElementById('presPresent').textContent = counts.present;
    document.getElementById('presLate').textContent = counts.late;
    document.getElementById('presPending').textContent = counts.pending;
  }

  function tickLiveCountdown() {
    const s = state.activeSession;
    if (!s) return;

    const now = serverNowMs();
    const startedMs = new Date(s.startedAt).getTime();
    const presentMs = new Date(s.presentDeadline).getTime();
    const expiresMs = new Date(s.expiresAt).getTime();
    const totalMs = Math.max(1, expiresMs - startedMs);
    const remainingMs = Math.max(0, expiresMs - now);

    const formatted = formatCountdown(remainingMs);
    document.getElementById('liveCountdown').textContent = formatted;
    document.getElementById('presTimer').textContent = formatted;

    const pct = Math.max(0, Math.min(100, (remainingMs / totalMs) * 100));
    const progressEl = document.getElementById('liveProgressBar');
    progressEl.style.width = `${pct}%`;

    const badge = document.getElementById('liveDisplayBadge');
    const presBadge = document.getElementById('presStatusBadge');
    const windowLabel = document.getElementById('liveWindowStatusText');

    if (remainingMs <= 0) {
      badge.className = 'badge badge-closed';
      badge.textContent = 'Closed';
      presBadge.className = 'badge badge-closed';
      presBadge.textContent = 'Closed';
      progressEl.className = 'progress-fill is-closed';
      windowLabel.textContent = 'Session ended — finalizing absent records';
      clearInterval(state.countdownInterval);
      state.countdownInterval = null;
      setTimeout(loadLiveSession, 1200);
      return;
    }

    const inLateWindow = now > presentMs;
    const isClosingSoon = remainingMs <= 5 * 60 * 1000;

    if (isClosingSoon) {
      badge.className = 'badge badge-closing';
      badge.textContent = 'Closing Soon';
      presBadge.className = 'badge badge-closing';
      presBadge.textContent = 'Closing Soon';
    } else {
      badge.className = 'badge badge-active';
      badge.textContent = 'Active';
      presBadge.className = 'badge badge-active';
      presBadge.textContent = 'Active';
    }

    if (inLateWindow) {
      progressEl.className = 'progress-fill is-late';
      windowLabel.textContent = 'Late window (10–20m) active';
    } else {
      progressEl.className = 'progress-fill';
      const presentRem = formatCountdown(presentMs - now);
      windowLabel.textContent = `Present window ends in ${presentRem}`;
    }
  }

  function renderLiveScanFeed() {
    const feed = document.getElementById('liveScanFeed');
    if (!state.recentScans || state.recentScans.length === 0) {
      feed.innerHTML = `
        <div class="empty-state" style="padding:36px 16px;">
          <div class="empty-state-icon"><i data-lucide="scan-line"></i></div>
          <h3>Waiting for Participant Scans</h3>
          <p style="margin-bottom:0;">Participants who scan the QR code will appear here in real time.</p>
        </div>
      `;
      return;
    }

    feed.innerHTML = state.recentScans.map((scan) => `
      <div class="activity-row">
        <div class="activity-who">
          <span class="activity-name">${escapeHtml(scan.participant?.fullName || 'Participant')}</span>
          <span class="activity-meta">
            <span class="mono">${escapeHtml(scan.participant?.participantCode || '')}</span>
            ${scan.participant?.department ? `&middot; ${escapeHtml(scan.participant.department)}` : ''}
          </span>
        </div>
        <div style="display:flex; align-items:center; gap:10px;">
          <span class="text-muted" style="font-size:12px;">${formatTime(scan.scanTimestamp)}</span>
          ${statusBadgeHtml(scan.status)}
        </div>
      </div>
    `).join('');
  }

  document.getElementById('closeSessionManualBtn').addEventListener('click', () => {
    if (!state.activeSession) return;
    showConfirm(
      'Close Attendance Session',
      'Closing this session now will invalidate the QR code and mark all participants who have not scanned as Absent.',
      'Close Session Now',
      async () => {
        try {
          await api.post(`/api/sessions/${state.activeSession.id}/close`);
          showToast('Session closed and absent records finalized.', 'success');
          await loadLiveSession();
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    );
  });

  // Presentation Mode
  const presOverlay = document.getElementById('presentationOverlay');
  document.getElementById('enterPresentationBtn').addEventListener('click', async () => {
    presOverlay.classList.remove('hidden');
    if (presOverlay.requestFullscreen) {
      try {
        await presOverlay.requestFullscreen();
      } catch (_err) {
        // Fallback: overlay covers full viewport even if fullscreen API is declined
      }
    }
  });

  async function exitPresentationMode() {
    presOverlay.classList.add('hidden');
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch (_err) {}
    }
  }

  document.getElementById('exitPresentationBtn').addEventListener('click', exitPresentationMode);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !presOverlay.classList.contains('hidden')) {
      exitPresentationMode();
    }
  });

  // --- Attendance Sessions List & Roster Modal ---
  async function loadSessions() {
    try {
      const data = await api.get('/api/sessions');
      state.sessionsCache = data.sessions;
      renderSessionsTable(data.sessions);
      renderIcons();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderSessionsTable(sessions) {
    const wrap = document.getElementById('sessionsTableWrap');
    if (!sessions || sessions.length === 0) {
      wrap.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><i data-lucide="calendar-clock"></i></div>
          <h3>No Attendance Sessions Yet</h3>
          <p>Start your first weekly attendance session to generate a QR code and begin tracking.</p>
        </div>
      `;
      return;
    }

    wrap.innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th>Code</th>
            <th>Session</th>
            <th>Started</th>
            <th>Status</th>
            <th>Present / Late / Absent</th>
            <th>Closure</th>
            <th style="text-align:right;">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${sessions.map((s) => `
            <tr>
              <td class="mono">${escapeHtml(s.sessionCode)}</td>
              <td style="font-weight:500;">${escapeHtml(s.title)}</td>
              <td>${formatDateTime(s.startedAt)}</td>
              <td>${statusBadgeHtml(s.displayStatus)}</td>
              <td class="mono" style="font-size:12px;">
                <span style="color:var(--present-text);">${s.counts.present}</span> /
                <span style="color:var(--late-text);">${s.counts.late}</span> /
                <span style="color:var(--absent-text);">${s.counts.absent}</span>
              </td>
              <td class="text-muted" style="font-size:12px;">
                ${s.status === 'Closed'
                  ? (s.closeReason === 'manual_admin' ? 'Closed Manually' : 'Auto-Closed (20m)')
                  : 'Running'}
              </td>
              <td style="text-align:right;">
                <div style="display:inline-flex; gap:6px;">
                  ${s.status === 'Active' ? `<button class="btn btn-primary btn-sm" data-action="goto-live">Live QR</button>` : ''}
                  <button class="btn btn-secondary btn-sm" data-action="view-session" data-id="${s._id}">View Roster</button>
                </div>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;

    wrap.querySelectorAll('[data-action="goto-live"]').forEach((btn) => {
      btn.addEventListener('click', () => switchView('live'));
    });

    wrap.querySelectorAll('[data-action="view-session"]').forEach((btn) => {
      btn.addEventListener('click', () => openSessionDetails(btn.getAttribute('data-id')));
    });
  }

  async function openSessionDetails(sessionId) {
    try {
      const data = await api.get(`/api/sessions/${sessionId}`);
      const { session, records, pendingParticipants } = data;

      document.getElementById('sessionDetailsTitle').textContent = session.title;
      document.getElementById('sessionDetailsMeta').textContent =
        `${session.sessionCode} • Started ${formatDateTime(session.startedAt)} • ${session.displayStatus}`;

      document.getElementById('sessionDetailsBody').innerHTML = `
        <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:16px;">
          <div style="display:flex; gap:10px; flex-wrap:wrap;">
            <span class="badge badge-present">${session.counts.present} Present</span>
            <span class="badge badge-late">${session.counts.late} Late</span>
            <span class="badge badge-absent">${session.counts.absent} Absent</span>
            ${pendingParticipants.length > 0 ? `<span class="badge badge-neutral">${pendingParticipants.length} Not Yet Scanned</span>` : ''}
          </div>
          <a class="btn btn-secondary btn-sm" href="/api/attendance/export?sessionId=${encodeURIComponent(session._id)}">
            <i data-lucide="download"></i>
            <span>Export Session CSV</span>
          </a>
        </div>
        ${records.length === 0 && pendingParticipants.length === 0
          ? '<p class="text-muted">No participants recorded for this session.</p>'
          : `
            <div class="table-wrap" style="border:1px solid var(--border-subtle); border-radius:var(--radius-md);">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Participant</th>
                    <th>Status</th>
                    <th>Scan Time</th>
                  </tr>
                </thead>
                <tbody>
                  ${records.map((r) => `
                    <tr>
                      <td class="mono">${escapeHtml(r.participant?.participantCode || '—')}</td>
                      <td>${escapeHtml(r.participant?.fullName || 'Removed Participant')}</td>
                      <td>${statusBadgeHtml(r.status)}</td>
                      <td class="text-secondary">${r.scanTimestamp ? formatTime(r.scanTimestamp) : '—'}</td>
                    </tr>
                  `).join('')}
                  ${pendingParticipants.map((p) => `
                    <tr>
                      <td class="mono">${escapeHtml(p.participantCode)}</td>
                      <td>${escapeHtml(p.fullName)}</td>
                      <td><span class="badge badge-neutral">Pending</span></td>
                      <td class="text-muted">—</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
      `;

      renderIcons();
      openModal('sessionDetailsModal');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // --- Attendance History & Export ---
  async function populateFilterDropdowns() {
    try {
      const [partData, sessData] = await Promise.all([
        api.get('/api/participants?status=all'),
        api.get('/api/sessions')
      ]);

      const partOptions = '<option value="all">All Participants</option>' +
        partData.participants.map((p) => `<option value="${p._id}">${escapeHtml(p.fullName)} (${escapeHtml(p.participantCode)})</option>`).join('');

      document.getElementById('historyParticipantFilter').innerHTML = partOptions;
      document.getElementById('reportParticipantFilter').innerHTML = partOptions;

      const sessOptions = '<option value="all">All Sessions</option>' +
        sessData.sessions.map((s) => `<option value="${s._id}">${escapeHtml(s.title)} (${escapeHtml(s.sessionCode)})</option>`).join('');

      document.getElementById('reportSessionFilter').innerHTML = sessOptions;
    } catch (_err) {}
  }

  function getHistoryFilterParams() {
    return {
      startDate: document.getElementById('historyStartDate').value,
      endDate: document.getElementById('historyEndDate').value,
      participantId: document.getElementById('historyParticipantFilter').value,
      status: document.getElementById('historyStatusFilter').value,
      search: document.getElementById('historySearchInput').value.trim()
    };
  }

  async function loadHistoryView(refreshDropdowns = true) {
    if (refreshDropdowns) {
      await populateFilterDropdowns();
    }
    await fetchHistoryRecords();
  }

  async function fetchHistoryRecords() {
    try {
      const params = {
        ...getHistoryFilterParams(),
        page: state.historyPage,
        limit: 20
      };
      const qs = new URLSearchParams(params).toString();
      const data = await api.get(`/api/attendance/history?${qs}`);

      const sumBar = document.getElementById('historySummaryBar');
      sumBar.innerHTML = `
        <span>Matching Records: <strong>${data.summary.total}</strong></span>
        <span style="color:var(--present-text);">Present: <strong>${data.summary.present}</strong></span>
        <span style="color:var(--late-text);">Late: <strong>${data.summary.late}</strong></span>
        <span style="color:var(--absent-text);">Absent: <strong>${data.summary.absent}</strong></span>
      `;

      const wrap = document.getElementById('historyTableWrap');
      if (!data.records || data.records.length === 0) {
        wrap.innerHTML = `
          <div class="empty-state">
            <div class="empty-state-icon"><i data-lucide="history"></i></div>
            <h3>No Attendance Records Match</h3>
            <p style="margin-bottom:0;">Adjust your filters or complete a weekly attendance session.</p>
          </div>
        `;
      } else {
        wrap.innerHTML = `
          <table class="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Session</th>
                <th>Participant</th>
                <th>Status</th>
                <th>Scan Time</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              ${data.records.map((r) => `
                <tr>
                  <td>${formatDate(r.session?.startedAt || r.createdAt)}</td>
                  <td>
                    <div>${escapeHtml(r.session?.title || '—')}</div>
                    <div class="mono text-muted" style="font-size:11px;">${escapeHtml(r.session?.sessionCode || '')}</div>
                  </td>
                  <td>
                    <div style="font-weight:500;">${escapeHtml(r.participant?.fullName || 'Removed')}</div>
                    <div class="mono text-muted" style="font-size:11px;">${escapeHtml(r.participant?.participantCode || '')}</div>
                  </td>
                  <td>${statusBadgeHtml(r.status)}</td>
                  <td class="text-secondary">${r.scanTimestamp ? formatTime(r.scanTimestamp) : '—'}</td>
                  <td class="text-muted" style="font-size:12px;">
                    ${r.recordedBy === 'qr_scan' ? 'QR Scan' : r.recordedBy === 'admin_manual_close' ? 'Manual Close' : 'Auto-Expired'}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        `;
      }

      const pag = document.getElementById('historyPagination');
      pag.innerHTML = `
        <span>Page ${data.pagination.page} of ${data.pagination.totalPages} (${data.pagination.total} records)</span>
        <div class="pagination-controls">
          <button class="btn btn-secondary btn-sm" id="histPrevBtn" ${data.pagination.page <= 1 ? 'disabled' : ''}>Previous</button>
          <button class="btn btn-secondary btn-sm" id="histNextBtn" ${data.pagination.page >= data.pagination.totalPages ? 'disabled' : ''}>Next</button>
        </div>
      `;

      document.getElementById('histPrevBtn').addEventListener('click', () => {
        if (state.historyPage > 1) {
          state.historyPage -= 1;
          fetchHistoryRecords();
        }
      });
      document.getElementById('histNextBtn').addEventListener('click', () => {
        if (state.historyPage < data.pagination.totalPages) {
          state.historyPage += 1;
          fetchHistoryRecords();
        }
      });

      renderIcons();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  ['historyStartDate', 'historyEndDate', 'historyParticipantFilter', 'historyStatusFilter'].forEach((id) => {
    document.getElementById(id).addEventListener('change', () => {
      state.historyPage = 1;
      fetchHistoryRecords();
    });
  });

  let histSearchTimer = null;
  document.getElementById('historySearchInput').addEventListener('input', () => {
    clearTimeout(histSearchTimer);
    histSearchTimer = setTimeout(() => {
      state.historyPage = 1;
      fetchHistoryRecords();
    }, 250);
  });

  document.getElementById('historyResetBtn').addEventListener('click', () => {
    document.getElementById('historyStartDate').value = '';
    document.getElementById('historyEndDate').value = '';
    document.getElementById('historyParticipantFilter').value = 'all';
    document.getElementById('historyStatusFilter').value = '';
    document.getElementById('historySearchInput').value = '';
    state.historyPage = 1;
    fetchHistoryRecords();
  });

  document.getElementById('historyExportBtn').addEventListener('click', () => {
    const qs = new URLSearchParams(getHistoryFilterParams()).toString();
    window.location.href = `/api/attendance/export?${qs}`;
  });

  // --- Reports ---
  async function loadReportsView() {
    await populateFilterDropdowns();
    await refreshReportPreview();
    renderIcons();
  }

  function getReportFilterParams() {
    return {
      startDate: document.getElementById('reportStartDate').value,
      endDate: document.getElementById('reportEndDate').value,
      sessionId: document.getElementById('reportSessionFilter').value,
      status: document.getElementById('reportStatusFilter').value,
      participantId: document.getElementById('reportParticipantFilter').value
    };
  }

  async function refreshReportPreview() {
    try {
      const qs = new URLSearchParams({ ...getReportFilterParams(), limit: 1 }).toString();
      const data = await api.get(`/api/attendance/history?${qs}`);
      const s = data.summary;
      const rate = s.total > 0 ? Math.round(((s.present + s.late) / s.total) * 100) : null;

      document.getElementById('reportPreviewBody').innerHTML = `
        <div style="display:grid; grid-template-columns:repeat(2, minmax(0,1fr)); gap:12px;">
          <div class="live-stat-tile">
            <div class="live-stat-label">Total Records</div>
            <div class="live-stat-num">${s.total}</div>
          </div>
          <div class="live-stat-tile">
            <div class="live-stat-label">Attendance Rate</div>
            <div class="live-stat-num" style="color:var(--primary);">${rate !== null ? `${rate}%` : '—'}</div>
          </div>
          <div class="live-stat-tile">
            <div class="live-stat-label">Present</div>
            <div class="live-stat-num" style="color:var(--present-text);">${s.present}</div>
          </div>
          <div class="live-stat-tile">
            <div class="live-stat-label">Late / Absent</div>
            <div class="live-stat-num">
              <span style="color:var(--late-text);">${s.late}</span>
              <span class="text-muted" style="font-size:16px;">/</span>
              <span style="color:var(--absent-text);">${s.absent}</span>
            </div>
          </div>
        </div>
      `;
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  document.getElementById('reportPreviewBtn').addEventListener('click', refreshReportPreview);

  document.getElementById('reportExportForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const qs = new URLSearchParams(getReportFilterParams()).toString();
    window.location.href = `/api/attendance/export?${qs}`;
  });

  // --- Settings ---
  async function loadSettings() {
    try {
      const data = await api.get('/api/settings');
      const s = data.settings;
      document.getElementById('setProgramName').value = s.programName || '';
      document.getElementById('setOrgName').value = s.organizationName || '';
      document.getElementById('setScheduledDay').value = String(s.scheduledDay ?? 1);
      document.getElementById('setScheduledTime').value = s.scheduledTime || '09:00';
      document.getElementById('setLocation').value = s.location || '';
      document.getElementById('setTimezone').value = s.timezone || 'UTC';
      document.getElementById('setDescription').value = s.description || '';
      if (s.organizationName) {
        document.getElementById('sidebarOrgName').textContent = s.organizationName;
      }
      renderIcons();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  document.getElementById('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('saveSettingsBtn');
    btn.disabled = true;
    try {
      const payload = {
        programName: document.getElementById('setProgramName').value.trim(),
        organizationName: document.getElementById('setOrgName').value.trim(),
        scheduledDay: Number(document.getElementById('setScheduledDay').value),
        scheduledTime: document.getElementById('setScheduledTime').value,
        location: document.getElementById('setLocation').value.trim(),
        timezone: document.getElementById('setTimezone').value.trim(),
        description: document.getElementById('setDescription').value.trim()
      };
      const res = await api.put('/api/settings', payload);
      document.getElementById('sidebarOrgName').textContent = res.settings.organizationName;
      showToast('Schedule settings saved.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // --- Password & Logout ---
  document.getElementById('openAdminPasswordBtn').addEventListener('click', () => {
    document.getElementById('adminPasswordForm').reset();
    openModal('passwordModal');
  });

  document.getElementById('adminPasswordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api.put('/api/auth/change-password', {
        currentPassword: document.getElementById('adminCurrPass').value,
        newPassword: document.getElementById('adminNewPass').value
      });
      closeModal('passwordModal');
      showToast('Password updated successfully.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('logoutBtn').addEventListener('click', async () => {
    await api.post('/api/auth/logout');
    window.location.replace('/');
  });

  // --- Socket.IO Real-Time Updates (with polling fallback for serverless hosts) ---
  let pollingTimer = null;

  function startFallbackPolling() {
    if (pollingTimer) return;
    pollingTimer = setInterval(() => {
      if (state.socket && state.socket.connected) return;
      if (state.currentView === 'live') loadLiveSession();
      else if (state.currentView === 'overview') loadOverview();
    }, 5000);
  }

  function initSocket() {
    startFallbackPolling();
    if (typeof window.io !== 'function') return;
    const socket = window.io({ transports: ['websocket', 'polling'] });
    state.socket = socket;

    socket.on('session:started', (session) => {
      updateTopbarSessionState(session);
      if (state.currentView === 'live') loadLiveSession();
      else if (state.currentView === 'overview') loadOverview();
      else if (state.currentView === 'sessions') loadSessions();
    });

    socket.on('attendance:recorded', (payload) => {
      if (state.activeSession && String(state.activeSession.id) === String(payload.sessionId)) {
        state.activeSession.counts = payload.counts;
        state.recentScans.unshift(payload.scan);
        if (state.recentScans.length > 30) state.recentScans.pop();
        updateLiveCountsUI(payload.counts);
        renderLiveScanFeed();
      }
      if (state.currentView === 'overview') {
        loadOverview();
      }
      showToast(`${payload.scan.participant.fullName} checked in (${payload.scan.status})`, 'success');
    });

    socket.on('session:closed', (payload) => {
      state.activeSession = null;
      state.recentScans = [];
      updateTopbarSessionState(null);
      if (state.currentView === 'live') loadLiveSession();
      else if (state.currentView === 'overview') loadOverview();
      else if (state.currentView === 'sessions') loadSessions();
      if (!presOverlay.classList.contains('hidden')) {
        document.getElementById('presStatusBadge').className = 'badge badge-closed';
        document.getElementById('presStatusBadge').textContent = 'Closed';
        document.getElementById('presTimer').textContent = '00:00';
      }
      showToast(`Session ${payload.sessionCode} closed (${payload.counts?.absent ?? 0} absent finalized).`);
    });

    socket.on('session:heartbeat', (tick) => {
      syncServerTime(tick.serverTime);
      if (state.activeSession && String(state.activeSession.id) === String(tick.sessionId)) {
        state.activeSession.displayStatus = tick.displayStatus;
        updateTopbarSessionState(state.activeSession);
      }
    });
  }

  // --- Bootstrap ---
  async function init() {
    try {
      const me = await api.get('/api/auth/me');
      if (!me.user || me.user.role !== 'admin') {
        window.location.replace('/');
        return;
      }

      state.user = me.user;
      document.getElementById('adminName').textContent = me.user.name;
      document.getElementById('adminEmail').textContent = me.user.email;
      document.getElementById('adminAvatar').textContent = getInitials(me.user.name);

      initSocket();
      const initialView = (window.location.hash || '#overview').replace('#', '');
      switchView(VIEW_TITLES[initialView] ? initialView : 'overview');
    } catch (_err) {
      window.location.replace('/');
    }
  }

  init();
})();
