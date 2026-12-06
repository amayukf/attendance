const { AttendanceSession, AttendanceRecord, Participant } = require('../models');
const { getSessionDisplayStatus } = require('../utils/timeRules');

const activeTimers = new Map();
let sweeperInterval = null;
let ioRef = null;

function setSocketIo(io) {
  ioRef = io;
}

function getSocketIo() {
  return ioRef;
}

/**
 * Clear any scheduled timeout for a given session ID.
 */
function clearSessionTimer(sessionId) {
  const key = String(sessionId);
  const timer = activeTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    activeTimers.delete(key);
  }
}

/**
 * Compute live attendance counts for a session from the database.
 */
async function getSessionCounts(sessionId) {
  const [totalActiveParticipants, countsAgg] = await Promise.all([
    Participant.countDocuments({ isActive: true }),
    AttendanceRecord.aggregate([
      { $match: { session: sessionId } },
      { $group: { _id: '$status', count: { $sum: 1 } } }
    ])
  ]);

  let present = 0;
  let late = 0;
  let absent = 0;

  for (const row of countsAgg) {
    if (row._id === 'Present') present = row.count;
    else if (row._id === 'Late') late = row.count;
    else if (row._id === 'Absent') absent = row.count;
  }

  const scanned = present + late;
  const pending = Math.max(0, totalActiveParticipants - scanned - absent);

  return {
    totalParticipants: totalActiveParticipants,
    present,
    late,
    absent,
    pending,
    scanned
  };
}

/**
 * Finalize session closure atomically:
 * 1. Mark session Closed (idempotent).
 * 2. Mark all active participants who have not scanned as Absent.
 * 3. Broadcast session:closed via Socket.IO.
 */
async function finalizeSessionClosure(sessionId, closeReason = 'auto_expired', closedByUserId = null) {
  clearSessionTimer(sessionId);

  const now = new Date();
  const session = await AttendanceSession.findById(sessionId);
  if (!session) return null;

  if (session.status !== 'Closed') {
    session.status = 'Closed';
    session.closedAt = closeReason === 'auto_expired'
      ? new Date(Math.min(now.getTime(), new Date(session.expiresAt).getTime()))
      : now;
    session.closeReason = closeReason;
    if (closedByUserId) {
      session.closedBy = closedByUserId;
    }
    await session.save();
  }

  if (!session.absentFinalized) {
    const [activeParticipants, existingRecords] = await Promise.all([
      Participant.find({ isActive: true }).select('_id user').lean(),
      AttendanceRecord.find({ session: session._id }).select('participant').lean()
    ]);

    const recordedParticipantIds = new Set(existingRecords.map((r) => String(r.participant)));
    const missingParticipants = activeParticipants.filter((p) => !recordedParticipantIds.has(String(p._id)));

    if (missingParticipants.length > 0) {
      const recordedBy = closeReason === 'manual_admin' ? 'admin_manual_close' : 'system_auto_close';
      const absentDocs = missingParticipants.map((p) => ({
        session: session._id,
        participant: p._id,
        user: p.user,
        status: 'Absent',
        scanTimestamp: null,
        elapsedSeconds: null,
        recordedBy,
        audit: {
          sessionStartedAt: session.startedAt,
          serverEvaluatedAt: now
        }
      }));

      try {
        await AttendanceRecord.insertMany(absentDocs, { ordered: false });
      } catch (err) {
        // Ignore duplicate key errors from concurrent finalization attempts
        if (err.code !== 11000) {
          console.error('[Lifecycle] Error inserting absent records:', err.message);
        }
      }
    }

    session.absentFinalized = true;
    await session.save();
  }

  const counts = await getSessionCounts(session._id);

  if (ioRef) {
    const payload = {
      sessionId: String(session._id),
      sessionCode: session.sessionCode,
      title: session.title,
      status: 'Closed',
      displayStatus: 'Closed',
      closeReason: session.closeReason,
      closedAt: session.closedAt,
      counts
    };
    ioRef.to('admins').emit('session:closed', payload);
    ioRef.to('participants').emit('session:closed', payload);
  }

  return { session, counts };
}

/**
 * Schedule an exact server-side timer to automatically close the session at expiresAt.
 */
function scheduleSessionExpiration(session) {
  if (!session || session.status === 'Closed') return;

  const sessionId = String(session._id);
  clearSessionTimer(sessionId);

  const delayMs = new Date(session.expiresAt).getTime() - Date.now();
  if (delayMs <= 0) {
    finalizeSessionClosure(session._id, 'auto_expired').catch((err) => {
      console.error('[Lifecycle] Immediate expiration error:', err.message);
    });
    return;
  }

  const timer = setTimeout(() => {
    finalizeSessionClosure(session._id, 'auto_expired').catch((err) => {
      console.error('[Lifecycle] Scheduled expiration error:', err.message);
    });
  }, delayMs);

  // Prevent timer from keeping Node alive during graceful shutdown if needed
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  activeTimers.set(sessionId, timer);
}

/**
 * Sweep for any expired active sessions and finalize them.
 */
async function sweepExpiredSessions() {
  const now = new Date();
  const expiredSessions = await AttendanceSession.find({
    status: 'Active',
    expiresAt: { $lte: now }
  }).select('_id');

  for (const session of expiredSessions) {
    await finalizeSessionClosure(session._id, 'auto_expired');
  }
}

/**
 * Initialize lifecycle manager on server startup:
 * - Recover any active sessions from DB (close expired ones, reschedule active ones)
 * - Start periodic 5-second sweeper as a safety net independent of timers/clients
 */
async function initSessionLifecycle() {
  await sweepExpiredSessions();

  const activeSessions = await AttendanceSession.find({ status: 'Active' });
  for (const session of activeSessions) {
    scheduleSessionExpiration(session);
  }

  if (sweeperInterval) {
    clearInterval(sweeperInterval);
  }

  sweeperInterval = setInterval(async () => {
    try {
      await sweepExpiredSessions();

      // Also broadcast status tick (e.g. Active -> Closing Soon transition) for active sessions
      if (ioRef) {
        const active = await AttendanceSession.findOne({ status: 'Active' }).lean();
        if (active) {
          const now = new Date();
          ioRef.to('admins').emit('session:heartbeat', {
            sessionId: String(active._id),
            serverTime: now.toISOString(),
            expiresAt: active.expiresAt,
            presentDeadline: active.presentDeadline,
            displayStatus: getSessionDisplayStatus(active, now)
          });
        }
      }
    } catch (err) {
      console.error('[Lifecycle] Sweeper error:', err.message);
    }
  }, 5000);

  if (typeof sweeperInterval.unref === 'function') {
    sweeperInterval.unref();
  }
}

function stopSessionLifecycle() {
  if (sweeperInterval) {
    clearInterval(sweeperInterval);
    sweeperInterval = null;
  }
  for (const timer of activeTimers.values()) {
    clearTimeout(timer);
  }
  activeTimers.clear();
}

module.exports = {
  setSocketIo,
  getSocketIo,
  getSessionCounts,
  finalizeSessionClosure,
  scheduleSessionExpiration,
  sweepExpiredSessions,
  initSessionLifecycle,
  stopSessionLifecycle
};
