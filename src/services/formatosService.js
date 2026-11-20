
const DOCUMENTOS = {
    solicitud: { nombre: 'Solicitud de Servicio Social', codigo: 'TecNM-VI-PO-002-01' },
    carta_compromiso: { nombre: 'Carta Compromiso de Servicio Social', codigo: 'TecNM-VI-PO-002-02' },
    plan_trabajo: { nombre: 'Plan de Trabajo', codigo: 'ITTXO-VI-PO-002-03' },
    carta_asignacion: { nombre: 'Carta de Asignación de Servicio Social', codigo: 'TecNM-VI-PO-002-07' }
};

const TIPOS_PROGRAMA = [
    'Educación para adultos', 'Desarrollo de comunidad', 'Actividades deportivas', 'Actividades culturales',
    'Actividades cívicas', 'Desarrollo Sustentable', 'Apoyo a la salud', 'Medio ambiente', 'Otros'
];

const TIPOS_ACTIVIDADES = ['Administrativas', 'Técnicas', 'Asesoría', 'Investigación', 'Docentes', 'Otras'];

const S = 'solicitud';
const C = 'carta_compromiso';
const P = 'plan_trabajo';
const A = 'carta_asignacion';

const CAMPOS = [
    { seccion: 'Datos personales', clave: 'sexo', etiqueta: 'Sexo', tipo: 'opcion', opciones: ['Mujer', 'Hombre'], documentos: [S, A] },
    { seccion: 'Datos personales', clave: 'edad', etiqueta: 'Edad', tipo: 'numero', minimo: 15, maximo: 99, documentos: [A] },
    { seccion: 'Datos personales', clave: 'telefono', etiqueta: 'Teléfono', tipo: 'texto', maximo: 20, documentos: [S, C, A] },
    { seccion: 'Datos personales', clave: 'domicilio', etiqueta: 'Domicilio', tipo: 'texto', maximo: 200,
        ayuda: 'Calle y número, colonia, ciudad y estado', documentos: [S, C, A] },

    { seccion: 'Escolaridad', clave: 'periodo_escolar', etiqueta: 'Periodo en el que estás inscrito', tipo: 'texto', maximo: 60,
        ayuda: 'Ej: Agosto - Diciembre', documentos: [S] },
    { seccion: 'Escolaridad', clave: 'semestre', etiqueta: 'Semestre que cursas', tipo: 'texto', maximo: 30,
        ayuda: 'Ej: Noveno (o "Egresado")', documentos: [S, C, A] },
    { seccion: 'Escolaridad', clave: 'creditos', etiqueta: 'Número de créditos cubiertos', tipo: 'numero', minimo: 0, maximo: 400, documentos: [A] },

    { seccion: 'Datos del programa', clave: 'dependencia', etiqueta: 'Dependencia o instancia', tipo: 'texto', maximo: 200,
        ayuda: 'Donde realizarás el Servicio Social', documentos: [S, C, P] },
    { seccion: 'Datos del programa', clave: 'domicilio_dependencia', etiqueta: 'Domicilio de la dependencia', tipo: 'texto', maximo: 200, documentos: [C] },
    { seccion: 'Datos del programa', clave: 'titular_dependencia', etiqueta: 'Titular de la dependencia', tipo: 'texto', maximo: 150, documentos: [S] },
    { seccion: 'Datos del programa', clave: 'puesto_titular', etiqueta: 'Puesto del titular', tipo: 'texto', maximo: 100, documentos: [S] },
    { seccion: 'Datos del programa', clave: 'responsable_programa', etiqueta: 'Responsable del programa', tipo: 'texto', maximo: 150, documentos: [C, A] },
    { seccion: 'Datos del programa', clave: 'programa', etiqueta: 'Nombre del programa', tipo: 'texto', maximo: 200, documentos: [S, P, A] },
    { seccion: 'Datos del programa', clave: 'objetivo', etiqueta: 'Objetivo del programa', tipo: 'parrafo', maximo: 600, documentos: [P, A] },
    { seccion: 'Datos del programa', clave: 'modalidad', etiqueta: 'Modalidad', tipo: 'opcion', opciones: ['Interno', 'Externo'], documentos: [S] },
    { seccion: 'Datos del programa', clave: 'fecha_inicio', etiqueta: 'Fecha de inicio', tipo: 'fecha', documentos: [S, C] },
    { seccion: 'Datos del programa', clave: 'fecha_termino', etiqueta: 'Fecha de terminación', tipo: 'fecha', documentos: [S, C] },
    { seccion: 'Datos del programa', clave: 'tipo_programa', etiqueta: 'Tipo de programa', tipo: 'opcion', opciones: TIPOS_PROGRAMA, documentos: [S] },
    { seccion: 'Datos del programa', clave: 'tipo_actividades', etiqueta: 'Tipo de actividades', tipo: 'varias', opciones: TIPOS_ACTIVIDADES, documentos: [A] },
    { seccion: 'Datos del programa', clave: 'otras_actividades', etiqueta: 'Si marcaste "Otras", ¿cuáles?', tipo: 'texto', maximo: 100,
        opcional: true, documentos: [A] },
    { seccion: 'Datos del programa', clave: 'dentro_instalaciones', etiqueta: '¿Lo realizarás dentro de las instalaciones de la dependencia?',
        tipo: 'opcion', opciones: ['Sí', 'No'], documentos: [A] },
    { seccion: 'Datos del programa', clave: 'lugar', etiqueta: 'Si no es dentro de las instalaciones, ¿dónde lo realizarás?', tipo: 'texto', maximo: 200,
        opcional: true, ayuda: 'Solo si respondiste "No" a la pregunta anterior', documentos: [A] },
    { seccion: 'Datos del programa', clave: 'jefe_oficina', etiqueta: 'Jefe(a) de la Oficina de Servicio Social', tipo: 'texto', maximo: 150,
        ayuda: 'Nombre completo de quien encabeza la Oficina de Servicio Social', documentos: [A] },
    { seccion: 'Datos del programa', clave: 'ciudad', etiqueta: 'Ciudad donde firmas la carta compromiso', tipo: 'texto', maximo: 80, documentos: [C] },

    { seccion: 'Actividades', clave: 'actividades', etiqueta: 'Actividades a realizar', tipo: 'actividades', minimo: 4, maximo: 5, documentos: [S, P, A] }
];

