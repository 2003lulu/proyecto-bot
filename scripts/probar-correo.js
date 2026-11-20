require('dotenv').config();
const nodemailer = require('nodemailer');

const destinatario = process.argv[2];
const faltan = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'].filter((clave) => !process.env[clave]);

if (!destinatario) {
    console.log('Indica a quién enviar la prueba:  npm run probar-correo -- tucorreo@gmail.com');
    process.exit(1);
}
if (faltan.length) {
    console.log(`Falta llenar en .env: ${faltan.join(', ')}`);
    process.exit(1);
}

const puerto = parseInt(process.env.SMTP_PORT || '587', 10);
const transporte = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: puerto,
    secure: puerto === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
});

(async () => {
    try {
        await transporte.verify();
        await transporte.sendMail({
            from: `"Servicio Social - IT Tlaxiaco" <${process.env.SMTP_FROM || process.env.SMTP_USER}>`,
            to: destinatario,
            subject: 'Prueba de correo del Sistema de Servicio Social',
            text: 'Si recibiste este mensaje, el sistema ya puede enviar contraseñas temporales y notificaciones por correo.'
        });
        console.log(`✅ Correo enviado a ${destinatario}. Revisa la bandeja de entrada (y la de spam).`);
    } catch (error) {
        console.log('❌ No se pudo enviar el correo.');
        if (error.code === 'EAUTH') {
            console.log('   El correo o la contraseña no son aceptados. Con Gmail usa una "contraseña de aplicación", no tu contraseña normal.');
        } else if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS'].includes(error.code)) {
            console.log('   No hubo conexión con el servidor de correo. Revisa SMTP_HOST, SMTP_PORT y tu internet.');
        }
        console.log('   Detalle:', error.message);
        process.exit(1);
    }
})();
