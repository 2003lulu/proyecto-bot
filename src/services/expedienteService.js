const db = require('../config/db');

async function periodoActivo() {
    const { rows } = await db.query(
        `SELECT id, nombre, to_char(fecha_inicio, 'YYYY-MM-DD') AS fecha_inicio,
                to_char(fecha_termino, 'YYYY-MM-DD') AS fecha_termino
         FROM periodos WHERE activo = true ORDER BY id DESC LIMIT 1`
    );
    return rows[0] || null;
}

async function estudiantePorId(id) {
    const { rows } = await db.query(
        `SELECT e.id, e.usuario_id, e.numero_control, e.nombre, e.carrera, e.semestre, e.telefono, e.sexo,
                e.horas_acumuladas, e.horas_requeridas, e.estado, e.periodo_id, e.programa_id,
                to_char(e.fecha_inicio, 'YYYY-MM-DD') AS fecha_inicio,
                to_char(e.fecha_inicio_solicitud, 'YYYY-MM-DD') AS fecha_inicio_solicitud,
                to_char(e.fecha_liberacion, 'YYYY-MM-DD') AS fecha_liberacion,
                e.folio_liberacion, u.correo, u.estatus AS estatus_cuenta, (e.foto_ruta IS NOT NULL) AS tiene_foto,
                p.nombre AS periodo,
                COALESCE(sol.datos->>'programa', pr.nombre) AS programa,
                COALESCE(sol.datos->>'dependencia', d.nombre) AS dependencia
         FROM estudiantes e
         JOIN usuarios u ON u.id = e.usuario_id
         LEFT JOIN periodos p ON p.id = e.periodo_id
         LEFT JOIN programas pr ON pr.id = e.programa_id
         LEFT JOIN dependencias d ON d.id = pr.dependencia_id
         LEFT JOIN LATERAL (
             SELECT en.datos FROM entregas en JOIN actividades a ON a.id = en.actividad_id
             WHERE en.estudiante_id = e.id AND a.tipo = 'solicitud' AND en.estatus = 'aprobado' AND en.datos IS NOT NULL
             ORDER BY en.fecha_entrega DESC LIMIT 1) sol ON true
         WHERE e.id = $1`,
        [id]
    );
    return rows[0] || null;
}

async function entregablesDe(estudiante, tipo) {
    const { rows } = await db.query(
        `SELECT a.id AS actividad_id, a.tipo, a.bimestre, a.titulo, a.descripcion, a.documentos, a.enlace, a.manual,
                (SELECT json_agg(f->>'nombre') FROM jsonb_array_elements(COALESCE(en.llenados, '[]'::jsonb)) f) AS llenados,
                to_char(en.periodo_inicio, 'YYYY-MM-DD') AS periodo_inicio, to_char(en.periodo_fin, 'YYYY-MM-DD') AS periodo_fin,
                COALESCE((SELECT json_agg(json_build_object('id', x.id, 'nombre', x.nombre) ORDER BY x.id)
                          FROM actividad_archivos x WHERE x.actividad_id = a.id), '[]') AS archivos,
                to_char(a.fecha_limite, 'YYYY-MM-DD') AS fecha_limite,
                (a.fecha_limite - CURRENT_DATE) AS dias_restantes,
                en.id AS entrega_id, en.estatus, en.horas_reportadas,
                en.archivo_nombre, en.fecha_entrega, en.version, en.extemporanea,
                (SELECT json_agg(f->>'nombre') FROM jsonb_array_elements(COALESCE(en.firmados, '[]'::jsonb)) f) AS firmados,
                (SELECT r.comentarios FROM revisiones r
                  WHERE r.entrega_id = en.id ORDER BY r.fecha DESC, r.id DESC LIMIT 1) AS comentarios,
                (SELECT r.resultado FROM revisiones r
                  WHERE r.entrega_id = en.id ORDER BY r.fecha DESC, r.id DESC LIMIT 1) AS ultimo_resultado
         FROM actividades a
         LEFT JOIN entregas en ON en.actividad_id = a.id AND en.estudiante_id = $1
         WHERE a.tipo = $3 AND a.periodo_id = $2
           AND (a.estudiante_id IS NULL OR a.estudiante_id = $1)
         ORDER BY a.bimestre NULLS LAST, (a.titulo LIKE 'Reporte adicional%'), a.fecha_limite, a.id`,
        [estudiante.id, estudiante.periodo_id, tipo]
    );
    return rows;
}

