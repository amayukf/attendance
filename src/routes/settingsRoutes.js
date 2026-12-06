const express = require('express');
const settingsController = require('../controllers/settingsController');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

router.get('/', settingsController.getSettings);
router.put('/', requireRole('admin'), settingsController.updateSettings);

module.exports = router;
