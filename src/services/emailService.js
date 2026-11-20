const crypto = require('crypto');
const nodemailer = require('nodemailer');
const db = require('../config/db');
const configService = require('./configService');

let transporte = null;

const correoConfigurado = () => !!process.env.SMTP_HOST;

function obtenerTransporte() {
    if (!transporte) {
        const puerto = parseInt(process.env.SMTP_PORT || '587', 10);
        transporte = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port: puerto,
            secure: puerto === 465,
            auth: process.env.SMTP_USER
                ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
                : undefined
        });
    }
    return transporte;
}

const nuevoLote = () => crypto.randomUUID();

async function notificar({ estudianteId = null, destinatario, asunto, mensaje, tipo = 'general', referenciaId = null, lote = null }) {
    const { rows } = await db.query(
        `INSERT INTO notificaciones (estudiante_id, destinatario, asunto, mensaje, tipo, referencia_id, lote)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [estudianteId, destinatario, asunto, mensaje, tipo, referenciaId, lote]
    );
    const id = rows[0].id;

    if (!correoConfigurado()) {
        console.log(`📧 [correo no configurado] Para: ${destinatario} | ${asunto}`);
        return { id, enviado: false };
    }

    try {
        const config = await configService.obtener();
        const remitente = process.env.SMTP_FROM || process.env.SMTP_USER;
        await obtenerTransporte().sendMail({
            from: `"${config.nombre_remitente}" <${remitente}>`,
            to: destinatario,
            subject: asunto,
            text: `${mensaje}\n\n--\n${config.nombre_remitente}\nInstituto Tecnológico de Tlaxiaco`
        });
        await db.query('UPDATE notificaciones SET enviado = true WHERE id = $1', [id]);
        return { id, enviado: true };
    } catch (error) {
        console.error('❌ Error al enviar correo:', error.message);
        await db.query('UPDATE notificaciones SET error = $1 WHERE id = $2', [error.message.slice(0, 300), id]);
        return { id, enviado: false };
    }
}

async function notificarAutomatica(datos) {
    const config = await configService.obtener();
    if (config.notificaciones_automaticas !== 'true') return null;
    return notificar(datos);
}

async function notificarOficina({ asunto, mensaje, tipo, referenciaId }) {
    const config = await configService.obtener();
    return notificarAutomatica({ destinatario: config.contacto_correo, asunto, mensaje, tipo, referenciaId });
}

async function enviarDirecto({ destinatario, asunto, mensaje }) {
    if (!correoConfigurado()) return false;
    try {
        const config = await configService.obtener();
        const remitente = process.env.SMTP_FROM || process.env.SMTP_USER;
        await obtenerTransporte().sendMail({
            from: `"${config.nombre_remitente}" <${remitente}>`,
            to: destinatario,
            subject: asunto,
            text: `${mensaje}\n\n--\n${config.nombre_remitente}\nInstituto Tecnológico de Tlaxiaco`
        });
        return true;
    } catch (error) {
        console.error('❌ Error al enviar correo:', error.message);
        return false;
    }
}

module.exports = { notificar, notificarAutomatica, notificarOficina, enviarDirecto, nuevoLote, correoConfigurado };
