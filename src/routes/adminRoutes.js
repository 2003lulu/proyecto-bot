const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const configService = require('../services/configService');
const expediente = require('../services/expedienteService');
const storage = require('../services/storageService');
const formatos = require('../services/formatosService');
const { recibirArchivo, validarApoyo } = require('../middlewares/upload');
const { notificar, notificarAutomatica, nuevoLote, correoConfigurado } = require('../services/emailService');
const { enviarPasswordTemporal, respuestaEnvio, guardarTemporal, descifrar } = require('../services/credencialesService');
const recordatorios = require('../services/recordatorios');
const respaldos = require('../services/respaldos');

const router = express.Router();

const error = (res, codigo, mensaje) => res.status(codigo).json({ success: false, message: mensaje });
const esFecha = (valor) => /^\d{4}-\d{2}-\d{2}$/.test(String(valor || ''));
const texto = (valor, maximo = 200) => String(valor ?? '').trim().slice(0, maximo);

const listaCarreras = async () =>
    (await db.query('SELECT id, nombre FROM carreras ORDER BY nombre')).rows;

const ESTATUS_ETIQUETA = {
    entregado: 'Entregado',
    en_revision: 'En revisión',
    con_observaciones: 'Con observaciones',
    pendiente_firmas: 'Falta subir firmados',
    firmas_entregadas: 'Firmados por revisar',
    aprobado: 'Aprobado'
};

router.get('/indicadores', async (req, res) => {
    const { rows } = await db.query(
        `SELECT
            (SELECT COUNT(*) FROM estudiantes WHERE estado = 'Activo')::int AS estudiantes_activos,
            (SELECT COUNT(*) FROM entregas)::int AS reportes_recibidos,
            (SELECT COUNT(*) FROM entregas WHERE estatus IN ('entregado', 'en_revision', 'firmas_entregadas'))::int AS pendientes_revision,
            (SELECT COUNT(*) FROM entregas WHERE estatus = 'aprobado')::int AS reportes_aprobados,
            (SELECT COUNT(*) FROM estudiantes WHERE estado = 'Liberado'
                AND date_trunc('month', fecha_liberacion) = date_trunc('month', CURRENT_DATE))::int AS liberaciones_mes,
            (SELECT COUNT(*) FROM estudiantes WHERE estado = 'Liberado')::int AS liberados,
            (SELECT COUNT(*) FROM consultas_chatbot WHERE estatus = 'pendiente')::int AS consultas_pendientes`
    );

    const esperadas = await db.query(
        `SELECT COUNT(*)::int AS esperadas, COUNT(en.id)::int AS recibidas
         FROM estudiantes e
         JOIN actividades a ON a.periodo_id = e.periodo_id AND a.tipo = 'reporte_bimestral' AND (a.estudiante_id IS NULL OR a.estudiante_id = e.id) AND a.fecha_limite < CURRENT_DATE
         LEFT JOIN entregas en ON en.actividad_id = a.id AND en.estudiante_id = e.id AND en.estatus <> 'con_observaciones'
         WHERE e.estado <> 'Inactivo'`
    );
    const { esperadas: total, recibidas } = esperadas.rows[0];

    res.json({
        success: true,
        indicadores: { ...rows[0], cumplimiento: total ? Math.round((recibidas / total) * 100) : null },
        rezago: await expediente.estudiantesConRezago(),
        periodo: await expediente.periodoActivo()
    });
});

router.get('/estudiantes', async (req, res) => {
    const condiciones = [];
    const params = [];
    if (req.query.busqueda) {
        params.push(`%${texto(req.query.busqueda, 100).toLowerCase()}%`);
        condiciones.push(`(lower(e.nombre) LIKE $${params.length} OR e.numero_control LIKE $${params.length})`);
    }
    if (req.query.carrera) {
        params.push(texto(req.query.carrera));
        condiciones.push(`e.carrera = $${params.length}`);
    }
    if (req.query.estado) {
        params.push(texto(req.query.estado, 10));
        condiciones.push(`e.estado = $${params.length}`);
    }

    const { rows } = await db.query(
        `SELECT e.id, e.numero_control, e.nombre, e.carrera, e.semestre, e.horas_acumuladas, e.horas_requeridas,
                e.estado, u.correo, p.nombre AS periodo,
                (SELECT COUNT(*) FROM entregas en WHERE en.estudiante_id = e.id AND en.estatus = 'aprobado')::int AS reportes_aprobados
         FROM estudiantes e
         JOIN usuarios u ON u.id = e.usuario_id
         LEFT JOIN periodos p ON p.id = e.periodo_id
         ${condiciones.length ? 'WHERE ' + condiciones.join(' AND ') : ''}
         ORDER BY e.creado_en DESC, e.id DESC`,
        params
    );
    res.json({ success: true, estudiantes: rows, carreras: (await listaCarreras()).map((c) => c.nombre) });
});

const SEXOS = ['Femenino', 'Masculino'];

async function leerEstudiante(cuerpo, carreraActual = null) {
    const numeroControl = texto(cuerpo.numero_control, 20);
    const nombre = texto(cuerpo.nombre, 150);
    const correo = texto(cuerpo.correo, 150).toLowerCase();
    const claveCarrera = texto(cuerpo.carrera, 120);
    const carreraEncontrada = claveCarrera && (await db.query(
        'SELECT nombre FROM carreras WHERE clave = $1 OR lower(nombre) = lower($1)', [claveCarrera])).rows[0];
    const carrera = carreraEncontrada ? carreraEncontrada.nombre : (claveCarrera === carreraActual ? carreraActual : '');

    if (!numeroControl || !nombre || !claveCarrera || !correo || !esFecha(cuerpo.fecha_inicio)) {
        return { error: 'Completa todos los campos obligatorios' };
    }
    if (!carrera) return { error: 'Selecciona una carrera del catálogo' };
    if (!/^[A-Za-z0-9]{6,20}$/.test(numeroControl)) return { error: 'El número de control no es válido' };
    const semestreNumero = parseInt(cuerpo.semestre, 10);
    if (cuerpo.semestre && !(semestreNumero >= 1 && semestreNumero <= 18)) return { error: 'El semestre debe estar entre 1 y 18' };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return { error: 'El correo electrónico no es válido' };
    const telefono = texto(cuerpo.telefono, 20);
    if (!telefono) return { error: 'Captura el teléfono del estudiante' };
    if (!/^\+?[\d\s()-]{10,20}$/.test(telefono) || telefono.replace(/\D/g, '').length < 10) {
        return { error: 'El teléfono debe tener 10 dígitos, por ejemplo 9531234567' };
    }
    const sexo = texto(cuerpo.sexo, 10);
    if (!SEXOS.includes(sexo)) return { error: 'Selecciona el sexo: Femenino o Masculino' };

    return {
        datos: {
            numeroControl, nombre, carrera, correo, sexo,
            semestre: parseInt(cuerpo.semestre, 10) || null,
            telefono: texto(cuerpo.telefono, 20) || null,
            fecha_inicio: cuerpo.fecha_inicio,
            estado: cuerpo.estado === 'Inactivo' ? 'Inactivo' : 'Activo'
        }
    };
}

async function estudianteDuplicado(numeroControl, correo, usuarioId = 0) {
    const { rows } = await db.query(
        `SELECT 1 FROM estudiantes WHERE numero_control = $1 AND usuario_id <> $3
         UNION ALL SELECT 1 FROM usuarios WHERE lower(correo) = $2 AND id <> $3`,
        [numeroControl, correo, usuarioId]
    );
    return rows.length > 0;
}

