const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const storage = require('../services/storageService');
const configService = require('../services/configService');
const expediente = require('../services/expedienteService');
const chatbot = require('../services/chatbotService');
const formatos = require('../services/formatosService');
const documentosOficiales = require('../services/documentosService');
const tarjeta = require('../services/tarjetaService');
const personal = require('../services/personalService');
const { revisarSeguridad, registrarCambio } = require('../services/credencialesService');

const router = express.Router();

const esAdministrador = (usuario) => usuario.rol === 'administrador';

router.get('/archivos/:entregaId', async (req, res) => {
    const { rows } = await db.query(
        'SELECT id, estudiante_id, archivo_nombre, archivo_ruta, estatus FROM entregas WHERE id = $1',
        [parseInt(req.params.entregaId, 10)]
    );
    const entrega = rows[0];
    if (!entrega || !entrega.archivo_ruta
        || (!esAdministrador(req.usuario) && entrega.estudiante_id !== req.usuario.estudiante_id)) {
        return res.status(404).json({ success: false, message: 'Archivo no encontrado' });
    }

    const contenido = await storage.leer(entrega.archivo_ruta);

    if (esAdministrador(req.usuario) && entrega.estatus === 'entregado') {
        await db.query(`UPDATE entregas SET estatus = 'en_revision' WHERE id = $1`, [entrega.id]);
    }

    res.setHeader('Content-Type', storage.tipoMime(entrega.archivo_nombre));
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(entrega.archivo_nombre)}`);
    res.send(contenido);
});

const enviarPdf = (grupo) => async (req, res) => {
    const { rows } = await db.query(`SELECT estudiante_id, ${grupo} AS lista FROM entregas WHERE id = $1`, [parseInt(req.params.entregaId, 10)]);
    const entrega = rows[0];
    const archivo = entrega && (entrega.lista || [])[parseInt(req.params.indice, 10)];
    if (!archivo || (!esAdministrador(req.usuario) && entrega.estudiante_id !== req.usuario.estudiante_id)) {
        return res.status(404).json({ success: false, message: 'Archivo no encontrado' });
    }
    const contenido = await storage.leer(archivo.ruta);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(archivo.nombre)}`);
    res.send(contenido);
};
router.get('/firmados/:entregaId/:indice', enviarPdf('firmados'));
router.get('/llenados/:entregaId/:indice', enviarPdf('llenados'));

router.get('/constancia-terminacion/:estudianteId/archivo', async (req, res) => {
    const id = parseInt(req.params.estudianteId, 10);
    if (!esAdministrador(req.usuario) && id !== req.usuario.estudiante_id) {
        return res.status(404).json({ success: false, message: 'Archivo no encontrado' });
    }
    const { rows } = await db.query('SELECT archivo_nombre, archivo_ruta FROM constancias_terminacion WHERE estudiante_id = $1', [id]);
    if (!rows[0] || !rows[0].archivo_ruta) return res.status(404).json({ success: false, message: 'Archivo no encontrado' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(rows[0].archivo_nombre)}`);
    res.send(await storage.leer(rows[0].archivo_ruta));
});

router.get('/actividades/:id/archivos/:archivoId', async (req, res) => {
    const { rows } = await db.query(
        `SELECT x.nombre, x.ruta, a.periodo_id, a.estudiante_id
         FROM actividad_archivos x JOIN actividades a ON a.id = x.actividad_id
         WHERE x.id = $1 AND x.actividad_id = $2`,
        [parseInt(req.params.archivoId, 10), parseInt(req.params.id, 10)]
    );
    const archivo = rows[0];
    let permitido = !!archivo && esAdministrador(req.usuario);
    if (archivo && !permitido) {
        const estudiante = await expediente.estudiantePorId(req.usuario.estudiante_id);
        permitido = !!estudiante && archivo.periodo_id === estudiante.periodo_id
            && (archivo.estudiante_id === null || archivo.estudiante_id === estudiante.id);
    }
    if (!permitido) return res.status(404).json({ success: false, message: 'Archivo no encontrado' });

    const contenido = await storage.leer(archivo.ruta);
    res.setHeader('Content-Type', storage.tipoMime(archivo.nombre));
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(archivo.nombre)}`);
    res.send(contenido);
});

router.get('/fotos/:estudianteId', async (req, res) => {
    const id = parseInt(req.params.estudianteId, 10);
    if (!esAdministrador(req.usuario) && id !== req.usuario.estudiante_id) {
        return res.status(404).json({ success: false, message: 'Foto no encontrada' });
    }
    const { rows } = await db.query('SELECT foto_ruta FROM estudiantes WHERE id = $1', [id]);
    if (!rows[0] || !rows[0].foto_ruta) return res.status(404).json({ success: false, message: 'Foto no encontrada' });
    res.setHeader('Content-Type', storage.tipoMime(rows[0].foto_ruta));
    res.setHeader('Cache-Control', 'no-store');
    res.send(await storage.leer(rows[0].foto_ruta));
});

