const mongoose = require('mongoose');

const attendanceSessionSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Session title is required'],
      trim: true,
      maxlength: [140, 'Title cannot exceed 140 characters']
    },
    sessionCode: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true
    },
    qrToken: {
      type: String,
      required: true,
      unique: true
    },
    qrSignature: {
      type: String,
      required: true
    },
    scheduledDate: {
      type: Date,
      required: true
    },
    startedAt: {
      type: Date,
      required: true,
      default: Date.now
    },
    presentDeadline: {
      type: Date,
      required: true
    },
    expiresAt: {
      type: Date,
      required: true
    },
    closedAt: {
      type: Date,
      default: null
    },
    status: {
      type: String,
      enum: ['Active', 'Closed'],
      default: 'Active'
    },
    closeReason: {
      type: String,
      enum: ['auto_expired', 'manual_admin', null],
      default: null
    },
    startedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    closedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    expectedParticipantsCount: {
      type: Number,
      default: 0
    },
    absentFinalized: {
      type: Boolean,
      default: false
    },
    notes: {
      type: String,
      trim: true,
      maxlength: [500, 'Notes cannot exceed 500 characters'],
      default: ''
    }
  },
  {
    timestamps: true
  }
);

// Enforce at most one Active session at any time at database level
attendanceSessionSchema.index(
  { status: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'Active' }
  }
);
attendanceSessionSchema.index({ startedAt: -1 });
attendanceSessionSchema.index({ status: 1, expiresAt: 1 });

module.exports = mongoose.model('AttendanceSession', attendanceSessionSchema);