router.post('/estudiantes', async (req, res) => {
    const leido = await leerEstudiante(req.body || {});
    if (leido.error) return error(res, 400, leido.error);
    const { numeroControl, nombre, carrera, correo, semestre, estado } = leido.datos;
    const datos = leido.datos;

    if (await estudianteDuplicado(numeroControl, correo)) {
        return error(res, 409, 'Ya existe un estudiante con ese número de control o correo');
    }

    const periodo = await expediente.periodoActivo();
    if (!periodo) return error(res, 409, 'No hay un periodo activo. Configúralo antes de registrar estudiantes');

    const passwordTemporal = crypto.randomBytes(6).toString('base64url');
    const hash = await bcrypt.hash(passwordTemporal, 10);
    const horasRequeridas = parseInt((await configService.obtener()).horas_requeridas, 10) || 500;

    const estudianteId = await db.transaccion(async (tx) => {
        const usuario = await tx.query(
            `INSERT INTO usuarios (correo, password_hash, rol, estatus) VALUES ($1, $2, 'estudiante', $3) RETURNING id`,
            [correo, hash, estado === 'Activo' ? 'activo' : 'inactivo']
        );
        const estudiante = await tx.query(
            `INSERT INTO estudiantes (usuario_id, numero_control, nombre, carrera, semestre, telefono, periodo_id, fecha_inicio, estado, sexo, horas_requeridas)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
            [usuario.rows[0].id, numeroControl, nombre, carrera, semestre, datos.telefono,
                periodo.id, datos.fecha_inicio, estado, datos.sexo, horasRequeridas]
        );
        await guardarTemporal(tx, usuario.rows[0].id, passwordTemporal);
        return estudiante.rows[0].id;
    });

    const envio = await enviarPasswordTemporal({
        nombre, correo, telefono: datos.telefono, usuario: numeroControl, password: passwordTemporal, motivo: 'registro'
    });

    res.status(201).json({
        success: true,
        message: `Estudiante "${nombre}" registrado con No. Control ${numeroControl}`,
        estudiante_id: estudianteId,
        ...respuestaEnvio(envio, passwordTemporal)
    });
});

router.get('/estudiantes/:id', async (req, res) => {
    const estudiante = await expediente.estudiantePorId(parseInt(req.params.id, 10));
    if (!estudiante) return error(res, 404, 'Estudiante no encontrado');

    const bimestres = await expediente.bimestresDe(estudiante);
    const revisiones = await db.query(
        `SELECT r.id, r.entrega_id, r.fecha, r.resultado, r.comentarios,
                a.titulo AS actividad, ad.nombre AS revisor
         FROM revisiones r
         JOIN entregas en ON en.id = r.entrega_id
         JOIN actividades a ON a.id = en.actividad_id
         JOIN administradores ad ON ad.id = r.administrador_id
         WHERE en.estudiante_id = $1 ORDER BY r.fecha DESC, r.id DESC`,
        [estudiante.id]
    );
    const temporal = await db.query(
        'SELECT password_temporal, password_temporal_en, password_tipo FROM usuarios WHERE id = $1', [estudiante.usuario_id]);
    res.json({
        success: true,
        estudiante,
        password_temporal: {
            valor: descifrar(temporal.rows[0].password_temporal),
            asignada_en: temporal.rows[0].password_temporal_en,
            tipo: temporal.rows[0].password_tipo || 'temporal'
        },
        bimestres,
        solicitudes: await expediente.solicitudesDe(estudiante),
        revisiones: revisiones.rows,
        liberacion: expediente.estadoLiberacion(estudiante, bimestres)
    });
});

router.post('/estudiantes/:id/password', async (req, res) => {
    const estudiante = await expediente.estudiantePorId(parseInt(req.params.id, 10));
    if (!estudiante) return error(res, 404, 'Estudiante no encontrado');

    const passwordTemporal = crypto.randomBytes(6).toString('base64url');
    await db.query('UPDATE usuarios SET password_hash = $1 WHERE id = $2',
        [await bcrypt.hash(passwordTemporal, 10), estudiante.usuario_id]);
    await guardarTemporal(db, estudiante.usuario_id, passwordTemporal);
    const envio = await enviarPasswordTemporal({
        nombre: estudiante.nombre, correo: estudiante.correo, telefono: estudiante.telefono,
        usuario: estudiante.numero_control, password: passwordTemporal
    });
    res.json({ success: true, message: `Contraseña restablecida para ${estudiante.nombre}`, ...respuestaEnvio(envio, passwordTemporal) });
});

router.put('/estudiantes/:id/datos', async (req, res) => {
    const estudiante = await expediente.estudiantePorId(parseInt(req.params.id, 10));
    if (!estudiante) return error(res, 404, 'Estudiante no encontrado');

    const leido = await leerEstudiante(req.body || {}, estudiante.carrera);
    if (leido.error) return error(res, 400, leido.error);
    const d = leido.datos;
    if (await estudianteDuplicado(d.numeroControl, d.correo, estudiante.usuario_id)) {
        return error(res, 409, 'Ya existe otro estudiante con ese número de control o correo');
    }

    const estado = estudiante.estado === 'Liberado' ? 'Liberado' : d.estado;
    await db.transaccion(async (tx) => {
        await tx.query(
            `UPDATE estudiantes SET numero_control = $1, nombre = $2, carrera = $3, semestre = $4, telefono = $5, sexo = $9,
                    fecha_inicio = $6, estado = $7 WHERE id = $8`,
            [d.numeroControl, d.nombre, d.carrera, d.semestre, d.telefono, d.fecha_inicio, estado, estudiante.id, d.sexo]
        );
        await tx.query('UPDATE usuarios SET correo = $1, estatus = $2 WHERE id = $3',
            [d.correo, estado === 'Inactivo' ? 'inactivo' : 'activo', estudiante.usuario_id]);
    });
    res.json({ success: true, message: `Datos de ${d.nombre} actualizados` });
});

router.delete('/estudiantes/:id', async (req, res) => {
    const estudiante = await expediente.estudiantePorId(parseInt(req.params.id, 10));
    if (!estudiante) return error(res, 404, 'Estudiante no encontrado');
    const entregas = (await db.query(
        'SELECT archivo_ruta, llenados, firmados FROM entregas WHERE estudiante_id = $1', [estudiante.id])).rows;
    const deActividades = (await db.query(
        `SELECT aa.ruta FROM actividad_archivos aa JOIN actividades a ON a.id = aa.actividad_id WHERE a.estudiante_id = $1`,
        [estudiante.id])).rows.map((r) => r.ruta);
    const constancia = (await db.query(
        'SELECT archivo_ruta FROM constancias_terminacion WHERE estudiante_id = $1', [estudiante.id])).rows[0];
    const foto = (await db.query('SELECT foto_ruta FROM estudiantes WHERE id = $1', [estudiante.id])).rows[0].foto_ruta;
    const rutas = entregas.flatMap((e) => [
        e.archivo_ruta,
        ...((e.llenados || []).map((f) => f.ruta)),
        ...((e.firmados || []).map((f) => f.ruta))
    ]).concat(deActividades, constancia && constancia.archivo_ruta, foto).filter(Boolean);

    await db.query('DELETE FROM usuarios WHERE id = $1', [estudiante.usuario_id]);
    await Promise.all(rutas.map((ruta) => storage.eliminar(ruta).catch(() => {})));

    res.json({ success: true, message: `Se eliminó a ${estudiante.nombre} (${estudiante.numero_control})` });
});

router.put('/estudiantes/:id', async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const estado = req.body && req.body.estado;
    if (!['Activo', 'Inactivo'].includes(estado)) return error(res, 400, 'Estado no válido');

    const estudiante = await expediente.estudiantePorId(id);
    if (!estudiante) return error(res, 404, 'Estudiante no encontrado');
    if (estudiante.estado === 'Liberado') return error(res, 409, 'Un estudiante liberado no puede cambiar de estado');

    await db.transaccion(async (tx) => {
        await tx.query('UPDATE estudiantes SET estado = $1 WHERE id = $2', [estado, id]);
        await tx.query('UPDATE usuarios SET estatus = $1 WHERE id = $2',
            [estado === 'Activo' ? 'activo' : 'inactivo', estudiante.usuario_id]);
    });
    res.json({ success: true, message: `Estudiante marcado como ${estado}` });
});

const FILTRO_ESTATUS = {
    pendiente: 'entregado',
    revision: 'en_revision',
    observaciones: 'con_observaciones',
    pendiente_firmas: 'pendiente_firmas',
    firmados: 'firmas_entregadas',
    aprobado: 'aprobado'
};

router.get('/entregas', async (req, res) => {
    const condiciones = [];
    const params = [];
    if (req.query.bimestre === 'solicitud') {
        condiciones.push("a.tipo = 'solicitud'");
    } else if (req.query.bimestre === 'tarjeta') {
        condiciones.push("a.tipo = 'tarjeta_control'");
    } else if (req.query.bimestre === 'adicional') {
        condiciones.push('a.estudiante_id IS NOT NULL');
    } else if (req.query.bimestre) {
        params.push(parseInt(req.query.bimestre, 10) || 0);
        condiciones.push(`a.bimestre = $${params.length}`);
    }
    if (FILTRO_ESTATUS[req.query.estatus]) {
        params.push(FILTRO_ESTATUS[req.query.estatus]);
        condiciones.push(`en.estatus = $${params.length}`);
    }
    if (req.query.busqueda) {
        params.push(`%${texto(req.query.busqueda, 100).toLowerCase()}%`);
        condiciones.push(`(lower(e.nombre) LIKE $${params.length} OR e.numero_control LIKE $${params.length})`);
    }

    const { rows } = await db.query(
        `SELECT en.id, en.estatus, en.horas_reportadas, en.archivo_nombre, en.fecha_entrega,
                en.version, en.extemporanea, en.fecha_firmados,
                (SELECT json_agg(f->>'nombre') FROM jsonb_array_elements(COALESCE(en.firmados, '[]'::jsonb)) f) AS firmados,
                (SELECT json_agg(f->>'nombre') FROM jsonb_array_elements(COALESCE(en.llenados, '[]'::jsonb)) f) AS llenados, en.entrega_fisica, a.manual,
                e.id AS estudiante_id, e.numero_control, e.nombre,
                a.titulo AS actividad, a.bimestre, a.tipo
         FROM entregas en
         JOIN estudiantes e ON e.id = en.estudiante_id
         JOIN actividades a ON a.id = en.actividad_id
         ${condiciones.length ? 'WHERE ' + condiciones.join(' AND ') : ''}
         ORDER BY (en.estatus IN ('entregado', 'en_revision', 'firmas_entregadas')) DESC, en.fecha_entrega DESC`,
        params
    );
    const totales = await db.query(
        `SELECT COUNT(*) FILTER (WHERE estatus = 'entregado')::int AS pendientes,
                COUNT(*) FILTER (WHERE estatus = 'en_revision')::int AS en_revision,
                COUNT(*) FILTER (WHERE estatus = 'con_observaciones')::int AS con_observaciones,
                COUNT(*) FILTER (WHERE estatus = 'firmas_entregadas')::int AS firmados,
                COUNT(*) FILTER (WHERE estatus = 'aprobado')::int AS aprobados
         FROM entregas`
    );
    res.json({ success: true, entregas: rows, totales: totales.rows[0] });
});

router.post('/entregas/:id/revision', async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const { resultado } = req.body || {};
    const comentarios = texto(req.body && req.body.comentarios, 1000);

    if (!['aprobado', 'con_observaciones'].includes(resultado)) return error(res, 400, 'Resultado de revisión no válido');
    if (resultado === 'con_observaciones' && !comentarios) {
        return error(res, 400, 'Escribe las observaciones para el estudiante');
    }

    const entrega = await db.query(
        `SELECT en.id, en.estatus, en.estudiante_id, a.titulo, a.tipo, a.manual, e.nombre, u.correo
         FROM entregas en
         JOIN actividades a ON a.id = en.actividad_id
         JOIN estudiantes e ON e.id = en.estudiante_id
         JOIN usuarios u ON u.id = e.usuario_id
         WHERE en.id = $1`,
        [id]
    );
    const datos = entrega.rows[0];
    if (!datos) return error(res, 404, 'Entrega no encontrada');
    const esReporte = datos.tipo === 'reporte_bimestral';
    const reportePendiente = esReporte && ['entregado', 'en_revision', 'pendiente_firmas', 'firmas_entregadas'].includes(datos.estatus);
    const firmados = datos.estatus === 'firmas_entregadas' && !esReporte;
    if (!['entregado', 'en_revision'].includes(datos.estatus) && !firmados && !reportePendiente) {
        const motivo = datos.estatus === 'pendiente_firmas'
            ? 'El estudiante aún no sube sus documentos firmados y sellados'
            : 'Esta entrega ya fue revisada';
        return error(res, 409, motivo);
    }

    const esSolicitud = datos.tipo === 'solicitud';
    const esTarjeta = datos.tipo === 'tarjeta_control';
    const aprobado = resultado === 'aprobado';
    const confirmaFisica = aprobado && firmados;
    if (confirmaFisica && req.body.entrega_fisica !== true) {
        return error(res, 400, 'Confirma que el estudiante entregó su documentación en la oficina');
    }
    let nuevo = resultado;
    if (esSolicitud && aprobado && !firmados) nuevo = 'pendiente_firmas';
    if (firmados && !aprobado) nuevo = 'pendiente_firmas';

    await db.transaccion(async (tx) => {
        await tx.query(
            `UPDATE entregas SET estatus = $1, entrega_fisica = CASE WHEN $3 THEN now() ELSE entrega_fisica END WHERE id = $2`,
            [nuevo, id, confirmaFisica]
        );
        await tx.query(
            `INSERT INTO revisiones (entrega_id, administrador_id, resultado, comentarios)
             VALUES ($1, $2, $3, $4)`,
            [id, req.usuario.administrador_id, resultado, comentarios || null]
        );
        await expediente.recalcularHoras(tx, datos.estudiante_id);
    });

    const nombreEntrega = esReporte ? 'Reporte' : esTarjeta ? 'Tarjeta de Control' : 'Documentos';
    const extra = comentarios ? `\n\nComentarios: ${comentarios}` : '';
    let asunto = `${nombreEntrega} ${aprobado ? (esReporte ? 'aprobado' : esTarjeta ? 'aprobada' : 'aprobados') : 'con observaciones'}: ${datos.titulo}`;
    let mensajeAlumno = aprobado
        ? `Hola, ${datos.nombre}.\n\nTu entrega "${datos.titulo}" fue aprobada.${extra}`
        : `Hola, ${datos.nombre}.\n\nTu entrega "${datos.titulo}" requiere correcciones.\n\nObservaciones: ${comentarios}\n\nCorrígela y envíala de nuevo en el sistema.`;
    if (esTarjeta && aprobado) {
        asunto = `Tarjeta de Control aprobada: ${datos.titulo}`;
        mensajeAlumno = `Hola, ${datos.nombre}.\n\nLa oficina revisó y aprobó tu Tarjeta de Control de Servicio Social.${extra}\n\n`
            + 'Mantente pendiente: tu Constancia de Terminación está en proceso. Te avisaremos cuándo puedes pasar por ella.';
    } else if (esTarjeta) {
        asunto = `Tarjeta de Control con observaciones: ${datos.titulo}`;
        mensajeAlumno = `Hola, ${datos.nombre}.\n\nTu Tarjeta de Control de Servicio Social requiere correcciones.\n\nObservaciones: ${comentarios}\n\nCorrígela y envíala de nuevo en el sistema.`;
    } else if (nuevo === 'pendiente_firmas' && aprobado && (datos.manual || esReporte)) {
        asunto = `Ya puedes recolectar firma y sello: ${datos.titulo}`;
        mensajeAlumno = `Hola, ${datos.nombre}.\n\nLa oficina revisó y aprobó ${esReporte ? 'tu reporte' : 'tus documentos de'} "${datos.titulo}". Ya puedes ir a recolectar firma y sello.${extra}\n\n`
            + 'Después debes:\n1. Subir tus documentos firmados y sellados en el sistema en formato PDF (solo se acepta PDF).\n'
            + '2. Entregar tus documentos físicamente en la Oficina de Servicio Social.\n\n'
            + `La oficina aprobará ${esReporte ? 'tu reporte' : 'tu solicitud'} cuando haya recibido tus documentos en PDF y en físico.`;
    } else if (nuevo === 'pendiente_firmas' && aprobado) {
        asunto = `Sube tus documentos firmados y sellados: ${datos.titulo}`;
        mensajeAlumno = `Hola, ${datos.nombre}.\n\nTus documentos de "${datos.titulo}" fueron aprobados.${extra}\n\n`
            + 'Ahora debes:\n1. Descargarlos, imprimirlos y recabar las firmas y sellos.\n'
            + '2. Subirlos escaneados en el sistema en formato PDF (solo se acepta PDF).\n'
            + '3. Pasar a dejar tu documentación a la Oficina de Servicio Social.\n\n'
            + 'La oficina aprobará tu solicitud cuando haya recibido tus documentos en PDF y en físico.';
    } else if (nuevo === 'pendiente_firmas') {
        asunto = `Vuelve a subir tus documentos firmados: ${datos.titulo}`;
        mensajeAlumno = `Hola, ${datos.nombre}.\n\nLos documentos firmados que subiste de "${datos.titulo}" requieren correcciones.\n\n`
            + `Observaciones: ${comentarios}\n\nCorrígelos y vuelve a subirlos en PDF.`;
    } else if (esReporte && aprobado) {
        asunto = `Reporte aprobado: ${datos.titulo}`;
        mensajeAlumno = `Hola, ${datos.nombre}.\n\nLa oficina revisó tu reporte firmado y sellado. Tu reporte "${datos.titulo}" quedó aprobado.${extra}`;
    } else if (firmados && aprobado) {
        asunto = `${esReporte ? 'Reporte aprobado' : 'Solicitud aprobada'}: ${datos.titulo}`;
        mensajeAlumno = `Hola, ${datos.nombre}.\n\nLa oficina recibió tus documentos firmados y sellados (en PDF y en físico). ${esReporte ? 'Tu reporte' : 'Tu solicitud'} "${datos.titulo}" quedó aprobad${esReporte ? 'o' : 'a'}.${extra}`;
    }
    await notificarAutomatica({
        estudianteId: datos.estudiante_id,
        destinatario: datos.correo,
        asunto,
        mensaje: mensajeAlumno,
        tipo: 'revision',
        referenciaId: id
    });

    let adicional = null;
    if (nuevo === 'aprobado' && esReporte) {
        const config = await configService.obtener();
        adicional = await expediente.asignarReporteAdicional(datos.estudiante_id, parseInt(config.dias_reporte_adicional, 10) || 60,
            parseInt(config.max_reportes_bimestrales, 10) || 0);
    }
    if (adicional) {
        const fechaTexto = adicional.fecha_limite.split('-').reverse().join('/');
        await notificarAutomatica({
            estudianteId: datos.estudiante_id,
            destinatario: datos.correo,
            asunto: `Nueva actividad asignada: ${adicional.titulo}`,
            mensaje: `Hola, ${datos.nombre}.\n\nTodos tus reportes están aprobados, pero aún te faltan ${adicional.horas_faltantes} horas para completar tu Servicio Social. Se te asignó el "${adicional.titulo}" con fecha límite ${fechaTexto}.`,
            tipo: 'actividad',
            referenciaId: adicional.id
        });
    }

    let mensaje = aprobado
        ? (esTarjeta ? 'Tarjeta de Control aprobada; se avisó al estudiante que su Constancia de Terminación está en proceso'
            : esReporte ? (nuevo === 'pendiente_firmas' ? 'Reporte aprobado; se avisó al estudiante que puede recolectar firma y sello' : 'Reporte aprobado')
            : nuevo === 'pendiente_firmas' && datos.manual ? 'Documentos aprobados; se avisó al estudiante que puede recolectar firma y sello'
            : nuevo === 'pendiente_firmas' ? 'Documentos aprobados; se pidió al estudiante subirlos firmados y sellados en PDF y entregarlos en la oficina'
            : esSolicitud ? 'Solicitud aprobada' : 'Documentos aprobados')
        : esTarjeta ? 'Tarjeta de Control devuelta con observaciones'
        : `${nombreEntrega} ${esReporte ? 'devuelto' : 'devueltos'} con observaciones`;
    if (adicional) mensaje += `. Faltan ${adicional.horas_faltantes} horas: se asignó el "${adicional.titulo}"`;
    res.json({ success: true, message: mensaje, reporte_adicional: adicional });
});

router.get('/configuracion', async (req, res) => {
    const periodo = await expediente.periodoActivo();
    const programas = await db.query(
        `SELECT p.id, p.nombre, p.modalidad, p.cupo, d.nombre AS dependencia
         FROM programas p JOIN dependencias d ON d.id = p.dependencia_id ORDER BY d.nombre, p.nombre`
    );
    const dependencias = await db.query('SELECT id, nombre FROM dependencias ORDER BY nombre');

    res.json({
        success: true,
        configuracion: await configService.obtener(),
        periodo,
        programas: programas.rows,
        dependencias: dependencias.rows,
        servicios: { correo: correoConfigurado(), cloudinary: storage.usaCloudinary() },
        respaldo: { dia_maximo: respaldos.DIA_MAXIMO }
    });
});

router.put('/configuracion', async (req, res) => {
    const cambios = req.body || {};
    if (cambios.firmante_puesto !== undefined && !configService.PUESTOS_FIRMANTE.includes(cambios.firmante_puesto)) {
        return error(res, 400, 'El puesto de quien firma debe ser Jefe o Jefa del Departamento de Gestión Tecnológica y Vinculación');
    }
    if (cambios.dias_anticipacion !== undefined && !(parseInt(cambios.dias_anticipacion, 10) >= 1)) {
        return error(res, 400, 'Los días de anticipación deben ser al menos 1');
    }
    if (cambios.tamano_maximo_mb !== undefined) {
        const mb = parseInt(cambios.tamano_maximo_mb, 10);
        if (!(mb >= 1 && mb <= 50)) return error(res, 400, 'El tamaño máximo debe estar entre 1 y 50 MB');
    }
    if (cambios.max_reportes_bimestrales !== undefined) {
        const maximo = parseInt(cambios.max_reportes_bimestrales, 10);
        if (!(maximo >= 1 && maximo <= 12)) return error(res, 400, 'El máximo de reportes bimestrales debe estar entre 1 y 12');
        cambios.max_reportes_bimestrales = String(maximo);
    }
    if (cambios.dias_reporte_adicional !== undefined) {
        const dias = parseInt(cambios.dias_reporte_adicional, 10);
        if (!(dias >= 1 && dias <= 180)) return error(res, 400, 'El plazo del reporte adicional debe estar entre 1 y 180 días');
    }
    if (cambios.notificaciones_automaticas !== undefined) {
        cambios.notificaciones_automaticas = cambios.notificaciones_automaticas ? 'true' : 'false';
    }
    if (cambios.respaldo_automatico !== undefined) {
        cambios.respaldo_automatico = cambios.respaldo_automatico ? 'true' : 'false';
    }
    if (cambios.respaldo_dia !== undefined) {
        const dia = parseInt(cambios.respaldo_dia, 10);
        if (!(dia >= 1 && dia <= respaldos.DIA_MAXIMO)) {
            return error(res, 400, `El día de la copia de seguridad debe estar entre 1 y ${respaldos.DIA_MAXIMO}`);
        }
        cambios.respaldo_dia = String(dia);
    }
    delete cambios.respaldo_ultimo;
    let horasNuevas = null;
    if (cambios.horas_requeridas !== undefined) {
        horasNuevas = parseInt(cambios.horas_requeridas, 10);
        if (!(horasNuevas >= 1 && horasNuevas <= 2000)) return error(res, 400, 'Las horas que deben acumular los estudiantes deben estar entre 1 y 2000');
        cambios.horas_requeridas = String(horasNuevas);
    }
    const anteriores = parseInt((await configService.obtener()).horas_requeridas, 10);
    await configService.guardar(cambios);

    let mensaje = 'Configuración guardada';
    if (horasNuevas !== null && horasNuevas !== anteriores) {
        const { rowCount } = await db.query(
            `UPDATE estudiantes SET horas_requeridas = $1 WHERE estado <> 'Liberado' AND horas_requeridas <> $1`, [horasNuevas]);
        mensaje += `. Ahora los estudiantes deben acumular ${horasNuevas} horas (se actualizaron ${rowCount} estudiante(s))`;
    }
    res.json({ success: true, message: mensaje });
});

// Crea una copia de seguridad en el servidor (base de datos + documentos)
router.post('/respaldo', async (req, res) => {
    try {
        const resultado = await respaldos.crearRespaldo({ motivo: 'manual' });
        res.json({
            success: true,
            message: `Copia de seguridad creada: ${resultado.registros} registro(s) y ${resultado.archivos} archivo(s)`,
            carpeta: resultado.carpeta
        });
    } catch (err) {
        error(res, 500, 'No se pudo crear la copia de seguridad: ' + err.message);
    }
});

// Descarga la copia de seguridad de la base de datos como un archivo JSON
router.get('/respaldo/descargar', async (req, res) => {
    try {
        const { nombre, contenido } = await respaldos.respaldoDescargable();
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
        res.send(contenido);
    } catch (err) {
        error(res, 500, 'No se pudo generar la copia de seguridad: ' + err.message);
    }
});

router.put('/periodo', async (req, res) => {
    const { nombre, fecha_inicio: inicio, fecha_termino: termino } = req.body || {};
    if (!esFecha(inicio) || !esFecha(termino) || termino <= inicio) {
        return error(res, 400, 'Las fechas del periodo no son válidas');
    }
    const periodo = await expediente.periodoActivo();
    if (periodo) {
        await db.query('UPDATE periodos SET nombre = $1, fecha_inicio = $2, fecha_termino = $3 WHERE id = $4',
            [texto(nombre, 100) || periodo.nombre, inicio, termino, periodo.id]);
        if (inicio > periodo.fecha_inicio) {
            const { rowCount } = await db.query(
                'UPDATE actividades SET oculta = true WHERE periodo_id = $1 AND fecha_limite < $2 AND NOT oculta',
                [periodo.id, inicio]);
            if (rowCount) {
                return res.json({ success: true, message: `Periodo guardado. Se ocultaron ${rowCount} actividad(es) del periodo anterior` });
            }
        }
    } else {
        await db.query('INSERT INTO periodos (nombre, fecha_inicio, fecha_termino, activo) VALUES ($1, $2, $3, true)',
            [texto(nombre, 100) || `Periodo ${inicio.slice(0, 4)}`, inicio, termino]);
    }
    res.json({ success: true, message: 'Periodo guardado' });
});

const TIPOS_ACTIVIDAD = ['solicitud', 'reporte_bimestral', 'evento', 'tarjeta_control'];

// Un estudiante puede recibir su Tarjeta de Control cuando ya completó sus horas y su último reporte está aprobado
async function elegibleParaTarjeta(estudiante) {
    if (!estudiante || estudiante.estado !== 'Activo') return false;
    const liberacion = expediente.estadoLiberacion(estudiante, await expediente.bimestresDe(estudiante));
    return liberacion.horas_completas && liberacion.reportes_completos;
}

function leerEnlace(valor) {
    const enlace = texto(valor, 500);
    if (!enlace) return { enlace: null };
    try {
        const url = new URL(enlace);
        if (url.protocol === 'http:' || url.protocol === 'https:') return { enlace: url.href };
    } catch {
    }
    return { error: 'El enlace debe ser una dirección completa, por ejemplo https://forms.gle/…' };
}

router.get('/actividades', async (req, res) => {
    const periodo = await expediente.periodoActivo();
    const actividades = periodo
        ? (await db.query(
            `SELECT a.id, a.titulo, a.descripcion, a.tipo, a.bimestre, a.documentos, a.oculta, a.enlace, a.manual,
                    a.estudiante_id, (SELECT es.nombre FROM estudiantes es WHERE es.id = a.estudiante_id) AS para_estudiante,
                    COALESCE((SELECT json_agg(json_build_object('id', x.id, 'nombre', x.nombre) ORDER BY x.id)
                          FROM actividad_archivos x WHERE x.actividad_id = a.id), '[]') AS archivos,
                    to_char(a.fecha_limite, 'YYYY-MM-DD') AS fecha_limite,
                    COUNT(en.id)::int AS entregas,
                    COUNT(en.id) FILTER (WHERE en.estatus IN ('entregado', 'en_revision', 'firmas_entregadas'))::int AS pendientes,
                    COUNT(en.id) FILTER (WHERE en.estatus = 'aprobado')::int AS aprobadas
             FROM actividades a
             LEFT JOIN entregas en ON en.actividad_id = a.id
             WHERE a.periodo_id = $1
             GROUP BY a.id ORDER BY a.fecha_limite, a.id`,
            [periodo.id]
        )).rows
        : [];

    res.json({
        success: true,
        periodo,
        actividades: actividades.map((a) => ({ ...a, documentos: formatos.leerDocumentos(a.documentos) })),
        documentos: formatos.catalogo(),
        bimestrales: {
            creados: actividades.filter((a) => a.bimestre !== null && !a.oculta && a.estudiante_id === null).length,
            usados: actividades.filter((a) => a.bimestre !== null && !a.oculta && a.estudiante_id === null).map((a) => a.bimestre),
            por_estudiante: actividades.filter((a) => a.bimestre !== null && !a.oculta && a.estudiante_id !== null)
                .reduce((mapa, a) => ({ ...mapa, [a.estudiante_id]: [...(mapa[a.estudiante_id] || []), a.bimestre] }), {}),
            maximo: parseInt((await configService.obtener()).max_reportes_bimestrales, 10) || 4
        }
    });
});

router.post('/actividades', async (req, res) => {
    const { tipo, fecha_limite: fecha } = req.body || {};
    const titulo = texto(req.body && req.body.titulo, 150);
    const descripcion = texto(req.body && req.body.descripcion, 500);
    if (!TIPOS_ACTIVIDAD.includes(tipo)) return error(res, 400, 'Selecciona el tipo de actividad');
    if (!titulo || !esFecha(fecha)) return error(res, 400, 'Captura el título y la fecha de la actividad');

    const conFormatos = tipo === 'solicitud';
    const manual = (conFormatos || tipo === 'tarjeta_control') && req.body.manual === true;
    const documentos = conFormatos && !manual ? formatos.leerDocumentos(req.body.documentos) : [];
    if (conFormatos && !manual && !documentos.length) {
        return error(res, 400, 'Selecciona al menos un documento para que lo llenen los estudiantes');
    }

    const { enlace, error: enlaceInvalido } = tipo === 'solicitud' && !manual ? leerEnlace(req.body.enlace) : { enlace: null };
    if (enlaceInvalido) return error(res, 400, enlaceInvalido);

    const periodo = await expediente.periodoActivo();
    if (!periodo) return error(res, 409, 'No hay un periodo activo');

    let paraEstudiante = null;
    if (req.body.destinatarios === 'especifico') {
        const elegidoId = parseInt(req.body.estudiante_id, 10);
        const elegido = elegidoId ? await expediente.estudiantePorId(elegidoId) : null;
        if (!elegido || elegido.estado !== 'Activo' || elegido.periodo_id !== periodo.id) {
            return error(res, 400, 'Selecciona un estudiante activo del periodo');
        }
        paraEstudiante = elegido;
    }

    // La Tarjeta de Control se asigna a un estudiante que ya completó horas y tiene su último reporte aprobado
    if (tipo === 'tarjeta_control') {
        if (!paraEstudiante) return error(res, 400, 'La Tarjeta de Control se asigna a un estudiante en específico');
        if (!(await elegibleParaTarjeta(paraEstudiante))) {
            return error(res, 409, `${paraEstudiante.nombre} aún no completa sus horas o tiene reportes pendientes de aprobar`);
        }
        const ya = await db.query(
            `SELECT 1 FROM actividades WHERE tipo = 'tarjeta_control' AND periodo_id = $1 AND estudiante_id = $2 AND NOT oculta`,
            [periodo.id, paraEstudiante.id]);
        if (ya.rowCount) return error(res, 409, `${paraEstudiante.nombre} ya tiene asignada una Tarjeta de Control`);
    }

    let bimestre = null;
    if (tipo === 'reporte_bimestral' && (!paraEstudiante || req.body.bimestre)) {
        const { rows } = await db.query(
            `SELECT bimestre FROM actividades
             WHERE periodo_id = $1 AND bimestre IS NOT NULL AND NOT oculta
               AND (estudiante_id IS NULL OR estudiante_id = $2)`, [periodo.id, paraEstudiante ? paraEstudiante.id : null]);
        const usados = rows.map((r) => r.bimestre);
        const maximo = parseInt((await configService.obtener()).max_reportes_bimestrales, 10) || 4;
        const libres = Array.from({ length: maximo }, (_, i) => i + 1).filter((n) => !usados.includes(n));
        if (!libres.length) {
            return error(res, 409, `Ya se crearon los ${maximo} reportes bimestrales${paraEstudiante ? ` de ${paraEstudiante.nombre}` : ' del periodo'} (el máximo en Configuración). `
                + 'Si a un estudiante le faltan horas, el sistema le asigna reportes adicionales automáticamente');
        }
        bimestre = req.body.bimestre ? parseInt(req.body.bimestre, 10) : libres[0];
        if (!(bimestre >= 1 && bimestre <= maximo)) {
            return error(res, 400, `Elige un reporte bimestral del 1 al ${maximo}`);
        }
        if (usados.includes(bimestre)) {
            return error(res, 409, `El reporte bimestral ${bimestre} ya existe${paraEstudiante ? ` para ${paraEstudiante.nombre}` : ' en el periodo'}`);
        }
    }

    const { rows } = await db.query(
        `INSERT INTO actividades (periodo_id, titulo, descripcion, tipo, bimestre, fecha_limite, documentos, estudiante_id, enlace, manual)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [periodo.id, titulo, descripcion || null, tipo, bimestre, fecha, documentos.join(',') || null,
            paraEstudiante ? paraEstudiante.id : null, enlace, manual]
    );

    const estudiantes = await db.query(
        `SELECT e.id, e.nombre, u.correo FROM estudiantes e JOIN usuarios u ON u.id = e.usuario_id
         WHERE e.estado = 'Activo' AND e.periodo_id = $1 AND ($2::int IS NULL OR e.id = $2)`,
        [periodo.id, paraEstudiante ? paraEstudiante.id : null]
    );
    const lote = nuevoLote();
    const fechaTexto = fecha.split('-').reverse().join('/');
    const instruccion = tipo === 'tarjeta_control'
        ? (manual
            ? '\n\nIngresa al sistema en "Tarjeta de Control", descarga el formato, llénalo y súbelo en PDF para su revisión (solo se acepta PDF).'
            : '\n\nIngresa al sistema en "Tarjeta de Control", revisa tus datos, complétala y envíala en línea para su revisión.')
        : manual
        ? '\n\nIngresa al sistema en "Solicitud y Documentos", descarga los formatos, llénalos y súbelos en PDF para su revisión (solo se acepta PDF).'
        : tipo === 'reporte_bimestral'
        ? '\n\nIngresa al sistema en "Mis Reportes", descarga los formatos y sube tu reporte ya firmado y sellado en PDF para su revisión (solo se acepta PDF).'
        : tipo === 'solicitud'
        ? `\n\nIngresa al sistema y llena en línea: ${documentos.map((d) => formatos.DOCUMENTOS[d].nombre).join(', ')}.`
            + (enlace ? `\nEnlace: ${enlace}` : '')
        : '';
    for (const estudiante of estudiantes.rows) {
        await notificarAutomatica({
            estudianteId: estudiante.id,
            destinatario: estudiante.correo,
            asunto: `Nueva actividad asignada: ${titulo}`,
            mensaje: `Hola, ${estudiante.nombre}.\n\nSe asignó la actividad "${titulo}" con fecha ${tipo === 'evento' ? '' : 'límite '}${fechaTexto}.${descripcion ? `\n\n${descripcion}` : ''}${instruccion}`,
            tipo: 'actividad',
            referenciaId: rows[0].id,
            lote
        });
    }
    res.status(201).json({
        success: true,
        message: paraEstudiante
            ? `Actividad asignada y notificada a ${paraEstudiante.nombre}`
            : `Actividad asignada y notificada a ${estudiantes.rows.length} estudiante(s)`,
        actividad_id: rows[0].id
    });
});

router.post('/actividades/:id/archivos', recibirArchivo, async (req, res) => {
    const actividad = await db.query('SELECT id FROM actividades WHERE id = $1', [parseInt(req.params.id, 10)]);
    if (!actividad.rows.length) return error(res, 404, 'Actividad no encontrada');

    const config = await configService.obtener();
    const problema = validarApoyo(req.file, parseInt(config.tamano_maximo_mb, 10));
    if (problema) return error(res, 400, problema);

    const ruta = await storage.guardar(req.file.buffer, req.file.originalname);
    const { rows } = await db.query(
        'INSERT INTO actividad_archivos (actividad_id, nombre, ruta, tamano) VALUES ($1, $2, $3, $4) RETURNING id',
        [actividad.rows[0].id, texto(req.file.originalname, 255), ruta, req.file.size]
    );
    res.status(201).json({ success: true, message: `Se adjuntó "${req.file.originalname}"`, archivo_id: rows[0].id });
});

router.delete('/actividades/:id/archivos/:archivoId', async (req, res) => {
    const { rows } = await db.query(
        'DELETE FROM actividad_archivos WHERE id = $1 AND actividad_id = $2 RETURNING nombre, ruta',
        [parseInt(req.params.archivoId, 10), parseInt(req.params.id, 10)]
    );
    if (!rows.length) return error(res, 404, 'Archivo no encontrado');
    await storage.eliminar(rows[0].ruta);
    res.json({ success: true, message: `Se quitó "${rows[0].nombre}"` });
});

router.put('/actividades/:id/oculta', async (req, res) => {
    const oculta = !!(req.body && req.body.oculta);
    if (!oculta) {
        const conflicto = await db.query(
            `SELECT o.titulo, a.bimestre FROM actividades a
             JOIN actividades o ON o.periodo_id = a.periodo_id AND o.bimestre = a.bimestre AND o.id <> a.id AND NOT o.oculta
                 AND (o.estudiante_id IS NULL OR a.estudiante_id IS NULL OR o.estudiante_id = a.estudiante_id)
             WHERE a.id = $1 AND a.bimestre IS NOT NULL`, [parseInt(req.params.id, 10)]);
        if (conflicto.rows.length) {
            return error(res, 409, `El número ${conflicto.rows[0].bimestre} ya lo tiene "${conflicto.rows[0].titulo}". Cambia el número de este reporte antes de mostrarlo`);
        }
    }
    const { rows } = await db.query('UPDATE actividades SET oculta = $1 WHERE id = $2 RETURNING titulo',
        [oculta, parseInt(req.params.id, 10)]);
    if (!rows.length) return error(res, 404, 'Actividad no encontrada');
    res.json({ success: true, message: `"${rows[0].titulo}" ${oculta ? 'se ocultó' : 'se muestra de nuevo'}` });
});

router.delete('/actividades/:id', async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const actividad = (await db.query('SELECT id, titulo FROM actividades WHERE id = $1', [id])).rows[0];
    if (!actividad) return error(res, 404, 'Actividad no encontrada');

    const entregas = (await db.query('SELECT id, archivo_ruta, llenados, firmados FROM entregas WHERE actividad_id = $1', [id])).rows;
    const idsEntregas = entregas.map((e) => e.id);
    const rutas = (await db.query('SELECT ruta FROM actividad_archivos WHERE actividad_id = $1', [id])).rows.map((r) => r.ruta)
        .concat(entregas.flatMap((e) => [
            e.archivo_ruta,
            ...((e.llenados || []).map((f) => f.ruta)),
            ...((e.firmados || []).map((f) => f.ruta))
        ])).filter(Boolean);
    const alumnos = (await db.query('SELECT DISTINCT estudiante_id FROM entregas WHERE actividad_id = $1', [id])).rows.map((r) => r.estudiante_id);

    await db.transaccion(async (tx) => {
        await tx.query(
            `DELETE FROM notificaciones
             WHERE (tipo IN ('entrega', 'revision') AND referencia_id = ANY($1::int[]))
                OR (tipo IN ('actividad', 'recordatorio') AND referencia_id = $2)`,
            [idsEntregas, id]
        );
        await tx.query('DELETE FROM entregas WHERE actividad_id = $1', [id]);
        await tx.query('DELETE FROM actividades WHERE id = $1', [id]);
        for (const estudianteId of alumnos) await expediente.recalcularHoras(tx, estudianteId);
    });
    for (const ruta of rutas) await storage.eliminar(ruta);

    res.json({
        success: true,
        message: `Se eliminó "${actividad.titulo}"${entregas.length ? ` y ${entregas.length} entrega(s) de estudiantes` : ''}`
    });
});

router.put('/actividades/:id', async (req, res) => {
    const titulo = texto(req.body && req.body.titulo, 150);
    const fecha = req.body && req.body.fecha_limite;
    if (!titulo || !esFecha(fecha)) return error(res, 400, 'Captura el título y la fecha de la actividad');

    let enlace;
    if (req.body.enlace !== undefined) {
        const leido = leerEnlace(req.body.enlace);
        if (leido.error) return error(res, 400, leido.error);
        enlace = leido.enlace;
    }

    let bimestre = null;
    if (req.body.bimestre !== undefined && req.body.bimestre !== '') {
        const actual = (await db.query('SELECT id, periodo_id, bimestre, estudiante_id, tipo FROM actividades WHERE id = $1', [parseInt(req.params.id, 10)])).rows[0];
        if (!actual) return error(res, 404, 'Actividad no encontrada');
        if (actual.tipo !== 'reporte_bimestral') return error(res, 400, 'Solo los reportes bimestrales llevan número');
        bimestre = parseInt(req.body.bimestre, 10);
        const maximo = parseInt((await configService.obtener()).max_reportes_bimestrales, 10) || 4;
        if (!(bimestre >= 1 && bimestre <= Math.max(maximo, actual.bimestre || 0))) {
            return error(res, 400, `Elige un reporte bimestral del 1 al ${maximo}`);
        }
        const ocupado = await db.query(
            `SELECT titulo FROM actividades WHERE periodo_id = $1 AND bimestre = $2 AND id <> $3 AND NOT oculta
               AND (estudiante_id IS NULL OR estudiante_id = $4)`,
            [actual.periodo_id, bimestre, actual.id, actual.estudiante_id]);
        if (ocupado.rows.length) {
            return error(res, 409, `El número ${bimestre} ya lo tiene "${ocupado.rows[0].titulo}". Cámbialo primero o elige otro número`);
        }
    }

    const { rows } = await db.query(
        `UPDATE actividades SET titulo = $1, descripcion = $2, fecha_limite = $3,
                enlace = CASE WHEN $5::boolean THEN $6 ELSE enlace END,
                bimestre = COALESCE($7, bimestre)
         WHERE id = $4 RETURNING id`,
        [titulo, texto(req.body.descripcion, 500) || null, fecha, parseInt(req.params.id, 10), enlace !== undefined, enlace ?? null, bimestre]
    );
    if (!rows.length) return error(res, 404, 'Actividad no encontrada');
    res.json({ success: true, message: 'Actividad actualizada' });
});

router.get('/carreras', async (req, res) => {
    res.json({ success: true, carreras: await listaCarreras() });
});

router.post('/carreras', async (req, res) => {
    const nombre = texto(req.body && req.body.nombre, 120).replace(/\s+/g, ' ');
    if (nombre.length < 3) return error(res, 400, 'Escribe el nombre de la carrera');
    const existe = await db.query('SELECT 1 FROM carreras WHERE lower(nombre) = lower($1)', [nombre]);
    if (existe.rows.length) return error(res, 409, 'Esa carrera ya está registrada');

    const { rows } = await db.query('INSERT INTO carreras (nombre) VALUES ($1) RETURNING id, nombre', [nombre]);
    res.status(201).json({ success: true, message: 'Carrera agregada', carrera: rows[0] });
});

router.post('/dependencias', async (req, res) => {
    const nombre = texto(req.body && req.body.nombre);
    if (!nombre) return error(res, 400, 'Captura el nombre de la dependencia');
    const existe = await db.query('SELECT 1 FROM dependencias WHERE lower(nombre) = lower($1)', [nombre]);
    if (existe.rows.length) return error(res, 409, 'Esa dependencia ya está registrada');

    await db.query('INSERT INTO dependencias (nombre, tipo, responsable, contacto) VALUES ($1, $2, $3, $4)',
        [nombre, texto(req.body.tipo, 50) || null, texto(req.body.responsable, 150) || null, texto(req.body.contacto, 150) || null]);
    res.status(201).json({ success: true, message: 'Dependencia registrada' });
});

router.post('/programas', async (req, res) => {
    const nombre = texto(req.body && req.body.nombre);
    const dependenciaId = parseInt(req.body && req.body.dependencia_id, 10);
    if (!nombre || !dependenciaId) return error(res, 400, 'Captura el nombre del programa y su dependencia');

    const dependencia = await db.query('SELECT 1 FROM dependencias WHERE id = $1', [dependenciaId]);
    if (!dependencia.rows.length) return error(res, 404, 'Dependencia no encontrada');

    await db.query('INSERT INTO programas (dependencia_id, nombre, objetivo, modalidad, cupo) VALUES ($1, $2, $3, $4, $5)',
        [dependenciaId, nombre, texto(req.body.objetivo, 500) || null, texto(req.body.modalidad, 50) || null,
            parseInt(req.body.cupo, 10) || null]);
    res.status(201).json({ success: true, message: 'Programa registrado' });
});

const GRUPOS = {
    todos: `e.estado = 'Activo'`,
    liberados: `e.estado = 'Liberado'`,
    pendientes: `e.estado = 'Activo' AND EXISTS (
        SELECT 1 FROM actividades a
        LEFT JOIN entregas en ON en.actividad_id = a.id AND en.estudiante_id = e.id
        WHERE a.periodo_id = e.periodo_id AND a.tipo = 'reporte_bimestral' AND (a.estudiante_id IS NULL OR a.estudiante_id = e.id)
          AND a.fecha_limite <= CURRENT_DATE + $1::int
          AND (en.id IS NULL OR en.estatus = 'con_observaciones'))`
};

router.get('/notificaciones', async (req, res) => {
    const { rows } = await db.query(
        `SELECT MIN(asunto) AS asunto, MIN(tipo) AS tipo, MIN(fecha_envio) AS fecha,
                COUNT(*)::int AS destinatarios, COUNT(*) FILTER (WHERE enviado)::int AS enviados,
                MIN(destinatario) AS destinatario
         FROM notificaciones
         GROUP BY COALESCE(lote, id::text)
         ORDER BY MIN(fecha_envio) DESC LIMIT 30`
    );
    res.json({ success: true, historial: rows, correo_configurado: correoConfigurado() });
});

const ENLACE_PERSONAL = {
    entrega: '/modulos/personal/revisar-reportes.html',
    consulta: '/modulos/personal/notificaciones.html#consultas'
};

router.get('/notificaciones/campana', async (req, res) => {
    const adminId = req.usuario.administrador_id;
    const { rows } = await db.query(
        `SELECT h.*, (h.fecha <= a.notificaciones_vistas_en OR l.clave IS NOT NULL) AS leida
         FROM (SELECT COALESCE(lote, id::text) AS clave, MIN(asunto) AS asunto, MIN(mensaje) AS mensaje,
                      MIN(tipo) AS tipo, MIN(fecha_envio) AS fecha, COUNT(*)::int AS destinatarios,
                      COUNT(*) FILTER (WHERE enviado)::int AS enviados, MIN(destinatario) AS destinatario,
                      bool_and(estudiante_id IS NULL) AS para_oficina
               FROM notificaciones GROUP BY COALESCE(lote, id::text)) h
         JOIN administradores a ON a.id = $1
         LEFT JOIN notificaciones_personal_leidas l ON l.administrador_id = $1 AND l.clave = h.clave
         ORDER BY h.fecha DESC LIMIT 30`,
        [adminId]
    );
    res.json({
        success: true,
        notificaciones: rows.map((n) => ({
            id: n.clave,
            asunto: n.asunto,
            mensaje: n.para_oficina
                ? n.mensaje
                : `${n.destinatarios > 1 ? `${n.destinatarios} destinatarios` : n.destinatario} · ${n.enviados
                    ? `${n.enviados} enviado(s) por correo` : 'registrada, sin envío por correo'}`,
            tipo: n.tipo,
            para_oficina: n.para_oficina,
            fecha_envio: n.fecha,
            leida: !!n.leida,
            enlace: ENLACE_PERSONAL[n.tipo] || '/modulos/personal/notificaciones.html'
        }))
    });
});

router.post('/notificaciones/leidas', async (req, res) => {
    const adminId = req.usuario.administrador_id;
    const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids.map((id) => texto(id, 60)).filter(Boolean) : null;
    if (!ids) {
        await db.query('UPDATE administradores SET notificaciones_vistas_en = now() WHERE id = $1', [adminId]);
    } else {
        for (const clave of ids.slice(0, 50)) {
            await db.query(
                'INSERT INTO notificaciones_personal_leidas (administrador_id, clave) VALUES ($1, $2) ON CONFLICT DO NOTHING',
                [adminId, clave]);
        }
    }
    res.json({ success: true });
});

router.post('/recordatorios/vencidos', async (req, res) => {
    const estudianteId = parseInt(req.body && req.body.estudiante_id, 10);
    const actividadId = parseInt(req.body && req.body.actividad_id, 10);
    const todos = req.body && req.body.todos === true;
    if (!todos && (!estudianteId || !actividadId)) return error(res, 400, 'Indica el estudiante y la actividad');

    const pendientes = (await expediente.estudiantesConRezago())
        .filter((r) => todos || (r.id === estudianteId && r.actividad_id === actividadId));
    if (!pendientes.length) return error(res, 409, 'Esa actividad ya no está vencida: el estudiante ya la entregó');

    const correos = await db.query('SELECT e.id, u.correo FROM estudiantes e JOIN usuarios u ON u.id = e.usuario_id WHERE e.id = ANY($1)',
        [pendientes.map((r) => r.id)]);
    const correoDe = Object.fromEntries(correos.rows.map((r) => [r.id, r.correo]));
    const lote = nuevoLote();

    for (const r of pendientes) {
        const que = r.tipo_actividad === 'solicitud' ? 'llenar y enviar' : 'subir';
        const devuelto = r.estatus === 'con_observaciones'
            ? ' La oficina te la devolvió con observaciones: corrígela y vuelve a enviarla.' : '';
        await notificar({
            estudianteId: r.id,
            destinatario: correoDe[r.id],
            asunto: `Recordatorio: ${r.actividad} vencida`,
            mensaje: `Hola, ${r.nombre}.\n\nLa fecha límite de "${r.actividad}" fue el ${r.fecha_limite} y aún está pendiente.${devuelto} Por favor, ingresa al portal para ${que} tu actividad lo antes posible.`,
            tipo: 'recordatorio',
            referenciaId: r.actividad_id,
            lote
        });
    }
    res.json({
        success: true,
        message: pendientes.length === 1
            ? `Recordatorio enviado a ${pendientes[0].nombre}`
            : `Recordatorio enviado a ${pendientes.length} estudiantes`,
        enviados: pendientes.length
    });
});

router.post('/notificaciones', async (req, res) => {
    const { destinatarios, tipo, publicar_aviso: publicarAviso } = req.body || {};
    const asunto = texto(req.body && req.body.asunto, 200);
    const mensaje = texto(req.body && req.body.mensaje, 2000);
    if (!asunto || !mensaje) return error(res, 400, 'Completa el asunto y el mensaje');

    let consulta;
    let params = [];
    if (destinatarios === 'especifico') {
        consulta = 'e.id = $1';
        params = [parseInt(req.body.estudiante_id, 10) || 0];
    } else if (GRUPOS[destinatarios]) {
        consulta = GRUPOS[destinatarios];
        if (destinatarios === 'pendientes') {
            const config = await configService.obtener();
            params = [parseInt(config.dias_anticipacion, 10) || 10];
        }
    } else {
        return error(res, 400, 'Selecciona los destinatarios');
    }

    const { rows } = await db.query(
        `SELECT e.id, e.nombre, u.correo FROM estudiantes e JOIN usuarios u ON u.id = e.usuario_id WHERE ${consulta}`,
        params
    );
    if (!rows.length) return error(res, 404, 'No hay estudiantes en el grupo seleccionado');

    let avisoId = null;
    if (publicarAviso) {
        const aviso = await db.query(
            'INSERT INTO avisos (administrador_id, titulo, contenido) VALUES ($1, $2, $3) RETURNING id',
            [req.usuario.administrador_id, asunto, mensaje]
        );
        avisoId = aviso.rows[0].id;
    }

    const lote = nuevoLote();
    let enviados = 0;
    for (const estudiante of rows) {
        const resultado = await notificar({
            estudianteId: estudiante.id,
            destinatario: estudiante.correo,
            asunto,
            mensaje: `Hola, ${estudiante.nombre}.\n\n${mensaje}`,
            tipo: avisoId ? 'aviso' : (texto(tipo, 20) || 'general'),
            referenciaId: avisoId,
            lote
        });
        if (resultado.enviado) enviados++;
    }

    res.status(201).json({
        success: true,
        message: correoConfigurado()
            ? `Notificación enviada por correo a ${enviados} de ${rows.length} estudiante(s)`
            : `Notificación registrada para ${rows.length} estudiante(s). El correo no está configurado, por lo que no se envió por correo`,
        destinatarios: rows.length,
        enviados
    });
});

router.get('/consultas', async (req, res) => {
    const { rows } = await db.query(
        `SELECT c.id, c.pregunta, c.respuesta, c.estatus, c.creado_en, c.respondido_en,
                e.nombre, e.numero_control
         FROM consultas_chatbot c JOIN estudiantes e ON e.id = c.estudiante_id
         ORDER BY (c.estatus = 'pendiente') DESC, c.creado_en DESC LIMIT 30`
    );
    res.json({ success: true, consultas: rows });
});

router.post('/consultas/:id/responder', async (req, res) => {
    const respuesta = texto(req.body && req.body.respuesta, 1000);
    if (!respuesta) return error(res, 400, 'Escribe la respuesta');

    const { rows } = await db.query(
        `UPDATE consultas_chatbot SET respuesta = $1, estatus = 'respondida', vista = false,
                respondido_por = $2, respondido_en = now()
         WHERE id = $3 AND estatus = 'pendiente'
         RETURNING estudiante_id, pregunta`,
        [respuesta, req.usuario.administrador_id, parseInt(req.params.id, 10)]
    );
    if (!rows.length) return error(res, 404, 'La consulta no existe o ya fue respondida');

    const estudiante = await expediente.estudiantePorId(rows[0].estudiante_id);
    await notificarAutomatica({
        estudianteId: estudiante.id,
        destinatario: estudiante.correo,
        asunto: 'La oficina respondió tu consulta',
        mensaje: `Hola, ${estudiante.nombre}.\n\nTu pregunta: "${rows[0].pregunta}"\n\nRespuesta: ${respuesta}`,
        tipo: 'consulta'
    });
    res.json({ success: true, message: 'Respuesta enviada al estudiante' });
});

router.get('/liberaciones', async (req, res) => {
    const elegibles = await db.query(
        `SELECT e.id, e.numero_control, e.nombre, e.carrera, e.horas_acumuladas, e.horas_requeridas
         FROM estudiantes e
         WHERE e.estado = 'Activo' AND e.horas_acumuladas >= e.horas_requeridas
           AND EXISTS (SELECT 1 FROM actividades a WHERE a.periodo_id = e.periodo_id AND a.tipo = 'reporte_bimestral' AND (a.estudiante_id IS NULL OR a.estudiante_id = e.id))
           AND NOT EXISTS (
               SELECT 1 FROM actividades a
               LEFT JOIN entregas en ON en.actividad_id = a.id AND en.estudiante_id = e.id
               WHERE a.periodo_id = e.periodo_id AND a.tipo = 'reporte_bimestral' AND (a.estudiante_id IS NULL OR a.estudiante_id = e.id)
                 AND (en.id IS NULL OR en.estatus <> 'aprobado'))
         ORDER BY e.nombre`
    );
    const liberados = await db.query(
        `SELECT e.id, e.numero_control, e.nombre, e.carrera, e.folio_liberacion,
                to_char(e.fecha_liberacion, 'YYYY-MM-DD') AS fecha_liberacion,
                c.estatus AS constancia_estatus, c.archivo_nombre AS constancia_archivo,
                COALESCE((c.datos->>'manual')::boolean, false) AS constancia_manual,
                to_char(c.fecha_recoger, 'YYYY-MM-DD') AS constancia_recoger, to_char(c.fecha_limite, 'YYYY-MM-DD') AS constancia_limite
         FROM estudiantes e LEFT JOIN constancias_terminacion c ON c.estudiante_id = e.id
         WHERE e.estado = 'Liberado' ORDER BY e.fecha_liberacion DESC, e.nombre`
    );
    res.json({ success: true, elegibles: elegibles.rows, liberados: liberados.rows });
});

// Estudiantes que ya pueden recibir su Tarjeta de Control: completaron horas, su último reporte está
// aprobado y aún no tienen Tarjeta de Control asignada
router.get('/tarjeta-elegibles', async (req, res) => {
    const { rows } = await db.query(
        `SELECT e.id, e.numero_control, e.nombre, e.carrera
         FROM estudiantes e
         WHERE e.estado = 'Activo' AND e.horas_acumuladas >= e.horas_requeridas
           AND EXISTS (SELECT 1 FROM actividades a WHERE a.periodo_id = e.periodo_id AND a.tipo = 'reporte_bimestral' AND (a.estudiante_id IS NULL OR a.estudiante_id = e.id))
           AND NOT EXISTS (
               SELECT 1 FROM actividades a
               LEFT JOIN entregas en ON en.actividad_id = a.id AND en.estudiante_id = e.id
               WHERE a.periodo_id = e.periodo_id AND a.tipo = 'reporte_bimestral' AND (a.estudiante_id IS NULL OR a.estudiante_id = e.id)
                 AND (en.id IS NULL OR en.estatus <> 'aprobado'))
           AND NOT EXISTS (
               SELECT 1 FROM actividades a WHERE a.tipo = 'tarjeta_control' AND a.periodo_id = e.periodo_id
                 AND a.estudiante_id = e.id AND NOT a.oculta)
         ORDER BY e.nombre`
    );
    res.json({ success: true, estudiantes: rows });
});

router.delete('/liberaciones/:id', async (req, res) => {
    const estudiante = await expediente.estudiantePorId(parseInt(req.params.id, 10));
    if (!estudiante) return error(res, 404, 'Estudiante no encontrado');
    if (estudiante.estado !== 'Liberado') return error(res, 409, 'El estudiante no está liberado');
    if (!(await expediente.regresarALiberacion(estudiante.id))) {
        return error(res, 409, 'Ya tiene Constancia de Terminación: elimínala primero si quieres regresarlo');
    }
    res.json({ success: true, message: `${estudiante.nombre} regresó a Listos para liberación` });
});

async function noSePuedeLiberar(estudiante) {
    if (!estudiante) return [404, 'Estudiante no encontrado'];
    if (estudiante.estado === 'Liberado') return [409, 'El estudiante ya está liberado'];
    const liberacion = expediente.estadoLiberacion(estudiante, await expediente.bimestresDe(estudiante));
    if (estudiante.estado !== 'Activo' || !liberacion.elegible) return [409, 'El estudiante aún no cumple los requisitos de liberación'];
    return null;
}

async function marcarLiberado(estudiante) {
    const folio = `SS-${new Date().getFullYear()}-${String(estudiante.id).padStart(4, '0')}`;
    await db.query(
        `UPDATE estudiantes SET estado = 'Liberado', fecha_liberacion = CURRENT_DATE, folio_liberacion = $1 WHERE id = $2`,
        [folio, estudiante.id]
    );
    return folio;
}

router.post('/liberaciones/:id', async (req, res) => {
    const estudiante = await expediente.estudiantePorId(parseInt(req.params.id, 10));
    const impedimento = await noSePuedeLiberar(estudiante);
    if (impedimento) return error(res, ...impedimento);
    const folio = await marcarLiberado(estudiante);

    await notificarAutomatica({
        estudianteId: estudiante.id,
        destinatario: estudiante.correo,
        asunto: 'Tu Servicio Social fue liberado',
        mensaje: `Hola, ${estudiante.nombre}.\n\nTu Servicio Social fue liberado. La Oficina de Servicio Social preparará tu Constancia de Terminación y te avisará cuándo puedes pasar por ella.`,
        tipo: 'liberacion'
    });
    res.json({ success: true, message: 'Servicio Social liberado', folio });
});

const documentosOficiales = require('../services/documentosService');
const MESES_CONSTANCIA = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DESEMPENOS = ['Excelente', 'Notable', 'Bueno', 'Suficiente', 'Insuficiente'];
const EDITABLES = ['departamento', 'oficio', 'nombre', 'numero_control', 'carrera', 'dependencia', 'actividades', 'fecha_inicio', 'fecha_termino', 'nombre_jefe', 'puesto_jefe'];

async function datosConstancia(estudianteId) {
    const estudiante = await expediente.estudiantePorId(estudianteId);
    if (!estudiante) return null;
    const config = await configService.obtener();
    const solicitud = (await db.query(
        `SELECT en.datos FROM entregas en JOIN actividades a ON a.id = en.actividad_id
         WHERE en.estudiante_id = $1 AND a.tipo = 'solicitud' AND en.datos IS NOT NULL
         ORDER BY (en.estatus = 'aprobado') DESC, en.fecha_entrega DESC LIMIT 1`, [estudiante.id])).rows[0];
    const actividades = ((solicitud && solicitud.datos.actividades) || []).map((a) => String(a.actividad || '').trim()).filter(Boolean);
    const { fecha: inicio } = await expediente.inicioDeReportes(estudiante);
    const reportes = (await expediente.conPeriodos(estudiante, await expediente.bimestresDe(estudiante)))
        .filter((r) => r.periodo && r.periodo.fin);
    const ultimo = reportes.length ? reportes.reduce((a, b) => (b.periodo.fin > a.periodo.fin ? b : a)) : null;
    const jefa = /^Jefa/i.test(config.firmante_puesto || '');
    return {
        estudiante,
        automaticos: {
            departamento: 'GESTIÓN TECNOLÓGICA Y VINCULACIÓN',
            oficio: estudiante.folio_liberacion || '',
            articulo: estudiante.sexo === 'Femenino' ? 'la' : 'el',
            nombre: estudiante.nombre,
            numero_control: estudiante.numero_control,
            carrera: estudiante.carrera,
            dependencia: estudiante.dependencia || '',
            actividades: actividades.map((a, i, todas) => {
                const limpia = a.replace(/[.,;]+$/, '');
                return `${i + 1}. ${limpia}${i < todas.length - 1 ? '.' : ''}`;
            }).join(' '),
            horas: String(parseInt(config.horas_requeridas, 10) || estudiante.horas_requeridas),
            fecha_inicio: documentosOficiales.fechaLarga(inicio || estudiante.fecha_inicio),
            fecha_termino: documentosOficiales.fechaLarga(ultimo ? ultimo.periodo.fin : estudiante.fecha_liberacion),
            puesto_jefe: jefa ? 'JEFA' : 'JEFE',
            nombre_jefe: String(config.firmante_nombre || '').toUpperCase()
        },
        capturados: {
            ciudad: config.constancia_ciudad,
            director_nombre: config.director_nombre,
            director_puesto: config.director_puesto === 'DIRECTORA' ? 'DIRECTORA' : 'DIRECTOR'
        }
    };
}

const constanciaGuardada = async (estudianteId) =>
    (await db.query(
        `SELECT id, datos, estatus, comentarios, archivo_nombre, archivo_ruta,
                to_char(fecha_recoger, 'YYYY-MM-DD') AS fecha_recoger, to_char(fecha_limite, 'YYYY-MM-DD') AS fecha_limite,
                fecha_subida, actualizado_en
         FROM constancias_terminacion WHERE estudiante_id = $1`, [estudianteId])).rows[0] || null;

router.get('/constancia-terminacion/:id', async (req, res) => {
    const estudianteId = parseInt(req.params.id, 10);
    const datos = await datosConstancia(estudianteId);
    if (!datos) return error(res, 404, 'Estudiante no encontrado');
    const hoy = new Date();
    const guardada = await constanciaGuardada(estudianteId);
    const previos = guardada ? guardada.datos : {};
    res.json({
        success: true,
        automaticos: { ...datos.automaticos, ...Object.fromEntries(EDITABLES.filter((c) => previos[c]).map((c) => [c, previos[c]])) },
        capturados: {
            ...datos.capturados, dia: hoy.getDate(), mes: MESES_CONSTANCIA[hoy.getMonth()], anio: hoy.getFullYear(), desempeno: 'Excelente',
            ...Object.fromEntries(['ciudad', 'dia', 'mes', 'anio', 'desempeno', 'director_nombre', 'director_puesto']
                .filter((c) => previos[c]).map((c) => [c, previos[c]]))
        },
        guardada: guardada ? { estatus: guardada.estatus, fecha_recoger: guardada.fecha_recoger, fecha_limite: guardada.fecha_limite } : null,
        meses: MESES_CONSTANCIA,
        desempenos: DESEMPENOS
    });
});

router.post('/constancia-terminacion/:id', async (req, res) => {
    const datos = await datosConstancia(parseInt(req.params.id, 10));
    if (!datos) return error(res, 404, 'Estudiante no encontrado');
    const cuerpo = req.body || {};
    const ciudad = texto(cuerpo.ciudad, 150);
    const dia = parseInt(cuerpo.dia, 10);
    const mes = texto(cuerpo.mes, 20).toLowerCase();
    const anio = parseInt(cuerpo.anio, 10);
    const directorNombre = texto(cuerpo.director_nombre, 150);
    const directorPuesto = cuerpo.director_puesto === 'DIRECTORA' ? 'DIRECTORA' : 'DIRECTOR';
    const desempeno = DESEMPENOS.includes(cuerpo.desempeno) ? cuerpo.desempeno : '';
    if (!ciudad) return error(res, 400, 'Captura la ciudad (11)');
    if (!(dia >= 1 && dia <= 31)) return error(res, 400, 'Captura el día (12)');
    if (!MESES_CONSTANCIA.includes(mes)) return error(res, 400, 'Selecciona el mes (13)');
    if (!(anio >= 2000 && anio <= 2100)) return error(res, 400, 'Captura el año (14)');
    if (!directorNombre) return error(res, 400, 'Captura el nombre del Director(a) (16)');
    if (!desempeno) return error(res, 400, 'Selecciona el nivel de desempeño (10)');

    await configService.guardar({ constancia_ciudad: ciudad, director_nombre: directorNombre, director_puesto: directorPuesto });

    const corregidos = {};
    for (const clave of EDITABLES) {
        const valor = texto(cuerpo[clave], clave === 'actividades' ? 1500 : 200);
        if (valor) corregidos[clave] = valor;
    }
    if (corregidos.oficio && /^GTV\/?$/i.test(corregidos.oficio)) return error(res, 400, 'Completa el número de oficio (2) después de GTV/');
    if (corregidos.puesto_jefe && !['JEFE', 'JEFA'].includes(corregidos.puesto_jefe)) delete corregidos.puesto_jefe;
    if (corregidos.nombre_jefe) corregidos.nombre_jefe = corregidos.nombre_jefe.toUpperCase();
    const llenado = { ...corregidos, desempeno, ciudad, dia: String(dia), mes, anio: String(anio), director_nombre: directorNombre, director_puesto: directorPuesto };
    await db.query(
        `INSERT INTO constancias_terminacion (estudiante_id, datos) VALUES ($1, $2::jsonb)
         ON CONFLICT (estudiante_id) DO UPDATE SET datos = EXCLUDED.datos, actualizado_en = now()`,
        [datos.estudiante.id, JSON.stringify(llenado)]
    );
    const archivo = documentosOficiales.generarConstancia({
        ...datos.automaticos,
        ...corregidos,
        ciudad, dia: String(dia), mes, anio: String(anio),
        departamento: String(corregidos.departamento || datos.automaticos.departamento).toUpperCase(),
        oficio: String(corregidos.oficio || datos.automaticos.oficio).toUpperCase(),
        desempeno: desempeno.toUpperCase(),
        nombre_director: directorNombre.toUpperCase(),
        puesto_director: directorPuesto
    });
    const nombre = `TecNM-VI-PO-002-05 Constancia de Terminación - ${datos.estudiante.numero_control}.docx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(nombre)}`);
    res.send(archivo);
});