async function paqueteDocumentos(req) {
    const { rows } = await db.query(
        `SELECT en.id, en.estudiante_id, en.datos, en.estatus, en.fecha_entrega, en.version, en.fecha_firmados, en.entrega_fisica,
                (SELECT json_agg(f->>'nombre') FROM jsonb_array_elements(COALESCE(en.llenados, '[]'::jsonb)) f) AS llenados, a.manual,
                a.tipo, en.horas_reportadas, en.archivo_nombre,
                to_char(en.periodo_inicio, 'YYYY-MM-DD') AS periodo_inicio, to_char(en.periodo_fin, 'YYYY-MM-DD') AS periodo_fin,
                (SELECT json_agg(f->>'nombre') FROM jsonb_array_elements(COALESCE(en.firmados, '[]'::jsonb)) f) AS firmados,
                a.titulo, a.documentos,
                (SELECT r.comentarios FROM revisiones r
                  WHERE r.entrega_id = en.id ORDER BY r.fecha DESC, r.id DESC LIMIT 1) AS comentarios
         FROM entregas en JOIN actividades a ON a.id = en.actividad_id
         WHERE en.id = $1 AND a.tipo IN ('solicitud', 'reporte_bimestral')`,
        [parseInt(req.params.entregaId, 10)]
    );
    const entrega = rows[0];
    if (!entrega || (!esAdministrador(req.usuario) && entrega.estudiante_id !== req.usuario.estudiante_id)) return null;

    if (esAdministrador(req.usuario) && entrega.estatus === 'entregado') {
        await db.query(`UPDATE entregas SET estatus = 'en_revision' WHERE id = $1`, [entrega.id]);
        entrega.estatus = 'en_revision';
    }

    const estudiante = await expediente.estudiantePorId(entrega.estudiante_id);
    const config = await configService.obtener();
    const conFoto = await db.query('SELECT foto_ruta FROM estudiantes WHERE id = $1', [estudiante.id]);
    const rutaFoto = conFoto.rows[0] && conFoto.rows[0].foto_ruta;
    return {
        foto: rutaFoto ? { contenido: await storage.leer(rutaFoto), tipo: storage.tipoMime(rutaFoto) } : null,
        titulo: entrega.titulo,
        documentos: formatos.leerDocumentos(entrega.documentos).map((clave) => ({ clave, ...formatos.DOCUMENTOS[clave] })),
        datos: entrega.datos,
        entrega: {
            id: entrega.id, estatus: entrega.estatus, fecha_entrega: entrega.fecha_entrega,
            version: entrega.version, comentarios: entrega.comentarios,
            firmados: entrega.firmados || [], fecha_firmados: entrega.fecha_firmados,
            llenados: entrega.llenados || [], entrega_fisica: entrega.entrega_fisica,
            manual: entrega.manual || entrega.tipo === 'reporte_bimestral',
            tipo: entrega.tipo, horas: entrega.horas_reportadas,
            periodo: entrega.periodo_inicio && entrega.periodo_fin ? expediente.textoPeriodo(entrega.periodo_inicio, entrega.periodo_fin) : null,
            archivo_nombre: entrega.tipo === 'reporte_bimestral' ? entrega.archivo_nombre : null
        },
        estudiante: { nombre: estudiante.nombre, numero_control: estudiante.numero_control, carrera: estudiante.carrera },
        oficina: { jefe: config.jefe_oficina }
    };
}

// Documento 002-06 (Tarjeta de Control) generado con los datos del alumno; lo ven el alumno y la oficina
router.get('/tarjeta-documento/:entregaId', async (req, res) => {
    const { rows } = await db.query(
        `SELECT en.id, en.estudiante_id, en.datos, en.estatus, a.tipo
         FROM entregas en JOIN actividades a ON a.id = en.actividad_id
         WHERE en.id = $1 AND a.tipo = 'tarjeta_control'`, [parseInt(req.params.entregaId, 10)]);
    const entrega = rows[0];
    if (!entrega || (!esAdministrador(req.usuario) && entrega.estudiante_id !== req.usuario.estudiante_id)) {
        return res.status(404).json({ success: false, message: 'Tarjeta no encontrada' });
    }
    if (esAdministrador(req.usuario) && entrega.estatus === 'entregado') {
        await db.query(`UPDATE entregas SET estatus = 'en_revision' WHERE id = $1`, [entrega.id]);
    }
    const estudiante = await expediente.estudiantePorId(entrega.estudiante_id);
    const archivo = documentosOficiales.generarTarjeta(await tarjeta.valoresDocumento(estudiante, entrega.datos));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(`TecNM-VI-PO-002-06 Tarjeta de Control - ${estudiante.numero_control}.docx`)}`);
    res.send(archivo);
});

router.get('/documentos/:entregaId', async (req, res) => {
    const paquete = await paqueteDocumentos(req);
    if (!paquete) return res.status(404).json({ success: false, message: 'Documentos no encontrados' });
    const { foto, ...datos } = paquete;
    res.json({ success: true, ...datos, tiene_foto: !!foto });
});

router.get('/documentos/:entregaId/:clave', async (req, res) => {
    const paquete = await paqueteDocumentos(req);
    const clave = String(req.params.clave);
    if (!paquete || !paquete.documentos.some((d) => d.clave === clave)) {
        return res.status(404).json({ success: false, message: 'Documento no encontrado' });
    }
    const archivo = documentosOficiales.generar(clave, paquete);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(documentosOficiales.nombreArchivo(clave, paquete.estudiante.numero_control))}`);
    res.send(archivo);
});

