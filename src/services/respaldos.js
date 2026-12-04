const fs = require('fs');
const path = require('path');
const db = require('../config/db');
const configService = require('./configService');

const TABLAS = [
    'configuracion', 'carreras', 'periodos', 'dependencias', 'programas',
    'usuarios', 'administradores', 'estudiantes',
    'actividades', 'actividad_archivos', 'entregas', 'revisiones',
    'constancias_terminacion',
    'avisos', 'avisos_leidos', 'notificaciones', 'notificaciones_personal_leidas',
    'consultas_chatbot', 'recuperaciones'
];

const DIA_RESPALDO_PREDETERMINADO = 28;
const DIA_MAXIMO = 28; // Todos los meses tienen al menos 28 días, así siempre se puede cumplir

function diaConfigurado(config) {
    const dia = parseInt(config.respaldo_dia, 10);
    return dia >= 1 && dia <= DIA_MAXIMO ? dia : DIA_RESPALDO_PREDETERMINADO;
}

function carpetaBase() {
    return process.env.RESPALDOS_DIR || path.join(__dirname, '..', '..', 'respaldos');
}

function carpetaUploads() {
    return process.env.UPLOADS_DIR || path.join(__dirname, '..', '..', 'uploads');
}

function selloFecha(fecha = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `${fecha.getFullYear()}-${p(fecha.getMonth() + 1)}-${p(fecha.getDate())}_${p(fecha.getHours())}${p(fecha.getMinutes())}`;
}

// Variables de entorno necesarias para que el sistema vuelva a funcionar, por área.
// Solo se guardan los NOMBRES y si están configuradas (sí/no); nunca el valor, para no exponer
// contraseñas ni llaves en la copia de seguridad.
const ENTORNO = {
    'Base de datos PostgreSQL': ['DATABASE_URL', 'DATABASE_SSL', 'DATA_DIR'],
    'Almacenamiento de reportes': ['UPLOADS_DIR', 'CLOUDINARY_URL'],
    'Envío de correos': ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'APP_URL'],
    'Tareas programadas': ['RESPALDOS_DIR']
};

function resumenEntorno() {
    const lineas = ['Variables de entorno necesarias para restaurar el sistema.',
        'Por seguridad NO se guardan los valores (contraseñas, llaves); solo si están configuradas.',
        'Al restaurar, vuelve a definirlas en el archivo .env del servidor.', ''];
    for (const [area, claves] of Object.entries(ENTORNO)) {
        lineas.push(`[${area}]`);
        for (const clave of claves) lineas.push(`  ${clave} = ${process.env[clave] ? '(configurada)' : '(sin configurar)'}`);
        lineas.push('');
    }
    return lineas.join('\n');
}

async function exportarDatos() {
    const datos = { generado_en: new Date().toISOString(), version: 1, tablas: {} };
    let registros = 0;
    for (const tabla of TABLAS) {
        const { rows } = await db.query(`SELECT * FROM ${tabla}`);
        datos.tablas[tabla] = rows;
        registros += rows.length;
    }
    return { datos, registros };
}

function copiarCarpeta(origen, destino) {
    if (!fs.existsSync(origen)) return 0;
    fs.mkdirSync(destino, { recursive: true });
    let copiados = 0;
    for (const nombre of fs.readdirSync(origen)) {
        const o = path.join(origen, nombre);
        const d = path.join(destino, nombre);
        const stat = fs.statSync(o);
        if (stat.isDirectory()) copiados += copiarCarpeta(o, d);
        else { fs.copyFileSync(o, d); copiados++; }
    }
    return copiados;
}

async function crearRespaldo({ motivo = 'manual' } = {}) {
    const config = await configService.obtener();
    const { datos, registros } = await exportarDatos();
    const carpeta = path.join(carpetaBase(), `respaldo-${selloFecha()}`);
    fs.mkdirSync(carpeta, { recursive: true });
    fs.writeFileSync(path.join(carpeta, 'datos.json'), JSON.stringify(datos, null, 2));

    const archivos = copiarCarpeta(carpetaUploads(), path.join(carpeta, 'uploads'));
    fs.writeFileSync(path.join(carpeta, 'entorno.txt'), resumenEntorno());
    fs.writeFileSync(path.join(carpeta, 'informacion.txt'),
        `Copia de seguridad del sistema de Servicio Social\n`
        + `Fecha: ${new Date().toLocaleString('es-MX')}\n`
        + `Motivo: ${motivo === 'automatico' ? 'automática (día ' + diaConfigurado(config) + ' del mes)' : 'manual'}\n`
        + `Registros respaldados: ${registros}\n`
        + `Archivos (documentos) respaldados: ${archivos}\n\n`
        + `Esta copia guarda:\n`
        + `1. Base de datos PostgreSQL: datos.json (todas las tablas).\n`
        + `2. Almacenamiento de reportes: carpeta uploads (documentos subidos).\n`
        + `3. Envío de correos: remitente y contacto están en datos.json (tabla configuracion);\n`
        + `   el historial de correos, en la tabla notificaciones. La conexión SMTP se reconfigura (ver entorno.txt).\n`
        + `4. Tareas programadas: su configuración (recordatorios y copia automática) está en datos.json (tabla configuracion).\n`);

    await configService.guardar({ respaldo_ultimo: new Date().toISOString() });
    return { carpeta, registros, archivos };
}

// Genera el respaldo descargable (solo la base de datos, en un archivo JSON)
async function respaldoDescargable() {
    const { datos, registros } = await exportarDatos();
    return { nombre: `respaldo-servicio-social-${selloFecha()}.json`, contenido: JSON.stringify(datos, null, 2), registros };
}

function mismoMes(iso, fecha) {
    if (!iso) return false;
    const d = new Date(iso);
    return d.getFullYear() === fecha.getFullYear() && d.getMonth() === fecha.getMonth();
}

// El día configurado de cada mes crea la copia una sola vez, si está activada
async function respaldoAutomaticoSiToca() {
    const config = await configService.obtener();
    if (config.respaldo_automatico !== 'true') return null;
    const hoy = new Date();
    if (hoy.getDate() !== diaConfigurado(config)) return null;
    if (mismoMes(config.respaldo_ultimo, hoy)) return null;
    const resultado = await crearRespaldo({ motivo: 'automatico' });
    console.log(`💾 Copia de seguridad automática creada: ${resultado.carpeta}`);
    return resultado;
}

module.exports = { crearRespaldo, respaldoDescargable, respaldoAutomaticoSiToca, DIA_MAXIMO, carpetaBase };
