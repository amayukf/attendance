const {
  AttendanceSession,
  AttendanceRecord,
  Participant,
  ProgramSettings
} = require('../models');
const asyncHandler = require('../utils/asyncHandler');
const { computeSessionDeadlines, getSessionDisplayStatus } = require('../utils/timeRules');
const { createSessionCredentials, generateQrAssets } = require('../services/qrService');
const {
  getSessionCounts,
  finalizeSessionClosure,
  scheduleSessionExpiration,
  sweepExpiredSessions,
  getSocketIo
} = require('../services/sessionLifecycle');

async function buildEnrichedSession(sessionDoc, includeQr = false) {
  const session = sessionDoc.toObject ? sessionDoc.toObject() : sessionDoc;
  const now = new Date();
  const displayStatus = getSessionDisplayStatus(session, now);
  const counts = await getSessionCounts(session._id);

  let qr = null;
  if (includeQr && session.status === 'Active' && displayStatus !== 'Closed') {
    qr = await generateQrAssets(session);
  }

  return {
    id: session._id,
    _id: session._id,
    title: session.title,
    sessionCode: session.sessionCode,
    scheduledDate: session.scheduledDate,
    startedAt: session.startedAt,
    presentDeadline: session.presentDeadline,
    expiresAt: session.expiresAt,
    closedAt: session.closedAt,
    status: session.status,
    displayStatus,
    closeReason: session.closeReason,
    notes: session.notes,
    expectedParticipantsCount: session.expectedParticipantsCount,
    counts,
    qr,
    serverTime: now.toISOString()
  };
}

exports.listSessions = asyncHandler(async (req, res) => {
  await sweepExpiredSessions();

  const sessions = await AttendanceSession.find()
    .populate('startedBy', 'name email')
    .populate('closedBy', 'name email')
    .sort({ startedAt: -1 })
    .limit(50)
    .lean();

  const enriched = await Promise.all(sessions.map((s) => buildEnrichedSession(s, false)));
  res.json({ sessions: enriched });
});

exports.getActiveSession = asyncHandler(async (req, res) => {
  await sweepExpiredSessions();

  const session = await AttendanceSession.findOne({ status: 'Active' });
  if (!session) {
    return res.json({
      activeSession: null,
      serverTime: new Date().toISOString()
    });
  }

  const enriched = await buildEnrichedSession(session, true);
  const recentScans = await AttendanceRecord.find({
    session: session._id,
    status: { $in: ['Present', 'Late'] }
  })
    .populate('participant', 'fullName participantCode department')
    .sort({ scanTimestamp: -1 })
    .limit(30)
    .lean();

  res.json({
    activeSession: enriched,
    recentScans,
    serverTime: new Date().toISOString()
  });
});

exports.startSession = asyncHandler(async (req, res) => {
  await sweepExpiredSessions();

  const existingActive = await AttendanceSession.findOne({ status: 'Active' });
  if (existingActive) {
    return res.status(409).json({
      error: 'An attendance session is already active. Close the current session before starting a new one.'
    });
  }

  const settings = await ProgramSettings.getOrCreateDefault();
  const now = new Date();
  const deadlines = computeSessionDeadlines(now);
  const credentials = createSessionCredentials(now);
  const activeParticipantCount = await Participant.countDocuments({ isActive: true });

  const dateLabel = now.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });

  const title = req.body.title && String(req.body.title).trim()
    ? String(req.body.title).trim()
    : `${settings.programName} — ${dateLabel}`;

  const notes = req.body.notes ? String(req.body.notes).trim() : '';

  const session = await AttendanceSession.create({
    title,
    sessionCode: credentials.sessionCode,
    qrToken: credentials.qrToken,
    qrSignature: credentials.qrSignature,
    scheduledDate: now,
    startedAt: deadlines.startedAt,
    presentDeadline: deadlines.presentDeadline,
    expiresAt: deadlines.expiresAt,
    status: 'Active',
    startedBy: req.user.id,
    expectedParticipantsCount: activeParticipantCount,
    notes
  });

  scheduleSessionExpiration(session);

  const enriched = await buildEnrichedSession(session, true);
  const io = getSocketIo();
  if (io) {
    io.to('admins').emit('session:started', enriched);
    io.to('participants').emit('session:started', {
      id: enriched.id,
      title: enriched.title,
      sessionCode: enriched.sessionCode,
      startedAt: enriched.startedAt,
      presentDeadline: enriched.presentDeadline,
      expiresAt: enriched.expiresAt,
      displayStatus: enriched.displayStatus,
      serverTime: enriched.serverTime
    });
  }

  res.status(201).json({
    message: 'Attendance session started successfully.',
    session: enriched
  });
});

exports.closeSession = asyncHandler(async (req, res) => {
  const session = await AttendanceSession.findById(req.params.id);
  if (!session) {
    return res.status(404).json({ error: 'Attendance session not found.' });
  }

  if (session.status === 'Closed') {
    const counts = await getSessionCounts(session._id);
    return res.json({
      message: 'Session is already closed.',
      session: await buildEnrichedSession(session, false),
      counts
    });
  }

  const result = await finalizeSessionClosure(session._id, 'manual_admin', req.user.id);
  res.json({
    message: 'Attendance session closed and absent participants recorded.',
    session: await buildEnrichedSession(result.session, false),
    counts: result.counts
  });
});

exports.getSessionDetails = asyncHandler(async (req, res) => {
  await sweepExpiredSessions();

  const session = await AttendanceSession.findById(req.params.id)
    .populate('startedBy', 'name email')
    .populate('closedBy', 'name email');

  if (!session) {
    return res.status(404).json({ error: 'Attendance session not found.' });
  }

  const [enriched, records, activeParticipants] = await Promise.all([
    buildEnrichedSession(session, session.status === 'Active'),
    AttendanceRecord.find({ session: session._id })
      .populate('participant', 'fullName email participantCode department isActive')
      .sort({ scanTimestamp: -1, createdAt: -1 })
      .lean(),
    Participant.find({ isActive: true }).select('fullName email participantCode department').lean()
  ]);

  const recordedIds = new Set(records.map((r) => String(r.participant?._id || r.participant)));
  const pendingParticipants = session.status === 'Active'
    ? activeParticipants.filter((p) => !recordedIds.has(String(p._id)))
    : [];

  res.json({
    session: enriched,
    records,
    pendingParticipants
  });
});

exports.getCurrentStatusForParticipant = asyncHandler(async (req, res) => {
  await sweepExpiredSessions();

  const active = await AttendanceSession.findOne({ status: 'Active' }).lean();
  if (!active) {
    return res.json({
      activeSession: null,
      myRecord: null,
      serverTime: new Date().toISOString()
    });
  }

  let myRecord = null;
  if (req.user.role === 'participant') {
    const participant = await Participant.findOne({ user: req.user.id }).select('_id').lean();
    if (participant) {
      myRecord = await AttendanceRecord.findOne({
        session: active._id,
        participant: participant._id
      }).lean();
    }
  }

  const now = new Date();
  res.json({
    activeSession: {
      id: active._id,
      title: active.title,
      sessionCode: active.sessionCode,
      startedAt: active.startedAt,
      presentDeadline: active.presentDeadline,
      expiresAt: active.expiresAt,
      displayStatus: getSessionDisplayStatus(active, now)
    },
    myRecord,
    serverTime: now.toISOString()
  });
});
