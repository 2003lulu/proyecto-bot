require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const db = require('./src/config/db');
const { sembrar } = require('./src/db/seed');
const configService = require('./src/services/configService');
const recordatorios = require('./src/services/recordatorios');
const { correoConfigurado } = require('./src/services/emailService');
const { usaCloudinary } = require('./src/services/storageService');
const { smsConfigurado } = require('./src/services/credencialesService');
const { autenticar, requiereRol, requiereAdministradorSistema } = require('./src/middlewares/auth');

const authRoutes = require('./src/routes/authRoutes');
const estudianteRoutes = require('./src/routes/estudianteRoutes');
const adminRoutes = require('./src/routes/adminRoutes');
const compartidoRoutes = require('./src/routes/compartidoRoutes');
const personalRoutes = require('./src/routes/personalRoutes');

const app = express();
const PORT = process.env.PORT || 3000;

const origenes = (process.env.CORS_ORIGIN || '').split(',').map((o) => o.trim()).filter(Boolean);
app.use(cors(origenes.length ? { origin: origenes } : {}));
app.use(express.json({ limit: '100kb' }));

if (process.env.NODE_ENV !== 'production') {
    app.use('/api', (req, res, next) => {
        console.log(`${req.method} ${req.originalUrl}`);
        next();
    });
}

app.get('/api/health', (req, res) => {
    res.json({ success: true, message: 'Servicio Social API funcionando', timestamp: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api/estudiante', autenticar, requiereRol('estudiante'), estudianteRoutes);
app.use('/api/admin/personal', autenticar, requiereRol('administrador'), requiereAdministradorSistema, personalRoutes);
app.use('/api/admin', autenticar, requiereRol('administrador'), adminRoutes);
app.use('/api', autenticar, compartidoRoutes);

app.use('/api', (req, res) => {
    res.status(404).json({ success: false, message: 'Ruta no encontrada' });
});

app.use(express.static(path.join(__dirname, 'frontend'), {
    cacheControl: false,
    setHeaders: (res, ruta) => {
        res.setHeader('Cache-Control', ruta.endsWith('.html') ? 'no-store' : 'public, max-age=0');
    }
}));

app.use((err, req, res, next) => {
    console.error('Error:', err.stack);
    res.status(500).json({ success: false, message: 'Error interno del servidor' });
});

async function iniciar() {
    const baseDeDatos = await db.conectar();
    await db.crearEsquema();
    await configService.sembrarPredeterminados();
    await sembrar();

    app.listen(PORT, () => {
        console.log(`Servidor ejecutándose en http://localhost:${PORT}`);
        console.log(`Base de datos: ${baseDeDatos}`);
        console.log(`Correo: ${correoConfigurado() ? 'SMTP configurado' : 'no configurado (las notificaciones solo se registran)'}`);
        console.log(`SMS: ${smsConfigurado() ? 'Twilio configurado' : 'no configurado (las contraseñas temporales solo se envían por correo)'}`);
        console.log(`Archivos: ${usaCloudinary() ? 'Cloudinary' : 'carpeta local uploads/'}`);
    });

    recordatorios.programar();
}

iniciar().catch((error) => {
    console.error('No se pudo iniciar el servidor:', error);
    process.exit(1);
});