router.get('/constancia/:estudianteId', async (req, res) => {
    const id = parseInt(req.params.estudianteId, 10);
    if (!esAdministrador(req.usuario) && id !== req.usuario.estudiante_id) {
        return res.status(404).json({ success: false, message: 'Constancia no encontrada' });
    }

    const estudiante = await expediente.estudiantePorId(id);
    if (!estudiante || estudiante.estado !== 'Liberado') {
        return res.status(404).json({ success: false, message: 'El estudiante aún no tiene constancia de liberación' });
    }

    const bimestres = await expediente.bimestresDe(estudiante);
    const config = await configService.obtener();
    res.json({
        success: true,
        constancia: {
            folio: estudiante.folio_liberacion,
            fecha: estudiante.fecha_liberacion,
            nombre: estudiante.nombre,
            numero_control: estudiante.numero_control,
            carrera: estudiante.carrera,
            programa: estudiante.programa,
            dependencia: estudiante.dependencia,
            periodo: estudiante.periodo,
            fecha_inicio: estudiante.fecha_inicio,
            horas: estudiante.horas_acumuladas,
            firmante_nombre: config.firmante_nombre,
            firmante_puesto: config.firmante_puesto
        }
    });
});

router.get('/chatbot/inicio', async (req, res) => {
    res.json({ success: true, ...(await chatbot.inicio(req.usuario)) });
});

router.post('/chatbot/visto', async (req, res) => {
    await chatbot.marcarVisto(req.usuario);
    res.json({ success: true });
});

router.post('/chatbot/mensaje', async (req, res) => {
    const { opcion, texto } = req.body || {};
    if (!opcion && !texto) {
        return res.status(400).json({ success: false, message: 'Escribe un mensaje' });
    }
    const respuesta = await chatbot.responder(req.usuario, {
        opcion: opcion ? String(opcion).slice(0, 30) : null,
        texto: texto ? String(texto).slice(0, 500) : ''
    });
    res.json({ success: true, ...respuesta });
});

router.get('/perfil', async (req, res) => {
    if (esAdministrador(req.usuario)) {
        const { rows } = await db.query(
            `SELECT a.nombre, a.ocupacion, a.sexo, a.telefono, u.nombre_usuario, u.correo, u.creado_en
             FROM administradores a JOIN usuarios u ON u.id = a.usuario_id
             WHERE a.id = $1`,
            [req.usuario.administrador_id]
        );
        return res.json({
            success: true,
            rol: 'administrador',
            perfil: { ...rows[0], administrador_sistema: personal.esAdministradorSistema(rows[0].ocupacion) }
        });
    }

    const estudiante = await expediente.estudiantePorId(req.usuario.estudiante_id);
    res.json({
        success: true,
        rol: 'estudiante',
        perfil: {
            nombre: estudiante.nombre,
            numero_control: estudiante.numero_control,
            carrera: estudiante.carrera,
            semestre: estudiante.semestre,
            sexo: estudiante.sexo,
            correo: estudiante.correo,
            telefono: estudiante.telefono,
            periodo: estudiante.periodo,
            programa: estudiante.programa,
            dependencia: estudiante.dependencia,
            fecha_inicio: estudiante.fecha_inicio,
            estado: estudiante.estado,
            folio_liberacion: estudiante.folio_liberacion,
            fecha_liberacion: estudiante.fecha_liberacion,
            estatus_cuenta: estudiante.estatus_cuenta,
            estudiante_id: estudiante.id,
            tiene_foto: estudiante.tiene_foto
        }
    });
});

router.post('/perfil/password', async (req, res) => {
    const actual = String((req.body && req.body.actual) || '');
    const nueva = String((req.body && req.body.nueva) || '');
    const { rows } = await db.query('SELECT password_hash, nombre_usuario FROM usuarios WHERE id = $1', [req.usuario.id]);

    const debil = revisarSeguridad(nueva, req.usuario.numero_control || (rows[0] && rows[0].nombre_usuario));
    if (debil) return res.status(400).json({ success: false, message: debil });
    if (nueva === actual) {
        return res.status(400).json({ success: false, message: 'La nueva contraseña debe ser distinta de la actual' });
    }

    if (!rows[0] || !(await bcrypt.compare(actual, rows[0].password_hash))) {
        return res.status(400).json({ success: false, message: 'La contraseña actual no es correcta' });
    }

    await db.transaccion(async (tx) => {
        await tx.query('UPDATE usuarios SET password_hash = $1 WHERE id = $2', [await bcrypt.hash(nueva, 10), req.usuario.id]);
        await registrarCambio(tx, req.usuario.id, !esAdministrador(req.usuario), nueva);
    });
    res.json({ success: true, message: 'Tu contraseña se actualizó' });
});

module.exports = router;
