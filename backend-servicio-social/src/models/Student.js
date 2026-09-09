const { pool } = require('../config/database');

class Student {
    // Obtener todos los estudiantes (con datos de usuario)
    static async findAll() {
        const result = await pool.query(`
            SELECT s.*, u.email, u.role 
            FROM students s
            JOIN users u ON s.user_id = u.id
            ORDER BY s.full_name
        `);
        return result.rows;
    }

    // Buscar estudiante por número de control
    static async findByControlNumber(controlNumber) {
        const result = await pool.query(
            `SELECT s.*, u.email, u.role 
             FROM students s
             JOIN users u ON s.user_id = u.id
             WHERE s.control_number = $1`,
            [controlNumber]
        );
        return result.rows[0] || null;
    }

    // Buscar estudiante por ID de usuario
    static async findByUserId(userId) {
        const result = await pool.query(
            `SELECT s.*, u.email, u.role 
             FROM students s
             JOIN users u ON s.user_id = u.id
             WHERE s.user_id = $1`,
            [userId]
        );
        return result.rows[0] || null;
    }

    // Crear nuevo estudiante
    static async create(studentData) {
        const {
            user_id, control_number, full_name, career,
            semester, phone, start_date
        } = studentData;

        const result = await pool.query(
            `INSERT INTO students 
             (user_id, control_number, full_name, career, semester, phone, start_date)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING *`,
            [user_id, control_number, full_name, career, semester, phone, start_date]
        );
        return result.rows[0];
    }

    // Actualizar datos del estudiante
    static async update(id, updates) {
        const fields = [];
        const values = [];
        let paramCount = 1;

        // Construir la consulta dinámicamente
        for (const [key, value] of Object.entries(updates)) {
            if (value !== undefined && key !== 'id') {
                fields.push(`${key} = $${paramCount}`);
                values.push(value);
                paramCount++;
            }
        }

        values.push(id);
        const result = await pool.query(
            `UPDATE students 
             SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP
             WHERE id = $${paramCount}
             RETURNING *`,
            values
        );
        return result.rows[0] || null;
    }

    // Obtener progreso del estudiante
    static async getProgress(studentId) {
        const result = await pool.query(`
            SELECT 
                s.total_hours,
                s.completed_hours,
                ROUND((s.completed_hours::DECIMAL / NULLIF(s.total_hours, 0)) * 100, 2) as percentage,
                COUNT(r.id) as reports_submitted,
                AVG(r.grade) as average_grade,
                (SELECT COUNT(*) FROM bimesters WHERE is_active = true) as total_bimesters
            FROM students s
            LEFT JOIN reports r ON s.id = r.student_id AND r.status = 'approved'
            WHERE s.id = $1
            GROUP BY s.id
        `, [studentId]);
        return result.rows[0] || null;
    }

    // Obtener estadísticas de estudiantes (para admin)
    static async getStats() {
        const result = await pool.query(`
            SELECT 
                COUNT(*) as total,
                COUNT(CASE WHEN status = 'active' THEN 1 END) as active,
                COUNT(CASE WHEN status = 'completed' THEN 1 END) as completed,
                AVG(completed_hours) as avg_hours,
                SUM(CASE WHEN completed_hours >= total_hours THEN 1 ELSE 0 END) as ready_to_liberate
            FROM students
        `);
        return result.rows[0];
    }
}

module.exports = Student;