const db = require('../config/db');
const configService = require('./configService');
const expediente = require('./expedienteService');
const { notificarOficina } = require('./emailService');

const esc = (texto) => String(texto ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const normalizar = (texto) => String(texto || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9ñ\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const fechaLarga = (iso) => {
    if (!iso) return '—';
    const [anio, mes, dia] = iso.split('-').map(Number);
    return new Date(anio, mes - 1, dia).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
};

const ETIQUETAS_ESTATUS = {
    entregado: 'Entregado, pendiente de revisión',
    en_revision: 'En revisión',
    con_observaciones: 'Con observaciones',
    pendiente_firmas: 'Falta subir los documentos firmados',
    firmas_entregadas: 'Firmados en revisión',
    aprobado: 'Aprobado'
};

const MENU = {
    estudiante: [
        ['estatus', 'Mi estatus'],
        ['documentos', 'Documentos de solicitud'],
        ['entregas', 'Entregas y reportes'],
        ['calendario', 'Calendario y fechas'],
        ['progreso', 'Mi progreso'],
        ['liberacion', 'Constancia de Terminación'],
        ['faq', 'Preguntas frecuentes'],
        ['contacto', 'Contacto con la oficina'],
        ['mis_consultas', 'Mis consultas']
    ],
    administrador: [
        ['pendientes', 'Reportes por revisar'],
        ['rezago', 'Estudiantes con rezago'],
        ['indicadores', 'Indicadores del periodo'],
        ['consultas', 'Consultas de estudiantes'],
        ['liberables', 'Listos para liberación'],
        ['ayuda_admin', '¿Cómo hago...?']
    ]
};

const SUBMENU_ENTREGAS = [
    ['formato', 'Contenido del reporte'],
    ['subir', '¿Cómo subo mi reporte?'],
    ['revision', 'Revisión y observaciones'],
    ['actividades', 'Actividades válidas'],
    ['menu', 'Volver al menú principal']
];

const REGLAS = {
    estudiante: [
        ['mis_consultas', ['mis consultas', 'mi consulta', 'respondieron', 'me contestaron']],
        ['documentos', ['solicitud', 'carta compromiso', 'plan de trabajo', 'carta de asignacion', 'mis documentos']],
        ['liberacion', ['liberacion', 'liberar', 'carta', 'constancia']],
        ['prorroga', ['prorroga', 'no entregue', 'entregar tarde', 'atraso', 'extemporane', 'fuera de tiempo']],
        ['subir', ['subir', 'cargar', 'adjuntar', 'como entrego', 'como envio', 'donde entrego']],
        ['formato', ['formato', 'plantilla', 'pdf', 'docx', 'word', 'que debe llevar', 'que contiene']],
        ['revision', ['revision', 'revisan', 'retroalimentacion', 'observacion', 'tardan', 'ya revisaron']],
        ['actividades', ['actividades validas', 'que actividades', 'actividad valida']],
        ['calendario', ['fecha', 'limite', 'calendario', 'plazo', 'vence', 'cuando entrego', 'cuando es']],
        ['progreso', ['calificacion', 'promedio', 'progreso', 'avance', 'cuanto llevo']],
        ['estatus', ['estatus', 'estado', 'horas', 'situacion']],
        ['contacto', ['contacto', 'coordinador', 'telefono', 'correo', 'oficina', 'horario', 'atienden']],
        ['faq', ['preguntas frecuentes', 'dudas frecuentes']],
        ['saludo', ['hola', 'buenos dias', 'buenas tardes', 'buenas noches', 'que tal']],
        ['gracias', ['gracias', 'muy amable']]
    ],
    administrador: [
        ['consultas', ['consulta', 'pregunta', 'duda']],
        ['liberables', ['liberacion', 'liberar', 'carta', 'constancia']],
        ['rezago', ['rezago', 'atrasad', 'vencid', 'no han entregado', 'sin entregar']],
        ['pendientes', ['pendiente', 'por revisar', 'revisar', 'revision']],
        ['indicadores', ['indicador', 'estadistica', 'cuantos', 'total', 'cumplimiento']],
        ['ayuda_admin', ['como', 'ayuda', 'registrar', 'donde']],
        ['saludo', ['hola', 'buenos dias', 'buenas tardes', 'buenas noches']],
        ['gracias', ['gracias']]
    ]
};

const opciones = (lista) => lista.map(([clave, etiqueta]) => ({ clave, etiqueta }));

async function contextoEstudiante(usuario) {
    const estudiante = await expediente.estudiantePorId(usuario.estudiante_id);
    const bimestres = await expediente.bimestresDe(estudiante);
    return { estudiante, bimestres, liberacion: expediente.estadoLiberacion(estudiante, bimestres) };
}

const respuestasEstudiante = {
    async estatus(usuario) {
        const { estudiante } = await contextoEstudiante(usuario);
        const porcentaje = Math.min(100, Math.round((estudiante.horas_acumuladas / estudiante.horas_requeridas) * 100));
        return `<strong>Tu estatus actual</strong><br><br>
            <strong>Nombre:</strong> ${esc(estudiante.nombre)}<br>
            <strong>No. Control:</strong> ${esc(estudiante.numero_control)}<br>
            <strong>Programa:</strong> ${esc(estudiante.programa || 'Sin asignar')}<br>
            <strong>Horas aprobadas:</strong> ${estudiante.horas_acumuladas} / ${estudiante.horas_requeridas} (${porcentaje}%)<br>
            <strong>Estado:</strong> ${esc(estudiante.estado)}<br>
            <strong>Periodo:</strong> ${esc(estudiante.periodo || '—')}`;
    },

    async calendario(usuario) {
        const { bimestres } = await contextoEstudiante(usuario);
        if (!bimestres.length) return 'Aún no hay fechas de entrega registradas para tu periodo.';
        const lineas = bimestres.map((b) => {
            const estado = b.entrega_id
                ? ETIQUETAS_ESTATUS[b.estatus]
                : (b.dias_restantes < 0 ? `Vencido hace ${-b.dias_restantes} día(s)` : `Faltan ${b.dias_restantes} día(s)`);
            return `• <strong>${esc(b.titulo)}:</strong> ${fechaLarga(b.fecha_limite)} — ${estado}`;
        });
        return `<strong>Fechas límite de tus reportes</strong><br><br>${lineas.join('<br>')}<br><br>
            Consulta el detalle en <a href="/modulos/estudiante/calendario.html">Calendario</a>.`;
    },

    async progreso(usuario) {
        const { estudiante, bimestres, liberacion } = await contextoEstudiante(usuario);
        const lineas = bimestres.map((b) => {
            const detalle = b.entrega_id
                ? `${ETIQUETAS_ESTATUS[b.estatus]} (${b.horas_reportadas} h)`
                : 'Sin entregar';
            return `• ${esc(b.titulo)}: ${detalle}`;
        });
        return `<strong>Tu progreso</strong><br><br>
            • Horas aprobadas: ${estudiante.horas_acumuladas} / ${estudiante.horas_requeridas}<br>
            • Reportes aprobados: ${liberacion.reportes_aprobados} / ${liberacion.reportes_totales}<br><br><br>
            ${lineas.join('<br>')}`;
    },

    async liberacion(usuario) {
        const { estudiante, liberacion } = await contextoEstudiante(usuario);
        if (liberacion.liberado) {
            return `<strong>¡Tu Servicio Social está liberado!</strong><br><br>
                Folio: ${esc(estudiante.folio_liberacion)}<br>
                Fecha: ${fechaLarga(estudiante.fecha_liberacion)}<br><br>
                Revisa tu Constancia de Terminación en <a href="/modulos/estudiante/liberacion.html">Constancia de Terminación</a>.`;
        }
        const requisitos = [
            `Horas (${liberacion.horas_completas ? 'cumplido' : 'pendiente'}): ${estudiante.horas_acumuladas} / ${estudiante.horas_requeridas}${liberacion.horas_completas ? '' : ` (faltan ${liberacion.horas_faltantes})`}`,
            `Reportes aprobados (${liberacion.reportes_completos ? 'cumplido' : 'pendiente'}): ${liberacion.reportes_aprobados} / ${liberacion.reportes_totales}`
        ];
        const cierre = liberacion.elegible
            ? 'Ya cumples los requisitos. La oficina generará tu Constancia de Terminación.'
            : 'Cuando cumplas ambos requisitos, la oficina generará tu constancia.';
        return `<strong>Requisitos de liberación</strong><br><br>${requisitos.join('<br>')}<br><br>${cierre}`;
    },

    async contacto() {
        const config = await configService.obtener();
        return `<strong>Oficina de Servicio Social</strong><br><br>
            • Responsable: ${esc(config.firmante_nombre)}<br>
            • Correo: ${esc(config.contacto_correo)}<br>
            • Teléfono: ${esc(config.contacto_telefono)}<br>
            • Horario: ${esc(config.contacto_horario)}<br><br>
            También puedes escribir aquí tu duda: si no tengo la respuesta, la envío a la oficina.`;
    },

    async faq() {
        const config = await configService.obtener();
        return `<strong>Preguntas frecuentes</strong><br><br>
            <strong>¿Cuántas horas debo completar?</strong><br>
            Las horas reglamentarias de tu programa; las ves en "Mi estatus".<br><br>
            <strong>¿Cada cuándo entrego reportes?</strong><br>
            Cada bimestre, antes de la fecha límite que marca el calendario.<br><br>
            <strong>¿En qué formato?</strong><br>
            PDF o DOCX, de máximo ${esc(config.tamano_maximo_mb)} MB.<br><br>
            <strong>¿Cuándo cuentan mis horas?</strong><br>
            Cuando la oficina aprueba el reporte en el que las reportaste.<br><br>
            <strong>¿Y si apruebo todos mis reportes sin completar las horas?</strong><br>
            El sistema te asigna un reporte adicional, y así hasta que completes tus horas.<br><br>
            <strong>¿Qué pasa si me lo devuelven?</strong><br>
            Corriges lo que indican las observaciones y subes una nueva versión.`;
    },

    async mis_consultas(usuario) {
        const { rows } = await db.query(
            `SELECT id, pregunta, respuesta, estatus FROM consultas_chatbot
             WHERE estudiante_id = $1 ORDER BY creado_en DESC LIMIT 5`,
            [usuario.estudiante_id]
        );
        await db.query(
            `UPDATE consultas_chatbot SET vista = true WHERE estudiante_id = $1 AND estatus = 'respondida'`,
            [usuario.estudiante_id]
        );
        if (!rows.length) return 'No has enviado consultas a la oficina.';
        const lineas = rows.map((c) => `<strong>Tú:</strong> ${esc(c.pregunta)}<br>${
            c.estatus === 'respondida'
                ? `<strong>Oficina:</strong> ${esc(c.respuesta)}`
                : '<em>Pendiente de respuesta</em>'
        }`);
        return `<strong>Tus consultas a la oficina</strong><br><br>${lineas.join('<br><br>')}`;
    }
};

const RESPUESTAS_FIJAS = {
    formato: `<strong>Contenido del reporte bimestral</strong><br><br>
        Tu reporte debe incluir:<br>
        • Datos generales del estudiante y del programa<br>
        • Descripción de las actividades realizadas<br>
        • Horas invertidas por actividad<br>
        • Evidencias (fotografías, documentos)<br><br>
        Solo se aceptan archivos PDF o DOCX.`,
    subir: `<strong>¿Cómo subir tu reporte?</strong><br><br>
        1. Entra a <a href="/modulos/estudiante/mis-reportes.html">Mis Reportes</a><br>
        2. Ubica el bimestre correspondiente<br>
        3. Captura las horas que cubre el reporte<br>
        4. Selecciona tu archivo PDF o DOCX y confirma<br><br>
        La oficina recibe un aviso en cuanto lo subes.`,
    revision: `<strong>Revisión y observaciones</strong><br><br>
        Tu reporte pasa por estos estados:<br>
        • Entregado → En revisión → Aprobado<br>
        • Si requiere cambios queda Con observaciones<br><br>
        Recibes un correo con el resultado. Si tiene observaciones, corrige y sube una nueva versión en "Mis Reportes".`,
    actividades: `<strong>Actividades válidas</strong><br><br>
        • Vinculación comunitaria<br>
        • Proyectos de desarrollo social<br>
        • Asesorías académicas<br>
        • Talleres y capacitaciones<br>
        • Apoyo en programas institucionales<br><br>
        Consulta con la oficina antes de iniciar una actividad no listada.`,
    prorroga: `<strong>Entregas fuera de tiempo</strong><br><br>
        Puedes subir tu reporte después de la fecha límite, pero queda marcado como extemporáneo.<br><br>
        Si necesitas una prórroga, solicítala a la oficina con una justificación antes de que venza el plazo.`,
    documentos: `<strong>Documentos de solicitud</strong><br><br>
        La solicitud, la carta compromiso, el plan de trabajo y la carta de asignación se llenan en línea:<br><br>
        1. Entra a <a href="/modulos/estudiante/solicitud.html">Solicitud y Documentos</a><br>
        2. Captura tus datos una sola vez<br>
        3. El sistema genera los formatos y los envía a revisión<br><br>
        Después puedes imprimirlos para recabar firmas y sellos.`,
    saludo: '¡Hola! Elige una opción del menú o escribe tu pregunta.',
    gracias: '¡Con gusto! Aquí estoy si necesitas algo más.'
};

const respuestasAdministrador = {
    async pendientes() {
        const { rows } = await db.query(
            `SELECT e.nombre, a.titulo, en.estatus, to_char(en.fecha_entrega, 'DD/MM/YYYY') AS fecha
             FROM entregas en
             JOIN estudiantes e ON e.id = en.estudiante_id
             JOIN actividades a ON a.id = en.actividad_id
             WHERE en.estatus IN ('entregado', 'en_revision', 'firmas_entregadas')
             ORDER BY en.fecha_entrega LIMIT 8`
        );
        if (!rows.length) return 'No hay reportes pendientes de revisión.';
        const lineas = rows.map((r) => `• ${esc(r.nombre)} — ${esc(r.titulo)} (${r.fecha})`);
        return `<strong>Reportes por revisar (${rows.length})</strong><br><br>${lineas.join('<br>')}<br><br>
            Ábrelos en <a href="/modulos/personal/revisar-reportes.html">Revisar Reportes</a>.`;
    },

    async rezago() {
        const filas = await expediente.estudiantesConRezago();
        if (!filas.length) return 'Ningún estudiante activo tiene reportes vencidos.';
        const lineas = filas.slice(0, 8).map((f) =>
            `• ${esc(f.nombre)} (${esc(f.numero_control)}) — ${esc(f.actividad)}, vencido hace ${f.dias_vencido} día(s)`);
        return `<strong>Estudiantes con rezago (${filas.length})</strong><br><br>${lineas.join('<br>')}<br><br>
            Envíales un recordatorio desde <a href="/modulos/personal/notificaciones.html">Notificaciones</a>.`;
    },

    async indicadores() {
        const { rows } = await db.query(
            `SELECT
                (SELECT COUNT(*) FROM estudiantes WHERE estado = 'Activo')::int AS activos,
                (SELECT COUNT(*) FROM estudiantes WHERE estado = 'Liberado')::int AS liberados,
                (SELECT COUNT(*) FROM entregas)::int AS recibidos,
                (SELECT COUNT(*) FROM entregas WHERE estatus = 'aprobado')::int AS aprobados,
                (SELECT COUNT(*) FROM entregas WHERE estatus IN ('entregado', 'en_revision', 'firmas_entregadas'))::int AS pendientes`
        );
        const i = rows[0];
        return `<strong>Indicadores del periodo</strong><br><br>
            • Estudiantes activos: ${i.activos}<br>
            • Estudiantes liberados: ${i.liberados}<br>
            • Reportes recibidos: ${i.recibidos}<br>
            • Reportes aprobados: ${i.aprobados}<br>
            • Pendientes de revisión: ${i.pendientes}<br><br>
            Exporta el detalle en <a href="/modulos/personal/generar-reportes.html">Generar Reportes</a>.`;
    },

    async consultas() {
        const { rows } = await db.query(
            `SELECT e.nombre, c.pregunta FROM consultas_chatbot c
             JOIN estudiantes e ON e.id = c.estudiante_id
             WHERE c.estatus = 'pendiente' ORDER BY c.creado_en LIMIT 5`
        );
        if (!rows.length) return 'No hay consultas de estudiantes sin responder.';
        const lineas = rows.map((c) => `• <strong>${esc(c.nombre)}:</strong> ${esc(c.pregunta)}`);
        return `<strong>Consultas sin responder (${rows.length})</strong><br><br>${lineas.join('<br>')}<br><br>
            Respóndelas en <a href="/modulos/personal/notificaciones.html">Notificaciones</a>.`;
    },

    async liberables() {
        const { rows } = await db.query(
            `SELECT e.nombre, e.numero_control FROM estudiantes e
             WHERE e.estado = 'Activo' AND e.horas_acumuladas >= e.horas_requeridas
               AND NOT EXISTS (
                   SELECT 1 FROM actividades a
                   LEFT JOIN entregas en ON en.actividad_id = a.id AND en.estudiante_id = e.id
                   WHERE a.periodo_id = e.periodo_id AND a.tipo = 'reporte_bimestral' AND (a.estudiante_id IS NULL OR a.estudiante_id = e.id)
                     AND (en.id IS NULL OR en.estatus <> 'aprobado'))
             ORDER BY e.nombre`
        );
        if (!rows.length) return 'Por ahora ningún estudiante cumple todos los requisitos de liberación.';
        const lineas = rows.map((e) => `• ${esc(e.nombre)} (${esc(e.numero_control)})`);
        return `<strong>Listos para liberación (${rows.length})</strong><br><br>${lineas.join('<br>')}<br><br>
            Genera sus constancias en <a href="/modulos/personal/cartas-liberacion.html">Constancia de Terminación</a>.`;
    },

    async ayuda_admin() {
        return `<strong>¿Cómo hago...?</strong><br><br>
            • <strong>Registrar un estudiante:</strong> <a href="/modulos/personal/registrar-estudiante.html">Registrar Estudiante</a><br>
            • <strong>Aprobar o devolver un reporte:</strong> <a href="/modulos/personal/revisar-reportes.html">Revisar Reportes</a><br>
            • <strong>Cambiar fechas límite:</strong> <a href="/modulos/personal/configuracion.html">Configuración</a><br>
            • <strong>Publicar un aviso o enviar correos:</strong> <a href="/modulos/personal/notificaciones.html">Notificaciones</a><br>
            • <strong>Descargar listas:</strong> <a href="/modulos/personal/generar-reportes.html">Generar Reportes</a><br>
            • <strong>Liberar a un estudiante:</strong> <a href="/modulos/personal/cartas-liberacion.html">Constancia de Terminación</a>`;
    }
};

function buscarOpcion(rol, texto) {
    const limpio = normalizar(texto);
    const regla = REGLAS[rol].find(([, claves]) => claves.some((clave) => limpio.includes(clave)));
    return regla ? regla[0] : null;
}

async function canalizarConsulta(usuario, texto) {
    const pregunta = String(texto).trim().slice(0, 500);
    const { rows } = await db.query(
        'INSERT INTO consultas_chatbot (estudiante_id, pregunta) VALUES ($1, $2) RETURNING id',
        [usuario.estudiante_id, pregunta]
    );
    await notificarOficina({
        asunto: 'Nueva consulta de un estudiante en el chatbot',
        mensaje: `${usuario.nombre} preguntó:\n\n"${pregunta}"\n\nResponde desde el módulo de Notificaciones del sistema.`,
        tipo: 'consulta',
        referenciaId: rows[0].id
    });
    return `No tengo una respuesta para eso, así que <strong>envié tu consulta a la Oficina de Servicio Social</strong>.<br><br>
        Cuando te respondan lo verás aquí, en la opción <strong>"Mis consultas"</strong>.`;
}

async function responder(usuario, { opcion, texto }) {
    const rol = usuario.rol;
    const menu = opciones(MENU[rol]);
    let clave = opcion;

    if (!clave) {
        if (normalizar(texto).length < 3) {
            return { html: 'Escribe tu pregunta o elige una opción del menú.', opciones: menu };
        }
        clave = buscarOpcion(rol, texto);
        if (!clave) {
            if (rol === 'estudiante') {
                return { html: await canalizarConsulta(usuario, texto), opciones: menu, canalizada: true };
            }
            return { html: 'No encontré información sobre eso. Elige una opción del menú.', opciones: menu };
        }
    }

    if (clave === 'menu') return { html: '¿En qué más te ayudo?', opciones: menu };

    if (rol === 'estudiante' && clave === 'entregas') {
        return { html: '¿Qué necesitas saber sobre tus entregas?', opciones: opciones(SUBMENU_ENTREGAS) };
    }

    const dinamicas = rol === 'estudiante' ? respuestasEstudiante : respuestasAdministrador;
    if (dinamicas[clave]) return { html: await dinamicas[clave](usuario), opciones: menu };

    if (RESPUESTAS_FIJAS[clave] && (rol === 'estudiante' || ['saludo', 'gracias'].includes(clave))) {
        const enSubmenu = SUBMENU_ENTREGAS.some(([c]) => c === clave);
        return { html: RESPUESTAS_FIJAS[clave], opciones: enSubmenu ? opciones(SUBMENU_ENTREGAS) : menu };
    }

    return { html: 'Opción no disponible.', opciones: menu };
}

async function notificacionesNuevas(estudianteId) {
    const { rows } = await db.query(
        `WITH visto AS (SELECT COALESCE(chatbot_visto_en, '-infinity'::timestamptz) AS en FROM estudiantes WHERE id = $1)
         SELECT asunto, mensaje, tipo, fecha FROM (
             SELECT n.asunto, n.mensaje, n.tipo, n.fecha_envio AS fecha FROM notificaciones n
             WHERE n.estudiante_id = $1 AND n.tipo <> 'aviso' AND NOT n.leida
             UNION ALL
             SELECT av.titulo, av.contenido, 'aviso', av.fecha_publicacion FROM avisos av
             WHERE NOT EXISTS (SELECT 1 FROM avisos_leidos al WHERE al.aviso_id = av.id AND al.estudiante_id = $1)
         ) x, visto WHERE x.fecha > visto.en
         ORDER BY fecha DESC LIMIT 10`,
        [estudianteId]
    );
    return rows;
}

async function sinLeerEstudiante(estudianteId) {
    const { rows } = await db.query(
        `SELECT asunto, mensaje, tipo, fecha FROM (
             SELECT n.asunto, n.mensaje, n.tipo, n.fecha_envio AS fecha FROM notificaciones n
             WHERE n.estudiante_id = $1 AND n.tipo <> 'aviso' AND NOT n.leida
             UNION ALL
             SELECT av.titulo, av.contenido, 'aviso', av.fecha_publicacion FROM avisos av
             WHERE NOT EXISTS (SELECT 1 FROM avisos_leidos al WHERE al.aviso_id = av.id AND al.estudiante_id = $1)
         ) x ORDER BY fecha DESC LIMIT 10`,
        [estudianteId]
    );
    return rows;
}

async function sinLeerPersonal(administradorId) {
    const { rows } = await db.query(
        `SELECT h.* FROM (
             SELECT COALESCE(lote, id::text) AS clave, MIN(asunto) AS asunto, MIN(mensaje) AS mensaje, MIN(tipo) AS tipo,
                    MIN(fecha_envio) AS fecha, COUNT(*)::int AS destinatarios, MIN(destinatario) AS destinatario,
                    bool_and(estudiante_id IS NULL) AS para_oficina
             FROM notificaciones GROUP BY COALESCE(lote, id::text)) h
         JOIN administradores a ON a.id = $1
         WHERE h.fecha > COALESCE(a.notificaciones_vistas_en, '-infinity'::timestamptz)
           AND NOT EXISTS (SELECT 1 FROM notificaciones_personal_leidas l WHERE l.administrador_id = $1 AND l.clave = h.clave)
         ORDER BY h.fecha DESC LIMIT 10`,
        [administradorId]
    );
    return rows.map((n) => ({
        asunto: n.asunto, tipo: n.tipo, fecha: n.fecha,
        mensaje: n.para_oficina ? n.mensaje
            : `Enviada a ${n.destinatarios > 1 ? `${n.destinatarios} estudiantes` : n.destinatario}: ${n.mensaje}`
    }));
}

const listaSinLeer = (lista) => (lista.length
    ? `<strong>Tienes ${lista.length} notificación(es) sin leer:</strong><br>
       ${lista.map((n) => `• <strong>${esc(n.asunto)}</strong><br><small>${esc(resumen(n.mensaje))}</small><br>`).join('')}
       Puedes verlas completas en la campana 🔔.<br><br>`
    : '');

async function recordatoriosDe(estudiante) {
    if (!estudiante || estudiante.estado !== 'Activo') return [];
    const config = await configService.obtener();
    const { rows } = await db.query(
        `SELECT a.titulo, a.tipo, to_char(a.fecha_limite, 'YYYY-MM-DD') AS fecha_limite,
                (a.fecha_limite - CURRENT_DATE) AS dias, en.estatus
         FROM actividades a
         LEFT JOIN entregas en ON en.actividad_id = a.id AND en.estudiante_id = $1
         WHERE a.periodo_id = $2 AND a.tipo IN ('solicitud', 'reporte_bimestral')
           AND (a.estudiante_id IS NULL OR a.estudiante_id = $1)
           AND (en.id IS NULL OR en.estatus IN ('con_observaciones', 'pendiente_firmas'))
           AND a.fecha_limite - CURRENT_DATE <= $3
         ORDER BY a.fecha_limite LIMIT 5`,
        [estudiante.id, estudiante.periodo_id, parseInt(config.dias_anticipacion, 10) || 10]
    );
    return rows;
}

const textoRecordatorio = (r) => {
    const que = r.estatus === 'pendiente_firmas' ? 'subir tus documentos firmados y sellados de'
        : r.estatus === 'con_observaciones' ? 'corregir' : 'entregar';
    const cuando = r.dias < 0 ? `venció hace ${-r.dias} día(s)` : r.dias === 0 ? 'vence hoy' : `vence en ${r.dias} día(s)`;
    return `Te falta ${que} "${r.titulo}": ${cuando} (${fechaLarga(r.fecha_limite)}).`;
};

const resumen = (texto, maximo = 220) => {
    const limpio = String(texto || '').replace(/\s+/g, ' ').trim();
    return limpio.length > maximo ? limpio.slice(0, maximo - 1) + '…' : limpio;
};

async function marcarVisto(usuario) {
    if (usuario.rol === 'estudiante') {
        await db.query('UPDATE estudiantes SET chatbot_visto_en = now() WHERE id = $1', [usuario.estudiante_id]);
    } else if (usuario.administrador_id) {
        await db.query('UPDATE administradores SET chatbot_visto_en = now() WHERE id = $1', [usuario.administrador_id]);
    }
}

async function avisosParaPersonal(administradorId) {
    const { rows } = await db.query(
        `SELECT n.asunto, n.mensaje, n.tipo, n.fecha_envio AS fecha
         FROM notificaciones n JOIN administradores a ON a.id = $1
         WHERE n.estudiante_id IS NULL
           AND n.fecha_envio > COALESCE(a.chatbot_visto_en, '-infinity'::timestamptz)
           AND n.fecha_envio > COALESCE(a.notificaciones_vistas_en, '-infinity'::timestamptz)
           AND NOT EXISTS (SELECT 1 FROM notificaciones_personal_leidas l
                           WHERE l.administrador_id = $1 AND l.clave = COALESCE(n.lote, n.id::text))
         ORDER BY n.fecha_envio DESC LIMIT 10`,
        [administradorId]
    );
    return rows;
}

async function porRevisar() {
    const { rows } = await db.query(
        `SELECT e.nombre, a.titulo, en.estatus, en.fecha_entrega
         FROM entregas en
         JOIN estudiantes e ON e.id = en.estudiante_id
         JOIN actividades a ON a.id = en.actividad_id
         WHERE en.estatus IN ('entregado', 'en_revision', 'firmas_entregadas')
         ORDER BY en.fecha_entrega LIMIT 5`
    );
    return rows;
}

// Estudiantes que ya pueden recibir su Tarjeta de Control (completaron horas, reportes aprobados, sin tarjeta)
async function tarjetaElegibles() {
    const { rows } = await db.query(
        `SELECT e.nombre FROM estudiantes e
         WHERE e.estado = 'Activo' AND e.horas_acumuladas >= e.horas_requeridas
           AND EXISTS (SELECT 1 FROM actividades a WHERE a.periodo_id = e.periodo_id AND a.tipo = 'reporte_bimestral' AND (a.estudiante_id IS NULL OR a.estudiante_id = e.id))
           AND NOT EXISTS (
               SELECT 1 FROM actividades a
               LEFT JOIN entregas en ON en.actividad_id = a.id AND en.estudiante_id = e.id
               WHERE a.periodo_id = e.periodo_id AND a.tipo = 'reporte_bimestral' AND (a.estudiante_id IS NULL OR a.estudiante_id = e.id)
                 AND (en.id IS NULL OR en.estatus <> 'aprobado'))
           AND NOT EXISTS (SELECT 1 FROM actividades a WHERE a.tipo = 'tarjeta_control' AND a.periodo_id = e.periodo_id AND a.estudiante_id = e.id AND NOT a.oculta)
         ORDER BY e.nombre LIMIT 5`);
    return rows.map((r) => r.nombre);
}

async function inicio(usuario) {
    const palabras = String(usuario.nombre || '').split(' ').filter(Boolean);
    const nombre = esc(palabras.find((palabra) => !palabra.endsWith('.')) || palabras[0] || '');
    let novedades = 0;
    let html;

    if (usuario.rol === 'estudiante') {
        const { rows } = await db.query(
            `SELECT COUNT(*)::int AS total FROM consultas_chatbot
             WHERE estudiante_id = $1 AND estatus = 'respondida' AND vista = false`,
            [usuario.estudiante_id]
        );
        const respondidas = rows[0].total;
        const nuevas = await notificacionesNuevas(usuario.estudiante_id);
        const sinLeer = await sinLeerEstudiante(usuario.estudiante_id);
        const recordatorios = await recordatoriosDe(await expediente.estudiantePorId(usuario.estudiante_id));
        novedades = respondidas + nuevas.length;

        const listaNuevas = listaSinLeer(sinLeer);
        const listaRecordatorios = recordatorios.length
            ? `<strong>Recordatorios:</strong><br>${recordatorios.map((r) => `• ${esc(textoRecordatorio(r))}<br>`).join('')}<br>`
            : '';
        html = `<strong>¡Hola, ${nombre}!</strong><br><br>
            ${listaNuevas}${listaRecordatorios}
            ${respondidas ? `La oficina respondió ${respondidas} consulta(s) tuya(s): revisa <strong>"Mis consultas"</strong>.<br><br>` : ''}
            Soy el chatbot del Servicio Social. Puedo decirte tu estatus, tus fechas límite y cómo hacer tus trámites.<br><br>
            Elige una opción o escribe tu pregunta `;

        const burbuja = nuevas.length
            ? (nuevas.length === 1 ? `Nueva notificación: ${resumen(nuevas[0].asunto, 80)}` : `Tienes ${nuevas.length} notificaciones nuevas de la oficina`)
            : recordatorios.length ? textoRecordatorio(recordatorios[0]) : '';
        return {
            html, opciones: opciones(MENU[usuario.rol]), novedades, burbuja,
            nuevas: nuevas.map((n) => ({ asunto: n.asunto, mensaje: resumen(n.mensaje), tipo: n.tipo, fecha: n.fecha })),
            sin_leer: sinLeer.length,
            recordatorios: recordatorios.map(textoRecordatorio)
        };
    } else {
        const { rows } = await db.query(
            `SELECT (SELECT COUNT(*) FROM consultas_chatbot WHERE estatus = 'pendiente')::int AS consultas,
                    (SELECT COUNT(*) FROM entregas WHERE estatus IN ('entregado', 'en_revision', 'firmas_entregadas'))::int AS pendientes`
        );
        novedades = rows[0].consultas + rows[0].pendientes;
        const nuevas = usuario.administrador_id ? await avisosParaPersonal(usuario.administrador_id) : [];
        const sinLeer = usuario.administrador_id ? await sinLeerPersonal(usuario.administrador_id) : [];
        const pendientes = await porRevisar();
        const QUE = { firmas_entregadas: 'subió sus documentos firmados', en_revision: 'en revisión', entregado: 'nueva entrega' };
        const elegiblesTarjeta = await tarjetaElegibles();
        const recordatorios = [
            ...pendientes.map((p) => `Falta revisar "${p.titulo}" de ${p.nombre} (${QUE[p.estatus] || 'pendiente'}).`),
            ...elegiblesTarjeta.map((n) => `${n} ya puede recibir su Tarjeta de Control: agrégala en "Actividades".`),
            ...(rows[0].consultas ? [`Hay ${rows[0].consultas} consulta(s) de estudiantes sin responder.`] : [])
        ];

        const listaNuevas = listaSinLeer(sinLeer);
        const faltan = rows[0].pendientes - pendientes.length;
        const listaPendientes = recordatorios.length
            ? `<strong>Te falta por revisar:</strong><br>${recordatorios.map((r) => `• ${esc(r)}<br>`).join('')}
               ${faltan > 0 ? `• …y ${faltan} entrega(s) más.<br>` : ''}
               Revísalas en <strong>"Revisar Reportes"</strong>.<br><br>`
            : '';
        html = `<strong>¡Hola, ${nombre}!</strong><br><br>
            ${listaNuevas}${listaPendientes}
            Soy el chatbot del Servicio Social. Ahora mismo hay:<br>
            • ${rows[0].pendientes} reporte(s) por revisar<br>
            • ${rows[0].consultas} consulta(s) de estudiantes sin responder<br><br>
            Elige una opción o escribe tu pregunta `;
        const burbuja = nuevas.length
            ? (nuevas.length === 1 ? `Nueva notificación: ${resumen(nuevas[0].asunto, 80)}` : `Tienes ${nuevas.length} notificaciones nuevas de los estudiantes`)
            : rows[0].pendientes ? `Tienes ${rows[0].pendientes} entrega(s) por revisar` : '';
        return {
            html, opciones: opciones(MENU[usuario.rol]), novedades, burbuja,
            nuevas: nuevas.map((n) => ({ asunto: n.asunto, mensaje: resumen(n.mensaje), tipo: n.tipo, fecha: n.fecha })),
            sin_leer: sinLeer.length,
            recordatorios
        };
    }
    return { html, opciones: opciones(MENU[usuario.rol]), novedades };
}

module.exports = { responder, inicio, marcarVisto };
