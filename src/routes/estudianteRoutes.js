const express = require('express');
const path = require('path');
const db = require('../config/db');
const { recibirArchivo, recibirArchivos, validarDocumento, validarFoto, validarPdfs } = require('../middlewares/upload');
const storage = require('../services/storageService');
const configService = require('../services/configService');
const expediente = require('../services/expedienteService');
const formatos = require('../services/formatosService');
const tarjeta = require('../services/tarjetaService');
const documentosOficiales = require('../services/documentosService');
const { notificarOficina } = require('../services/emailService');

const router = express.Router();

router.get('/resumen', async (req, res) => {
    const estudiante = await expediente.estudiantePorId(req.usuario.estudiante_id);
    if (!estudiante) return res.status(404).json({ success: false, message: 'Expediente no encontrado' });

    const bimestres = await expediente.conPeriodos(estudiante, await expediente.bimestresDe(estudiante));
    for (const b of bimestres) b.horas_disponibles = await expediente.horasDisponibles(estudiante, b.actividad_id);
    const config = await configService.obtener();

    res.json({
        success: true,
        estudiante,
        bimestres,
        inicio_reportes: await expediente.inicioDeReportes(estudiante),
        liberacion: expediente.estadoLiberacion(estudiante, bimestres),
        tamano_maximo_mb: parseInt(config.tamano_maximo_mb, 10)
    });
});

function enlaceDe(n) {
    if (n.tipo === 'liberacion') return '/modulos/estudiante/liberacion.html';
    if (n.tipo === 'consulta') return '#chatbot';
    if (n.tipo_actividad === 'solicitud') return '/modulos/estudiante/solicitud.html';
    if (n.tipo_actividad === 'reporte_bimestral') return '/modulos/estudiante/mis-reportes.html';
    if (n.tipo_actividad === 'evento') return '/modulos/estudiante/calendario.html';
    return null;
}

router.get('/notificaciones', async (req, res) => {
    const { rows } = await db.query(
        `SELECT 'n-' || n.id AS id, n.asunto, n.mensaje, n.tipo, n.leida, n.fecha_envio,
                a.tipo::text AS tipo_actividad
         FROM notificaciones n
         LEFT JOIN entregas en ON n.tipo = 'revision' AND en.id = n.referencia_id
         LEFT JOIN actividades a ON a.id = CASE
             WHEN n.tipo = 'revision' THEN en.actividad_id
             WHEN n.tipo IN ('actividad', 'recordatorio') THEN n.referencia_id END
         WHERE n.estudiante_id = $1 AND n.tipo <> 'aviso'
         UNION ALL
         SELECT 'a-' || av.id, av.titulo, av.contenido, 'aviso', (al.aviso_id IS NOT NULL), av.fecha_publicacion, NULL
         FROM avisos av
         LEFT JOIN avisos_leidos al ON al.aviso_id = av.id AND al.estudiante_id = $1
         ORDER BY fecha_envio DESC LIMIT 40`,
        [req.usuario.estudiante_id]
    );
    res.json({
        success: true,
        sin_leer: rows.filter((n) => !n.leida).length,
        notificaciones: rows.map(({ tipo_actividad: tipoActividad, ...n }) => ({ ...n, enlace: enlaceDe({ tipo: n.tipo, tipo_actividad: tipoActividad }) }))
    });
});

router.post('/notificaciones/leidas', async (req, res) => {
    const estudianteId = req.usuario.estudiante_id;
    const lista = Array.isArray(req.body && req.body.ids) ? req.body.ids.map(String) : null;
    const numeros = (prefijo) => lista
        .filter((id) => id.startsWith(prefijo))
        .map((id) => parseInt(id.slice(2), 10))
        .filter(Number.isInteger)
        .join(',');

    if (!lista) {
        await db.query('UPDATE notificaciones SET leida = true WHERE estudiante_id = $1 AND leida = false', [estudianteId]);
        await db.query(
            `INSERT INTO avisos_leidos (estudiante_id, aviso_id) SELECT $1, id FROM avisos ON CONFLICT DO NOTHING`,
            [estudianteId]
        );
        return res.json({ success: true });
    }

    const notificaciones = numeros('n-');
    const avisos = numeros('a-');
    if (!notificaciones && !avisos) return res.status(400).json({ success: false, message: 'Indica las notificaciones' });

    if (notificaciones) {
        await db.query(
            `UPDATE notificaciones SET leida = true
             WHERE estudiante_id = $1 AND id = ANY(string_to_array($2, ',')::int[])`,
            [estudianteId, notificaciones]
        );
    }
    if (avisos) {
        await db.query(
            `INSERT INTO avisos_leidos (estudiante_id, aviso_id)
             SELECT $1, id FROM avisos WHERE id = ANY(string_to_array($2, ',')::int[])
             ON CONFLICT DO NOTHING`,
            [estudianteId, avisos]
        );
    }
    res.json({ success: true });
});

