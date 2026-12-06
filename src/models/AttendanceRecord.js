const mongoose = require('mongoose');

const attendanceRecordSchema = new mongoose.Schema(
  {
    session: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'AttendanceSession',
      required: true
    },
    participant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Participant',
      required: true
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    status: {
      type: String,
      enum: ['Present', 'Late', 'Absent'],
      required: true
    },
    scanTimestamp: {
      type: Date,
      default: null
    },
    elapsedSeconds: {
      type: Number,
      default: null
    },
    recordedBy: {
      type: String,
      enum: ['qr_scan', 'system_auto_close', 'admin_manual_close'],
      required: true
    },
    audit: {
      ipAddress: { type: String, default: '' },
      userAgent: { type: String, default: '' },
      sessionStartedAt: { type: Date },
      serverEvaluatedAt: { type: Date }
    }
  },
  {
    timestamps: true
  }
);

// Prevent duplicate attendance records for the same participant in the same session
attendanceRecordSchema.index({ session: 1, participant: 1 }, { unique: true });
attendanceRecordSchema.index({ participant: 1, createdAt: -1 });
attendanceRecordSchema.index({ session: 1, status: 1 });
attendanceRecordSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model('AttendanceRecord', attendanceRecordSchema);
