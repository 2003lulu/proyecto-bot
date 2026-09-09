const express = require('express');
const router = express.Router();
const studentController = require('../controllers/studentController');
const { authenticate, authorize } = require('../middlewares/auth');

// Rutas para admin/coordinator
router.get('/', authenticate, authorize('admin', 'coordinator'), studentController.getAllStudents);
router.get('/stats', authenticate, authorize('admin', 'coordinator'), studentController.getStats);
router.get('/:id', authenticate, authorize('admin', 'coordinator'), studentController.getStudentById);
router.post('/', authenticate, authorize('admin', 'coordinator'), studentController.createStudent);
router.put('/:id', authenticate, authorize('admin', 'coordinator'), studentController.updateStudent);

// Rutas para estudiante
router.get('/me/progress', authenticate, studentController.getMyProgress);

module.exports = router;