const bimestresDe = (estudiante) => entregablesDe(estudiante, 'reporte_bimestral');

const solicitudesDe = (estudiante) => entregablesDe(estudiante, 'solicitud');

function estadoLiberacion(estudiante, bimestres) {
    const aprobados = bimestres.filter((b) => b.estatus === 'aprobado');

    const horasCompletas = estudiante.horas_acumuladas >= estudiante.horas_requeridas;
    const reportesCompletos = bimestres.length > 0 && aprobados.length === bimestres.length;

    return {
        horas_completas: horasCompletas,
        horas_faltantes: Math.max(0, estudiante.horas_requeridas - estudiante.horas_acumuladas),
        reportes_aprobados: aprobados.length,
        reportes_totales: bimestres.length,
        reportes_completos: reportesCompletos,
        elegible: horasCompletas && reportesCompletos,
        liberado: estudiante.estado === 'Liberado'
    };
}

async function recalcularHoras(tx, estudianteId) {
    await tx.query(
        `UPDATE estudiantes SET horas_acumuladas = COALESCE(
            (SELECT SUM(horas_reportadas) FROM entregas WHERE estudiante_id = $1 AND estatus = 'aprobado'), 0)::int
         WHERE id = $1`,
        [estudianteId]
    );
}

async function asignarReporteAdicional(estudianteId, diasPlazo, maximoBimestrales = 0) {
    const estudiante = await estudiantePorId(estudianteId);
    if (!estudiante || estudiante.estado !== 'Activo') return null;

    const bimestres = await bimestresDe(estudiante);
    const liberacion = estadoLiberacion(estudiante, bimestres);
    if (!liberacion.reportes_completos || liberacion.horas_completas) return null;
    if (bimestres.filter((b) => b.bimestre !== null).length < maximoBimestrales) return null;

    const numero = bimestres.filter((b) => b.bimestre === null).length + 1;
    const { rows } = await db.query(
        `INSERT INTO actividades (periodo_id, titulo, descripcion, tipo, fecha_limite, estudiante_id)
         VALUES ($1, $2, $3, 'reporte_bimestral', CURRENT_DATE + $4::int, $5)
         RETURNING id, titulo, to_char(fecha_limite, 'YYYY-MM-DD') AS fecha_limite`,
        [estudiante.periodo_id, `Reporte adicional ${numero}`,
            `Actividades realizadas para completar las ${liberacion.horas_faltantes} horas faltantes`,
            diasPlazo, estudiante.id]
    );
    return { ...rows[0], horas_faltantes: liberacion.horas_faltantes };
}

async function estudiantesConRezago() {
    const { rows } = await db.query(
        `SELECT e.id, e.numero_control, e.nombre, e.carrera, a.id AS actividad_id, a.tipo AS tipo_actividad,
                a.titulo AS actividad, to_char(a.fecha_limite, 'YYYY-MM-DD') AS fecha_limite,
                (CURRENT_DATE - a.fecha_limite) AS dias_vencido, en.estatus,
                (SELECT MAX(n.fecha_envio) FROM notificaciones n
                  WHERE n.estudiante_id = e.id AND n.tipo = 'recordatorio' AND n.referencia_id = a.id) AS ultimo_recordatorio
         FROM estudiantes e
         JOIN actividades a ON a.periodo_id = e.periodo_id AND a.tipo IN ('reporte_bimestral', 'solicitud') AND (a.estudiante_id IS NULL OR a.estudiante_id = e.id)
         LEFT JOIN entregas en ON en.actividad_id = a.id AND en.estudiante_id = e.id
         WHERE e.estado = 'Activo' AND a.fecha_limite < CURRENT_DATE
           AND (en.id IS NULL OR en.estatus = 'con_observaciones')
         ORDER BY a.fecha_limite, e.nombre`
    );
    return rows;
}

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const aFecha = (iso) => { const [a, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(a, m - 1, d)); };
const aIso = (fecha) => fecha.toISOString().slice(0, 10);

function sumarDias(iso, dias) {
    const fecha = aFecha(iso);
    fecha.setUTCDate(fecha.getUTCDate() + dias);
    return aIso(fecha);
}