router.put('/fecha-inicio-solicitud', async (req, res) => {
    const fecha = String((req.body && req.body.fecha) || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(Date.parse(fecha))) {
        return res.status(400).json({ success: false, message: 'Ingresa una fecha válida' });
    }
    await db.query('UPDATE estudiantes SET fecha_inicio_solicitud = $1 WHERE id = $2', [fecha, req.usuario.estudiante_id]);
    res.json({ success: true, message: 'Fecha de inicio guardada. Ya puedes ver cómo llenar cada reporte.' });
});

router.get('/constancia-terminacion', async (req, res) => {
    const { rows } = await db.query(
        `SELECT estatus, comentarios, archivo_nombre, fecha_subida,
                to_char(fecha_recoger, 'YYYY-MM-DD') AS fecha_recoger, to_char(fecha_limite, 'YYYY-MM-DD') AS fecha_limite,
                (fecha_limite - CURRENT_DATE) AS dias_restantes
         FROM constancias_terminacion WHERE estudiante_id = $1`, [req.usuario.estudiante_id]);
    const c = rows[0];
    res.json({ success: true, constancia: c ? { ...c, estatus: c.estatus === 'generada' ? 'en_preparacion' : c.estatus } : null });
});

router.post('/constancia-terminacion', recibirArchivo, async (req, res) => {
    const estudianteId = req.usuario.estudiante_id;
    const c = (await db.query('SELECT estatus, archivo_ruta FROM constancias_terminacion WHERE estudiante_id = $1', [estudianteId])).rows[0];
    if (!c || c.estatus === 'generada') return res.status(409).json({ success: false, message: 'Tu Constancia de Terminación aún no está lista para recoger' });
    if (c.estatus === 'aprobada') return res.status(409).json({ success: false, message: 'Tu Constancia de Terminación ya fue aprobada' });
    if (!req.file || path.extname(req.file.originalname).toLowerCase() !== '.pdf') {
        return res.status(400).json({ success: false, message: 'Solo se acepta tu constancia escaneada en formato PDF' });
    }
    const config = await configService.obtener();
    const problema = validarDocumento(req.file, parseInt(config.tamano_maximo_mb, 10));
    if (problema) return res.status(400).json({ success: false, message: problema.replace(' o DOCX', '') });

    const nombre = path.basename(req.file.originalname).slice(0, 255);
    const ruta = await storage.guardar(req.file.buffer, nombre);
    await db.query(
        `UPDATE constancias_terminacion SET archivo_nombre = $1, archivo_ruta = $2, fecha_subida = now(), estatus = 'subida', actualizado_en = now()
         WHERE estudiante_id = $3`, [nombre, ruta, estudianteId]);
    if (c.archivo_ruta) await storage.eliminar(c.archivo_ruta);

    const estudiante = await expediente.estudiantePorId(estudianteId);
    await notificarOficina({
        asunto: `Constancia de Terminación subida: ${estudiante.nombre}`,
        mensaje: `${estudiante.nombre} (${estudiante.numero_control}) subió su Constancia de Terminación escaneada (PDF). Revísala en Constancia de Terminación.`,
        tipo: 'entrega'
    });
    res.json({ success: true, message: 'Tu constancia escaneada se envió a revisión' });
});

router.get('/calendario', async (req, res) => {
    const estudiante = await expediente.estudiantePorId(req.usuario.estudiante_id);
    const { rows } = await db.query(
        `SELECT a.id, a.titulo, a.descripcion, a.tipo, to_char(a.fecha_limite, 'YYYY-MM-DD') AS fecha,
                en.estatus, COALESCE((SELECT json_agg(json_build_object('id', x.id, 'nombre', x.nombre) ORDER BY x.id)
                          FROM actividad_archivos x WHERE x.actividad_id = a.id), '[]') AS archivos
         FROM actividades a
         LEFT JOIN entregas en ON en.actividad_id = a.id AND en.estudiante_id = $1
         WHERE a.periodo_id = $2 AND (a.estudiante_id IS NULL OR a.estudiante_id = $1)
         ORDER BY a.fecha_limite`,
        [estudiante.id, estudiante.periodo_id]
    );
    res.json({ success: true, actividades: rows });
});

