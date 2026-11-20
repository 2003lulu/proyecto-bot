const crypto = require('crypto');
const { enviarDirecto } = require('./emailService');
const { JWT_SECRET } = require('../config/auth');

const LLAVE = crypto.createHash('sha256').update('password-temporal:' + JWT_SECRET).digest();

function cifrar(texto) {
    const iv = crypto.randomBytes(12);
    const cifrador = crypto.createCipheriv('aes-256-gcm', LLAVE, iv);
    const datos = Buffer.concat([cifrador.update(texto, 'utf8'), cifrador.final()]);
    return [iv, cifrador.getAuthTag(), datos].map((b) => b.toString('base64')).join('.');
}

function descifrar(valor) {
    if (!valor) return null;
    try {
        const [iv, etiqueta, datos] = valor.split('.').map((p) => Buffer.from(p, 'base64'));
        const descifrador = crypto.createDecipheriv('aes-256-gcm', LLAVE, iv);
        descifrador.setAuthTag(etiqueta);
        return Buffer.concat([descifrador.update(datos), descifrador.final()]).toString('utf8');
    } catch {
        return null;
    }
}

function revisarSeguridad(password, usuario = '') {
    if (password.length < 8) return 'La contraseña debe tener al menos 8 caracteres (se recomiendan 12 o más)';
    if (password.length > 72) return 'La contraseña no puede tener más de 72 caracteres';
    if (!/[A-Z]/.test(password)) return 'La contraseña debe incluir al menos una letra mayúscula';
    if (!/[a-z]/.test(password)) return 'La contraseña debe incluir al menos una letra minúscula';
    if (!/\d/.test(password)) return 'La contraseña debe incluir al menos un número';
    if (!/[^A-Za-z0-9]/.test(password)) return 'La contraseña debe incluir al menos un símbolo (! @ # $ % * …)';
    if (usuario && password.toLowerCase().includes(String(usuario).toLowerCase())) {
        return 'La contraseña no debe contener tu usuario ni tu número de control';
    }
    return null;
}

async function guardarTemporal(db, usuarioId, password, tipo = 'temporal') {
    await db.query('UPDATE usuarios SET password_temporal = $1, password_temporal_en = now(), password_tipo = $2 WHERE id = $3',
        [cifrar(password), tipo, usuarioId]);
}

async function registrarCambio(db, usuarioId, esEstudiante, password) {
    return guardarTemporal(db, usuarioId, password, 'personal');
}

const smsConfigurado = () =>
    !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM);

function numeroInternacional(telefono) {
    const texto = String(telefono || '').trim();
    const digitos = texto.replace(/\D/g, '');
    if (texto.startsWith('+') && digitos.length >= 10) return '+' + digitos;
    if (digitos.length === 10) return '+52' + digitos;
    if (digitos.length === 12 && digitos.startsWith('52')) return '+' + digitos;
    return null;
}

async function enviarSms(telefono, mensaje) {
    const numero = numeroInternacional(telefono);
    if (!smsConfigurado() || !numero) return false;
    try {
        const cuenta = process.env.TWILIO_ACCOUNT_SID;
        const respuesta = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${cuenta}/Messages.json`, {
            method: 'POST',
            headers: {
                Authorization: 'Basic ' + Buffer.from(`${cuenta}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64'),
                'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: new URLSearchParams({ To: numero, From: process.env.TWILIO_FROM, Body: mensaje })
        });
        if (!respuesta.ok) {
            console.error('❌ Error al enviar SMS:', respuesta.status, (await respuesta.text()).slice(0, 200));
            return false;
        }
        return true;
    } catch (error) {
        console.error('❌ Error al enviar SMS:', error.message);
        return false;
    }
}

const direccion = () => (process.env.APP_URL ? process.env.APP_URL.replace(/\/$/, '') : '');

async function enviarPasswordTemporal({ nombre, correo, telefono, usuario, password, motivo = 'restablecer' }) {
    const inicio = motivo === 'registro'
        ? 'se creó tu cuenta en el Sistema de Control de Servicio Social del Instituto Tecnológico de Tlaxiaco.'
        : 'la Oficina de Servicio Social te asignó una contraseña temporal para el Sistema de Control de Servicio Social.';
    const enlace = direccion() ? `\nIngresa en: ${direccion()}` : '';

    const [porCorreo, porTelefono] = await Promise.all([
        correo ? enviarDirecto({
            destinatario: correo,
            asunto: motivo === 'registro' ? 'Tu cuenta del Sistema de Servicio Social' : 'Tu contraseña temporal del Sistema de Servicio Social',
            mensaje: `Hola, ${nombre}.\n\nTe informamos que ${inicio}\n\nUsuario: ${usuario}\nContraseña temporal: ${password}\n${enlace}\n\nNo compartas esta contraseña con nadie.`
        }) : false,
        enviarSms(telefono, `Servicio Social ITTlaxiaco. Usuario: ${usuario} Contraseña temporal: ${password}. No la compartas.${enlace ? ' ' + direccion() : ''}`)
    ]);
    return { correo: porCorreo, telefono: porTelefono };
}

function respuestaEnvio(envio, password) {
    const medios = [envio.correo && 'su correo', envio.telefono && 'su teléfono'].filter(Boolean);
    if (medios.length) {
        return { enviado: envio, envio_mensaje: `La contraseña temporal se envió a ${medios.join(' y ')}.` };
    }
    return {
        enviado: envio,
        envio_mensaje: 'No se pudo enviar por correo ni por teléfono. Entrégale la contraseña en persona.',
        password_temporal: password
    };
}

module.exports = {
    enviarPasswordTemporal, respuestaEnvio, smsConfigurado, numeroInternacional, cifrar, descifrar, guardarTemporal,
    registrarCambio, revisarSeguridad
};
