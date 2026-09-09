const Notification = require('../models/Notification');
const Student = require('../models/Student');
const { sendEmail, getDeadlineReminderTemplate } = require('../services/emailService');

// Enviar notificación masiva
const sendMassNotification = async (req, res) => {
    try {
        const { subject, message, recipients } = req.body;

        // Obtener destinatarios
        let students = [];
        if (recipients === 'all') {
            students = await Student.findAll();
        } else if (recipients === 'pending') {
            // Lógica para estudiantes con reportes pendientes
        }

        // Enviar correos en lote (con límite)
        const batchSize = 10;
        for (let i = 0; i < students.length; i += batchSize) {
            const batch = students.slice(i, i + batchSize);
            await Promise.all(batch.map(student => {
                return sendEmail(
                    student.email,
                    subject,
                    message
                );
            }));
        }

        res.json({
            success: true,
            message: `Notificaciones enviadas a ${students.length} estudiantes`
        });
    } catch (error) {
        console.error('Error en sendMassNotification:', error);
        res.status(500).json({
            success: false,
            message: 'Error en el servidor'
        });
    }
};

// Enviar recordatorio de fecha límite
const sendDeadlineReminders = async (req, res) => {
    try {
        const { bimester_id } = req.body;
        const students = await Student.findAll();
        const bimester = await Bimester.findById(bimester_id);

        let sent = 0;
        for (const student of students) {
            const report = await Report.findByStudentAndBimester(student.id, bimester_id);
            if (!report || report.status === 'pending') {
                const html = getDeadlineReminderTemplate(
                    student.full_name,
                    bimester.name,
                    bimester.deadline
                );
                await sendEmail(student.email, `⏰ Recordatorio: ${bimester.name}`, html);
                sent++;
            }
        }

        res.json({
            success: true,
            message: `Recordatorios enviados a ${sent} estudiantes`
        });
    } catch (error) {
        console.error('Error en sendDeadlineReminders:', error);
        res.status(500).json({
            success: false,
            message: 'Error en el servidor'
        });
    }
};

module.exports = {
    sendMassNotification,
    sendDeadlineReminders
};