router.post('/constancia-terminacion/:id/manual', async (req, res) => {
    const estudiante = await expediente.estudiantePorId(parseInt(req.params.id, 10));
    const impedimento = await noSePuedeLiberar(estudiante);
    if (impedimento) return error(res, ...impedimento);
    const recoger = String((req.body && req.body.fecha_recoger) || '');
    const limite = String((req.body && req.body.fecha_limite) || '');
    if (!esFecha(recoger)) return error(res, 400, 'Indica la fecha en que puede pasar por su constancia');
    if (!esFecha(limite)) return error(res, 400, 'Indica la fecha límite para subir su constancia escaneada');
    if (limite < recoger) return error(res, 400, 'La fecha límite para subirla debe ser igual o posterior a la fecha para recogerla');

    await marcarLiberado(estudiante);
    await db.query(
        `INSERT INTO constancias_terminacion (estudiante_id, datos, estatus, fecha_recoger, fecha_limite)
         VALUES ($1, $2::jsonb, 'por_subir', $3, $4)
         ON CONFLICT (estudiante_id) DO UPDATE SET datos = EXCLUDED.datos, estatus = 'por_subir',
             fecha_recoger = EXCLUDED.fecha_recoger, fecha_limite = EXCLUDED.fecha_limite, actualizado_en = now()`,
        [estudiante.id, JSON.stringify({ manual: true }), recoger, limite]
    );
    const fecha = (iso) => iso.split('-').reverse().join('/');
    await notificarAutomatica({
        estudianteId: estudiante.id, destinatario: estudiante.correo,
        asunto: 'Tu Constancia de Terminación está lista',
        mensaje: `Hola, ${estudiante.nombre}.

Tu Servicio Social fue liberado. Puedes pasar por tu Constancia de Terminación de Servicio Social a la Oficina de Servicio Social a partir del ${fecha(recoger)}.

`
            + `Después, súbela escaneada en el sistema (Constancia de Terminación), solo en formato PDF, a más tardar el ${fecha(limite)}.`,
        tipo: 'liberacion'
    });
    res.json({ success: true, message: `${estudiante.nombre} quedó ${estudiante.sexo === 'Femenino' ? 'liberada' : 'liberado'}. Se le avisó que puede pasar por su constancia el ${fecha(recoger)} y subirla a más tardar el ${fecha(limite)}` });
});

