const fs = require('fs');
const path = require('path');

let conexion = null;

async function tomarCandado(carpeta) {
    const archivo = carpeta + '.lock';
    const procesoVivo = (pid) => {
        try {
            process.kill(pid, 0);
            return true;
        } catch (error) {
            return error.code === 'EPERM';
        }
    };

    for (let intento = 0; intento < 20; intento++) {
        const pid = parseInt(fs.existsSync(archivo) ? fs.readFileSync(archivo, 'utf8') : '', 10);
        if (!pid || pid === process.pid || !procesoVivo(pid)) {
            fs.writeFileSync(archivo, String(process.pid));
            process.on('exit', () => {
                try { fs.unlinkSync(archivo); } catch { }
            });
            return;
        }
        await new Promise((resolver) => setTimeout(resolver, 500));
    }
    throw new Error('Ya hay otro servidor usando la base de datos local. Ciérralo antes de iniciar este.');
}

async function conectar() {
    if (process.env.DATABASE_URL) {
        const { Pool } = require('pg');
        const pool = new Pool({
            connectionString: process.env.DATABASE_URL,
            ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
            max: 10
        });
        await pool.query('SELECT 1');

        conexion = {
            nombre: 'PostgreSQL (DATABASE_URL)',
            query: (texto, params) => pool.query(texto, params),
            exec: (sql) => pool.query(sql),
            transaccion: async (fn) => {
                const cliente = await pool.connect();
                try {
                    await cliente.query('BEGIN');
                    const resultado = await fn({ query: (t, p) => cliente.query(t, p) });
                    await cliente.query('COMMIT');
                    return resultado;
                } catch (error) {
                    await cliente.query('ROLLBACK');
                    throw error;
                } finally {
                    cliente.release();
                }
            }
        };
    } else {
        const { PGlite } = await import('@electric-sql/pglite');
        const carpeta = process.env.DATA_DIR || path.join(__dirname, '..', '..', '.data', 'pg');
        let pglite;
        if (carpeta === 'memory') {
            pglite = new PGlite();
        } else {
            fs.mkdirSync(carpeta, { recursive: true });
            await tomarCandado(carpeta);
            pglite = new PGlite(carpeta);
        }
        await pglite.waitReady;

        conexion = {
            nombre: 'PostgreSQL embebido (PGlite, solo desarrollo)',
            query: (texto, params) => pglite.query(texto, params),
            exec: (sql) => pglite.exec(sql),
            transaccion: (fn) => pglite.transaction((tx) => fn({ query: (t, p) => tx.query(t, p) }))
        };
    }
    return conexion.nombre;
}

async function crearEsquema() {
    const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
    await conexion.exec(sql);
}

module.exports = {
    conectar,
    crearEsquema,
    query: (texto, params) => conexion.query(texto, params),
    transaccion: (fn) => conexion.transaccion(fn)
};
