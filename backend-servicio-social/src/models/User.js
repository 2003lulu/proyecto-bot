const { pool } = require('../config/database');
const bcrypt = require('bcryptjs');

class User {
    // Buscar usuario por email
    static async findByEmail(email) {
        const result = await pool.query(
            'SELECT * FROM users WHERE email = $1',
            [email]
        );
        return result.rows[0] || null;
    }

    // Buscar usuario por ID
    static async findById(id) {
        const result = await pool.query(
            'SELECT id, email, role, created_at FROM users WHERE id = $1',
            [id]
        );
        return result.rows[0] || null;
    }

    // Crear nuevo usuario
    static async create(email, password, role = 'student') {
        const hashedPassword = await bcrypt.hash(password, 10);
        const result = await pool.query(
            'INSERT INTO users (email, password_hash, role) VALUES ($1, $2, $3) RETURNING id, email, role',
            [email, hashedPassword, role]
        );
        return result.rows[0];
    }

    // Verificar contraseña
    static async comparePassword(password, hashedPassword) {
        return await bcrypt.compare(password, hashedPassword);
    }

    // Actualizar contraseña
    static async updatePassword(userId, newPassword) {
        const hashedPassword = await bcrypt.hash(newPassword, 10);
        await pool.query(
            'UPDATE users SET password_hash = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
            [hashedPassword, userId]
        );
    }

    // Eliminar usuario
    static async delete(id) {
        await pool.query('DELETE FROM users WHERE id = $1', [id]);
    }
}

module.exports = User;