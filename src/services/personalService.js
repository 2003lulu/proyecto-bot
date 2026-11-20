const db = require('../config/db');

const JEFATURAS = [
    'Jefe del Departamento de Gestión Tecnológica y Vinculación',
    'Jefa del Departamento de Gestión Tecnológica y Vinculación'
];

const OCUPACIONES = [...JEFATURAS, 'Coordinador de Servicio Social'];

const esAdministradorSistema = (ocupacion) => JEFATURAS.includes(ocupacion);

async function ocupacionDe(administradorId) {
    const { rows } = await db.query(
        'SELECT ocupacion FROM administradores WHERE id = $1 AND eliminado_en IS NULL',
        [administradorId]
    );
    return rows[0] ? rows[0].ocupacion : null;
}

async function otrosAdministradoresSistema(excluirId) {
    const { rows } = await db.query(
        `SELECT COUNT(*)::int AS total FROM administradores a JOIN usuarios u ON u.id = a.usuario_id
         WHERE a.eliminado_en IS NULL AND u.estatus = 'activo' AND a.ocupacion = ANY($1) AND a.id <> $2`,
        [JEFATURAS, excluirId]
    );
    return rows[0].total;
}

function revisarPassword(password, usuario = '') {
    if (password.length < 10) return 'La contraseña debe tener al menos 10 caracteres';
    if (password.length > 72) return 'La contraseña no puede tener más de 72 caracteres';
    if (!/[a-z]/.test(password) || !/[A-Z]/.test(password)) return 'La contraseña debe combinar mayúsculas y minúsculas';
    if (!/\d/.test(password)) return 'La contraseña debe incluir al menos un número';
    if (!/[^A-Za-z0-9]/.test(password)) return 'La contraseña debe incluir al menos un símbolo (por ejemplo ! # $ %)';
    const partes = [usuario, String(usuario || '').split('.')[0]].filter((p) => p && p.length >= 4);
    if (partes.some((p) => password.toLowerCase().includes(p.toLowerCase()))) return 'La contraseña no debe contener el usuario';
    return null;
}

const TITULOS = ['ing', 'lic', 'dr', 'dra', 'mtro', 'mtra', 'c', 'arq', 'cp'];

function terminacionDe(ocupacion) {
    if (JEFATURAS.includes(ocupacion)) return 'Lider';
    if (/coordinador/i.test(String(ocupacion || ''))) return 'Planificador';
    return '';
}

const conMayuscula = (palabra) => palabra.charAt(0).toUpperCase() + palabra.slice(1);

async function sugerirUsuario(nombre, ocupacion = '') {
    const palabras = String(nombre || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .split(/\s+/).map((p) => p.replace(/[^a-z]/g, ''))
        .filter((p) => p && !TITULOS.includes(p));
    if (!palabras.length) return null;

    const apellido = palabras.length >= 3 ? palabras[palabras.length - 2] : palabras[palabras.length - 1];
    let base = (palabras.length > 1 ? palabras[0][0].toUpperCase() + conMayuscula(apellido) : conMayuscula(palabras[0])).slice(0, 20);
    if (base.length < 4) base = base.padEnd(4, '0');
    const rol = terminacionDe(ocupacion);
    const conRol = (n = '') => base + n + (rol ? '.' + rol : '');

    const { rows } = await db.query(
        'SELECT lower(nombre_usuario) AS usuario FROM usuarios WHERE lower(nombre_usuario) LIKE $1', [base.toLowerCase() + '%']);
    const ocupados = new Set(rows.map((r) => r.usuario));
    if (!ocupados.has(conRol().toLowerCase())) return conRol();
    for (let n = 2; ; n++) if (!ocupados.has(conRol(n).toLowerCase())) return conRol(n);
}

module.exports = {
    OCUPACIONES, JEFATURAS, esAdministradorSistema, ocupacionDe, otrosAdministradoresSistema, revisarPassword, sugerirUsuario
};
