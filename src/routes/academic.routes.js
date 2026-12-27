const express = require('express');
const {
  createTeacher,
  createBatch,
  assignCoordinator,
  generateStudents,
  getDeptAnalytics,
} = require('../controllers/academic.controller');
const { authenticate, authorize } = require('../middleware/auth');

const router = express.Router();

router.get('/analytics', authenticate, authorize('DEPT_HEAD'), getDeptAnalytics);
router.post('/teachers', authenticate, authorize('DEPT_HEAD'), createTeacher);
router.post('/batches', authenticate, authorize('DEPT_HEAD'), createBatch);
router.post('/batches/:batchId/coordinators', authenticate, authorize('DEPT_HEAD'), assignCoordinator);
router.post('/batches/:batchId/students/generate', authenticate, authorize('UNI_ADMIN', 'DEPT_HEAD'), generateStudents);

module.exports = router;