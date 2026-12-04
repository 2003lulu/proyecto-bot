const db = require('../config/db');
const { JEFATURAS } = require('./personalService');

const PREDETERMINADOS = {
    dias_anticipacion: '10',
    horas_requeridas: '500',
    tamano_maximo_mb: '10',
    dias_reporte_adicional: '60',
    max_reportes_bimestrales: '4',
    notificaciones_automaticas: 'true',
    nombre_remitente: 'Coordinación de Servicio Social',
    contacto_correo: 'servicio.social@tlaxiaco.tecnm.mx',
    contacto_telefono: '(953) 55 21322 ext. 123',
    contacto_horario: 'Lunes a viernes de 9:00 a 17:00 hrs',
    firmante_nombre: 'Isaac Aquino Aquino',
    constancia_ciudad: 'Heroica Ciudad de Tlaxiaco, Oaxaca',
    director_nombre: '',
    director_puesto: 'DIRECTOR',
    firmante_puesto: JEFATURAS[0],
    jefe_oficina: '',
    respaldo_automatico: 'true',
    respaldo_dia: '28',
    respaldo_ultimo: ''
};

async function sembrarPredeterminados() {
    for (const [clave, valor] of Object.entries(PREDETERMINADOS)) {
        await db.query(
            'INSERT INTO configuracion (clave, valor) VALUES ($1, $2) ON CONFLICT (clave) DO NOTHING',
            [clave, valor]
        );
    }
}

async function obtener() {
    const { rows } = await db.query('SELECT clave, valor FROM configuracion');
    const config = { ...PREDETERMINADOS };
    rows.forEach((fila) => { config[fila.clave] = fila.valor; });
    if (!JEFATURAS.includes(config.firmante_puesto)) config.firmante_puesto = JEFATURAS[0];
    return config;
}

async function guardar(cambios) {
    for (const [clave, valor] of Object.entries(cambios)) {
        if (!(clave in PREDETERMINADOS) || valor === undefined || valor === null) continue;
        await db.query(
            `INSERT INTO configuracion (clave, valor) VALUES ($1, $2)
             ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`,
            [clave, String(valor).trim()]
        );
    }
}

module.exports = { sembrarPredeterminados, obtener, guardar, PUESTOS_FIRMANTE: JEFATURAS };