const COLUMNAS_ACTIVIDAD = [
    { clave: 'actividad', etiqueta: 'Actividad', maximo: 200, documentos: [S, P, A] },
    { clave: 'descripcion', etiqueta: 'Descripción de la actividad', maximo: 300, documentos: [P] },
    { clave: 'periodo', etiqueta: 'Periodo de realización', maximo: 100, documentos: [P] },
    { clave: 'resultados', etiqueta: 'Resultados esperados', maximo: 300, documentos: [P] }
];

const usaAlguno = (campo, documentos) => campo.documentos.some((d) => documentos.includes(d));

const INSTRUCTIVO = {
    nombre: {
        [S]: [1, 'Escribir el nombre completo del alumno interesado en realizar el Servicio Social.'],
        [C]: [1, 'Anotará el nombre completo del prestante de Servicio Social.'],
        [P]: [9, 'Escribir el nombre y plasmar la firma del estudiante.'],
        [A]: [2, 'Anotar el nombre completo del prestante, iniciando por el apellido paterno, materno y nombre (s).']
    },
    numero_control: {
        [S]: [5, 'Anotar el número de control.'],
        [C]: [2, 'Anotará el número de control del alumno.'],
        [A]: [9, 'Escribir el número de control del prestante.']
    },
    carrera: {
        [S]: [6, 'Anotar la carrera en la cual se encuentra inscrito.'],
        [C]: [5, 'Anotará el nombre de la carrera en la que se encuentra inscrito el prestante de Servicio Social.'],
        [A]: [7, 'Escribir el nombre completo de la carrera que cursa.']
    },
    sexo: {
        [S]: [2, 'Indicar el sexo: H Hombre M Mujer.'],
        [A]: [4, 'Marcar con una “X” en el cuadro correspondiente el sexo del prestante.']
    },
    edad: { [A]: [3, 'Escribir con dígitos la edad del prestante.'] },
    telefono: {
        [S]: [3, 'Anotar el número de teléfono particular.'],
        [C]: [4, 'Anotará el teléfono particular del prestante de Servicio Social.'],
        [A]: [6, 'Anotar el número telefónico donde se pueda localizar al prestante.']
    },
    domicilio: {
        [S]: [4, 'Anotar el domicilio particular.'],
        [C]: [3, 'Anotará el domicilio del prestante de Servicio Social.'],
        [A]: [5, 'Escribir el domicilio, éste deberá incluir calle, número, colonia, ciudad y estado.']
    },
    periodo_escolar: { [S]: [7, 'Anotar el periodo en el cual está inscrito.'] },
    semestre: {
        [S]: [8, 'Anotar el semestre que se encuentra cursando actualmente.'],
        [C]: [6, 'Anotará el semestre en que se encuentra actualmente inscrito.'],
        [A]: [8, 'Anotar el semestre que cursa el prestante, para el caso de que éste haya concluido sus estudios, anotar la palabra egresado.']
    },
    creditos: { [A]: [10, 'Indicar el número de créditos cubiertos.'] },
    dependencia: {
        [S]: [9, 'Anotar el nombre de la dependencia en la que se pretende realizar el Servicio Social.'],
        [C]: [7, 'Anotará el nombre de la dependencia u organismo donde se encuentra el alumno prestando el Servicio Social.'],
        [P]: [1, 'Anotar el nombre de la institución o dependencia en la cual se está prestando el servicio social.']
    },
    domicilio_dependencia: { [C]: [8, 'Anotará el domicilio particular de la dependencia.'] },
    titular_dependencia: { [S]: [10, 'Anotar el nombre completo del titular de la dependencia.'] },
    puesto_titular: { [S]: [11, 'Anotar el nombre del puesto.'] },
    responsable_programa: {
        [C]: [9, 'Anotará el nombre del responsable del programa del organismo.'],
        [P]: [10, 'Escribir el nombre y plasmar la firma y sello del responsable del programa.'],
        [A]: [17, 'Anotar el nombre del responsable del programa en la Institución.']
    },
    programa: {
        [S]: [12, 'Anotar el nombre del programa.'],
        [P]: [2, 'Anotar el nombre del programa en el que el estudiante está participando.'],
        [A]: [11, 'Anotar el nombre del programa de servicio que desarrollará en la dependencia u organismo.']
    },
    objetivo: {
        [P]: [4, 'Anotar el objetivo del programa en el que se participará.'],
        [A]: [12, 'Indicar el objetivo del programa de servicio social a desarrollar en la dependencia u organismo.']
    },
    modalidad: { [S]: [13, 'Anotar la modalidad en la que se realizará el Servicio Social (interno ó externo).'] },
    fecha_inicio: {
        [S]: [14, 'Anotar la fecha de inicio.'],
        [C]: [10, 'Anotará la fecha en la que inicio el prestante el Servicio Social.']
    },
    fecha_termino: {
        [S]: [15, 'Anotar la fecha de terminación.'],
        [C]: [11, 'Anotará la fecha en la que se da por terminada la prestación del Servicio Social.']
    },
    tipo_programa: { [S]: [17, 'Marcar con una X el tipo de programa en el que le interesa participar.'] },
    tipo_actividades: { [A]: [14, 'Marcar con una “X” en el paréntesis el tipo de actividades que ejecutará el prestante de servicio social.'] },
    dentro_instalaciones: {
        [A]: [15, 'Marcar con una “X” en el cuadro correspondiente si el prestante realizará sus actividades dentro o fuera de las instalaciones de la dependencia.']
    },
    lugar: {
        [A]: [16, 'En caso de que no realice sus actividades de servicio social dentro de las instalaciones de la dependencia, anotar el lugar en donde las realizará.']
    },
    jefe_oficina: { [A]: [18, 'Anotar el nombre del Jefe de la Oficina del Servicio Social.'] },
    ciudad: { [C]: [12, 'Anotará el nombre de la Ciudad en la cual se encuentra el Instituto Tecnológico.'] },
    actividades: {
        [S]: [16, 'Anotar las actividades que se realizarán.'],
        [A]: [13, 'Anotar a manera de listado las actividades que desarrollará el prestante de servicio social.']
    },
    'actividades.actividad': { [P]: [5, 'Anotar el nombre de la actividad que se desarrollará.'] },
    'actividades.descripcion': { [P]: [6, 'Describir detalladamente la actividad que se realizará.'] },
    'actividades.periodo': { [P]: [7, 'Anotar el periodo de realización de la actividad que se desarrollará.'] },
    'actividades.resultados': { [P]: [8, 'Escribir los resultados esperados al término de la actividad.'] }
};

