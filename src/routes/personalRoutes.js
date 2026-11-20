const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const personal = require('../services/personalService');
const { enviarPasswordTemporal, respuestaEnvio, guardarTemporal, descifrar } = require('../services/credencialesService');

const router = express.Router();

const error = (res, codigo, mensaje) => res.status(codigo).json({ success: false, message: mensaje });
const texto = (valor, maximo = 200) => String(valor ?? '').trim().slice(0, maximo);
const passwordTemporal = () => crypto.randomBytes(6).toString('base64url');

function leerDatos(cuerpo) {
    const datos = {
        nombre: texto(cuerpo.nombre, 150),
        ocupacion: texto(cuerpo.ocupacion, 150),
        sexo: texto(cuerpo.sexo, 10),
        telefono: texto(cuerpo.telefono, 20) || null,
        nombre_usuario: texto(cuerpo.nombre_usuario, 50),
        correo: texto(cuerpo.correo, 150).toLowerCase()
    };
    if (!datos.nombre || !datos.ocupacion || !datos.nombre_usuario || !datos.correo) {
        return { error: 'Completa nombre, ocupación, usuario y correo' };
    }
    if (!personal.OCUPACIONES.includes(datos.ocupacion)) return { error: 'Selecciona una ocupación de la lista' };
    if (!['Femenino', 'Masculino'].includes(datos.sexo)) return { error: 'Selecciona el sexo: Femenino o Masculino' };
    if (!datos.telefono) return { error: 'Captura el teléfono' };
    if (!/^\+?[\d\s()-]{10,20}$/.test(datos.telefono) || datos.telefono.replace(/\D/g, '').length < 10) {
        return { error: 'El teléfono debe tener 10 dígitos, por ejemplo 9531234567' };
    }
    if (!/^[A-Za-z0-9._-]{4,50}$/.test(datos.nombre_usuario)) {
        return { error: 'El usuario debe tener de 4 a 50 letras, números, puntos o guiones, sin espacios' };
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(datos.correo)) return { error: 'El correo electrónico no es válido' };
    return { datos };
}

async function duplicado(datos, usuarioId = 0) {
    const { rows } = await db.query(
        `SELECT 1 FROM usuarios WHERE (lower(correo) = $1 OR lower(nombre_usuario) = $2) AND id <> $3`,
        [datos.correo, datos.nombre_usuario, usuarioId]
    );
    return rows.length > 0;
}

async function miembro(id) {
    const { rows } = await db.query(
        `SELECT a.id, a.usuario_id, a.nombre, a.ocupacion, a.telefono, u.estatus, u.correo, u.nombre_usuario
         FROM administradores a JOIN usuarios u ON u.id = a.usuario_id
         WHERE a.id = $1 AND a.eliminado_en IS NULL`,
        [id]
    );
    return rows[0] || null;
}

async function quedariaSinAdministrador(cuenta) {
    return personal.esAdministradorSistema(cuenta.ocupacion) && cuenta.estatus === 'activo'
        && (await personal.otrosAdministradoresSistema(cuenta.id)) === 0;
}

router.get('/', async (req, res) => {
    const { rows } = await db.query(
        `SELECT a.id, a.nombre, a.ocupacion, a.sexo, a.telefono, u.nombre_usuario, u.correo, u.estatus, u.creado_en,
                u.password_temporal, u.password_temporal_en, u.password_tipo
         FROM administradores a JOIN usuarios u ON u.id = a.usuario_id
         WHERE a.eliminado_en IS NULL
         ORDER BY a.nombre`
    );
    res.json({
        success: true,
        personal: rows.map(({ password_temporal: cifrada, password_temporal_en: en, password_tipo: tipo, ...p }) => ({
            ...p,
            password: cifrada ? { valor: descifrar(cifrada), tipo: tipo || 'temporal', asignada_en: en } : null,
            administrador_sistema: personal.esAdministradorSistema(p.ocupacion),
            soy_yo: p.id === req.usuario.administrador_id
        })),
        ocupaciones: personal.OCUPACIONES
    });
});

router.get('/sugerir-usuario', async (req, res) => {
    res.json({ success: true, usuario: await personal.sugerirUsuario(texto(req.query.nombre, 150), texto(req.query.ocupacion, 150)) });
});

