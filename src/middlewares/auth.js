const jwt = require('jsonwebtoken');
const db = require('../config/db');
const { JWT_SECRET } = require('../config/auth');
const personal = require('../services/personalService');

async function autenticar(req, res, next) {
    const cabecera = req.headers.authorization || '';
    const token = cabecera.startsWith('Bearer ') ? cabecera.slice(7) : null;

    if (!token) {
        return res.status(401).json({ success: false, message: 'Sesión no iniciada' });
    }

    try {
        req.usuario = jwt.verify(token, JWT_SECRET);
    } catch (error) {
        return res.status(401).json({ success: false, message: 'Sesión expirada o inválida' });
    }

    const { rows } = await db.query('SELECT estatus FROM usuarios WHERE id = $1', [req.usuario.id]);
    if (!rows[0] || rows[0].estatus !== 'activo') {
        return res.status(401).json({ success: false, message: 'Tu cuenta está inactiva' });
    }
    next();
}

function requiereRol(...roles) {
    return (req, res, next) => {
        if (!roles.includes(req.usuario.rol)) {
            return res.status(403).json({ success: false, message: 'No tienes permiso para esta operación' });
        }
        next();
    };
}

async function requiereAdministradorSistema(req, res, next) {
    if (!personal.esAdministradorSistema(await personal.ocupacionDe(req.usuario.administrador_id))) {
        return res.status(403).json({
            success: false,
            message: 'Solo la Jefa o el Jefe del Departamento de Gestión Tecnológica y Vinculación puede administrar al personal'
        });
    }
    next();
}

module.exports = { autenticar, requiereRol, requiereAdministradorSistema };