router.post('/entregas', recibirArchivo, async (req, res) => {
    const estudiante = await expediente.estudiantePorId(req.usuario.estudiante_id);
    const actividadId = parseInt(req.body.actividad_id, 10);
    const horas = parseInt(req.body.horas, 10);

    if (estudiante.estado !== 'Activo') {
        return res.status(403).json({ success: false, message: 'Tu servicio social no está activo; no puedes subir reportes' });
    }
    if (!Number.isInteger(horas) || horas < 1) {
        return res.status(400).json({ success: false, message: 'Captura las horas que cubre el reporte' });
    }
    const disponibles = await expediente.horasDisponibles(estudiante, actividadId);
    if (horas > disponibles) {
        return res.status(400).json({ success: false, message: `No puedes registrar ${horas} horas: el máximo es de ${estudiante.horas_requeridas} horas acumuladas. `
                + `Llevas ${estudiante.horas_requeridas - disponibles} hora(s) entre aprobadas y en revisión, así que este reporte puede cubrir máximo ${disponibles} hora(s).` });
    }

    const config = await configService.obtener();
    const errorArchivo = validarDocumento(req.file, parseInt(config.tamano_maximo_mb, 10));
    if (errorArchivo) return res.status(400).json({ success: false, message: errorArchivo });

    const actividad = await db.query(
        `SELECT id, titulo, (fecha_limite < CURRENT_DATE) AS vencida FROM actividades
         WHERE id = $1 AND periodo_id = $2 AND tipo = 'reporte_bimestral'
           AND (estudiante_id IS NULL OR estudiante_id = $3)`,
        [actividadId, estudiante.periodo_id, estudiante.id]
    );
    if (!actividad.rows[0]) {
        return res.status(404).json({ success: false, message: 'La actividad no existe o no corresponde a tu periodo' });
    }

    const previa = await db.query(
        'SELECT id, estatus FROM entregas WHERE actividad_id = $1 AND estudiante_id = $2',
        [actividadId, estudiante.id]
    );
    if (previa.rows[0] && ['aprobado', 'en_revision'].includes(previa.rows[0].estatus)) {
        const motivo = previa.rows[0].estatus === 'aprobado' ? 'ya fue aprobado' : 'está en revisión';
        return res.status(409).json({ success: false, message: `No puedes reemplazar este reporte porque ${motivo}` });
    }

    const nombreOriginal = path.basename(req.file.originalname).slice(0, 255);
    const ruta = await storage.guardar(req.file.buffer, nombreOriginal);
    const tipoDocumento = path.extname(nombreOriginal).slice(1).toUpperCase();

    const { rows } = await db.query(
        `INSERT INTO entregas (actividad_id, estudiante_id, tipo_documento, archivo_nombre, archivo_ruta, horas_reportadas, extemporanea)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (actividad_id, estudiante_id) DO UPDATE SET
            tipo_documento = EXCLUDED.tipo_documento, archivo_nombre = EXCLUDED.archivo_nombre,
            archivo_ruta = EXCLUDED.archivo_ruta, horas_reportadas = EXCLUDED.horas_reportadas,
            extemporanea = EXCLUDED.extemporanea, fecha_entrega = now(), estatus = 'entregado',
            version = entregas.version + 1
         RETURNING id, version`,
        [actividadId, estudiante.id, tipoDocumento, nombreOriginal, ruta, horas, actividad.rows[0].vencida]
    );

    await notificarOficina({
        asunto: `Nueva entrega: ${actividad.rows[0].titulo}`,
        mensaje: `${estudiante.nombre} (${estudiante.numero_control}) entregó "${actividad.rows[0].titulo}" y está pendiente de revisión.`,
        tipo: 'entrega',
        referenciaId: rows[0].id
    });

    res.status(201).json({
        success: true,
        message: actividad.rows[0].vencida
            ? 'Reporte entregado fuera de la fecha límite; quedó marcado como extemporáneo'
            : 'Reporte entregado correctamente',
        entrega_id: rows[0].id,
        version: rows[0].version
    });
});

async function solicitudDe(estudiante, actividadId) {
    const solicitudes = await expediente.solicitudesDe(estudiante);
    return solicitudes.find((s) => s.actividad_id === actividadId) || null;
}

const tarjetaDe = (estudiante, actividadId) =>
    expediente.entregablesDe(estudiante, 'tarjeta_control').then((lista) => lista.find((t) => t.actividad_id === actividadId) || null);

