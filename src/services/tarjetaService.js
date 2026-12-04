const db = require('../config/db');

// Nombre "apellido paterno, materno y nombre(s)": toma las dos últimas palabras como apellidos
function apellidosPrimero(nombre) {
    const partes = String(nombre || '').trim().split(/\s+/);
    if (partes.length < 3) return partes.slice().reverse().join(' ');
    return [...partes.slice(-2), ...partes.slice(0, -2)].join(' ');
}

const fechaCorta = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
// "18 DE AGOSTO DE 2025"
function fechaLargaMay(iso) {
    if (!iso) return '';
    const [a, m, d] = iso.split('-');
    return `${parseInt(d, 10)} DE ${MESES[parseInt(m, 10) - 1].toUpperCase()} DE ${a}`;
}

// Una fila por cada reporte (su periodo y las horas), con el mismo programa y dependencia
async function filasReportes(estudianteId, programa, dependencia) {
    const { rows } = await db.query(
        `SELECT to_char(en.periodo_inicio, 'YYYY-MM-DD') AS inicio, to_char(en.periodo_fin, 'YYYY-MM-DD') AS fin,
                en.horas_reportadas AS horas
         FROM entregas en JOIN actividades a ON a.id = en.actividad_id
         WHERE en.estudiante_id = $1 AND a.tipo = 'reporte_bimestral'
           AND en.periodo_inicio IS NOT NULL AND en.horas_reportadas IS NOT NULL
         ORDER BY en.periodo_inicio`, [estudianteId]);
    const filas = rows.map((r) => ({
        inicio: fechaLargaMay(r.inicio), terminacion: fechaLargaMay(r.fin),
        programa, dependencia, horas: String(r.horas)
    }));
    const total = rows.reduce((s, r) => s + (r.horas || 0), 0);
    return { filas, total };
}

// Periodo del ciclo escolar según el mes de inicio (1-6: enero-junio; 7-12: julio-diciembre)
function cicloPorFecha(iso) {
    const mes = iso ? parseInt(iso.slice(5, 7), 10) : 0;
    return mes >= 1 && mes <= 6 ? 'enero_junio' : 'julio_diciembre';
}

// Datos de la solicitud aprobada del estudiante (o la más reciente con datos)
async function datosSolicitud(estudianteId) {
    const { rows } = await db.query(
        `SELECT en.datos FROM entregas en JOIN actividades a ON a.id = en.actividad_id
         WHERE en.estudiante_id = $1 AND a.tipo = 'solicitud' AND en.datos IS NOT NULL
         ORDER BY (en.estatus = 'aprobado') DESC, en.fecha_entrega DESC LIMIT 1`, [estudianteId]);
    return (rows[0] && rows[0].datos) || {};
}

// Fecha de terminación: fin del último reporte con periodo; si no, la fecha de término de la solicitud
async function fechaTerminacion(estudianteId, solicitud) {
    const { rows } = await db.query(
        `SELECT to_char(MAX(en.periodo_fin), 'YYYY-MM-DD') AS fin
         FROM entregas en JOIN actividades a ON a.id = en.actividad_id
         WHERE en.estudiante_id = $1 AND a.tipo = 'reporte_bimestral' AND en.periodo_fin IS NOT NULL`, [estudianteId]);
    return (rows[0] && rows[0].fin) || solicitud.fecha_termino || '';
}

// Documentos del CONTROL DE EXPEDIENTE (cada uno es una casilla que se marca con X)
const EXPEDIENTE_ITEMS = [
    { key: 'solicitud', label: 'Solicitud', ph: 'ce_solicitud' },
    { key: 'curso', label: 'Curso de inducción', ph: 'ce_curso' },
    { key: 'carta_aceptacion', label: 'Carta de aceptación', ph: 'ce_carta_aceptacion' },
    { key: 'plan', label: 'Plan de trabajo', ph: 'ce_plan' },
    { key: 'constancia_terminacion', label: 'Constancia de terminación', ph: 'ce_constancia_terminacion' },
    { key: 'reportes', label: 'Reportes bimestrales', ph: 'ce_reportes' },
    { key: 'reporte_final', label: 'Reporte final', ph: 'ce_reporte_final' },
    { key: 'eval_cualitativa', label: 'Evaluación cualitativa', ph: 'ce_eval_cualitativa' },
    { key: 'autoeval_cualitativa', label: 'Autoevaluación cualitativa', ph: 'ce_autoeval_cualitativa' },
    { key: 'eval_actividades', label: 'Evaluación de las actividades', ph: 'ce_eval_actividades' },
    { key: 'carta_terminacion', label: 'Carta de terminación', ph: 'ce_carta_terminacion' },
    { key: 'constancia_oficial', label: 'Constancia oficial', ph: 'ce_constancia_oficial' }
];
const EXPEDIENTE_KEYS = EXPEDIENTE_ITEMS.map((i) => i.key);

