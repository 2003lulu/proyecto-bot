const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { JEFATURAS } = require('../services/personalService');
const storage = require('../services/storageService');
const { guardarTemporal } = require('../services/credencialesService');

function pdfDePrueba(texto) {
    const contenido = `BT /F1 16 Tf 72 720 Td (${texto}) Tj ET`;
    const objetos = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
        `<< /Length ${contenido.length} >>\nstream\n${contenido}\nendstream`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
    ];
    let pdf = '%PDF-1.4\n';
    const posiciones = [];
    objetos.forEach((objeto, i) => {
        posiciones.push(pdf.length);
        pdf += `${i + 1} 0 obj\n${objeto}\nendobj\n`;
    });
    const inicioXref = pdf.length;
    pdf += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
    pdf += posiciones.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('');
    pdf += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${inicioXref}\n%%EOF`;
    return Buffer.from(pdf, 'latin1');
}

async function crearAdministrador({ correo, usuario, password, nombre, puesto, ocupacion = null, sexo = null }) {
    const hash = await bcrypt.hash(password, 10);
    const { rows } = await db.query(
        `INSERT INTO usuarios (correo, nombre_usuario, password_hash, rol) VALUES ($1, $2, $3, 'administrador') RETURNING id`,
        [correo, usuario, hash]
    );
    await guardarTemporal(db, rows[0].id, password, 'temporal');
    const admin = await db.query(
        'INSERT INTO administradores (usuario_id, nombre, puesto, ocupacion, sexo) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [rows[0].id, nombre, puesto, ocupacion, sexo]
    );
    return admin.rows[0].id;
}

async function sembrarProduccion() {
    const { ADMIN_USER, ADMIN_PASSWORD, ADMIN_EMAIL } = process.env;
    if (!ADMIN_USER || !ADMIN_PASSWORD || !ADMIN_EMAIL) {
        console.warn('⚠️ Base de datos vacía: define ADMIN_USER, ADMIN_PASSWORD y ADMIN_EMAIL para crear el administrador inicial.');
        return;
    }
    await crearAdministrador({
        correo: ADMIN_EMAIL, usuario: ADMIN_USER, password: ADMIN_PASSWORD,
        nombre: process.env.ADMIN_NAME || 'Administrador', puesto: 'Coordinador de Servicio Social',
        ocupacion: JEFATURAS.includes(process.env.ADMIN_OCUPACION) ? process.env.ADMIN_OCUPACION : JEFATURAS[0]
    });
    console.log('✅ Administrador inicial creado');
}

async function sembrarDesarrollo() {
    const adminId = await crearAdministrador({
        correo: 'servicio.social@tlaxiaco.tecnm.mx', usuario: 'coordinador', password: 'admin123',
        nombre: 'Isaac Aquino Aquino', puesto: 'Coordinador de Servicio Social', sexo: 'Masculino',
        ocupacion: 'Jefe del Departamento de Gestión Tecnológica y Vinculación'
    });

    const periodo = await db.query(
        `INSERT INTO periodos (nombre, fecha_inicio, fecha_termino, activo)
         VALUES ('Agosto 2026 - Abril 2027', '2026-08-17', '2027-04-30', true) RETURNING id`
    );
    const periodoId = periodo.rows[0].id;

    const dependencia = await db.query(
        `INSERT INTO dependencias (nombre, tipo, responsable, contacto)
         VALUES ('Instituto Tecnológico de Tlaxiaco', 'Educativa', 'Departamento de Gestión Tecnológica y Vinculación', 'servicio.social@tlaxiaco.tecnm.mx')
         RETURNING id`
    );
    const programa = await db.query(
        `INSERT INTO programas (dependencia_id, nombre, objetivo, modalidad, cupo)
         VALUES ($1, 'Apoyo a programas institucionales', 'Apoyar las actividades académico-administrativas del Instituto', 'Presencial', 30)
         RETURNING id`,
        [dependencia.rows[0].id]
    );
    const programaId = programa.rows[0].id;

    const bimestres = [
        ['1er Bimestre', '2026-10-15', 'Diagnóstico, Planificación'],
        ['2do Bimestre', '2026-12-15', 'Implementación, Pruebas'],
        ['3er Bimestre', '2027-02-15', 'Evaluación, Mejora continua'],
        ['4to Bimestre', '2027-04-15', 'Cierre, Liberación']
    ];
    const actividades = [];
    for (let i = 0; i < bimestres.length; i++) {
        const [titulo, fecha, descripcion] = bimestres[i];
        const { rows } = await db.query(
            `INSERT INTO actividades (periodo_id, titulo, descripcion, tipo, bimestre, fecha_limite)
             VALUES ($1, $2, $3, 'reporte_bimestral', $4, $5) RETURNING id`,
            [periodoId, `Reporte del ${titulo}`, descripcion, i + 1, fecha]
        );
        actividades.push(rows[0].id);
    }
    await db.query(
        `INSERT INTO actividades (periodo_id, titulo, descripcion, tipo, fecha_limite, documentos)
         VALUES ($1, 'Solicitud de Servicio Social', 'Llena tus datos para generar los formatos de inicio', 'solicitud', '2026-10-30',
                 'solicitud,carta_compromiso,plan_trabajo,carta_asignacion')`,
        [periodoId]
    );
    await db.query(
        `INSERT INTO actividades (periodo_id, titulo, descripcion, tipo, fecha_limite)
         VALUES ($1, 'Reunión de seguimiento', 'Reunión con el coordinador para revisión de avances', 'evento', '2026-10-23')`,
        [periodoId]
    );

    const hashEstudiante = await bcrypt.hash('123456', 10);
    const estudiantes = [
        ['21620233', 'Antonia Martínez Sandoval', 'Ingeniería en Sistemas Computacionales', 9, 'Femenino'],
        ['21620245', 'Luis Pérez Hernández', 'Ingeniería Industrial', 8, 'Masculino'],
        ['21620267', 'María García López', 'Ingeniería Civil', 9, 'Femenino']
    ];
    const ids = {};
    for (const [control, nombre, carrera, semestre, sexo] of estudiantes) {
        const usuario = await db.query(
            `INSERT INTO usuarios (correo, password_hash, rol) VALUES ($1, $2, 'estudiante') RETURNING id`,
            [`l${control}@tlaxiaco.tecnm.mx`, hashEstudiante]
        );
        const { rows } = await db.query(
            `INSERT INTO estudiantes (usuario_id, numero_control, nombre, carrera, semestre, periodo_id, programa_id, fecha_inicio, sexo)
             VALUES ($1, $2, $3, $4, $5, $6, $7, '2026-08-17', $8) RETURNING id`,
            [usuario.rows[0].id, control, nombre, carrera, semestre, periodoId, programaId, sexo]
        );
        ids[control] = rows[0].id;
    }

    const entregas = [
        ['21620233', 1, 130, 'aprobado', 'Excelente trabajo, cumple con todos los requisitos.'],
        ['21620233', 2, 120, 'con_observaciones', 'Falta detallar las horas invertidas por actividad y anexar evidencias.'],
        ['21620245', 1, 125, 'entregado', null],
        ['21620267', 1, 125, 'aprobado', 'Reporte completo.'],
        ['21620267', 2, 125, 'aprobado', 'Reporte completo.'],
        ['21620267', 3, 125, 'aprobado', 'Reporte completo.'],
        ['21620267', 4, 125, 'aprobado', 'Reporte completo.']
    ];
    for (const [control, bimestre, horas, estatus, comentarios] of entregas) {
        const nombreArchivo = `Reporte_Bimestre${bimestre}_${control}.pdf`;
        const ruta = await storage.guardar(pdfDePrueba(`Reporte de prueba - Bimestre ${bimestre} - ${control}`), nombreArchivo);
        const { rows } = await db.query(
            `INSERT INTO entregas (actividad_id, estudiante_id, tipo_documento, archivo_nombre, archivo_ruta, horas_reportadas, estatus)
             VALUES ($1, $2, 'PDF', $3, $4, $5, $6) RETURNING id`,
            [actividades[bimestre - 1], ids[control], nombreArchivo, ruta, horas, estatus]
        );
        if (estatus === 'aprobado' || estatus === 'con_observaciones') {
            await db.query(
                'INSERT INTO revisiones (entrega_id, administrador_id, resultado, comentarios) VALUES ($1, $2, $3, $4)',
                [rows[0].id, adminId, estatus, comentarios]
            );
        }
    }
    await db.query(
        `UPDATE estudiantes e SET horas_acumuladas = COALESCE(
            (SELECT SUM(horas_reportadas) FROM entregas WHERE estudiante_id = e.id AND estatus = 'aprobado'), 0)::int`
    );

    await db.query(
        `INSERT INTO avisos (administrador_id, titulo, contenido)
         VALUES ($1, 'Bienvenida al periodo', 'Ya puedes consultar tus fechas límite y subir tus reportes bimestrales desde este portal.')`,
        [adminId]
    );
    console.log('✅ Datos de prueba creados (desarrollo)');
}

async function sembrar() {
    const { rows } = await db.query('SELECT COUNT(*)::int AS total FROM usuarios');
    if (rows[0].total > 0) return;

    if (process.env.NODE_ENV === 'production') {
        await sembrarProduccion();
    } else {
        await sembrarDesarrollo();
    }
}

module.exports = { sembrar };
