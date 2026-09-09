const transporter = require('../config/email');
require('dotenv').config();

// Enviar correo
const sendEmail = async (to, subject, html, attachments = []) => {
    try {
        const mailOptions = {
            from: `"Servicio Social ITT" <${process.env.EMAIL_USER}>`,
            to,
            subject,
            html,
            attachments
        };

        const info = await transporter.sendMail(mailOptions);
        console.log('📧 Correo enviado:', info.messageId);
        return info;
    } catch (error) {
        console.error('Error enviando correo:', error);
        throw new Error('Error al enviar el correo');
    }
};

// Plantilla de notificación de reporte revisado
const getReportReviewTemplate = (studentName, reportBimester, status, feedback, grade) => {
    const statusMessages = {
        'approved': '✅ Aprobado',
        'rejected': '❌ Rechazado'
    };

    return `
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="UTF-8">
            <style>
                body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
                .container { max-width: 600px; margin: 0 auto; padding: 20px; }
                .header { background: #0f2b5b; color: white; padding: 20px; text-align: center; }
                .content { padding: 20px; background: #f8f9fa; }
                .footer { text-align: center; padding: 20px; font-size: 12px; color: #666; }
                .button { display: inline-block; background: #0f2b5b; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; }
            </style>
        </head>
        <body>
            <div class="container">
                <div class="header">
                    <h2>📄 Servicio Social - Reporte Revisado</h2>
                </div>
                <div class="content">
                    <p>Hola <strong>${studentName}</strong>,</p>
                    <p>Tu reporte del <strong>${reportBimester}</strong> ha sido revisado.</p>
                    <p><strong>Estado:</strong> ${statusMessages[status] || status}</p>
                    ${grade ? `<p><strong>Calificación:</strong> ${grade}/100</p>` : ''}
                    ${feedback ? `<p><strong>Retroalimentación:</strong><br>${feedback}</p>` : ''}
                    <p style="margin-top: 20px;">
                        <a href="https://tusistema.com/reportes" class="button">Ver en el sistema</a>
                    </p>
                </div>
                <div class="footer">
                    <p>Instituto Tecnológico de Tlaxiaco - Departamento de Gestión Tecnológica y Vinculación</p>
                    <p>© 2026 - Sistema de Servicio Social</p>
                </div>
            </div>
        </body>
        </html>
    `;
};

// Plantilla de recordatorio de entrega
const getDeadlineReminderTemplate = (studentName, bimesterName, deadline) => {
    return `
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="UTF-8">
            <style>
                body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
                .container { max-width: 600px; margin: 0 auto; padding: 20px; }
                .header { background: #c62828; color: white; padding: 20px; text-align: center; }
                .content { padding: 20px; background: #f8f9fa; }
                .footer { text-align: center; padding: 20px; font-size: 12px; color: #666; }
                .button { display: inline-block; background: #c62828; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; }
            </style>
        </head>
        <body>
            <div class="container">
                <div class="header">
                    <h2>⏰ Recordatorio de Entrega</h2>
                </div>
                <div class="content">
                    <p>Hola <strong>${studentName}</strong>,</p>
                    <p>Te recordamos que la fecha límite para entregar el <strong>${bimesterName}</strong> es el <strong>${new Date(deadline).toLocaleDateString('es-MX')}</strong>.</p>
                    <p>No olvides subir tu reporte a tiempo para evitar penalizaciones.</p>
                    <p style="margin-top: 20px;">
                        <a href="https://tusistema.com/reportes" class="button">Subir mi reporte</a>
                    </p>
                </div>
                <div class="footer">
                    <p>Instituto Tecnológico de Tlaxiaco - Departamento de Gestión Tecnológica y Vinculación</p>
                    <p>© 2026 - Sistema de Servicio Social</p>
                </div>
            </div>
        </body>
        </html>
    `;
};

module.exports = {
    sendEmail,
    getReportReviewTemplate,
    getDeadlineReminderTemplate
};