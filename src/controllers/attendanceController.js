const {
  AttendanceSession,
  AttendanceRecord,
  Participant,
  ProgramSettings
} = require('../models');
const asyncHandler = require('../utils/asyncHandler');
const { evaluateScanTime, getNextWeeklyOccurrence } = require('../utils/timeRules');
const { parseAndVerifyQrPayload } = require('../services/qrService');
const { buildCsv } = require('../utils/csvExport');
const {
  getSessionCounts,
  finalizeSessionClosure,
  sweepExpiredSessions,
  getSocketIo
} = require('../services/sessionLifecycle');

/**
 * Participant scans a QR code.
 * Server strictly controls timestamp verification, status classification, and duplicate prevention.
 */
exports.scanQrAttendance = asyncHandler(async (req, res) => {
  const { qrPayload } = req.body;

  // 1. Cryptographically verify QR format and HMAC signature
  const parsed = parseAndVerifyQrPayload(qrPayload);
  if (!parsed.valid) {
    return res.status(400).json({
      code: 'INVALID_QR',
      error: 'Invalid QR code. Please scan the official session QR code.'
    });
  }

  // 2. Sweep expired sessions before checking
  await sweepExpiredSessions();

  // 3. Look up session by code + token
  const session = await AttendanceSession.findOne({
    sessionCode: parsed.sessionCode,
    qrToken: parsed.qrToken
  });

  if (!session) {
    return res.status(404).json({
      code: 'INVALID_QR',
      error: 'This QR code is not recognized or does not match any session.'
    });
  }

  // 4. Verify participant profile
  const participant = await Participant.findOne({ user: req.user.id });
  if (!participant || !participant.isActive) {
    return res.status(403).json({
      code: 'PARTICIPANT_INACTIVE',
      error: 'Your participant profile is inactive. Contact an administrator.'
    });
  }

  // 5. Evaluate session status and server time rules (0-10 Present, >10-20 Late, >=20 Closed)
  const serverNow = new Date();
  const evaluation = evaluateScanTime(session, serverNow);

  if (!evaluation.eligible) {
    if (session.status !== 'Closed') {
      await finalizeSessionClosure(session._id, 'auto_expired');
    }
    return res.status(410).json({
      code: 'SESSION_CLOSED',
      error: 'This attendance session has ended.',
      session: {
        title: session.title,
        sessionCode: session.sessionCode,
        closedAt: session.closedAt || session.expiresAt
      }
    });
  }

  // 6. Prevent duplicate registration for the same session
  const existingRecord = await AttendanceRecord.findOne({
    session: session._id,
    participant: participant._id
  }).lean();

  if (existingRecord) {
    return res.status(409).json({
      code: 'ALREADY_REGISTERED',
      error: 'Your attendance has already been recorded.',
      record: {
        status: existingRecord.status,
        scanTimestamp: existingRecord.scanTimestamp,
        sessionTitle: session.title
      }
    });
  }

  // 7. Create immutable server-validated AttendanceRecord
  let record;
  try {
    record = await AttendanceRecord.create({
      session: session._id,
      participant: participant._id,
      user: req.user.id,
      status: evaluation.status,
      scanTimestamp: serverNow,
      elapsedSeconds: evaluation.elapsedSeconds,
      recordedBy: 'qr_scan',
      audit: {
        ipAddress: req.ip || '',
        userAgent: String(req.headers['user-agent'] || '').slice(0, 250),
        sessionStartedAt: session.startedAt,
        serverEvaluatedAt: serverNow
      }
    });
  } catch (err) {
    if (err.code === 11000) {
      const dupe = await AttendanceRecord.findOne({
        session: session._id,
        participant: participant._id
      }).lean();
      return res.status(409).json({
        code: 'ALREADY_REGISTERED',
        error: 'Your attendance has already been recorded.',
        record: dupe
      });
    }
    throw err;
  }

  // 8. Broadcast live update to admin dashboard
  const counts = await getSessionCounts(session._id);
  const io = getSocketIo();
  if (io) {
    io.to('admins').emit('attendance:recorded', {
      sessionId: String(session._id),
      counts,
      scan: {
        _id: record._id,
        status: record.status,
        scanTimestamp: record.scanTimestamp,
        elapsedSeconds: record.elapsedSeconds,
        participant: {
          _id: participant._id,
          fullName: participant.fullName,
          participantCode: participant.participantCode,
          department: participant.department
        }
      }
    });
  }

  res.status(201).json({
    code: 'RECORDED',
    status: record.status,
    message: `Attendance Recorded — ${record.status}`,
    record: {
      id: record._id,
      status: record.status,
      scanTimestamp: record.scanTimestamp,
      elapsedSeconds: record.elapsedSeconds,
      sessionTitle: session.title,
      sessionCode: session.sessionCode
    }
  });
});

/**
 * Participant personal dashboard data: profile, program schedule, summary, history.
 */
