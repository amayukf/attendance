const express = require('express');
const sessionController = require('../controllers/sessionController');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

// Safe status endpoint for participants and admins (does not expose QR secrets)
router.get('/current-status', sessionController.getCurrentStatusForParticipant);

// Administrator session management endpoints
router.get('/', requireRole('admin'), sessionController.listSessions);
router.get('/active', requireRole('admin'), sessionController.getActiveSession);
router.post('/start', requireRole('admin'), sessionController.startSession);
router.post('/:id/close', requireRole('admin'), sessionController.closeSession);
router.get('/:id', requireRole('admin'), sessionController.getSessionDetails);

module.exports = router;
