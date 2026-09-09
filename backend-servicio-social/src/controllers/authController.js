const User = require('../models/User');
const Student = require('../models/Student');
const { generateToken } = require('../utils/jwt');
const { pool } = require('../config/database');

// Login de usuarios
const login = async (req, res) => {
    try {
        const { email, password } = req.body;

        // Validar campos
        if (!email || !password) {
            return res.status(400).json({
                success: false,
                message: 'Email y contraseña son requeridos'
            });
        }

        // Buscar usuario
        const user = await User.findByEmail(email);
        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'Credenciales incorrectas'
            });
        }

        // Verificar contraseña
        const isPasswordValid = await User.comparePassword(password, user.password_hash);
        if (!isPasswordValid) {
            return res.status(401).json({
                success: false,
                message: 'Credenciales incorrectas'
            });
        }

        // Obtener datos adicionales según el rol
        let userData = {
            id: user.id,
            email: user.email,
            role: user.role
        };

        if (user.role === 'student') {
            const student = await Student.findByUserId(user.id);
            if (student) {
                userData.student = {
                    id: student.id,
                    control_number: student.control_number,
                    full_name: student.full_name,
                    career: student.career,
                    status: student.status
                };
            }
        }

        // Generar token JWT
        const token = generateToken(user.id, user.email, user.role);

        // Registrar en auditoría
        await pool.query(
            `INSERT INTO audit_logs (user_id, action, ip_address)
             VALUES ($1, $2, $3)`,
            [user.id, 'login', req.ip || req.connection.remoteAddress]
        );

        res.json({
            success: true,
            message: 'Login exitoso',
            data: {
                token,
                user: userData
            }
        });

    } catch (error) {
        console.error('Error en login:', error);
        res.status(500).json({
            success: false,
            message: 'Error en el servidor'
        });
    }
};

// Obtener perfil del usuario autenticado
const getProfile = async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({
                success: false,
                message: 'Usuario no encontrado'
            });
        }

        let profile = {
            id: user.id,
            email: user.email,
            role: user.role
        };

        // Si es estudiante, agregar datos del estudiante
        if (user.role === 'student') {
            const student = await Student.findByUserId(user.id);
            if (student) {
                const progress = await Student.getProgress(student.id);
                profile.student = {
                    ...student,
                    progress
                };
            }
        }

        res.json({
            success: true,
            data: profile
        });

    } catch (error) {
        console.error('Error en getProfile:', error);
        res.status(500).json({
            success: false,
            message: 'Error en el servidor'
        });
    }
};

// Registrar nuevo usuario (solo admin)
const register = async (req, res) => {
    try {
        const { email, password, role, studentData } = req.body;

        // Validar que el admin tenga permisos
        if (req.user.role !== 'admin' && req.user.role !== 'coordinator') {
            return res.status(403).json({
                success: false,
                message: 'No tienes permisos para registrar usuarios'
            });
        }

        // Verificar que el email no exista
        const existingUser = await User.findByEmail(email);
        if (existingUser) {
            return res.status(400).json({
                success: false,
                message: 'El email ya está registrado'
            });
        }

        // Crear usuario
        const newUser = await User.create(email, password, role);

        // Si es estudiante, crear registro en students
        if (role === 'student' && studentData) {
            const student = await Student.create({
                user_id: newUser.id,
                ...studentData
            });
            newUser.student = student;
        }

        res.status(201).json({
            success: true,
            message: 'Usuario registrado exitosamente',
            data: newUser
        });

    } catch (error) {
        console.error('Error en register:', error);
        res.status(500).json({
            success: false,
            message: 'Error en el servidor'
        });
    }
};

module.exports = {
    login,
    getProfile,
    register
};