// Grupos de 3 cuadritos (se marcan con X; p. ej. cuántos reportes/evaluaciones se entregaron)
const EXPEDIENTE_GRUPOS = [
    { grupo: 'Reportes bimestrales', items: [{ key: 'rep1', ph: 'ce_rep1' }, { key: 'rep2', ph: 'ce_rep2' }, { key: 'rep3', ph: 'ce_rep3' }] },
    { grupo: 'Evaluación cualitativa', items: [{ key: 'eval1', ph: 'ce_eval1' }, { key: 'eval2', ph: 'ce_eval2' }, { key: 'eval3', ph: 'ce_eval3' }] },
    { grupo: 'Autoevaluación cualitativa', items: [{ key: 'auto1', ph: 'ce_auto1' }, { key: 'auto2', ph: 'ce_auto2' }, { key: 'auto3', ph: 'ce_auto3' }] }
];
const EXTRA_ITEMS = EXPEDIENTE_GRUPOS.flatMap((g) => g.items);
const EXTRA_KEYS = EXTRA_ITEMS.map((i) => i.key);
const TODAS_CASILLAS = [...EXPEDIENTE_KEYS, ...EXTRA_KEYS];

// Cuadros de FECHA (texto)
const FECHAS = [
    { key: 'fecha_carta', ph: 'ce_fecha_carta', label: 'Fecha de la carta de terminación' },
    { key: 'fecha_constancia', ph: 'ce_fecha_constancia', label: 'Fecha de la constancia oficial' }
];
const FECHA_KEYS = FECHAS.map((f) => f.key);

// Marca por omisión: lo que el sistema ya sabe que el alumno entregó (el resto lo elige él)
async function expedienteDefault(estudianteId) {
    const sol = (await db.query(
        `SELECT 1 FROM entregas en JOIN actividades a ON a.id = en.actividad_id
         WHERE en.estudiante_id = $1 AND a.tipo = 'solicitud' AND en.estatus = 'aprobado' LIMIT 1`, [estudianteId])).rowCount > 0;
    const reportes = (await db.query(
        `SELECT 1 FROM entregas en JOIN actividades a ON a.id = en.actividad_id
         WHERE en.estudiante_id = $1 AND a.tipo = 'reporte_bimestral' AND en.estatus = 'aprobado' LIMIT 1`, [estudianteId])).rowCount > 0;
    const marcado = {};
    for (const k of EXPEDIENTE_KEYS) marcado[k] = false;
    marcado.solicitud = sol;
    marcado.plan = sol;
    marcado.reportes = reportes;
    return marcado;
}

// Arma lo que el estudiante ve en el formulario (casi todo precargado; confirma y completa lo que falte)
async function datosFormulario(estudiante) {
    const solicitud = await datosSolicitud(estudiante.id);
    const inicio = solicitud.fecha_inicio || estudiante.fecha_inicio_solicitud || estudiante.fecha_inicio || '';
    return {
        automaticos: {
            nombre: apellidosPrimero(estudiante.nombre),
            edad: solicitud.edad ? String(solicitud.edad) : '',
            sexo: estudiante.sexo === 'Femenino' ? 'Mujer' : 'Hombre',
            domicilio: solicitud.domicilio || '',
            telefono: estudiante.telefono || solicitud.telefono || '',
            carrera: estudiante.carrera,
            semestre: solicitud.semestre || estudiante.semestre || '',
            numero_control: estudiante.numero_control,
            creditos: solicitud.creditos != null ? String(solicitud.creditos) : '',
            inicio: fechaCorta(inicio),
            terminacion: fechaCorta(await fechaTerminacion(estudiante.id, solicitud)),
            programa: estudiante.programa || '',
            dependencia: estudiante.dependencia || '',
            horas: String(estudiante.horas_requeridas)
        },
        periodo_ciclo: cicloPorFecha(inicio),
        expediente: await expedienteDefault(estudiante.id),
        expediente_items: EXPEDIENTE_ITEMS.map(({ key, label }) => ({ key, label })),
        expediente_grupos: EXPEDIENTE_GRUPOS,
        fechas_items: FECHAS.map(({ key, label }) => ({ key, label })),
        fechas: {}
    };
}

