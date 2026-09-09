const Student = require('../models/Student');
const Report = require('../models/Report');
const Bimester = require('../models/Bimester');
const { pool } = require('../config/database');

// Obtener todos los estudiantes (solo admin/coordinator)
const getAllStudents = async (req, res) => {
    try {
        const students = await Student.findAll();
        res.json({
            success: true,
            data: students
        });
    } catch (error) {
        console.error('Error en getAllStudents:', error);
        res.status(500).json({
            success: false,
            message: 'Error en el servidor'
        });
    }
};

// Obtener estudiante por ID
const getStudentById = async (req, res) => {
    try {
        const { id } = req.params;
        const student = await Student.findByUserId(id);
        
        if (!student) {
            return res.status(404).json({
                success: false,
                message: 'Estudiante no encontrado'
            });
        }

        // Obtener progreso
        const progress = await Student.getProgress(student.id);
        const reports = await Report.findAll({ student_id: student.id });
        const bimesters = await Bimester.findAll();

        res.json({
            success: true,
            data: {
                ...student,
                progress,
                reports,
                bimesters
            }
        });
    } catch (error) {
        console.error('Error en getStudentById:', error);
        res.status(500).json({
            success: false,
            message: 'Error en el servidor'
        });
    }
};

// Registrar nuevo estudiante (admin/coordinator)
const createStudent = async (req, res) => {
    try {
        const {
            email, password,
            control_number, full_name, career,
            semester, phone, start_date
        } = req.body;

        // Validar que no exista el número de control
        const existingStudent = await Student.findByControlNumber(control_number);
        if (existingStudent) {
            return res.status(400).json({
                success: false,
                message: 'El número de control ya está registrado'
            });
        }

        // Crear usuario
        const user = await User.create(email, password, 'student');

        // Crear estudiante
        const student = await Student.create({
            user_id: user.id,
            control_number,
            full_name,
            career,
            semester,
            phone,
            start_date
        });

        res.status(201).json({
            success: true,
            message: 'Estudiante registrado exitosamente',
            data: {
                user,
                student
            }
        });
    } catch (error) {
        console.error('Error en createStudent:', error);
        res.status(500).json({
            success: false,
            message: 'Error en el servidor'
        });
    }
};

// Actualizar estudiante
const updateStudent = async (req, res) => {
    try {
        const { id } = req.params;
        const updates = req.body;

        // Verificar que el estudiante existe
        const student = await Student.findByUserId(id);
        if (!student) {
            return res.status(404).json({
                success: false,
                message: 'Estudiante no encontrado'
            });
        }

        // Actualizar
        const updated = await Student.update(student.id, updates);
        res.json({
            success: true,
            message: 'Estudiante actualizado exitosamente',
            data: updated
        });
    } catch (error) {
        console.error('Error en updateStudent:', error);
        res.status(500).json({
            success: false,
            message: 'Error en el servidor'
        });
    }
};

// Obtener progreso del estudiante autenticado
const getMyProgress = async (req, res) => {
    try {
        const student = await Student.findByUserId(req.user.id);
        if (!student) {
            return res.status(404).json({
                success: false,
                message: 'Estudiante no encontrado'
            });
        }

        const progress = await Student.getProgress(student.id);
        const reports = await Report.findAll({ student_id: student.id });
        const bimesters = await Bimester.findAll();

        res.json({
            success: true,
            data: {
                student,
                progress,
                reports,
                bimesters
            }
        });
    } catch (error) {
        console.error('Error en getMyProgress:', error);
        res.status(500).json({
            success: false,
            message: 'Error en el servidor'
        });
    }
};

// Obtener estadísticas (admin/coordinator)
const getStats = async (req, res) => {
    try {
        const studentStats = await Student.getStats();
        const reportStats = await Report.getStats();

        res.json({
            success: true,
            data: {
                students: studentStats,
                reports: reportStats
            }
        });
    } catch (error) {
        console.error('Error en getStats:', error);
        res.status(500).json({
            success: false,
            message: 'Error en el servidor'
        });
    }
};

module.exports = {
    getAllStudents,
    getStudentById,
    createStudent,
    updateStudent,
    getMyProgress,
    getStats
};