const { pool } = require('../config/database');

class Report {
    // Obtener todos los reportes (con datos del estudiante)
    static async findAll(filters = {}) {
        let query = `
            SELECT r.*, s.full_name as student_name, s.control_number,
                   b.name as bimester_name
            FROM reports r
            JOIN students s ON r.student_id = s.id
            JOIN bimesters b ON r.bimester_id = b.id
            WHERE 1=1
        `;
        const values = [];
        let paramCount = 1;

        // Filtros opcionales
        if (filters.status) {
            query += ` AND r.status = $${paramCount}`;
            values.push(filters.status);
            paramCount++;
        }
        if (filters.student_id) {
            query += ` AND r.student_id = $${paramCount}`;
            values.push(filters.student_id);
            paramCount++;
        }
        if (filters.bimester_id) {
            query += ` AND r.bimester_id = $${paramCount}`;
            values.push(filters.bimester_id);
            paramCount++;
        }

        query += ` ORDER BY r.submitted_at DESC`;
        const result = await pool.query(query, values);
        return result.rows;
    }

    // Buscar reporte por ID
    static async findById(id) {
        const result = await pool.query(
            `SELECT r.*, s.full_name as student_name, s.control_number,
                    b.name as bimester_name
             FROM reports r
             JOIN students s ON r.student_id = s.id
             JOIN bimesters b ON r.bimester_id = b.id
             WHERE r.id = $1`,
            [id]
        );
        return result.rows[0] || null;
    }

    // Crear nuevo reporte
    static async create(reportData) {
        const {
            student_id, bimester_id, file_url, file_name,
            file_size, mime_type
        } = reportData;

        const result = await pool.query(
            `INSERT INTO reports 
             (student_id, bimester_id, file_url, file_name, file_size, mime_type)
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING *`,
            [student_id, bimester_id, file_url, file_name, file_size, mime_type]
        );
        return result.rows[0];
    }

    // Revisar reporte (aprobar/rechazar)
    static async review(id, status, grade, feedback) {
        const result = await pool.query(
            `UPDATE reports 
             SET status = $1, grade = $2, feedback = $3, 
                 reviewed_at = CURRENT_TIMESTAMP,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $4
             RETURNING *`,
            [status, grade, feedback, id]
        );
        return result.rows[0] || null;
    }

    // Obtener reportes de un estudiante por bimestre
    static async findByStudentAndBimester(studentId, bimesterId) {
        const result = await pool.query(
            `SELECT * FROM reports 
             WHERE student_id = $1 AND bimester_id = $2
             ORDER BY submitted_at DESC
             LIMIT 1`,
            [studentId, bimesterId]
        );
        return result.rows[0] || null;
    }

    // Obtener estadísticas de reportes
    static async getStats() {
        const result = await pool.query(`
            SELECT 
                COUNT(*) as total,
                COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending,
                COUNT(CASE WHEN status = 'reviewing' THEN 1 END) as reviewing,
                COUNT(CASE WHEN status = 'approved' THEN 1 END) as approved,
                COUNT(CASE WHEN status = 'rejected' THEN 1 END) as rejected,
                AVG(grade) as avg_grade
            FROM reports
        `);
        return result.rows[0];
    }
}

module.exports = Report;