const NOMBRE_CORTO = { [S]: 'Solicitud', [C]: 'Carta compromiso', [P]: 'Plan de trabajo', [A]: 'Carta de asignación' };

function instruccionesDe(clave, documentos) {
    return Object.keys(DOCUMENTOS)
        .filter((doc) => documentos.includes(doc) && INSTRUCTIVO[clave] && INSTRUCTIVO[clave][doc])
        .map((doc) => ({ documento: NOMBRE_CORTO[doc], numero: INSTRUCTIVO[clave][doc][0], texto: INSTRUCTIVO[clave][doc][1] }));
}

function leerDocumentos(valor) {
    const lista = Array.isArray(valor) ? valor : String(valor || '').split(',');
    return Object.keys(DOCUMENTOS).filter((clave) => lista.includes(clave));
}

function camposPara(documentos) {
    return CAMPOS.filter((campo) => usaAlguno(campo, documentos)).map((campo) => ({
        ...campo,
        instrucciones: instruccionesDe(campo.clave, documentos),
        ...(campo.tipo === 'actividades' ? {
            columnas: COLUMNAS_ACTIVIDAD.filter((columna) => usaAlguno(columna, documentos))
                .map((columna) => ({ ...columna, instrucciones: instruccionesDe(`actividades.${columna.clave}`, documentos) }))
        } : {})
    }));
}