router.post('/', async (req, res) => {
    const { datos, error: mensaje } = leerDatos(req.body || {});
    if (mensaje) return error(res, 400, mensaje);

    const elegida = String(req.body.password || '');
    if (elegida) {
        const debil = personal.revisarPassword(elegida, datos.nombre_usuario);
        if (debil) return error(res, 400, debil);
    }
    if (await duplicado(datos)) return error(res, 409, 'Ya existe una cuenta con ese usuario o correo');

    const password = elegida || passwordTemporal();
    const hash = await bcrypt.hash(password, 10);
    await db.transaccion(async (tx) => {
        const usuario = await tx.query(
            `INSERT INTO usuarios (correo, nombre_usuario, password_hash, rol) VALUES ($1, $2, $3, 'administrador') RETURNING id`,
            [datos.correo, datos.nombre_usuario, hash]
        );
        await tx.query('INSERT INTO administradores (usuario_id, nombre, ocupacion, sexo, telefono) VALUES ($1, $2, $3, $4, $5)',
            [usuario.rows[0].id, datos.nombre, datos.ocupacion, datos.sexo, datos.telefono]);
        await guardarTemporal(tx, usuario.rows[0].id, password, 'temporal');
    });
    const envio = await enviarPasswordTemporal({
        nombre: datos.nombre, correo: datos.correo, telefono: datos.telefono, usuario: datos.nombre_usuario, password, motivo: 'registro'
    });
    res.status(201).json({ success: true, message: `Cuenta creada para ${datos.nombre}`, ...respuestaEnvio(envio, password) });
});

router.put('/:id', async (req, res) => {
    const cuenta = await miembro(parseInt(req.params.id, 10));
    if (!cuenta) return error(res, 404, 'Cuenta no encontrada');

    const { datos, error: mensaje } = leerDatos(req.body || {});
    if (mensaje) return error(res, 400, mensaje);
    const estatus = req.body.estatus === 'inactivo' ? 'inactivo' : 'activo';
    if (await duplicado(datos, cuenta.usuario_id)) return error(res, 409, 'Ya existe otra cuenta con ese usuario o correo');

    const esYo = cuenta.id === req.usuario.administrador_id;
    if (esYo && estatus === 'inactivo') return error(res, 409, 'No puedes desactivar tu propia cuenta');
    const dejaDeSerlo = !personal.esAdministradorSistema(datos.ocupacion) || estatus === 'inactivo';
    if (dejaDeSerlo && await quedariaSinAdministrador(cuenta)) {
        return error(res, 409, 'Debe quedar al menos una Jefa o un Jefe del Departamento de Gestión Tecnológica y Vinculación con cuenta activa');
    }

    await db.transaccion(async (tx) => {
        await tx.query('UPDATE administradores SET nombre = $1, ocupacion = $2, sexo = $4, telefono = $5 WHERE id = $3',
            [datos.nombre, datos.ocupacion, cuenta.id, datos.sexo, datos.telefono]);
        await tx.query('UPDATE usuarios SET correo = $1, nombre_usuario = $2, estatus = $3 WHERE id = $4',
            [datos.correo, datos.nombre_usuario, estatus, cuenta.usuario_id]);
    });
    res.json({ success: true, message: `Datos de ${datos.nombre} actualizados` });
});

router.post('/:id/password', async (req, res) => {
    const cuenta = await miembro(parseInt(req.params.id, 10));
    if (!cuenta) return error(res, 404, 'Cuenta no encontrada');
    if (cuenta.id === req.usuario.administrador_id) return error(res, 409, 'Cambia tu propia contraseña desde "Mi perfil"');

    const password = passwordTemporal();
    await db.transaccion(async (tx) => {
        await tx.query('UPDATE usuarios SET password_hash = $1 WHERE id = $2', [await bcrypt.hash(password, 10), cuenta.usuario_id]);
        await guardarTemporal(tx, cuenta.usuario_id, password, 'temporal');
    });
    const envio = await enviarPasswordTemporal({
        nombre: cuenta.nombre, correo: cuenta.correo, telefono: cuenta.telefono, usuario: cuenta.nombre_usuario || cuenta.correo, password
    });
    res.json({ success: true, message: `Contraseña restablecida para ${cuenta.nombre}`, ...respuestaEnvio(envio, password) });
});

router.delete('/:id', async (req, res) => {
    const cuenta = await miembro(parseInt(req.params.id, 10));
    if (!cuenta) return error(res, 404, 'Cuenta no encontrada');
    if (cuenta.id === req.usuario.administrador_id) return error(res, 409, 'No puedes eliminar tu propia cuenta');
    if (await quedariaSinAdministrador(cuenta)) {
        return error(res, 409, 'Debe quedar al menos una Jefa o un Jefe del Departamento de Gestión Tecnológica y Vinculación con cuenta activa');
    }

    await db.transaccion(async (tx) => {
        await tx.query('UPDATE administradores SET eliminado_en = now() WHERE id = $1', [cuenta.id]);
        await tx.query(
            `UPDATE usuarios SET estatus = 'inactivo', nombre_usuario = NULL,
                    correo = 'eliminado-' || id || '@cuenta.eliminada'
             WHERE id = $1`,
            [cuenta.usuario_id]
        );
    });
    res.json({ success: true, message: `Cuenta de ${cuenta.nombre} eliminada` });
});

module.exports = router;
