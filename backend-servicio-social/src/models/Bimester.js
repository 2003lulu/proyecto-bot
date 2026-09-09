const { pool } = require('../config/database');

class Bimester {
    // Obtener todos los bimestres
    static async findAll() {
        const result = await pool.query(
            'SELECT * FROM bimesters ORDER BY number'
        );
        return result.rows;
    }

    // Buscar bimestre activo actual
    static async getCurrent() {
        const result = await pool.query(
            `SELECT * FROM bimesters 
             WHERE is_active = true 
             ORDER BY number LIMIT 1`
        );
        return result.rows[0] || null;
    }

    // Buscar bimestre por número
    static async findByNumber(number) {
        const result = await pool.query(
            'SELECT * FROM bimesters WHERE number = $1',
            [number]
        );
        return result.rows[0] || null;
    }

    // Crear bimestre
    static async create(data) {
        const { name, number, start_date, end_date, deadline } = data;
        const result = await pool.query(
            `INSERT INTO bimesters (name, number, start_date, end_date, deadline)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING *`,
            [name, number, start_date, end_date, deadline]
        );
        return result.rows[0];
    }

    // Actualizar bimestre
    static async update(id, updates) {
        const fields = [];
        const values = [];
        let paramCount = 1;

        for (const [key, value] of Object.entries(updates)) {
            if (value !== undefined) {
                fields.push(`${key} = $${paramCount}`);
                values.push(value);
                paramCount++;
            }
        }

        values.push(id);
        const result = await pool.query(
            `UPDATE bimesters 
             SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP
             WHERE id = $${paramCount}
             RETURNING *`,
            values
        );
        return result.rows[0] || null;
    }
}

module.exports = Bimester;