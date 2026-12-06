window.AppUtils = (() => {
  const DAYS_OF_WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  }

  function formatTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  function formatShortTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    return `${formatDate(iso)}, ${formatShortTime(iso)}`;
  }

  function formatCountdown(ms) {
    const clamped = Math.max(0, Math.floor(ms / 1000));
    const mins = Math.floor(clamped / 60);
    const secs = clamped % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function getInitials(name) {
    if (!name) return 'U';
    const parts = String(name).trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function statusBadgeHtml(status) {
    if (status === 'Present') return '<span class="badge badge-present"><span class="badge-dot"></span>Present</span>';
    if (status === 'Late') return '<span class="badge badge-late"><span class="badge-dot"></span>Late</span>';
    if (status === 'Absent') return '<span class="badge badge-absent"><span class="badge-dot"></span>Absent</span>';
    if (status === 'Active') return '<span class="badge badge-active"><span class="badge-dot"></span>Active</span>';
    if (status === 'Closing Soon') return '<span class="badge badge-closing"><span class="badge-dot"></span>Closing Soon</span>';
    if (status === 'Closed') return '<span class="badge badge-closed">Closed</span>';
    return `<span class="badge badge-neutral">${escapeHtml(status)}</span>`;
  }

  function renderIcons() {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  function showToast(message, type = 'default') {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast ${type === 'success' ? 'toast-success' : type === 'error' ? 'toast-error' : ''}`;
    const iconName = type === 'success' ? 'check-circle-2' : type === 'error' ? 'alert-circle' : 'info';
    toast.innerHTML = `<i data-lucide="${iconName}"></i><span>${escapeHtml(message)}</span>`;
    container.appendChild(toast);
    renderIcons();

    setTimeout(() => {
      toast.remove();
    }, 3600);
  }

  function dayName(dayIndex) {
    return DAYS_OF_WEEK[Number(dayIndex)] || 'Monday';
  }

  return {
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
  };
})();