async function entregableDe(estudiante, actividadId) {
    return (await solicitudDe(estudiante, actividadId))
        || (await expediente.bimestresDe(estudiante)).find((b) => b.actividad_id === actividadId)
        || (await tarjetaDe(estudiante, actividadId)) || null;
}
const esReporte = (actividad) => actividad.tipo === 'reporte_bimestral';
const esTarjeta = (actividad) => actividad.tipo === 'tarjeta_control';
const rutas = (sufijo) => [`/solicitudes/:id/${sufijo}`, `/reportes/:id/${sufijo}`, `/tarjeta/:id/${sufijo}`];

const SOLO_PDF_MANUAL = 'Esta solicitud no se llena en línea: sube tus documentos llenados en PDF';

const esEditable = (solicitud) => !['aprobado', 'en_revision', 'pendiente_firmas', 'firmas_entregadas'].includes(solicitud.estatus);

router.get('/solicitudes', async (req, res) => {
    const estudiante = await expediente.estudiantePorId(req.usuario.estudiante_id);
    const solicitudes = await expediente.solicitudesDe(estudiante);
    res.json({
        success: true,
        solicitudes: solicitudes.map((s) => ({
            ...s,
            documentos: formatos.leerDocumentos(s.documentos).map((clave) => formatos.DOCUMENTOS[clave].nombre),
            editable: estudiante.estado === 'Activo' && esEditable(s)
        }))
    });
});

router.post('/foto', recibirArchivo, async (req, res) => {
    const foto = validarFoto(req.file);
    if (foto.error) return res.status(400).json({ success: false, message: foto.error });

    const anterior = await db.query('SELECT foto_ruta FROM estudiantes WHERE id = $1', [req.usuario.estudiante_id]);
    const ruta = await storage.guardar(req.file.buffer, 'foto' + foto.extension);
    await db.query('UPDATE estudiantes SET foto_ruta = $1 WHERE id = $2', [ruta, req.usuario.estudiante_id]);
    if (anterior.rows[0] && anterior.rows[0].foto_ruta) await storage.eliminar(anterior.rows[0].foto_ruta);
    res.json({ success: true, message: 'Tu foto se guardó' });
});

router.get('/solicitudes/:id', async (req, res) => {
    const estudiante = await expediente.estudiantePorId(req.usuario.estudiante_id);
    const solicitud = await solicitudDe(estudiante, parseInt(req.params.id, 10));
    if (!solicitud) return res.status(404).json({ success: false, message: 'La actividad no existe o no corresponde a tu periodo' });
    if (solicitud.manual) return res.status(400).json({ success: false, message: SOLO_PDF_MANUAL });

    const documentos = formatos.leerDocumentos(solicitud.documentos);

    const previos = await db.query(
        `SELECT en.datos FROM entregas en JOIN actividades a ON a.id = en.actividad_id
         WHERE en.estudiante_id = $1 AND a.tipo = 'solicitud' AND en.datos IS NOT NULL
         ORDER BY (en.actividad_id = $2) DESC, en.fecha_entrega DESC LIMIT 1`,
        [estudiante.id, solicitud.actividad_id]
    );
    const valores = {
        telefono: estudiante.telefono || '',
        semestre: estudiante.semestre ? String(estudiante.semestre) : '',
        sexo: estudiante.sexo === 'Femenino' ? 'Mujer' : estudiante.sexo === 'Masculino' ? 'Hombre' : '',
        fecha_inicio: estudiante.fecha_inicio || '',
        ciudad: 'Tlaxiaco',
        jefe_oficina: (await configService.obtener()).jefe_oficina || '',
        ...(previos.rows[0] ? previos.rows[0].datos : {})
    };

    res.json({
        success: true,
        solicitud: { ...solicitud, documentos: undefined, editable: estudiante.estado === 'Activo' && esEditable(solicitud) },
        documentos: documentos.map((clave) => ({ clave, ...formatos.DOCUMENTOS[clave] })),
        campos: formatos.camposPara(documentos),
        valores,
        estudiante: { nombre: estudiante.nombre, numero_control: estudiante.numero_control, carrera: estudiante.carrera },
        instrucciones_fijas: formatos.instruccionesFijas(documentos),
        lleva_foto: formatos.llevaFoto(documentos),
        tiene_foto: estudiante.tiene_foto
    });
});

