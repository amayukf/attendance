const {
  Participant,
  AttendanceSession,
  AttendanceRecord,
  ProgramSettings
} = require('../models');
const asyncHandler = require('../utils/asyncHandler');
const { getSessionDisplayStatus, getNextWeeklyOccurrence } = require('../utils/timeRules');
const { sweepExpiredSessions, getSessionCounts } = require('../services/sessionLifecycle');

exports.getOverview = asyncHandler(async (req, res) => {
  await sweepExpiredSessions();

  const now = new Date();
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const endOfToday = new Date(now);
  endOfToday.setHours(23, 59, 59, 999);

  const [
    totalParticipants,
    inactiveParticipants,
    activeSession,
    todaysSessions,
    recentSessions,
    recentActivity,
    overallAgg,
    settings
  ] = await Promise.all([
    Participant.countDocuments({ isActive: true }),
    Participant.countDocuments({ isActive: false }),
    AttendanceSession.findOne({ status: 'Active' }).lean(),
    AttendanceSession.find({
      startedAt: { $gte: startOfToday, $lte: endOfToday }
    }).select('_id status').lean(),
    AttendanceSession.find()
      .sort({ startedAt: -1 })
      .limit(10)
      .lean(),
    AttendanceRecord.find()
      .populate('participant', 'fullName participantCode department')
      .populate('session', 'title sessionCode startedAt')
      .sort({ createdAt: -1 })
      .limit(10)
      .lean(),
    AttendanceRecord.aggregate([
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 }
        }
      }
    ]),
    ProgramSettings.getOrCreateDefault()
  ]);

  // Compute today's counts across today's sessions
  let presentToday = 0;
  let lateToday = 0;
  let absentToday = 0;

  if (todaysSessions.length > 0) {
    const todaySessionIds = todaysSessions.map((s) => s._id);
    const todayAgg = await AttendanceRecord.aggregate([
      { $match: { session: { $in: todaySessionIds } } },
      { $group: { _id: '$status', count: { $sum: 1 } } }
    ]);
    for (const row of todayAgg) {
      if (row._id === 'Present') presentToday = row.count;
      else if (row._id === 'Late') lateToday = row.count;
      else if (row._id === 'Absent') absentToday = row.count;
    }
  }

  // Overall attendance rate across all recorded attendance entries
  let totalPresent = 0;
  let totalLate = 0;
  let totalAbsent = 0;
  for (const row of overallAgg) {
    if (row._id === 'Present') totalPresent = row.count;
    else if (row._id === 'Late') totalLate = row.count;
    else if (row._id === 'Absent') totalAbsent = row.count;
  }
  const totalRecords = totalPresent + totalLate + totalAbsent;
  const attendanceRate = totalRecords > 0
    ? Math.round(((totalPresent + totalLate) / totalRecords) * 100)
    : null;

  // Build trend chart data (chronological order of up to 10 most recent sessions)
  const trendSessionIds = recentSessions.map((s) => s._id);
  const trendAgg = trendSessionIds.length > 0
    ? await AttendanceRecord.aggregate([
        { $match: { session: { $in: trendSessionIds } } },
        {
          $group: {
            _id: { session: '$session', status: '$status' },
            count: { $sum: 1 }
          }
        }
      ])
    : [];

  const trendMap = new Map();
  for (const row of trendAgg) {
    const sid = String(row._id.session);
    if (!trendMap.has(sid)) {
      trendMap.set(sid, { Present: 0, Late: 0, Absent: 0 });
    }
    trendMap.get(sid)[row._id.status] = row.count;
  }

  const trends = [...recentSessions]
    .reverse()
    .map((s) => {
      const c = trendMap.get(String(s._id)) || { Present: 0, Late: 0, Absent: 0 };
      const total = c.Present + c.Late + c.Absent;
      const rate = total > 0 ? Math.round(((c.Present + c.Late) / total) * 100) : 0;
      return {
        sessionId: s._id,
        title: s.title,
        sessionCode: s.sessionCode,
        startedAt: s.startedAt,
        status: s.status,
        present: c.Present,
        late: c.Late,
        absent: c.Absent,
        rate
      };
    });

  let activeSessionSummary = null;
  if (activeSession) {
    const counts = await getSessionCounts(activeSession._id);
    activeSessionSummary = {
      id: activeSession._id,
      title: activeSession.title,
      sessionCode: activeSession.sessionCode,
      startedAt: activeSession.startedAt,
      presentDeadline: activeSession.presentDeadline,
      expiresAt: activeSession.expiresAt,
      displayStatus: getSessionDisplayStatus(activeSession, now),
      counts
    };
  }

  const nextWeeklySession = getNextWeeklyOccurrence(settings, now);

  res.json({
    stats: {
      totalParticipants,
      inactiveParticipants,
      presentToday,
      lateToday,
      absentToday,
      hasSessionToday: todaysSessions.length > 0,
      attendanceRate,
      totalSessions: await AttendanceSession.countDocuments(),
      totalRecords
    },
    activeSession: activeSessionSummary,
    upcomingSession: {
      programName: settings.programName,
      organizationName: settings.organizationName,
      scheduledDay: settings.scheduledDay,
      scheduledTime: settings.scheduledTime,
      location: settings.location,
      nextSessionAt: nextWeeklySession
    },
    trends,
    recentActivity,
    serverTime: now.toISOString()
  });
});
