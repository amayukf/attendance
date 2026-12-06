const express = require('express');
const attendanceController = require('../controllers/attendanceController');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

// Participant endpoints
router.post('/scan', requireRole('participant'), attendanceController.scanQrAttendance);
router.get('/my', requireRole('participant'), attendanceController.getMyAttendance);

// Administrator endpoints
router.get('/history', requireRole('admin'), attendanceController.getAttendanceHistory);
router.get('/export', requireRole('admin'), attendanceController.exportAttendanceCsv);

module.exports = router;
