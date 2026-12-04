const db = require('../config/db');
const configService = require('./configService');
const respaldos = require('./respaldos');
const { notificarAutomatica } = require('./emailService');

const CADA_SEIS_HORAS = 6 * 60 * 60 * 1000;

async function enviarRecordatorios() {
    const config = await configService.obtener();
    const dias = parseInt(config.dias_anticipacion, 10) || 10;

    const { rows } = await db.query(
        `SELECT e.id AS estudiante_id, e.nombre, u.correo, a.id AS actividad_id, a.titulo,
                to_char(a.fecha_limite, 'DD/MM/YYYY') AS fecha_limite,
                (a.fecha_limite - CURRENT_DATE) AS dias_restantes
         FROM estudiantes e
         JOIN usuarios u ON u.id = e.usuario_id
         JOIN actividades a ON a.periodo_id = e.periodo_id AND a.tipo IN ('reporte_bimestral', 'solicitud') AND (a.estudiante_id IS NULL OR a.estudiante_id = e.id)
         LEFT JOIN entregas en ON en.actividad_id = a.id AND en.estudiante_id = e.id
         WHERE e.estado = 'Activo'
           AND a.fecha_limite >= CURRENT_DATE AND (a.fecha_limite - CURRENT_DATE) <= $1
           AND (en.id IS NULL OR en.estatus = 'con_observaciones')
           AND NOT EXISTS (
               SELECT 1 FROM notificaciones n
               WHERE n.estudiante_id = e.id AND n.tipo = 'recordatorio' AND n.referencia_id = a.id)`,
        [dias]
    );

    for (const fila of rows) {
        await notificarAutomatica({
            estudianteId: fila.estudiante_id,
            destinatario: fila.correo,
            asunto: `Recordatorio: ${fila.titulo} vence el ${fila.fecha_limite}`,
            mensaje: `Hola, ${fila.nombre}.\n\nTe recordamos que la fecha límite para entregar "${fila.titulo}" es el ${fila.fecha_limite} (faltan ${fila.dias_restantes} día(s)).\n\nIngresa al sistema para subir tu reporte.`,
            tipo: 'recordatorio',
            referenciaId: fila.actividad_id
        });
    }
    return rows.length;
}

async function recordarConstancia(estudiante, constancia) {
    const fecha = constancia.fecha_limite ? constancia.fecha_limite.split('-').reverse().join('/') : '';
    await notificarAutomatica({
        estudianteId: estudiante.id,
        destinatario: estudiante.correo,
        asunto: 'Recordatorio: sube tu Constancia de Terminación',
        mensaje: `Hola, ${estudiante.nombre}.\n\nAún no subes tu Constancia de Terminación escaneada (solo PDF)${fecha ? `; la fecha límite es el ${fecha}` : ''}.\n\n`
            + 'Pasa por ella a la Oficina de Servicio Social y súbela en el sistema, en Constancia de Terminación.',
        tipo: 'liberacion'
    });
    await db.query('UPDATE constancias_terminacion SET ultimo_recordatorio = now() WHERE estudiante_id = $1', [estudiante.id]);
}

async function recordarConstancias() {
    const config = await configService.obtener();
    const dias = parseInt(config.dias_anticipacion, 10) || 10;
    const { rows } = await db.query(
        `SELECT e.id, e.nombre, u.correo, to_char(c.fecha_limite, 'YYYY-MM-DD') AS fecha_limite
         FROM constancias_terminacion c
         JOIN estudiantes e ON e.id = c.estudiante_id JOIN usuarios u ON u.id = e.usuario_id
         WHERE c.estatus IN ('por_subir', 'con_observaciones') AND c.fecha_limite IS NOT NULL
           AND (c.fecha_limite - CURRENT_DATE) <= $1
           AND (c.ultimo_recordatorio IS NULL OR c.ultimo_recordatorio < now() - interval '3 days')`,
        [dias]
    );
    for (const fila of rows) await recordarConstancia({ id: fila.id, nombre: fila.nombre, correo: fila.correo }, fila);
    return rows.length;
}

function programar() {
    const ejecutar = () => Promise.all([enviarRecordatorios(), recordarConstancias()])
        .then(([total, constancias]) => (total + constancias) && console.log(`⏰ Recordatorios generados: ${total + constancias}`))
        .catch((error) => console.error('❌ Error en recordatorios:', error.message))
        .then(() => respaldos.respaldoAutomaticoSiToca())
        .catch((error) => console.error('❌ Error en la copia de seguridad automática:', error.message));

    ejecutar();
    setInterval(ejecutar, CADA_SEIS_HORAS).unref();
}

module.exports = { enviarRecordatorios, recordarConstancias, recordarConstancia, programar };
