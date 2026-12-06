const mongoose = require('mongoose');

const programSettingsSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: 'default',
      unique: true
    },
    programName: {
      type: String,
      required: true,
      trim: true,
      default: 'Weekly Program'
    },
    organizationName: {
      type: String,
      required: true,
      trim: true,
      default: 'Attendance Organization'
    },
    scheduledDay: {
      type: Number,
      min: 0,
      max: 6,
      default: 1 // Monday (0 = Sunday, 6 = Saturday)
    },
    scheduledTime: {
      type: String,
      match: [/^([01]\d|2[0-3]):([0-5]\d)$/, 'Time must be in HH:mm 24-hour format'],
      default: '09:00'
    },
    timezone: {
      type: String,
      trim: true,
      default: 'UTC'
    },
    location: {
      type: String,
      trim: true,
      default: 'Main Hall'
    },
    description: {
      type: String,
      trim: true,
      maxlength: [500, 'Description cannot exceed 500 characters'],
      default: 'Weekly scheduled program attendance session.'
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    }
  },
  {
    timestamps: true
  }
);

programSettingsSchema.statics.getOrCreateDefault = async function () {
  let settings = await this.findOne({ key: 'default' });
  if (!settings) {
    settings = await this.create({ key: 'default' });
  }
  return settings;
};

module.exports = mongoose.model('ProgramSettings', programSettingsSchema);