const instruccionesFijas = (documentos) => ({
    nombre: instruccionesDe('nombre', documentos),
    numero_control: instruccionesDe('numero_control', documentos),
    carrera: instruccionesDe('carrera', documentos)
});

const limpio = (valor, maximo) => String(valor ?? '').trim().slice(0, maximo);
const esFecha = (valor) => /^\d{4}-\d{2}-\d{2}$/.test(String(valor || '')) && !Number.isNaN(Date.parse(valor));

function validar(entrada, documentos) {
    const datos = {};
    const fuente = entrada && typeof entrada === 'object' ? entrada : {};

    for (const campo of camposPara(documentos)) {
        const valor = fuente[campo.clave];
        const falta = `Falta el dato "${campo.etiqueta}"`;

        if (campo.tipo === 'texto' || campo.tipo === 'parrafo') {
            const texto = limpio(valor, campo.maximo);
            if (!texto && !campo.opcional) return { error: falta };
            datos[campo.clave] = texto;
        } else if (campo.tipo === 'numero') {
            const numero = parseInt(valor, 10);
            if (!Number.isInteger(numero) || numero < campo.minimo || numero > campo.maximo) {
                return { error: `"${campo.etiqueta}" debe estar entre ${campo.minimo} y ${campo.maximo}` };
            }
            datos[campo.clave] = numero;
        } else if (campo.tipo === 'fecha') {
            if (!esFecha(valor)) return { error: falta };
            datos[campo.clave] = valor;
        } else if (campo.tipo === 'opcion') {
            if (!campo.opciones.includes(valor)) return { error: falta };
            datos[campo.clave] = valor;
        } else if (campo.tipo === 'varias') {
            const elegidas = campo.opciones.filter((opcion) => Array.isArray(valor) && valor.includes(opcion));
            if (!elegidas.length) return { error: `Marca al menos una opción en "${campo.etiqueta}"` };
            datos[campo.clave] = elegidas;
        } else if (campo.tipo === 'actividades') {
            const filas = (Array.isArray(valor) ? valor : []).map((fila) => {
                const limpia = {};
                campo.columnas.forEach((columna) => { limpia[columna.clave] = limpio(fila && fila[columna.clave], columna.maximo); });
                return limpia;
            }).filter((fila) => Object.values(fila).some(Boolean));

            if (filas.length < campo.minimo) return { error: `Registra mínimo ${campo.minimo} actividades (máximo ${campo.maximo})` };
            if (filas.length > campo.maximo) return { error: `Puedes registrar máximo ${campo.maximo} actividades` };
            const incompleta = filas.findIndex((fila) => campo.columnas.some((columna) => !fila[columna.clave]));
            if (incompleta >= 0) return { error: `Completa todos los datos de la actividad ${incompleta + 1}` };
            datos[campo.clave] = filas;
        }
    }

    if (datos.fecha_inicio && datos.fecha_termino && datos.fecha_termino <= datos.fecha_inicio) {
        return { error: 'La fecha de terminación debe ser posterior a la de inicio' };
    }
    if (datos.dentro_instalaciones === 'No' && !datos.lugar) {
        return { error: 'Indica el lugar donde realizarás tu servicio social' };
    }
    if (datos.tipo_actividades && datos.tipo_actividades.includes('Otras') && !datos.otras_actividades) {
        return { error: 'Indica cuáles son las otras actividades' };
    }
    return { datos };
}

const catalogo = () => Object.entries(DOCUMENTOS).map(([clave, documento]) => ({ clave, ...documento }));

const llevaFoto = (documentos) => documentos.includes(S) || documentos.includes(A);

module.exports = { DOCUMENTOS, catalogo, leerDocumentos, camposPara, instruccionesFijas, llevaFoto, validar };
