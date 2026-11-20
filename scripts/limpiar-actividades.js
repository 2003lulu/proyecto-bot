require('dotenv').config();
const db = require('../src/config/db');
const storage = require('../src/services/storageService');

if (!process.argv.includes('--confirmar')) {
    console.log('Esto borra de forma permanente TODAS las actividades del periodo y lo que enviaron los estudiantes.');
    console.log('Si estás segura, detén el servidor y ejecuta:  npm run limpiar-actividades -- --confirmar');
    process.exit(1);
}

const filas = (r) => r.affectedRows ?? r.rowCount ?? 0;

(async () => {
    console.log('Base de datos:', await db.conectar());

    const periodo = (await db.query('SELECT id, nombre FROM periodos WHERE activo LIMIT 1')).rows[0];
    if (!periodo) {
        console.log('No hay un periodo activo; no se borró nada.');
        process.exit(0);
    }

    const actividades = (await db.query('SELECT id FROM actividades WHERE periodo_id = $1', [periodo.id])).rows.map((a) => a.id);
    const entregas = (await db.query(
        'SELECT id, archivo_ruta, llenados, firmados FROM entregas WHERE actividad_id = ANY($1::int[])', [actividades]
    )).rows;
    const idsEntregas = entregas.map((e) => e.id);

    const apoyo = (await db.query('SELECT ruta FROM actividad_archivos WHERE actividad_id = ANY($1::int[])', [actividades]))
        .rows.map((r) => r.ruta);
    const rutas = apoyo.concat(entregas.flatMap((e) => [
        e.archivo_ruta,
        ...((e.llenados || []).map((f) => f.ruta)),
        ...((e.firmados || []).map((f) => f.ruta))
    ])).filter(Boolean);

    const resultado = await db.transaccion(async (tx) => {
        const notificaciones = await tx.query(
            `DELETE FROM notificaciones
             WHERE (tipo IN ('entrega', 'revision') AND referencia_id = ANY($1::int[]))
                OR (tipo IN ('actividad', 'recordatorio') AND referencia_id = ANY($2::int[]))`,
            [idsEntregas, actividades]
        );
        const borradas = await tx.query('DELETE FROM entregas WHERE id = ANY($1::int[])', [idsEntregas]);
        const borradasActividades = await tx.query('DELETE FROM actividades WHERE id = ANY($1::int[])', [actividades]);
        const horas = await tx.query(`UPDATE estudiantes SET horas_acumuladas = 0 WHERE estado <> 'Liberado'`);
        return {
            actividades: filas(borradasActividades), entregas: filas(borradas),
            notificaciones: filas(notificaciones), estudiantes: filas(horas)
        };
    });

    for (const ruta of rutas) await storage.eliminar(ruta);

    const liberados = (await db.query(`SELECT COUNT(*)::int AS total FROM estudiantes WHERE estado = 'Liberado'`)).rows[0].total;
    console.log(`Periodo: ${periodo.nombre}`);
    console.log(`Actividades borradas: ${resultado.actividades}`);
    console.log(`Entregas de estudiantes borradas: ${resultado.entregas}`);
    console.log(`Notificaciones borradas: ${resultado.notificaciones}`);
    console.log(`Archivos borrados: ${rutas.length}`);
    console.log(`Estudiantes con horas en 0: ${resultado.estudiantes}`);
    if (liberados) console.log(`(${liberados} estudiante(s) liberado(s) conservan sus horas y su constancia)`);
    console.log('Listo. Ya puedes iniciar el servidor con: npm start');
    process.exit(0);
})().catch((error) => {
    console.error('No se pudo limpiar:', error.message);
    process.exit(1);
});