router.post('/solicitudes/:id', async (req, res) => {
    const estudiante = await expediente.estudiantePorId(req.usuario.estudiante_id);
    if (estudiante.estado !== 'Activo') {
        return res.status(403).json({ success: false, message: 'Tu servicio social no está activo; no puedes enviar documentos' });
    }

    const solicitud = await solicitudDe(estudiante, parseInt(req.params.id, 10));
    if (!solicitud) return res.status(404).json({ success: false, message: 'La actividad no existe o no corresponde a tu periodo' });
    if (solicitud.manual) return res.status(400).json({ success: false, message: SOLO_PDF_MANUAL });
    if (!esEditable(solicitud)) {
        const motivo = solicitud.estatus === 'en_revision' ? 'están en revisión' : 'ya fueron aprobados';
        return res.status(409).json({ success: false, message: `No puedes modificar estos documentos porque ${motivo}` });
    }

    const documentos = formatos.leerDocumentos(solicitud.documentos);
    const { datos, error } = formatos.validar(req.body && req.body.datos, documentos);
    if (error) return res.status(400).json({ success: false, message: error });
    if (formatos.llevaFoto(documentos) && !estudiante.tiene_foto) {
        return res.status(400).json({ success: false, message: 'Agrega tu foto antes de enviar los documentos' });
    }

    const { rows } = await db.query(
        `INSERT INTO entregas (actividad_id, estudiante_id, tipo_documento, datos, extemporanea)
         VALUES ($1, $2, 'FORMULARIO', $3::jsonb, $4)
         ON CONFLICT (actividad_id, estudiante_id) DO UPDATE SET
            datos = EXCLUDED.datos, extemporanea = EXCLUDED.extemporanea, fecha_entrega = now(),
            estatus = 'entregado', version = entregas.version + 1
         RETURNING id, version`,
        [solicitud.actividad_id, estudiante.id, JSON.stringify(datos), solicitud.dias_restantes < 0]
    );

    await notificarOficina({
        asunto: `Nueva entrega: ${solicitud.titulo}`,
        mensaje: `${estudiante.nombre} (${estudiante.numero_control}) envió sus documentos de "${solicitud.titulo}" y están pendientes de revisión.`,
        tipo: 'entrega',
        referenciaId: rows[0].id
    });

    res.status(201).json({
        success: true,
        message: 'Documentos generados y enviados a revisión',
        entrega_id: rows[0].id,
        version: rows[0].version
    });
});

// ---------- Tarjeta de Control de Servicio Social (TecNM-VI-PO-002-06) ----------
// El alumno la llena en línea (casi todo se precarga de su expediente) o, si es manual, sube el PDF.
router.get('/tarjeta', async (req, res) => {
    const estudiante = await expediente.estudiantePorId(req.usuario.estudiante_id);
    const t = (await expediente.entregablesDe(estudiante, 'tarjeta_control'))[0] || null;
    if (!t) return res.json({ success: true, tarjeta: null });
    let formulario = null;
    if (!t.manual) {
        formulario = await tarjeta.datosFormulario(estudiante);
        if (t.entrega_id) {
            const previos = (await db.query('SELECT datos FROM entregas WHERE id = $1', [t.entrega_id])).rows[0];
            if (previos && previos.datos) {
                formulario.periodo_ciclo = previos.datos.periodo_ciclo || formulario.periodo_ciclo;
                formulario.observaciones = previos.datos.observaciones || '';
                for (const campo of tarjeta.CAMPOS_EDITABLES) {
                    if (previos.datos[campo] !== undefined && previos.datos[campo] !== '') {
                        formulario.automaticos[campo] = previos.datos[campo];
                    }
                }
                if (Array.isArray(previos.datos.expediente)) {
                    for (const k of tarjeta.TODAS_CASILLAS) {
                        formulario.expediente[k] = previos.datos.expediente.includes(k);
                    }
                }
                if (previos.datos.fechas) formulario.fechas = previos.datos.fechas;
            }
        }
    }
    res.json({
        success: true,
        tarjeta: {
            actividad_id: t.actividad_id, titulo: t.titulo, descripcion: t.descripcion, manual: t.manual,
            estatus: t.estatus, entrega_id: t.entrega_id, comentarios: t.comentarios, archivos: t.archivos,
            llenados: t.llenados, fecha_limite: t.fecha_limite, dias_restantes: t.dias_restantes,
            editable: estudiante.estado === 'Activo' && !['aprobado', 'en_revision'].includes(t.estatus)
        },
        formulario
    });
});

