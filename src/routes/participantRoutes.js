const express = require('express');
const participantController = require('../controllers/participantController');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate, requireRole('admin'));

router.get('/', participantController.listParticipants);
router.post('/', participantController.createParticipant);
router.get('/:id', participantController.getParticipant);
router.put('/:id', participantController.updateParticipant);
router.patch('/:id/status', participantController.toggleParticipantStatus);
router.delete('/:id', participantController.deleteParticipant);

module.exports = router;
