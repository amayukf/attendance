const env = require('../config/env');

const PRESENT_WINDOW_MS = env.presentWindowMinutes * 60 * 1000;
const SESSION_DURATION_MS = env.sessionDurationMinutes * 60 * 1000;
const CLOSING_SOON_MS = env.closingSoonThresholdMinutes * 60 * 1000;

/**
 * Compute authoritative session deadlines from server start time.
 */
function computeSessionDeadlines(startedAt = new Date()) {
  const startMs = startedAt.getTime();
  return {
    startedAt,
    presentDeadline: new Date(startMs + PRESENT_WINDOW_MS),
    expiresAt: new Date(startMs + SESSION_DURATION_MS)
  };
}

/**
 * Evaluate attendance eligibility and status using strictly server-side timestamps.
 * 0 - 10 minutes: Present
 * >10 - <20 minutes: Late
 * >= 20 minutes: Session closed
 */
function evaluateScanTime(session, serverNow = new Date()) {
  if (!session || session.status === 'Closed') {
    return { eligible: false, reason: 'SESSION_CLOSED' };
  }

  const startedAtMs = new Date(session.startedAt).getTime();
  const expiresAtMs = new Date(session.expiresAt).getTime();
  const nowMs = serverNow.getTime();

  if (nowMs >= expiresAtMs) {
    return { eligible: false, reason: 'SESSION_CLOSED' };
  }

  const elapsedMs = Math.max(0, nowMs - startedAtMs);
  const elapsedSeconds = Math.floor(elapsedMs / 1000);

  if (elapsedMs <= PRESENT_WINDOW_MS) {
    return {
      eligible: true,
      status: 'Present',
      elapsedSeconds
    };
  }

  return {
    eligible: true,
    status: 'Late',
    elapsedSeconds
  };
}

/**
 * Compute live UI display status for a session: Active, Closing Soon, or Closed.
 */
function getSessionDisplayStatus(session, serverNow = new Date()) {
  if (!session || session.status === 'Closed') {
    return 'Closed';
  }
  const remainingMs = new Date(session.expiresAt).getTime() - serverNow.getTime();
  if (remainingMs <= 0) {
    return 'Closed';
  }
  if (remainingMs <= CLOSING_SOON_MS) {
    return 'Closing Soon';
  }
  return 'Active';
}

/**
 * Compute the next upcoming weekly session date/time based on ProgramSettings.
 */
function getNextWeeklyOccurrence(settings, fromDate = new Date()) {
  const scheduledDay = Number.isInteger(settings?.scheduledDay) ? settings.scheduledDay : 1;
  const [hourStr = '09', minStr = '00'] = (settings?.scheduledTime || '09:00').split(':');
  const hours = parseInt(hourStr, 10) || 0;
  const minutes = parseInt(minStr, 10) || 0;

  const candidate = new Date(fromDate);
  candidate.setHours(hours, minutes, 0, 0);

  const currentDay = candidate.getDay();
  let daysUntil = (scheduledDay - currentDay + 7) % 7;

  // If today is the scheduled day but the scheduled time + 20 min has already passed, move to next week
  if (daysUntil === 0 && fromDate.getTime() > candidate.getTime() + SESSION_DURATION_MS) {
    daysUntil = 7;
  }

  candidate.setDate(candidate.getDate() + daysUntil);
  return candidate;
}

module.exports = {
  PRESENT_WINDOW_MS,
  SESSION_DURATION_MS,
  CLOSING_SOON_MS,
  computeSessionDeadlines,
  evaluateScanTime,
  getSessionDisplayStatus,
  getNextWeeklyOccurrence
};