router.put('/constancia-terminacion/:id/entrega', async (req, res) => {
    const estudianteId = parseInt(req.params.id, 10);
    const guardada = await constanciaGuardada(estudianteId);
    if (!guardada) return error(res, 404, 'Primero llena y genera la constancia');
    const recoger = String((req.body && req.body.fecha_recoger) || '');
    const limite = String((req.body && req.body.fecha_limite) || '');
    if (!esFecha(recoger)) return error(res, 400, 'Indica la fecha en que puede pasar por su constancia');
    if (!esFecha(limite)) return error(res, 400, 'Indica la fecha límite para subir su constancia escaneada');
    if (limite < recoger) return error(res, 400, 'La fecha límite para subirla debe ser igual o posterior a la fecha para recogerla');

    const estatus = guardada.estatus === 'generada' ? 'por_subir' : guardada.estatus;
    await db.query(
        `UPDATE constancias_terminacion SET fecha_recoger = $1, fecha_limite = $2, estatus = $3, actualizado_en = now()
         WHERE estudiante_id = $4`, [recoger, limite, estatus, estudianteId]);

    const estudiante = await expediente.estudiantePorId(estudianteId);
    const fecha = (iso) => iso.split('-').reverse().join('/');
    await notificarAutomatica({
        estudianteId, destinatario: estudiante.correo,
        asunto: 'Tu Constancia de Terminación está lista',
        mensaje: `Hola, ${estudiante.nombre}.\n\nPuedes pasar por tu Constancia de Terminación de Servicio Social a la Oficina de Servicio Social a partir del ${fecha(recoger)}.\n\n`
            + `Después, súbela escaneada en el sistema (Constancia de Terminación), solo en formato PDF, a más tardar el ${fecha(limite)}.`,
        tipo: 'liberacion'
    });
    res.json({ success: true, message: `Se avisó a ${estudiante.nombre}: puede recogerla el ${fecha(recoger)} y subirla a más tardar el ${fecha(limite)}` });
});