exports.getMyAttendance = asyncHandler(async (req, res) => {
  await sweepExpiredSessions();

  const participant = await Participant.findOne({ user: req.user.id }).lean();
  if (!participant) {
    return res.status(404).json({ error: 'Participant profile not found.' });
  }

  const [records, settings] = await Promise.all([
    AttendanceRecord.find({ participant: participant._id })
      .populate('session', 'title sessionCode startedAt closedAt status')
      .sort({ createdAt: -1 })
      .lean(),
    ProgramSettings.getOrCreateDefault()
  ]);

  let present = 0;
  let late = 0;
  let absent = 0;

  for (const r of records) {
    if (r.status === 'Present') present += 1;
    else if (r.status === 'Late') late += 1;
    else if (r.status === 'Absent') absent += 1;
  }

  const total = records.length;
  const attendanceRate = total > 0 ? Math.round(((present + late) / total) * 100) : null;
  const nextOccurrence = getNextWeeklyOccurrence(settings, new Date());

  res.json({
    participant,
    program: {
      programName: settings.programName,
      organizationName: settings.organizationName,
      scheduledDay: settings.scheduledDay,
      scheduledTime: settings.scheduledTime,
      timezone: settings.timezone,
      location: settings.location,
      description: settings.description,
      nextSessionAt: nextOccurrence
    },
    summary: {
      present,
      late,
      absent,
      total,
      attendanceRate
    },
    history: records
  });
});

/**
 * Shared filter builder for Admin History & CSV Export.
 */
async function buildHistoryQuery(queryParams) {
  const {
    startDate,
    endDate,
    participantId,
    sessionId,
    status,
    search
  } = queryParams;

  const filter = {};

  if (status && ['Present', 'Late', 'Absent'].includes(status)) {
    filter.status = status;
  }

  if (participantId && participantId !== 'all') {
    filter.participant = participantId;
  }

  if (sessionId && sessionId !== 'all') {
    filter.session = sessionId;
  }

  if (startDate || endDate) {
    const dateRange = {};
    if (startDate) {
      const start = new Date(startDate);
      if (!Number.isNaN(start.getTime())) {
        start.setHours(0, 0, 0, 0);
        dateRange.$gte = start;
      }
    }
    if (endDate) {
      const end = new Date(endDate);
      if (!Number.isNaN(end.getTime())) {
        end.setHours(23, 59, 59, 999);
        dateRange.$lte = end;
      }
    }
    if (Object.keys(dateRange).length > 0) {
      const matchingSessions = await AttendanceSession.find({
        startedAt: dateRange
      }).select('_id').lean();
      const sessionIds = matchingSessions.map((s) => s._id);
      if (filter.session) {
        if (!sessionIds.some((id) => String(id) === String(filter.session))) {
          return { impossible: true };
        }
      } else {
        filter.session = { $in: sessionIds };
      }
    }
  }

  if (search && search.trim()) {
    const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const matchedParticipants = await Participant.find({
      $or: [
        { fullName: regex },
        { email: regex },
        { participantCode: regex },
        { department: regex }
      ]
    }).select('_id').lean();

    const pIds = matchedParticipants.map((p) => p._id);
    if (filter.participant) {
      if (!pIds.some((id) => String(id) === String(filter.participant))) {
        return { impossible: true };
      }
    } else {
      filter.participant = { $in: pIds };
    }
  }

  return { impossible: false, filter };
}

exports.getAttendanceHistory = asyncHandler(async (req, res) => {
  await sweepExpiredSessions();

  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25));

  const { impossible, filter } = await buildHistoryQuery(req.query);
  if (impossible) {
    return res.json({
      records: [],
      pagination: { page, limit, total: 0, totalPages: 1 },
      summary: { present: 0, late: 0, absent: 0, total: 0 }
    });
  }

  const [records, total, summaryAgg] = await Promise.all([
    AttendanceRecord.find(filter)
      .populate('participant', 'fullName email participantCode department isActive')
      .populate('session', 'title sessionCode startedAt closedAt status')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    AttendanceRecord.countDocuments(filter),
    AttendanceRecord.aggregate([
      { $match: filter },
      { $group: { _id: '$status', count: { $sum: 1 } } }
    ])
  ]);

  let present = 0;
  let late = 0;
  let absent = 0;
  for (const s of summaryAgg) {
    if (s._id === 'Present') present = s.count;
    else if (s._id === 'Late') late = s.count;
    else if (s._id === 'Absent') absent = s.count;
  }

  res.json({
    records,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit))
    },
    summary: {
      present,
      late,
      absent,
      total
    }
  });
});

exports.exportAttendanceCsv = asyncHandler(async (req, res) => {
  await sweepExpiredSessions();

  const { impossible, filter } = await buildHistoryQuery(req.query);
  const records = impossible
    ? []
    : await AttendanceRecord.find(filter)
        .populate('participant', 'fullName email participantCode department')
        .populate('session', 'title sessionCode startedAt closedAt')
        .sort({ createdAt: -1 })
        .lean();

  const headers = [
    'Session Code',
    'Session Title',
    'Session Date',
    'Participant ID',
    'Participant Name',
    'Email',
    'Department',
    'Status',
    'Scan Timestamp (ISO)',
    'Elapsed Seconds',
    'Recorded By'
  ];

  const rows = records.map((r) => [
    r.session?.sessionCode || '',
    r.session?.title || '',
    r.session?.startedAt ? new Date(r.session.startedAt).toISOString().split('T')[0] : '',
    r.participant?.participantCode || '',
    r.participant?.fullName || '',
    r.participant?.email || '',
    r.participant?.department || '',
    r.status,
    r.scanTimestamp ? new Date(r.scanTimestamp).toISOString() : '',
    r.elapsedSeconds !== null && r.elapsedSeconds !== undefined ? r.elapsedSeconds : '',
    r.recordedBy
  ]);

  const csv = buildCsv(headers, rows);
  const dateStamp = new Date().toISOString().split('T')[0];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="attendance-report-${dateStamp}.csv"`);
  res.send(csv);
});
