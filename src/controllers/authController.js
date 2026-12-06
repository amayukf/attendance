const { User, Participant } = require('../models');
const asyncHandler = require('../utils/asyncHandler');
const {
  signAuthToken,
  setAuthCookie,
  clearAuthCookie
} = require('../middleware/auth');

exports.getSetupStatus = asyncHandler(async (req, res) => {
  const adminCount = await User.countDocuments({ role: 'admin' });
  res.json({
    needsAdminSetup: adminCount === 0
  });
});

exports.setupInitialAdmin = asyncHandler(async (req, res) => {
  const existingAdmins = await User.countDocuments({ role: 'admin' });
  if (existingAdmins > 0) {
    return res.status(403).json({
      error: 'Initial administrator setup has already been completed.'
    });
  }

  const { name, email, password } = req.body;
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Name, email, and password are required.' });
  }
  if (String(password).length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
  }

  const passwordHash = await User.hashPassword(password);
  const admin = await User.create({
    name: String(name).trim(),
    email: String(email).trim().toLowerCase(),
    passwordHash,
    role: 'admin',
    isActive: true,
    lastLoginAt: new Date()
  });

  const token = signAuthToken(admin);
  setAuthCookie(res, token);

  res.status(201).json({
    message: 'Administrator account created successfully.',
    user: admin.toSafeJSON()
  });
});

exports.login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail }).select('+passwordHash');

  if (!user) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  const isValid = await user.verifyPassword(String(password));
  if (!isValid) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  if (!user.isActive) {
    return res.status(403).json({
      error: 'Your account has been deactivated. Please contact an administrator.'
    });
  }

  let participant = null;
  if (user.role === 'participant') {
    participant = await Participant.findOne({ user: user._id }).lean();
    if (!participant || !participant.isActive) {
      return res.status(403).json({
        error: 'Your participant profile is inactive. Please contact an administrator.'
      });
    }
  }

  user.lastLoginAt = new Date();
  await user.save();

  const token = signAuthToken(user);
  setAuthCookie(res, token);

  res.json({
    user: user.toSafeJSON(),
    participant
  });
});

exports.logout = asyncHandler(async (req, res) => {
  clearAuthCookie(res);
  res.json({ message: 'Logged out successfully.' });
});

exports.getMe = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) {
    return res.status(404).json({ error: 'User not found.' });
  }

  let participant = null;
  if (user.role === 'participant') {
    participant = await Participant.findOne({ user: user._id }).lean();
  }

  res.json({
    user: user.toSafeJSON(),
    participant
  });
});

exports.changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Current password and new password are required.' });
  }
  if (String(newPassword).length < 8) {
    return res.status(400).json({ error: 'New password must be at least 8 characters long.' });
  }

  const user = await User.findById(req.user.id).select('+passwordHash');
  if (!user) {
    return res.status(404).json({ error: 'User not found.' });
  }

  const matches = await user.verifyPassword(String(currentPassword));
  if (!matches) {
    return res.status(400).json({ error: 'Current password is incorrect.' });
  }

  user.passwordHash = await User.hashPassword(String(newPassword));
  await user.save();

  res.json({ message: 'Password updated successfully.' });
});
