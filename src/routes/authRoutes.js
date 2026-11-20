const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const personal = require('../services/personalService');
const crypto = require('crypto');
const { JWT_SECRET, JWT_VIGENCIA, JWT_VIGENCIA_RECORDAR } = require('../config/auth');
const { enviarDirecto, correoConfigurado } = require('../services/emailService');
const { revisarSeguridad, registrarCambio, guardarTemporal, descifrar } = require('../services/credencialesService');
const { autenticar } = require('../middlewares/auth');

const router = express.Router();

router.post('/login', async (req, res) => {
    const { identifier, password, rol, recordar } = req.body || {};

    if (!identifier || !password) {
        return res.status(400).json({ success: false, message: 'Usuario y contraseña son requeridos' });
    }

    const identificador = String(identifier).trim().toLowerCase();
    const { rows } = await db.query(
        `SELECT u.id, u.correo, u.password_hash, u.rol, u.estatus, u.password_temporal, u.password_tipo,
                e.id AS estudiante_id, e.nombre AS nombre_estudiante, e.numero_control, e.carrera,
                a.id AS administrador_id, a.nombre AS nombre_administrador, a.ocupacion, a.sexo AS sexo_administrador
         FROM usuarios u
         LEFT JOIN estudiantes e ON e.usuario_id = u.id
         LEFT JOIN administradores a ON a.usuario_id = u.id
         WHERE lower(u.correo) = $1 OR lower(u.nombre_usuario) = $1 OR lower(e.numero_control) = $1`,
        [identificador]
    );
    const usuario = rows[0];

    const passwordValido = usuario && await bcrypt.compare(String(password), usuario.password_hash);
    if (!passwordValido || (rol && usuario.rol !== rol)) {
        return res.status(401).json({ success: false, message: 'Credenciales incorrectas' });
    }

    if (usuario.estatus !== 'activo') {
        return res.status(403).json({
            success: false,
            message: 'Tu cuenta está inactiva. Comunícate con la Oficina de Servicio Social.'
        });
    }

    if (descifrar(usuario.password_temporal) !== String(password)) {
        await guardarTemporal(db, usuario.id, String(password), usuario.password_tipo || 'personal');
    }

    const datos = {
        id: usuario.id,
        rol: usuario.rol,
        correo: usuario.correo,
        nombre: usuario.nombre_estudiante || usuario.nombre_administrador,
        estudiante_id: usuario.estudiante_id || undefined,
        administrador_id: usuario.administrador_id || undefined,
        numero_control: usuario.numero_control || undefined,
        carrera: usuario.carrera || undefined,
        ocupacion: usuario.ocupacion || undefined,
        sexo: usuario.sexo_administrador || undefined,
        administrador_sistema: personal.esAdministradorSistema(usuario.ocupacion) || undefined
    };

    const token = jwt.sign(datos, JWT_SECRET, { expiresIn: recordar ? JWT_VIGENCIA_RECORDAR : JWT_VIGENCIA });
    res.json({ success: true, message: 'Login exitoso', token, user: datos });
});

const VIGENCIA_ENLACE_MINUTOS = 60;
const hashDe = (token) => crypto.createHash('sha256').update(token).digest('hex');

function direccionPublica(req) {
    if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, '');
    if (process.env.NODE_ENV === 'production') throw new Error('Falta APP_URL para armar el enlace de recuperación');
    return `${req.protocol}://${req.get('host')}`;
}

router.post('/recuperar', async (req, res) => {
    const identificador = String((req.body && req.body.identifier) || '').trim().toLowerCase();
    const respuesta = {
        success: true,
        message: 'Si los datos corresponden a una cuenta activa, enviamos a su correo un enlace para restablecer la contraseña. Revisa también la carpeta de spam.'
    };
    if (!identificador) return res.status(400).json({ success: false, message: 'Escribe tu número de control, usuario o correo' });

    const { rows } = await db.query(
        `SELECT u.id, u.correo, u.estatus, COALESCE(e.nombre, a.nombre) AS nombre
         FROM usuarios u
         LEFT JOIN estudiantes e ON e.usuario_id = u.id
         LEFT JOIN administradores a ON a.usuario_id = u.id
         WHERE lower(u.correo) = $1 OR lower(u.nombre_usuario) = $1 OR lower(e.numero_control) = $1`,
        [identificador]
    );
    const usuario = rows[0];
    if (!usuario || usuario.estatus !== 'activo') return res.json(respuesta);

    const reciente = await db.query(
        `SELECT 1 FROM recuperaciones WHERE usuario_id = $1 AND creado_en > now() - interval '2 minutes'`,
        [usuario.id]
    );
    if (reciente.rows.length) return res.json(respuesta);

    const token = crypto.randomBytes(32).toString('base64url');
    await db.query(
        `INSERT INTO recuperaciones (usuario_id, token_hash, expira)
         VALUES ($1, $2, now() + make_interval(mins => $3))`,
        [usuario.id, hashDe(token), VIGENCIA_ENLACE_MINUTOS]
    );

    const enlace = `${direccionPublica(req)}/restablecer.html?token=${token}`;
    const enviado = await enviarDirecto({
        destinatario: usuario.correo,
        asunto: 'Restablecer tu contraseña del Sistema de Servicio Social',
        mensaje: `Hola, ${usuario.nombre}.\n\nRecibimos una solicitud para restablecer tu contraseña. Abre este enlace para crear una nueva (vence en ${VIGENCIA_ENLACE_MINUTOS} minutos):\n\n${enlace}\n\nSi no la solicitaste, ignora este correo; tu contraseña no cambiará.`
    });

    if (!enviado && process.env.NODE_ENV !== 'production') {
        console.log(`🔑 [correo no configurado] Enlace para restablecer la contraseña de ${usuario.correo}: ${enlace}`);
    }
    res.json(respuesta);
});

router.post('/restablecer', async (req, res) => {
    const token = String((req.body && req.body.token) || '');
    const password = String((req.body && req.body.password) || '');
    const { rows } = await db.query(
        `SELECT r.id, r.usuario_id, u.nombre_usuario, e.numero_control
         FROM recuperaciones r
         JOIN usuarios u ON u.id = r.usuario_id
         LEFT JOIN estudiantes e ON e.usuario_id = u.id
         WHERE r.token_hash = $1 AND r.usado = false AND r.expira > now()`,
        [hashDe(token)]
    );
    if (!rows[0]) {
        return res.status(400).json({ success: false, message: 'El enlace no es válido o ya venció. Solicita uno nuevo.' });
    }
    const debil = revisarSeguridad(password, rows[0].numero_control || rows[0].nombre_usuario);
    if (debil) return res.status(400).json({ success: false, message: debil });

    const hash = await bcrypt.hash(password, 10);
    await db.transaccion(async (tx) => {
        await tx.query('UPDATE usuarios SET password_hash = $1 WHERE id = $2', [hash, rows[0].usuario_id]);
        await registrarCambio(tx, rows[0].usuario_id, !!rows[0].numero_control, password);
        await tx.query('UPDATE recuperaciones SET usado = true WHERE usuario_id = $1', [rows[0].usuario_id]);
    });
    res.json({ success: true, message: 'Tu contraseña se actualizó. Ya puedes iniciar sesión.' });
});

router.get('/recuperar/disponible', (req, res) => {
    res.json({ success: true, correo: correoConfigurado() });
});

router.get('/perfil', autenticar, (req, res) => {
    const { iat, exp, ...usuario } = req.usuario;
    res.json({ success: true, user: usuario });
});

module.exports = router;