router.post('/tarjeta/:id', async (req, res) => {
    const estudiante = await expediente.estudiantePorId(req.usuario.estudiante_id);
    if (estudiante.estado !== 'Activo') {
        return res.status(403).json({ success: false, message: 'Tu servicio social no está activo; no puedes enviar documentos' });
    }
    const t = await tarjetaDe(estudiante, parseInt(req.params.id, 10));
    if (!t) return res.status(404).json({ success: false, message: 'La actividad no existe o no corresponde a tu periodo' });
    if (t.manual) return res.status(400).json({ success: false, message: 'Esta Tarjeta de Control no se llena en línea: sube tu documento en PDF' });
    if (['aprobado', 'en_revision'].includes(t.estatus)) {
        const motivo = t.estatus === 'en_revision' ? 'está en revisión' : 'ya fue aprobada';
        return res.status(409).json({ success: false, message: `No puedes modificar tu Tarjeta de Control porque ${motivo}` });
    }
    const { datos, error } = tarjeta.validar(req.body && req.body.datos);
    if (error) return res.status(400).json({ success: false, message: error });

    const { rows } = await db.query(
        `INSERT INTO entregas (actividad_id, estudiante_id, tipo_documento, datos, extemporanea)
         VALUES ($1, $2, 'TARJETA', $3::jsonb, $4)
         ON CONFLICT (actividad_id, estudiante_id) DO UPDATE SET
            datos = EXCLUDED.datos, extemporanea = EXCLUDED.extemporanea, fecha_entrega = now(),
            estatus = 'entregado', version = entregas.version + 1
         RETURNING id, version`,
        [t.actividad_id, estudiante.id, JSON.stringify(datos), t.dias_restantes < 0]
    );
    await notificarOficina({
        asunto: `Nueva entrega: ${t.titulo}`,
        mensaje: `${estudiante.nombre} (${estudiante.numero_control}) llenó su Tarjeta de Control de Servicio Social y está pendiente de revisión.`,
        tipo: 'entrega',
        referenciaId: rows[0].id
    });
    res.status(201).json({ success: true, message: 'Tu Tarjeta de Control se generó y se envió a revisión', entrega_id: rows[0].id, version: rows[0].version });
});

