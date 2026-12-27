const express = require('express');
const { createDepartment, listDepartments, getAdminAnalytics, listOrgUsers, changeDeptHead, resetHeadPassword } = require('../controllers/department.controller');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();
router.post('/', authenticate, authorize('UNI_ADMIN'), createDepartment);
router.get('/', authenticate, authorize('UNI_ADMIN', 'DEPT_HEAD'), listDepartments);
router.get('/analytics', authenticate, authorize('UNI_ADMIN'), getAdminAnalytics);
router.get('/users', authenticate, authorize('UNI_ADMIN'), listOrgUsers);
router.patch('/:id/head', authenticate, authorize('UNI_ADMIN'), changeDeptHead);
router.patch('/:id/reset-head-password', authenticate, authorize('UNI_ADMIN'), resetHeadPassword);

module.exports = router;