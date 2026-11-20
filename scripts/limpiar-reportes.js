require('dotenv').config();
const db = require('../src/config/db');
const storage = require('../src/services/storageService');

if (!process.argv.includes('--confirmar')) {
    console.log('Esto borra de forma permanente los reportes bimestrales de Actividades y el historial de reportes de todos los estudiantes.');
    console.log('Si estás segura, detén el servidor y ejecuta:  npm run limpiar-reportes -- --confirmar');
    process.exit(1);
}

(async () => {
    console.log('Base de datos:', await db.conectar());

    const entregas = (await db.query(
        `SELECT en.id, en.archivo_ruta, en.llenados, en.firmados
         FROM entregas en JOIN actividades a ON a.id = en.actividad_id
         WHERE a.tipo = 'reporte_bimestral'`
    )).rows;
    const adicionales = (await db.query("SELECT id FROM actividades WHERE tipo = 'reporte_bimestral'")).rows;
    const idsEntregas = entregas.map((e) => e.id);
    const idsAdicionales = adicionales.map((a) => a.id);

    const apoyo = (await db.query('SELECT ruta FROM actividad_archivos WHERE actividad_id = ANY($1::int[])',
        [adicionales.map((a) => a.id)])).rows.map((r) => r.ruta);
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
            [idsEntregas, idsAdicionales]
        );
        const borradas = await tx.query('DELETE FROM entregas WHERE id = ANY($1::int[])', [idsEntregas]);
        const actividades = await tx.query('DELETE FROM actividades WHERE id = ANY($1::int[])', [idsAdicionales]);
        const horas = await tx.query(`UPDATE estudiantes SET horas_acumuladas = 0 WHERE estado <> 'Liberado'`);
        return {
            entregas: borradas.affectedRows ?? borradas.rowCount ?? 0,
            adicionales: actividades.affectedRows ?? actividades.rowCount ?? 0,
            notificaciones: notificaciones.affectedRows ?? notificaciones.rowCount ?? 0,
            estudiantes: horas.affectedRows ?? horas.rowCount ?? 0
        };
    });

    for (const ruta of rutas) await storage.eliminar(ruta);

    const liberados = (await db.query(`SELECT COUNT(*)::int AS total FROM estudiantes WHERE estado = 'Liberado'`)).rows[0].total;
    console.log(`Reportes entregados borrados: ${resultado.entregas}`);
    console.log(`Reportes borrados de Actividades (bimestrales y adicionales): ${resultado.adicionales}`);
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