// Descarga el documento 002-06 generado con los datos del alumno
router.get('/tarjeta/:id/documento', async (req, res) => {
    const estudiante = await expediente.estudiantePorId(req.usuario.estudiante_id);
    const t = await tarjetaDe(estudiante, parseInt(req.params.id, 10));
    if (!t || t.manual) return res.status(404).json({ success: false, message: 'Tarjeta no disponible' });
    const entrega = t.entrega_id ? (await db.query('SELECT datos FROM entregas WHERE id = $1', [t.entrega_id])).rows[0] : null;
    const archivo = documentosOficiales.generarTarjeta(await tarjeta.valoresDocumento(estudiante, entrega && entrega.datos));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`TecNM-VI-PO-002-06 Tarjeta de Control - ${estudiante.numero_control}.docx`)}`);
    res.send(archivo);
});

async function guardarPdfs(archivos) {
    const guardados = [];
    for (const archivo of archivos) {
        const nombre = path.basename(archivo.originalname).slice(0, 255);
        guardados.push({ nombre, ruta: await storage.guardar(archivo.buffer, nombre), tamano: archivo.size });
    }
    return guardados;
}

router.post(rutas('llenados'), recibirArchivos, async (req, res) => {
    const estudiante = await expediente.estudiantePorId(req.usuario.estudiante_id);
    if (estudiante.estado !== 'Activo') {
        return res.status(403).json({ success: false, message: 'Tu servicio social no está activo; no puedes enviar documentos' });
    }
    const solicitud = await entregableDe(estudiante, parseInt(req.params.id, 10));
    if (!solicitud) return res.status(404).json({ success: false, message: 'La actividad no existe o no corresponde a tu periodo' });
    if (!solicitud.manual && !esReporte(solicitud)) return res.status(400).json({ success: false, message: 'Esta solicitud se llena en línea' });
    const horas = esReporte(solicitud) ? parseInt(req.body.horas, 10) : null;
    if (esReporte(solicitud) && (!Number.isInteger(horas) || horas < 1)) {
        return res.status(400).json({ success: false, message: 'Captura las horas que cubre el reporte' });
    }
    if (esReporte(solicitud)) {
        const disponibles = await expediente.horasDisponibles(estudiante, solicitud.actividad_id);
        if (horas > disponibles) {
            return res.status(400).json({ success: false, message: `No puedes registrar ${horas} horas: el máximo es de ${estudiante.horas_requeridas} horas acumuladas. `
                + `Llevas ${estudiante.horas_requeridas - disponibles} hora(s) entre aprobadas y en revisión, así que este reporte puede cubrir máximo ${disponibles} hora(s).` });
        }
    }
    let periodo = { inicio: null, fin: null };
    if (esReporte(solicitud)) {
        const reporte = (await expediente.conPeriodos(estudiante, await expediente.bimestresDe(estudiante)))
            .find((b) => b.actividad_id === solicitud.actividad_id);
        periodo = reporte.periodo;
        if (periodo.captura) {
            return res.status(400).json({
                success: false,
                message: 'Primero ingresa la Fecha de Inicio que pusiste en tu Solicitud de Servicio Social (al inicio de Mis Reportes)'
            });
        }
        if (!periodo.inicio || !periodo.fin) {
            return res.status(400).json({ success: false, message: 'Primero entrega el reporte anterior para calcular el periodo de este reporte' });
        }
    }
    if (solicitud.entrega_id && !['entregado', 'con_observaciones'].includes(solicitud.estatus)) {
        const motivo = solicitud.estatus === 'en_revision' ? 'están en revisión' : 'ya fueron aprobados';
        return res.status(409).json({ success: false, message: `No puedes cambiar tus documentos porque ${motivo}` });
    }

    const config = await configService.obtener();
    const problema = validarPdfs(req.files, parseInt(config.tamano_maximo_mb, 10));
    if (problema) return res.status(400).json({ success: false, message: problema });

    const anterior = await db.query('SELECT llenados, archivo_ruta FROM entregas WHERE actividad_id = $1 AND estudiante_id = $2',
        [solicitud.actividad_id, estudiante.id]);
    const llenados = await guardarPdfs(req.files);
    const { rows } = await db.query(
        `INSERT INTO entregas (actividad_id, estudiante_id, tipo_documento, llenados, extemporanea, horas_reportadas, periodo_inicio, periodo_fin)
         VALUES ($1, $2, 'PDF', $3::jsonb, $4, $5, $6, $7)
         ON CONFLICT (actividad_id, estudiante_id) DO UPDATE SET
            llenados = EXCLUDED.llenados, extemporanea = EXCLUDED.extemporanea, fecha_entrega = now(),
            horas_reportadas = EXCLUDED.horas_reportadas, estatus = 'entregado', version = entregas.version + 1,
            periodo_inicio = EXCLUDED.periodo_inicio, periodo_fin = EXCLUDED.periodo_fin,
            archivo_nombre = NULL, archivo_ruta = NULL
         RETURNING id, version`,
        [solicitud.actividad_id, estudiante.id, JSON.stringify(llenados), solicitud.dias_restantes < 0, horas, periodo.inicio, periodo.fin]
    );
    for (const archivo of (anterior.rows[0] && anterior.rows[0].llenados) || []) await storage.eliminar(archivo.ruta);
    if (anterior.rows[0] && anterior.rows[0].archivo_ruta) await storage.eliminar(anterior.rows[0].archivo_ruta);

    await notificarOficina({
        asunto: `Nueva entrega: ${solicitud.titulo}`,
        mensaje: esReporte(solicitud)
            ? `${estudiante.nombre} (${estudiante.numero_control}) entregó "${solicitud.titulo}" firmado y sellado (${horas} horas, PDF) y está pendiente de revisión.`
            : `${estudiante.nombre} (${estudiante.numero_control}) subió sus documentos llenados (PDF) de "${solicitud.titulo}" y están pendientes de revisión.`,
        tipo: 'entrega',
        referenciaId: rows[0].id
    });
    res.status(201).json({
        success: true,
        message: esReporte(solicitud)
            ? 'Tu reporte se envió a revisión. Te avisaremos cuando la oficina lo revise.'
            : esTarjeta(solicitud)
            ? 'Tu Tarjeta de Control se envió a revisión. Te avisaremos cuando la oficina la revise.'
            : 'Tus documentos se enviaron a revisión. Te avisaremos cuando puedas recolectar firma y sello.',
        entrega_id: rows[0].id,
        version: rows[0].version
    });
});

router.post(rutas('firmados'), recibirArchivos, async (req, res) => {
    const estudiante = await expediente.estudiantePorId(req.usuario.estudiante_id);
    const solicitud = await entregableDe(estudiante, parseInt(req.params.id, 10));
    if (!solicitud || !solicitud.entrega_id) {
        return res.status(404).json({ success: false, message: 'La actividad no existe o no corresponde a tu periodo' });
    }
    if (esReporte(solicitud)) {
        return res.status(409).json({ success: false, message: 'El reporte ya se envía firmado y sellado; no necesitas subirlo de nuevo' });
    }
    if (!['pendiente_firmas', 'firmas_entregadas'].includes(solicitud.estatus)) {
        const motivo = solicitud.estatus === 'aprobado'
            ? `${esReporte(solicitud) ? 'Tu reporte ya fue aprobado' : 'Tu solicitud ya fue aprobada'}`
            : 'Primero la oficina debe aprobar tus documentos';
        return res.status(409).json({ success: false, message: motivo });
    }

    const config = await configService.obtener();
    const problema = validarPdfs(req.files, parseInt(config.tamano_maximo_mb, 10));
    if (problema) return res.status(400).json({ success: false, message: problema });

    const anterior = (await db.query('SELECT archivo_ruta, firmados FROM entregas WHERE id = $1', [solicitud.entrega_id])).rows[0] || {};
    const firmados = await guardarPdfs(req.files);
    const reporte = esReporte(solicitud);
    await db.query(
        `UPDATE entregas SET firmados = $1::jsonb,
                archivo_nombre = CASE WHEN $3 THEN archivo_nombre END, archivo_ruta = CASE WHEN $3 THEN archivo_ruta END,
                estatus = 'firmas_entregadas', fecha_firmados = now()
         WHERE id = $2`,
        [JSON.stringify(firmados), solicitud.entrega_id, reporte]
    );
    const viejas = [...(anterior.firmados || []).map((f) => f.ruta), reporte ? null : anterior.archivo_ruta].filter(Boolean);
    for (const ruta of viejas) await storage.eliminar(ruta);

    await notificarOficina({
        asunto: `Documentos firmados: ${solicitud.titulo}`,
        mensaje: `${estudiante.nombre} (${estudiante.numero_control}) subió sus documentos firmados y sellados (PDF) de "${solicitud.titulo}". Confirma que también los entregó en la oficina para aprobar ${reporte ? 'su reporte' : 'su solicitud'}.`,
        tipo: 'entrega',
        referenciaId: solicitud.entrega_id
    });

    res.json({
        success: true,
        message: `Tus documentos firmados se subieron. Recuerda entregarlos en la Oficina de Servicio Social para que aprueben ${reporte ? 'tu reporte' : 'tu solicitud'}.`
    });
});

router.delete(rutas(':grupo/:indice'), async (req, res) => {
    const grupo = req.params.grupo;
    if (!['llenados', 'firmados'].includes(grupo)) return res.status(404).json({ success: false, message: 'Archivo no encontrado' });
    const estudiante = await expediente.estudiantePorId(req.usuario.estudiante_id);
    const solicitud = await entregableDe(estudiante, parseInt(req.params.id, 10));
    if (!solicitud || !solicitud.entrega_id) return res.status(404).json({ success: false, message: 'Archivo no encontrado' });

    const permitidos = grupo === 'llenados' ? ['entregado', 'con_observaciones'] : ['pendiente_firmas', 'firmas_entregadas'];
    if (!permitidos.includes(solicitud.estatus)) {
        return res.status(409).json({ success: false, message: 'Ya no puedes quitar este archivo porque la oficina lo está revisando o ya lo aprobó' });
    }

    const entrega = (await db.query(`SELECT ${grupo} AS lista FROM entregas WHERE id = $1`, [solicitud.entrega_id])).rows[0];
    const lista = (entrega && entrega.lista) || [];
    const indice = parseInt(req.params.indice, 10);
    const archivo = lista[indice];
    if (!archivo) return res.status(404).json({ success: false, message: 'Archivo no encontrado' });
    const restantes = lista.filter((_, i) => i !== indice);

    if (restantes.length) {
        await db.query(`UPDATE entregas SET ${grupo} = $1::jsonb WHERE id = $2`, [JSON.stringify(restantes), solicitud.entrega_id]);
    } else if (grupo === 'firmados') {
        await db.query(`UPDATE entregas SET firmados = NULL, fecha_firmados = NULL, estatus = 'pendiente_firmas' WHERE id = $1`,
            [solicitud.entrega_id]);
    } else {
        const revisada = (await db.query('SELECT 1 FROM revisiones WHERE entrega_id = $1 LIMIT 1', [solicitud.entrega_id])).rows.length;
        if (revisada) {
            await db.query(`UPDATE entregas SET llenados = NULL, estatus = 'con_observaciones' WHERE id = $1`, [solicitud.entrega_id]);
        } else {
            await db.query('DELETE FROM entregas WHERE id = $1', [solicitud.entrega_id]);
        }
    }
    await storage.eliminar(archivo.ruta);
    res.json({ success: true, message: `Se quitó "${archivo.nombre}"` });
});

module.exports = router;
