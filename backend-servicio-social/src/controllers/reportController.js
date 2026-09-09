const Report = require('../models/Report');
const Student = require('../models/Student');
const Bimester = require('../models/Bimester');
const { uploadToCloudinary, deleteFromCloudinary } = require('../services/cloudinaryService');
const { sendEmail } = require('../services/emailService');

// Subir reporte (estudiante)
const uploadReport = async (req, res) => {
    try {
        const { bimester_id } = req.body;
        const file = req.file;

        if (!file) {
            return res.status(400).json({
                success: false,
                message: 'No se proporcionó ningún archivo'
            });
        }

        // Verificar que el estudiante existe
        const student = await Student.findByUserId(req.user.id);
        if (!student) {
            return res.status(404).json({
                success: false,
                message: 'Estudiante no encontrado'
            });
        }

        // Verificar que el bimestre existe
        const bimester = await Bimester.findById(bimester_id);
        if (!bimester) {
            return res.status(404).json({
                success: false,
                message: 'Bimestre no encontrado'
            });
        }

        // Verificar que no haya subido reporte para este bimestre
        const existingReport = await Report.findByStudentAndBimester(student.id, bimester_id);
        if (existingReport) {
            return res.status(400).json({
                success: false,
                message: 'Ya has subido un reporte para este bimestre'
            });
        }

        // Subir archivo a Cloudinary
        const uploadResult = await uploadToCloudinary(file.buffer, {
            folder: `servicio-social/reportes/${student.control_number}`,
            public_id: `bimestre_${bimester.number}_${Date.now()}`
        });

        // Crear registro en la base de datos
        const report = await Report.create({
            student_id: student.id,
            bimester_id: bimester.id,
            file_url: uploadResult.secure_url,
            file_name: file.originalname,
            file_size: file.size,
            mime_type: file.mimetype
        });

        // Notificar al coordinador (opcional)
        // await sendEmail(...);

        res.status(201).json({
            success: true,
            message: 'Reporte subido exitosamente',
            data: report
        });

    } catch (error) {
        console.error('Error en uploadReport:', error);
        res.status(500).json({
            success: false,
            message: 'Error al subir el reporte'
        });
    }
};

// Obtener mis reportes (estudiante)
const getMyReports = async (req, res) => {
    try {
        const student = await Student.findByUserId(req.user.id);
        if (!student) {
            return res.status(404).json({
                success: false,
                message: 'Estudiante no encontrado'
            });
        }

        const reports = await Report.findAll({ student_id: student.id });
        const bimesters = await Bimester.findAll();

        // Combinar datos
        const reportesData = bimesters.map(b => {
            const report = reports.find(r => r.bimester_id === b.id);
            return {
                bimester: b,
                report: report || null
            };
        });

        res.json({
            success: true,
            data: reportesData
        });
    } catch (error) {
        console.error('Error en getMyReports:', error);
        res.status(500).json({
            success: false,
            message: 'Error en el servidor'
        });
    }
};

// Revisar reporte (admin/coordinator)
const reviewReport = async (req, res) => {
    try {
        const { id } = req.params;
        const { status, grade, feedback } = req.body;

        // Verificar que el reporte existe
        const report = await Report.findById(id);
        if (!report) {
            return res.status(404).json({
                success: false,
                message: 'Reporte no encontrado'
            });
        }

        // Validar estado
        if (!['approved', 'rejected'].includes(status)) {
            return res.status(400).json({
                success: false,
                message: 'Estado inválido. Usa "approved" o "rejected"'
            });
        }

        // Actualizar reporte
        const updatedReport = await Report.review(id, status, grade, feedback);

        // Si está aprobado, actualizar horas del estudiante
        if (status === 'approved' && grade >= 70) {
            const student = await Student.findByUserId(report.student_id);
            if (student) {
                // Sumar horas del bimestre (ejemplo: 125 horas por bimestre)
                await Student.update(student.id, {
                    completed_hours: student.completed_hours + 125
                });
            }
        }

        // Enviar notificación por correo
        // await sendEmail(...);

        res.json({
            success: true,
            message: 'Reporte revisado exitosamente',
            data: updatedReport
        });

    } catch (error) {
        console.error('Error en reviewReport:', error);
        res.status(500).json({
            success: false,
            message: 'Error en el servidor'
        });
    }
};

// Obtener todos los reportes (admin/coordinator)
const getAllReports = async (req, res) => {
    try {
        const { status, bimester_id } = req.query;
        const filters = {};
        if (status) filters.status = status;
        if (bimester_id) filters.bimester_id = bimester_id;

        const reports = await Report.findAll(filters);
        res.json({
            success: true,
            data: reports
        });
    } catch (error) {
        console.error('Error en getAllReports:', error);
        res.status(500).json({
            success: false,
            message: 'Error en el servidor'
        });
    }
};

module.exports = {
    uploadReport,
    getMyReports,
    reviewReport,
    getAllReports
};