function sumarMeses(iso, meses) {
    const [a, m, d] = iso.split('-').map(Number);
    const ultimo = new Date(Date.UTC(a, m - 1 + meses + 1, 0)).getUTCDate();
    return aIso(new Date(Date.UTC(a, m - 1 + meses, Math.min(d, ultimo))));
}

function textoPeriodo(inicio, fin) {
    const partes = (iso) => { const [a, m, d] = iso.split('-').map(Number); return `${d} mes ${MESES[m - 1]} año ${a}`; };
    return `Del día: ${partes(inicio)}; al día: ${partes(fin)}`;
}

async function inicioDeSolicitud(estudianteId) {
    const { rows } = await db.query(
        `SELECT en.datos->>'fecha_inicio' AS inicio FROM entregas en JOIN actividades a ON a.id = en.actividad_id
         WHERE en.estudiante_id = $1 AND a.tipo = 'solicitud' AND en.datos ? 'fecha_inicio'
         ORDER BY (en.estatus = 'aprobado') DESC, en.fecha_entrega DESC LIMIT 1`,
        [estudianteId]
    );
    const inicio = rows[0] && rows[0].inicio;
    return /^\d{4}-\d{2}-\d{2}$/.test(inicio || '') ? inicio : null;
}

async function inicioDeReportes(estudiante) {
    const enLinea = await inicioDeSolicitud(estudiante.id);
    return { fecha: enLinea || estudiante.fecha_inicio_solicitud || null, manual: !enLinea };
}

function periodoNumero(inicioBase, n) {
    let inicio = inicioBase;
    let fin = sumarMeses(inicio, 2);
    for (let k = 1; k < n; k++) {
        inicio = sumarDias(fin, 1);
        fin = sumarMeses(inicio, 2);
    }
    return { inicio, fin };
}

async function conPeriodos(estudiante, bimestres) {
    const { fecha: inicioBase, manual } = await inicioDeReportes(estudiante);
    let siguiente = Math.max(0, ...bimestres.map((b) => b.bimestre || 0));
    return bimestres.map((b) => {
        const numero = b.bimestre || ++siguiente;
        const captura = manual && !inicioBase;
        let { periodo_inicio: inicio, periodo_fin: fin } = b;
        if (inicioBase) ({ inicio, fin } = periodoNumero(inicioBase, numero));
        return {
            ...b,
            numero_reporte: numero,
            periodo: { inicio, fin, texto: inicio && fin ? textoPeriodo(inicio, fin) : null, captura }
        };
    });
}

async function horasDisponibles(estudiante, actividadId = null) {
    const { rows } = await db.query(
        `SELECT COALESCE(SUM(en.horas_reportadas), 0)::int AS en_tramite
         FROM entregas en JOIN actividades a ON a.id = en.actividad_id
         WHERE en.estudiante_id = $1 AND a.tipo = 'reporte_bimestral' AND en.estatus <> 'aprobado'
           AND en.horas_reportadas IS NOT NULL AND ($2::int IS NULL OR en.actividad_id <> $2)`,
        [estudiante.id, actividadId]
    );
    return Math.max(0, estudiante.horas_requeridas - estudiante.horas_acumuladas - rows[0].en_tramite);
}

async function regresarALiberacion(estudianteId, conexion = db) {
    const { rows } = await conexion.query(
        `UPDATE estudiantes e SET estado = 'Activo', fecha_liberacion = NULL, folio_liberacion = NULL
         WHERE e.id = $1 AND e.estado = 'Liberado'
           AND NOT EXISTS (SELECT 1 FROM constancias_terminacion c WHERE c.estudiante_id = e.id)
         RETURNING e.id`, [estudianteId]);
    if (!rows.length) return false;
    await conexion.query(
        `DELETE FROM notificaciones WHERE estudiante_id = $1 AND tipo = 'liberacion' AND asunto = 'Tu Servicio Social fue liberado'`,
        [estudianteId]);
    return true;
}

module.exports = { regresarALiberacion, periodoActivo, horasDisponibles, sumarMeses, textoPeriodo, conPeriodos, inicioDeReportes, estudiantePorId, entregablesDe, bimestresDe, solicitudesDe, estadoLiberacion, recalcularHoras, asignarReporteAdicional, estudiantesConRezago };