router.delete('/constancia-terminacion/:id', async (req, res) => {
    const estudianteId = parseInt(req.params.id, 10);
    const guardada = await constanciaGuardada(estudianteId);
    if (!guardada) return error(res, 404, 'El estudiante no tiene Constancia de Terminación');
    await db.query('DELETE FROM constancias_terminacion WHERE estudiante_id = $1', [estudianteId]);
    if (guardada.archivo_ruta) await storage.eliminar(guardada.archivo_ruta);
    res.json({ success: true, message: 'Constancia de Terminación eliminada' });
});

router.post('/constancia-terminacion/:id/revision', async (req, res) => {
    const estudianteId = parseInt(req.params.id, 10);
    const guardada = await constanciaGuardada(estudianteId);
    if (!guardada || guardada.estatus !== 'subida') return error(res, 409, 'El estudiante aún no sube su constancia escaneada');
    const aprobada = req.body && req.body.resultado === 'aprobada';
    const comentarios = texto(req.body && req.body.comentarios, 1000);
    if (!aprobada && !comentarios) return error(res, 400, 'Escribe qué debe corregir el estudiante');
    await db.query(
        `UPDATE constancias_terminacion SET estatus = $1, comentarios = $2, actualizado_en = now() WHERE estudiante_id = $3`,
        [aprobada ? 'aprobada' : 'con_observaciones', comentarios || null, estudianteId]);
    const estudiante = await expediente.estudiantePorId(estudianteId);
    await notificarAutomatica({
        estudianteId, destinatario: estudiante.correo,
        asunto: aprobada ? 'Constancia de Terminación aprobada' : 'Vuelve a subir tu Constancia de Terminación',
        mensaje: aprobada
            ? `Hola, ${estudiante.nombre}.\n\nLa oficina revisó y aprobó tu Constancia de Terminación escaneada. Tu trámite de Servicio Social está completo.`
            : `Hola, ${estudiante.nombre}.\n\nTu Constancia de Terminación escaneada requiere corrección.\n\nObservaciones: ${comentarios}\n\nVuelve a subirla en PDF en el sistema.`,
        tipo: 'liberacion'
    });
    res.json({ success: true, message: aprobada ? 'Constancia aprobada' : 'Se pidió al estudiante volver a subirla' });
});

