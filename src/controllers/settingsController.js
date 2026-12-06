const { ProgramSettings } = require('../models');
const asyncHandler = require('../utils/asyncHandler');
const env = require('../config/env');
const { getNextWeeklyOccurrence } = require('../utils/timeRules');

exports.getSettings = asyncHandler(async (req, res) => {
  const settings = await ProgramSettings.getOrCreateDefault();
  const nextSessionAt = getNextWeeklyOccurrence(settings, new Date());

  res.json({
    settings,
    nextSessionAt,
    rules: {
      presentWindowMinutes: env.presentWindowMinutes,
      sessionDurationMinutes: env.sessionDurationMinutes,
      closingSoonThresholdMinutes: env.closingSoonThresholdMinutes
    }
  });
});

exports.updateSettings = asyncHandler(async (req, res) => {
  const settings = await ProgramSettings.getOrCreateDefault();
  const {
    programName,
    organizationName,
    scheduledDay,
    scheduledTime,
    timezone,
    location,
    description
  } = req.body;

  if (programName !== undefined) settings.programName = String(programName).trim();
  if (organizationName !== undefined) settings.organizationName = String(organizationName).trim();

  if (scheduledDay !== undefined) {
    const dayNum = Number(scheduledDay);
    if (!Number.isInteger(dayNum) || dayNum < 0 || dayNum > 6) {
      return res.status(400).json({ error: 'Scheduled day must be an integer between 0 (Sunday) and 6 (Saturday).' });
    }
    settings.scheduledDay = dayNum;
  }

  if (scheduledTime !== undefined) {
    if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(String(scheduledTime).trim())) {
      return res.status(400).json({ error: 'Scheduled time must be in HH:mm 24-hour format.' });
    }
    settings.scheduledTime = String(scheduledTime).trim();
  }

  if (timezone !== undefined) settings.timezone = String(timezone).trim() || 'UTC';
  if (location !== undefined) settings.location = String(location).trim();
  if (description !== undefined) settings.description = String(description).trim();

  settings.updatedBy = req.user.id;
  await settings.save();

  const nextSessionAt = getNextWeeklyOccurrence(settings, new Date());

  res.json({
    message: 'Program settings saved successfully.',
    settings,
    nextSessionAt
  });
});
