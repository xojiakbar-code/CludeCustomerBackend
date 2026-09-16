// ============================================================
// AI ROUTES
// ============================================================

const express = require('express');
const router = express.Router();
const { analyzeData } = require('../controllers/aiController');
const { authAdminCustomer } = require('../middleware/auth');

router.post('/analyze', authAdminCustomer, analyzeData);

module.exports = router;