router.post('/constancia-terminacion/:id/recordatorio', async (req, res) => {
    const estudianteId = parseInt(req.params.id, 10);
    const guardada = await constanciaGuardada(estudianteId);
    if (!guardada || !['por_subir', 'con_observaciones'].includes(guardada.estatus)) {
        return error(res, 409, 'No hay nada pendiente por subir');
    }
    const estudiante = await expediente.estudiantePorId(estudianteId);
    await recordatorios.recordarConstancia(estudiante, guardada);
    res.json({ success: true, message: `Se le recordó a ${estudiante.nombre} subir su Constancia de Terminación` });
});

const fechaCorta = (valor) => (valor ? new Date(valor).toLocaleDateString('es-MX') : '');

router.get('/reportes/:tipo', async (req, res) => {
    const periodo = await expediente.periodoActivo();
    const nombrePeriodo = periodo ? periodo.nombre : 'Sin periodo activo';
    let reporte;

    if (req.params.tipo === 'estudiantes') {
        const { rows } = await db.query(
            `SELECT e.numero_control, e.nombre, e.carrera, e.semestre, u.correo, e.horas_acumuladas, e.horas_requeridas,
                    e.estado, pr.nombre AS programa
             FROM estudiantes e JOIN usuarios u ON u.id = e.usuario_id
             LEFT JOIN programas pr ON pr.id = e.programa_id
             ORDER BY e.nombre`
        );
        reporte = {
            titulo: 'Listado de estudiantes',
            columnas: ['No. Control', 'Nombre', 'Carrera', 'Semestre', 'Correo', 'Horas', 'Estado', 'Programa'],
            filas: rows.map((r) => [r.numero_control, r.nombre, r.carrera, r.semestre ?? '', r.correo,
                `${r.horas_acumuladas}/${r.horas_requeridas}`, r.estado, r.programa ?? ''])
        };
    } else if (req.params.tipo === 'entregas') {
        const bimestre = parseInt(req.query.bimestre, 10) || null;
        const { rows } = await db.query(
            `SELECT e.numero_control, e.nombre, a.titulo, en.fecha_entrega, en.estatus, en.horas_reportadas, en.extemporanea
             FROM entregas en
             JOIN estudiantes e ON e.id = en.estudiante_id
             JOIN actividades a ON a.id = en.actividad_id
             WHERE ($1::int IS NULL OR a.bimestre = $1)
             ORDER BY a.bimestre, e.nombre`,
            [bimestre]
        );
        reporte = {
            titulo: bimestre ? `Reportes entregados - Bimestre ${bimestre}` : 'Reportes entregados - Todos los bimestres',
            columnas: ['No. Control', 'Nombre', 'Actividad', 'Fecha de entrega', 'Estatus', 'Horas', 'Extemporánea'],
            filas: rows.map((r) => [r.numero_control, r.nombre, r.titulo, fechaCorta(r.fecha_entrega),
                ESTATUS_ETIQUETA[r.estatus], r.horas_reportadas ?? '', r.extemporanea ? 'Sí' : 'No'])
        };
    } else if (req.params.tipo === 'cumplimiento') {
        const { rows } = await db.query(
            `SELECT e.numero_control, e.nombre, e.carrera, e.estado, e.horas_acumuladas, e.horas_requeridas,
                    COUNT(a.id)::int AS esperados,
                    COUNT(en.id) FILTER (WHERE en.estatus = 'aprobado')::int AS aprobados,
                    COUNT(a.id) FILTER (WHERE a.fecha_limite < CURRENT_DATE
                        AND (en.id IS NULL OR en.estatus = 'con_observaciones'))::int AS vencidos
             FROM estudiantes e
             LEFT JOIN actividades a ON a.periodo_id = e.periodo_id AND a.tipo = 'reporte_bimestral' AND (a.estudiante_id IS NULL OR a.estudiante_id = e.id)
             LEFT JOIN entregas en ON en.actividad_id = a.id AND en.estudiante_id = e.id
             GROUP BY e.id ORDER BY vencidos DESC, e.nombre`
        );
        reporte = {
            titulo: 'Lista de cumplimiento',
            columnas: ['No. Control', 'Nombre', 'Carrera', 'Estado', 'Horas', '% Horas', 'Reportes aprobados', 'Reportes vencidos'],
            filas: rows.map((r) => [r.numero_control, r.nombre, r.carrera, r.estado,
                `${r.horas_acumuladas}/${r.horas_requeridas}`,
                Math.min(100, Math.round((r.horas_acumuladas / r.horas_requeridas) * 100)) + '%',
                `${r.aprobados}/${r.esperados}`, r.vencidos])
        };
    } else if (req.params.tipo === 'liberaciones') {
        const { rows } = await db.query(
            `SELECT numero_control, nombre, carrera, folio_liberacion, to_char(fecha_liberacion, 'DD/MM/YYYY') AS fecha, horas_acumuladas
             FROM estudiantes WHERE estado = 'Liberado' ORDER BY fecha_liberacion DESC`
        );
        reporte = {
            titulo: 'Estudiantes liberados',
            columnas: ['No. Control', 'Nombre', 'Carrera', 'Fecha de liberación', 'Horas'],
            filas: rows.map((r) => [r.numero_control, r.nombre, r.carrera, r.fecha, r.horas_acumuladas])
        };
    } else {
        return error(res, 404, 'Tipo de reporte no disponible');
    }

    res.json({ success: true, periodo: nombrePeriodo, ...reporte });
});

module.exports = router;
