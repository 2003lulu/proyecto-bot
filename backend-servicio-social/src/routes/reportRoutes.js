const express = require('express');
const router = express.Router();
const reportController = require('../controllers/reportController');
const { authenticate, authorize } = require('../middlewares/auth');
const upload = require('../middlewares/upload');

// Rutas para estudiante
router.post('/upload', authenticate, upload.single('file'), reportController.uploadReport);
router.get('/my-reports', authenticate, reportController.getMyReports);

// Rutas para admin/coordinator
router.get('/', authenticate, authorize('admin', 'coordinator'), reportController.getAllReports);
router.put('/:id/review', authenticate, authorize('admin', 'coordinator'), reportController.reviewReport);

module.exports = router;