// Datos del encabezado que el alumno puede revisar y corregir (se precargan de su expediente)
const CAMPOS_EDITABLES = ['nombre', 'edad', 'sexo', 'domicilio', 'telefono', 'carrera', 'semestre',
    'numero_control', 'creditos', 'inicio', 'terminacion', 'programa', 'dependencia', 'horas'];

// Valida y limpia lo que captura el estudiante (periodo, observaciones y los datos que haya corregido)
function validar(entrada) {
    const datos = entrada || {};
    const ciclo = datos.periodo_ciclo;
    if (!['enero_junio', 'julio_diciembre'].includes(ciclo)) {
        return { error: 'Indica el periodo del ciclo escolar (Enero-Junio o Julio-Diciembre)' };
    }
    const limpio = { periodo_ciclo: ciclo, observaciones: String(datos.observaciones || '').trim().slice(0, 300) };
    for (const campo of CAMPOS_EDITABLES) {
        if (datos[campo] !== undefined) limpio[campo] = String(datos[campo]).trim().slice(0, 200);
    }
    if (datos.nombre !== undefined && !limpio.nombre) return { error: 'El nombre no puede quedar vacío' };
    // Casillas del expediente que marcó el alumno (incluye los 9 cuadritos; solo claves válidas)
    if (Array.isArray(datos.expediente)) {
        limpio.expediente = datos.expediente.filter((k) => TODAS_CASILLAS.includes(k));
    }
    // Fechas de carta de terminación y constancia oficial
    if (datos.fechas && typeof datos.fechas === 'object') {
        limpio.fechas = {};
        for (const k of FECHA_KEYS) {
            if (datos.fechas[k]) limpio.fechas[k] = String(datos.fechas[k]).trim().slice(0, 20);
        }
    }
    return { datos: limpio };
}

// Valores finales para generar el documento 002-06
async function valoresDocumento(estudiante, capturados) {
    const { automaticos, periodo_ciclo: cicloAuto } = await datosFormulario(estudiante);
    const cap = capturados || {};
    // Si el alumno corrigió algún dato, su valor manda sobre el automático
    for (const campo of CAMPOS_EDITABLES) {
        if (cap[campo] !== undefined && cap[campo] !== '') automaticos[campo] = cap[campo];
    }
    const ciclo = cap.periodo_ciclo || cicloAuto;
    // Expediente: lo que marcó el alumno; si no envió nada, lo que el sistema sabe por omisión
    const seleccion = await expedienteDefault(estudiante.id);
    for (const k of EXTRA_KEYS) seleccion[k] = false;
    if (Array.isArray(cap.expediente)) {
        for (const k of TODAS_CASILLAS) seleccion[k] = cap.expediente.includes(k);
    }
    const marcasExpediente = {};
    for (const it of [...EXPEDIENTE_ITEMS, ...EXTRA_ITEMS]) marcasExpediente[it.ph] = seleccion[it.key] ? 'X' : '';
    for (const f of FECHAS) marcasExpediente[f.ph] = cap.fechas && cap.fechas[f.key] ? fechaCorta(cap.fechas[f.key]) : '';
    const programa = (automaticos.programa || '').toUpperCase();
    const dependencia = (automaticos.dependencia || '').toUpperCase();
    let { filas, total } = await filasReportes(estudiante.id, programa, dependencia);
    // Si todavía no hay reportes con periodo, una sola fila con los datos de la solicitud
    if (!filas.length) {
        filas = [{ inicio: automaticos.inicio, terminacion: automaticos.terminacion, programa, dependencia, horas: automaticos.horas }];
        total = parseInt(automaticos.horas, 10) || '';
    }
    return {
        instituto: 'TLAXIACO',
        ...automaticos,
        filas,
        total_horas: String(total),
        sx_m: automaticos.sexo === 'Mujer' ? 'X' : '',
        sx_h: automaticos.sexo === 'Hombre' ? 'X' : '',
        per_ej: ciclo === 'enero_junio' ? 'X' : '',
        per_jd: ciclo === 'julio_diciembre' ? 'X' : '',
        ...marcasExpediente,
        observaciones: (capturados && capturados.observaciones) || ''
    };
}

module.exports = { datosFormulario, validar, valoresDocumento, CAMPOS_EDITABLES, EXPEDIENTE_KEYS, TODAS_CASILLAS, FECHA_KEYS };
