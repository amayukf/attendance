const { User, Participant, AttendanceRecord } = require('../models');
const asyncHandler = require('../utils/asyncHandler');

async function generateNextParticipantCode() {
  const count = await Participant.countDocuments();
  let seq = count + 1;
  while (true) {
    const code = `PRT-${String(seq).padStart(4, '0')}`;
    const exists = await Participant.exists({ participantCode: code });
    if (!exists) return code;
    seq += 1;
  }
}

exports.listParticipants = asyncHandler(async (req, res) => {
  const { search = '', status = 'all', department = '' } = req.query;

  const filter = {};
  if (status === 'active') filter.isActive = true;
  else if (status === 'inactive') filter.isActive = false;

  if (department && department !== 'all') {
    filter.department = department;
  }

  if (search.trim()) {
    const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [
      { fullName: regex },
      { email: regex },
      { participantCode: regex },
      { department: regex }
    ];
  }

  const [participants, statsAgg, departments] = await Promise.all([
    Participant.find(filter).sort({ createdAt: -1 }).lean(),
    AttendanceRecord.aggregate([
      {
        $group: {
          _id: '$participant',
          present: { $sum: { $cond: [{ $eq: ['$status', 'Present'] }, 1, 0] } },
          late: { $sum: { $cond: [{ $eq: ['$status', 'Late'] }, 1, 0] } },
          absent: { $sum: { $cond: [{ $eq: ['$status', 'Absent'] }, 1, 0] } },
          total: { $sum: 1 }
        }
      }
    ]),
    Participant.distinct('department', { department: { $ne: '' } })
  ]);

  const statsMap = new Map(statsAgg.map((s) => [String(s._id), s]));

  const enriched = participants.map((p) => {
    const s = statsMap.get(String(p._id)) || { present: 0, late: 0, absent: 0, total: 0 };
    const attended = s.present + s.late;
    const attendanceRate = s.total > 0 ? Math.round((attended / s.total) * 100) : null;
    return {
      ...p,
      stats: {
        present: s.present,
        late: s.late,
        absent: s.absent,
        total: s.total,
        attendanceRate
      }
    };
  });

  res.json({
    participants: enriched,
    departments: departments.sort()
  });
});

exports.createParticipant = asyncHandler(async (req, res) => {
  const {
    fullName,
    email,
    password,
    participantCode,
    phone = '',
    department = '',
    notes = ''
  } = req.body;

  if (!fullName || !email || !password) {
    return res.status(400).json({ error: 'Full name, email, and initial password are required.' });
  }

  if (String(password).length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const existingUser = await User.findOne({ email: normalizedEmail });
  if (existingUser) {
    return res.status(409).json({ error: 'An account with this email already exists.' });
  }

  const finalCode = participantCode && participantCode.trim()
    ? participantCode.trim().toUpperCase()
    : await generateNextParticipantCode();

  const existingCode = await Participant.exists({ participantCode: finalCode });
  if (existingCode) {
    return res.status(409).json({ error: `Participant ID "${finalCode}" is already in use.` });
  }

  const passwordHash = await User.hashPassword(String(password));
  const user = await User.create({
    name: String(fullName).trim(),
    email: normalizedEmail,
    passwordHash,
    role: 'participant',
    isActive: true
  });

  try {
    const participant = await Participant.create({
      user: user._id,
      participantCode: finalCode,
      fullName: String(fullName).trim(),
      email: normalizedEmail,
      phone: String(phone).trim(),
      department: String(department).trim(),
      notes: String(notes).trim(),
      isActive: true
    });

    res.status(201).json({
      message: 'Participant registered successfully.',
      participant
    });
  } catch (err) {
    await User.findByIdAndDelete(user._id);
    throw err;
  }
});

exports.getParticipant = asyncHandler(async (req, res) => {
  const participant = await Participant.findById(req.params.id).lean();
  if (!participant) {
    return res.status(404).json({ error: 'Participant not found.' });
  }

  const records = await AttendanceRecord.find({ participant: participant._id })
    .populate('session', 'title sessionCode startedAt status')
    .sort({ createdAt: -1 })
    .limit(20)
    .lean();

  res.json({ participant, records });
});

exports.updateParticipant = asyncHandler(async (req, res) => {
  const participant = await Participant.findById(req.params.id);
  if (!participant) {
    return res.status(404).json({ error: 'Participant not found.' });
  }

  const user = await User.findById(participant.user).select('+passwordHash');
  if (!user) {
    return res.status(404).json({ error: 'Linked user account not found.' });
  }

  const {
    fullName,
    email,
    participantCode,
    phone,
    department,
    notes,
    isActive,
    newPassword
  } = req.body;

  if (email !== undefined) {
    const normalizedEmail = String(email).trim().toLowerCase();
    if (normalizedEmail !== participant.email) {
      const emailTaken = await User.exists({ email: normalizedEmail, _id: { $ne: user._id } });
      if (emailTaken) {
        return res.status(409).json({ error: 'Another user already uses this email address.' });
      }
      participant.email = normalizedEmail;
      user.email = normalizedEmail;
    }
  }

  if (participantCode !== undefined && participantCode.trim()) {
    const normalizedCode = participantCode.trim().toUpperCase();
    if (normalizedCode !== participant.participantCode) {
      const codeTaken = await Participant.exists({
        participantCode: normalizedCode,
        _id: { $ne: participant._id }
      });
      if (codeTaken) {
        return res.status(409).json({ error: `Participant ID "${normalizedCode}" is already in use.` });
      }
      participant.participantCode = normalizedCode;
    }
  }

  if (fullName !== undefined) {
    participant.fullName = String(fullName).trim();
    user.name = participant.fullName;
  }
  if (phone !== undefined) participant.phone = String(phone).trim();
  if (department !== undefined) participant.department = String(department).trim();
  if (notes !== undefined) participant.notes = String(notes).trim();

  if (typeof isActive === 'boolean') {
    participant.isActive = isActive;
    user.isActive = isActive;
  }

  if (newPassword && String(newPassword).trim()) {
    if (String(newPassword).length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters long.' });
    }
    user.passwordHash = await User.hashPassword(String(newPassword));
  }

  await user.save();
  await participant.save();

  res.json({
    message: 'Participant updated successfully.',
    participant
  });
});

exports.toggleParticipantStatus = asyncHandler(async (req, res) => {
  const participant = await Participant.findById(req.params.id);
  if (!participant) {
    return res.status(404).json({ error: 'Participant not found.' });
  }

  const nextActive = typeof req.body.isActive === 'boolean'
    ? req.body.isActive
    : !participant.isActive;

  participant.isActive = nextActive;
  await participant.save();

  await User.findByIdAndUpdate(participant.user, { isActive: nextActive });

  res.json({
    message: `Participant ${nextActive ? 'activated' : 'deactivated'} successfully.`,
    participant
  });
});

exports.deleteParticipant = asyncHandler(async (req, res) => {
  const participant = await Participant.findById(req.params.id);
  if (!participant) {
    return res.status(404).json({ error: 'Participant not found.' });
  }

  await Promise.all([
    AttendanceRecord.deleteMany({ participant: participant._id }),
    User.findByIdAndDelete(participant.user),
    Participant.findByIdAndDelete(participant._id)
  ]);

  res.json({ message: 'Participant and associated records permanently removed.' });
});
