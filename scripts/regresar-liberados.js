require('dotenv').config();
const db = require('../src/config/db');
const expediente = require('../src/services/expedienteService');

if (!process.argv.includes('--confirmar')) {
    console.log('Esto regresa a "Listos para liberación" a los estudiantes liberados que aún no tienen Constancia de Terminación.');
    console.log('Si estás segura, detén el servidor y ejecuta:  npm run regresar-liberados -- --confirmar');
    process.exit(1);
}

(async () => {
    console.log('Base de datos:', await db.conectar());
    const { rows } = await db.query(
        `SELECT e.id, e.numero_control, e.nombre FROM estudiantes e
         WHERE e.estado = 'Liberado' AND NOT EXISTS (SELECT 1 FROM constancias_terminacion c WHERE c.estudiante_id = e.id)
         ORDER BY e.nombre`);
    for (const e of rows) {
        if (await expediente.regresarALiberacion(e.id)) console.log(`- ${e.nombre} (${e.numero_control}) regresó a Listos para liberación`);
    }
    if (!rows.length) console.log('No hay estudiantes liberados sin Constancia de Terminación.');
    const conConstancia = (await db.query(`SELECT COUNT(*)::int AS total FROM estudiantes WHERE estado = 'Liberado'`)).rows[0].total;
    if (conConstancia) console.log(`(${conConstancia} liberado(s) con constancia se quedan igual)`);
    console.log('Listo. Ya puedes iniciar el servidor con: npm start');
    process.exit(0);
})().catch((error) => {
    console.error('No se pudo completar:', error.message);
    process.exit(1);
});
