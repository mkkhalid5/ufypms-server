const express = require('express');
const { registerAdmin, login, changePassword } = require('../controllers/auth.controller');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

router.post('/register-admin', registerAdmin); // Public: Admin + Org create
router.post('/login', login); // Public: Sob role login
router.patch('/change-password', authenticate, changePassword); // Protected: Token lagbe

module.exports = router;