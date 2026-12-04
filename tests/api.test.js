
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PUERTO = 3987;
const BASE = `http://localhost:${PUERTO}/api`;
const carpetaArchivos = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-uploads-'));
const carpetaRespaldos = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-respaldos-'));

let servidor;
let salidaServidor = '';
const tokens = {};

async function api(ruta, { metodo = 'GET', token, cuerpo, formulario } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (cuerpo) headers['Content-Type'] = 'application/json';
    const respuesta = await fetch(BASE + ruta, {
        method: metodo,
        headers,
        body: formulario || (cuerpo ? JSON.stringify(cuerpo) : undefined)
    });
    const tipo = respuesta.headers.get('content-type') || '';
    const datos = tipo.includes('json') ? await respuesta.json() : await respuesta.arrayBuffer();
    return { estado: respuesta.status, datos, tipo };
}

const campana = async (token) => (await api('/estudiante/notificaciones', { token })).datos.notificaciones;

const login = (identifier, password, rol) =>
    api('/auth/login', { metodo: 'POST', cuerpo: { identifier, password, rol } });

function formularioEntrega(actividadId, horas, nombre, contenido) {
    const formulario = new FormData();
    formulario.append('actividad_id', String(actividadId));
    formulario.append('horas', String(horas));
    formulario.append('archivo', new Blob([contenido]), nombre);
    return formulario;
}

async function aprobarReporte(entregaId) {
    return api(`/admin/entregas/${entregaId}/revision`, {
        metodo: 'POST', token: tokens.admin, cuerpo: { resultado: 'aprobado' }
    });
}

before(async () => {
    servidor = spawn(process.execPath, ['server.js'], {
        cwd: path.join(__dirname, '..'),
        env: {
            ...process.env, PORT: String(PUERTO), NODE_ENV: 'test', DATA_DIR: 'memory',
            UPLOADS_DIR: carpetaArchivos, RESPALDOS_DIR: carpetaRespaldos, DATABASE_URL: '', SMTP_HOST: '', CLOUDINARY_URL: '', APP_URL: ''
        },
        stdio: ['ignore', 'pipe', 'ignore']
    });
    servidor.stdout.on('data', (parte) => { salidaServidor += parte; });
    for (let intento = 0; intento < 60; intento++) {
        try {
            if ((await fetch(BASE + '/health')).ok) break;
        } catch {
            await new Promise((r) => setTimeout(r, 500));
        }
    }
    tokens.antonia = (await login('21620233', '123456', 'estudiante')).datos.token;
    tokens.luis = (await login('21620245', '123456', 'estudiante')).datos.token;
    tokens.maria = (await login('21620267', '123456', 'estudiante')).datos.token;
    tokens.admin = (await login('coordinador', 'admin123', 'administrador')).datos.token;
});

after(() => {
    servidor.kill();
    fs.rmSync(carpetaArchivos, { recursive: true, force: true });
});

test('login acepta número de control, correo y usuario', async () => {
    assert.ok(tokens.antonia && tokens.admin);
    const porCorreo = await login('l21620233@tlaxiaco.tecnm.mx', '123456');
    assert.equal(porCorreo.estado, 200);
    assert.equal(porCorreo.datos.user.rol, 'estudiante');
    assert.equal(porCorreo.datos.user.password_hash, undefined);
});

test('login rechaza credenciales incorrectas con mensaje genérico', async () => {
    const malPassword = await login('21620233', 'incorrecta');
    const noExiste = await login('99999999', '123456');
    assert.equal(malPassword.estado, 401);
    assert.equal(noExiste.estado, 401);
    assert.equal(malPassword.datos.message, noExiste.datos.message);
});

test('un estudiante no puede entrar por el acceso del personal', async () => {
    assert.equal((await login('21620233', '123456', 'administrador')).estado, 401);
});

test('las rutas protegidas exigen token válido', async () => {
    assert.equal((await api('/estudiante/resumen')).estado, 401);
    assert.equal((await api('/estudiante/resumen', { token: 'token.falso.x' })).estado, 401);
});

test('cada rol solo accede a sus rutas', async () => {
    assert.equal((await api('/admin/estudiantes', { token: tokens.antonia })).estado, 403);
    assert.equal((await api('/estudiante/resumen', { token: tokens.admin })).estado, 403);
});

test('la búsqueda resiste inyección SQL', async () => {
    const r = await api(`/admin/estudiantes?busqueda=${encodeURIComponent("' OR 1=1 --")}`, { token: tokens.admin });
    assert.equal(r.estado, 200);
    assert.equal(r.datos.estudiantes.length, 0);
});

test('el resumen muestra horas y reportes reales', async () => {
    const { datos } = await api('/estudiante/resumen', { token: tokens.antonia });
    assert.equal(datos.estudiante.numero_control, '21620233');
    assert.equal(datos.estudiante.horas_acumuladas, 130);
    assert.equal(datos.bimestres.length, 4);
    assert.equal(datos.bimestres[0].estatus, 'aprobado');
    assert.equal(datos.bimestres[1].estatus, 'con_observaciones');
    assert.equal(datos.liberacion.elegible, false);
});

test('la carga rechaza formatos no permitidos y archivos disfrazados', async () => {
    const { datos } = await api('/estudiante/resumen', { token: tokens.antonia });
    const actividad = datos.bimestres[2].actividad_id;

    const ejecutable = await api('/estudiante/entregas', {
        metodo: 'POST', token: tokens.antonia, formulario: formularioEntrega(actividad, 100, 'virus.exe', 'MZ...')
    });
    assert.equal(ejecutable.estado, 400);

    const disfrazado = await api('/estudiante/entregas', {
        metodo: 'POST', token: tokens.antonia, formulario: formularioEntrega(actividad, 100, 'reporte.pdf', 'esto no es un PDF')
    });
    assert.equal(disfrazado.estado, 400);
});

test('flujo completo: entregar, revisar con observaciones, corregir y aprobar', async () => {
    const resumen = (await api('/estudiante/resumen', { token: tokens.antonia })).datos;
    const actividad = resumen.bimestres[2].actividad_id;

    const entrega = await api('/estudiante/entregas', {
        metodo: 'POST', token: tokens.antonia,
        formulario: formularioEntrega(actividad, 120, 'Reporte_Bimestre3.pdf', '%PDF-1.4 contenido de prueba')
    });
    assert.equal(entrega.estado, 201);
    const id = entrega.datos.entrega_id;

    assert.equal((await api(`/archivos/${id}`, { token: tokens.luis })).estado, 404);

    const archivo = await api(`/archivos/${id}`, { token: tokens.admin });
    assert.equal(archivo.estado, 200);
    assert.match(archivo.tipo, /pdf/);

    const reemplazo = await api('/estudiante/entregas', {
        metodo: 'POST', token: tokens.antonia,
        formulario: formularioEntrega(actividad, 120, 'otro.pdf', '%PDF-1.4 otro')
    });
    assert.equal(reemplazo.estado, 409);

    const sinComentarios = await api(`/admin/entregas/${id}/revision`, {
        metodo: 'POST', token: tokens.admin, cuerpo: { resultado: 'con_observaciones' }
    });
    assert.equal(sinComentarios.estado, 400);

    const devuelto = await api(`/admin/entregas/${id}/revision`, {
        metodo: 'POST', token: tokens.admin, cuerpo: { resultado: 'con_observaciones', comentarios: 'Faltan evidencias' }
    });
    assert.equal(devuelto.estado, 200);

    const version2 = await api('/estudiante/entregas', {
        metodo: 'POST', token: tokens.antonia,
        formulario: formularioEntrega(actividad, 120, 'Reporte_Bimestre3_v2.pdf', '%PDF-1.4 corregido')
    });
    assert.equal(version2.estado, 201);
    assert.equal(version2.datos.version, 2);

    const aprobado = await api(`/admin/entregas/${id}/revision`, {
        metodo: 'POST', token: tokens.admin, cuerpo: { resultado: 'aprobado' }
    });
    assert.equal(aprobado.estado, 200);
    const sinFisica = (await api('/admin/entregas?bimestre=3', { token: tokens.admin })).datos.entregas.find((e) => e.id === id);
    assert.equal(sinFisica.entrega_fisica, null, 'el reporte no registra entrega física');
    assert.ok(!(await campana(tokens.antonia)).some((n) => /recolectar firma y sello/.test(n.asunto) && /Bimestre/.test(n.asunto)));

    const despues = (await api('/estudiante/resumen', { token: tokens.antonia })).datos;
    assert.equal(despues.estudiante.horas_acumuladas, 250);
    assert.equal(despues.bimestres[2].estatus, 'aprobado');
    assert.ok((await campana(tokens.antonia)).some((n) => n.tipo === 'revision'));

    const expediente = (await api(`/admin/estudiantes/${resumen.estudiante.id}`, { token: tokens.admin })).datos;
    assert.equal(expediente.revisiones.filter((r) => r.entrega_id === id).length, 2);

    const repetida = await api(`/admin/entregas/${id}/revision`, {
        metodo: 'POST', token: tokens.admin, cuerpo: { resultado: 'aprobado' }
    });
    assert.equal(repetida.estado, 409);
});

test('registrar estudiante: valida datos y evita duplicados', async () => {
    const nuevo = {
        sexo: 'Femenino', telefono: '9531234567', numero_control: '21620300', nombre: 'Estudiante De Prueba', carrera: 'ISC', semestre: 8,
        correo: 'prueba@tlaxiaco.tecnm.mx', fecha_inicio: '2026-09-01'
    };
    const alta = await api('/admin/estudiantes', { metodo: 'POST', token: tokens.admin, cuerpo: nuevo });
    assert.equal(alta.estado, 201);
    assert.ok(alta.datos.password_temporal);

    assert.equal((await api('/admin/estudiantes', { metodo: 'POST', token: tokens.admin, cuerpo: nuevo })).estado, 409);
    assert.equal((await api('/admin/estudiantes', { metodo: 'POST', token: tokens.admin, cuerpo: { ...nuevo, numero_control: '21620302', correo: 'sin-sexo@prueba.mx', sexo: '' } })).estado, 400);
    assert.equal((await api('/admin/estudiantes', { metodo: 'POST', token: tokens.admin, cuerpo: { ...nuevo, numero_control: '21620303', correo: 'otro@prueba.mx', sexo: 'Otro' } })).estado, 400);
    assert.equal((await api('/admin/estudiantes', { metodo: 'POST', token: tokens.admin, cuerpo: { ...nuevo, numero_control: '21620304', correo: 'sin-tel@prueba.mx', telefono: '' } })).estado, 400);
    assert.equal((await api('/admin/estudiantes', { metodo: 'POST', token: tokens.admin, cuerpo: { ...nuevo, numero_control: '21620305', correo: 'tel-corto@prueba.mx', telefono: '12345' } })).estado, 400);
    assert.equal((await api('/admin/estudiantes', {
        metodo: 'POST', token: tokens.admin, cuerpo: { ...nuevo, numero_control: '21620301', correo: 'no-es-correo' }
    })).estado, 400);

    assert.equal((await login('21620300', alta.datos.password_temporal, 'estudiante')).estado, 200);

    assert.deepEqual(alta.datos.enviado, { correo: false, telefono: false });
    assert.match(alta.datos.envio_mensaje, /en persona/);

    const nuevaSesion = (await login('21620300', alta.datos.password_temporal, 'estudiante')).datos.token;
    const historial = JSON.stringify((await api('/estudiante/notificaciones', { token: nuevaSesion })).datos);
    assert.ok(!historial.includes(alta.datos.password_temporal));
});

test('desactivar a un estudiante bloquea su acceso', async () => {
    const lista = (await api('/admin/estudiantes?busqueda=21620300', { token: tokens.admin })).datos.estudiantes;
    const cambio = await api(`/admin/estudiantes/${lista[0].id}`, {
        metodo: 'PUT', token: tokens.admin, cuerpo: { estado: 'Inactivo' }
    });
    assert.equal(cambio.estado, 200);
    const acceso = await api('/auth/login', { metodo: 'POST', cuerpo: { identifier: 'prueba@tlaxiaco.tecnm.mx', password: 'x' } });
    assert.equal(acceso.estado, 401);
});

test('indicadores, filtros y listas exportables', async () => {
    const indicadores = (await api('/admin/indicadores', { token: tokens.admin })).datos;
    assert.ok(indicadores.indicadores.estudiantes_activos >= 3);
    assert.ok(Array.isArray(indicadores.rezago));

    const filtradas = (await api('/admin/entregas?estatus=aprobado&bimestre=1', { token: tokens.admin })).datos;
    assert.ok(filtradas.entregas.length >= 2);
    assert.ok(filtradas.entregas.every((e) => e.estatus === 'aprobado' && e.bimestre === 1));

    for (const tipo of ['estudiantes', 'entregas', 'cumplimiento', 'liberaciones']) {
        const reporte = await api(`/admin/reportes/${tipo}`, { token: tokens.admin });
        assert.equal(reporte.estado, 200, tipo);
        assert.ok(reporte.datos.columnas.length > 0);
    }
});

test('asignar una actividad notifica a los estudiantes activos', async () => {
    const r = await api('/admin/actividades', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { titulo: 'Taller de capacitación', tipo: 'evento', fecha_limite: '2026-11-05' }
    });
    assert.equal(r.estado, 201);
    const calendario = (await api('/estudiante/calendario', { token: tokens.luis })).datos;
    assert.ok(calendario.actividades.some((a) => a.titulo === 'Taller de capacitación'));
    assert.ok((await campana(tokens.luis)).some((n) => n.tipo === 'actividad'));
});

test('notificación manual con aviso publicado en el portal', async () => {
    const r = await api('/admin/notificaciones', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { destinatarios: 'todos', tipo: 'general', asunto: 'Aviso de prueba', mensaje: 'Contenido', publicar_aviso: true }
    });
    assert.equal(r.estado, 201);
    for (const token of [tokens.luis, tokens.maria]) {
        const avisos = (await campana(token)).filter((n) => n.asunto === 'Aviso de prueba');
        assert.equal(avisos.length, 1);
        assert.equal(avisos[0].tipo, 'aviso');
    }
    const historial = (await api('/admin/notificaciones', { token: tokens.admin })).datos.historial;
    assert.ok(historial.some((h) => h.asunto === 'Aviso de prueba' && h.destinatarios >= 2));
});

test('constancia hecha por la oficina por su cuenta: libera, avisa y sigue el mismo camino', async () => {
    const lista = async () => (await api('/admin/liberaciones', { token: tokens.admin })).datos;
    const maria = (await lista()).elegibles.find((e) => e.numero_control === '21620267').id;
    const manual = (cuerpo, id = maria) => api(`/admin/constancia-terminacion/${id}/manual`, { metodo: 'POST', token: tokens.admin, cuerpo });

    assert.equal((await manual({ fecha_recoger: '2026-11-25' })).estado, 400);
    assert.equal((await manual({ fecha_recoger: '2026-11-25', fecha_limite: '2026-11-20' })).estado, 400);
    const antonia = (await api('/estudiante/resumen', { token: tokens.antonia })).datos.estudiante.id;
    assert.equal((await manual({ fecha_recoger: '2026-11-25', fecha_limite: '2026-12-05' }, antonia)).estado, 409);
    assert.equal((await api(`/admin/constancia-terminacion/${maria}/manual`, { metodo: 'POST', token: tokens.luis, cuerpo: {} })).estado, 403);

    assert.equal((await manual({ fecha_recoger: '2026-11-25', fecha_limite: '2026-12-05' })).estado, 200);
    const despues = await lista();
    assert.ok(!despues.elegibles.some((e) => e.id === maria));
    const enLiberados = despues.liberados.find((e) => e.id === maria);
    assert.deepEqual([enLiberados.constancia_estatus, enLiberados.constancia_manual, enLiberados.constancia_recoger, enLiberados.constancia_limite],
        ['por_subir', true, '2026-11-25', '2026-12-05']);
    assert.ok((await campana(tokens.maria)).some((n) => n.asunto === 'Tu Constancia de Terminación está lista' && /pasar por tu Constancia/.test(n.mensaje)));
    const suya = (await api('/estudiante/constancia-terminacion', { token: tokens.maria })).datos.constancia;
    assert.deepEqual([suya.estatus, suya.fecha_recoger, suya.fecha_limite], ['por_subir', '2026-11-25', '2026-12-05']);
    assert.equal((await manual({ fecha_recoger: '2026-11-25', fecha_limite: '2026-12-05' })).estado, 409);

    const formulario = new FormData();
    formulario.append('archivo', new Blob(['%PDF-1.4 hecha aparte']), 'constancia.pdf');
    assert.equal((await api('/estudiante/constancia-terminacion', { metodo: 'POST', token: tokens.maria, formulario })).estado, 200);
    const revisar = (resultado, comentarios) => api(`/admin/constancia-terminacion/${maria}/revision`, { metodo: 'POST', token: tokens.admin, cuerpo: { resultado, comentarios } });
    assert.equal((await revisar('con_observaciones', 'Falta el sello')).estado, 200);
    assert.equal((await api('/estudiante/constancia-terminacion', { token: tokens.maria })).datos.constancia.estatus, 'con_observaciones');
    const otra = new FormData();
    otra.append('archivo', new Blob(['%PDF-1.4 con sello']), 'constancia2.pdf');
    assert.equal((await api('/estudiante/constancia-terminacion', { metodo: 'POST', token: tokens.maria, formulario: otra })).estado, 200);
    assert.equal((await revisar('aprobada')).estado, 200);
    assert.equal((await api('/estudiante/constancia-terminacion', { token: tokens.maria })).datos.constancia.estatus, 'aprobada');

    assert.equal((await api(`/admin/constancia-terminacion/${maria}`, { metodo: 'DELETE', token: tokens.admin })).estado, 200);
    assert.equal((await api(`/admin/liberaciones/${maria}`, { metodo: 'DELETE', token: tokens.admin })).estado, 200);
    assert.ok((await lista()).elegibles.some((e) => e.id === maria));
});

test('tarjeta de control (TecNM-VI-PO-002-06): se asigna a quien ya completó, se llena en línea y la oficina la aprueba', async () => {
    const elegibles = (await api('/admin/tarjeta-elegibles', { token: tokens.admin })).datos.estudiantes;
    const maria = elegibles.find((e) => e.numero_control === '21620267');
    assert.ok(maria, 'María debe poder recibir su Tarjeta de Control (completó horas y reportes)');

    const antoniaId = (await api('/estudiante/resumen', { token: tokens.antonia })).datos.estudiante.id;
    const crear = (id) => api('/admin/actividades', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { tipo: 'tarjeta_control', titulo: 'Tarjeta de Control de Servicio Social', fecha_limite: '2026-12-31', destinatarios: 'especifico', estudiante_id: id }
    });
    assert.equal((await crear(antoniaId)).estado, 409, 'Antonia aún no cumple los requisitos');

    const asignada = await crear(maria.id);
    assert.equal(asignada.estado, 201);
    const actividadId = asignada.datos.actividad_id;
    assert.equal((await crear(maria.id)).estado, 409, 'no se asigna dos veces');

    const { tarjeta: t, formulario: f } = (await api('/estudiante/tarjeta', { token: tokens.maria })).datos;
    assert.equal(t.actividad_id, actividadId);
    assert.equal(t.manual, false);
    assert.ok(f.automaticos.numero_control === '21620267' && f.automaticos.horas);
    assert.equal(f.expediente_items.length, 12, 'el formulario trae las 12 casillas del expediente');
    assert.equal(f.expediente.reportes, true, 'reportes bimestrales viene marcado por omisión');
    assert.equal(f.expediente.constancia_oficial, false, 'constancia oficial viene sin marcar');

    assert.equal((await api(`/estudiante/tarjeta/${actividadId}/documento`, { token: tokens.maria })).estado, 200);
    assert.equal((await api(`/estudiante/tarjeta/${actividadId}`, { metodo: 'POST', token: tokens.maria, cuerpo: { datos: {} } })).estado, 400);
    const enviada = await api(`/estudiante/tarjeta/${actividadId}`, { metodo: 'POST', token: tokens.maria, cuerpo: { datos: { periodo_ciclo: 'julio_diciembre', observaciones: 'Sin observaciones', expediente: ['solicitud', 'plan', 'reportes', 'reporte_final', 'constancia_oficial'] } } });
    assert.equal(enviada.estado, 201);
    const entregaId = enviada.datos.entrega_id;

    assert.equal((await api(`/tarjeta-documento/${entregaId}`, { token: tokens.admin })).estado, 200);
    assert.equal((await api(`/tarjeta-documento/${entregaId}`, { token: tokens.luis })).estado, 404);

    assert.equal((await api(`/admin/entregas/${entregaId}/revision`, { metodo: 'POST', token: tokens.admin, cuerpo: { resultado: 'con_observaciones', comentarios: 'Corrige el domicilio' } })).estado, 200);
    assert.ok((await campana(tokens.maria)).some((n) => /Tarjeta de Control con observaciones/.test(n.asunto)));
    assert.equal((await api(`/estudiante/tarjeta/${actividadId}`, { metodo: 'POST', token: tokens.maria, cuerpo: { datos: { periodo_ciclo: 'julio_diciembre' } } })).estado, 201);

    const aprobada = await api(`/admin/entregas/${entregaId}/revision`, { metodo: 'POST', token: tokens.admin, cuerpo: { resultado: 'aprobado' } });
    assert.equal(aprobada.estado, 200);
    assert.match(aprobada.datos.message, /Constancia de Terminación está en proceso/);
    assert.ok((await campana(tokens.maria)).some((n) => /Tarjeta de Control aprobada/.test(n.asunto) && /en proceso/.test(n.mensaje)));
    assert.equal((await api('/estudiante/tarjeta', { token: tokens.maria })).datos.tarjeta.estatus, 'aprobado');

    // Se elimina la Tarjeta de Control para dejar a María como estaba (lista para las pruebas de liberación)
    assert.equal((await api(`/admin/actividades/${actividadId}`, { metodo: 'DELETE', token: tokens.admin })).estado, 200);
    assert.equal((await api('/estudiante/tarjeta', { token: tokens.maria })).datos.tarjeta, null);
});

test('liberación: solo procede con horas y reportes completos', async () => {
    const lista = (await api('/admin/liberaciones', { token: tokens.admin })).datos;
    assert.equal(lista.elegibles.length, 1);
    assert.equal(lista.elegibles[0].numero_control, '21620267');

    const antonia = (await api('/estudiante/resumen', { token: tokens.antonia })).datos.estudiante.id;
    assert.equal((await api(`/admin/liberaciones/${antonia}`, { metodo: 'POST', token: tokens.admin })).estado, 409);

    const maria = lista.elegibles[0].id;
    const liberada = await api(`/admin/liberaciones/${maria}`, { metodo: 'POST', token: tokens.admin });
    assert.equal(liberada.estado, 200);
    assert.match(liberada.datos.folio, /^SS-\d{4}-\d{4}$/);

    assert.equal((await api(`/constancia/${maria}`, { token: tokens.maria })).estado, 200);
    assert.equal((await api(`/constancia/${maria}`, { token: tokens.antonia })).estado, 404);
});

test('solicitud: el estudiante llena los datos, se generan los documentos y la oficina los revisa', async () => {
    const sinDocumentos = await api('/admin/actividades', {
        metodo: 'POST', token: tokens.admin, cuerpo: { tipo: 'solicitud', titulo: 'Carta', fecha_limite: '2026-11-20', documentos: [] }
    });
    assert.equal(sinDocumentos.estado, 400);
    const nueva = await api('/admin/actividades', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { tipo: 'solicitud', titulo: 'Solo carta compromiso', fecha_limite: '2026-11-20', documentos: ['carta_compromiso'] }
    });
    assert.equal(nueva.estado, 201);

    const lista = (await api('/estudiante/solicitudes', { token: tokens.luis })).datos.solicitudes;
    const completa = lista.find((s) => s.titulo === 'Solicitud de Servicio Social');
    const soloCarta = lista.find((s) => s.titulo === 'Solo carta compromiso');
    assert.equal(completa.documentos.length, 4);

    const formularioCarta = (await api(`/estudiante/solicitudes/${soloCarta.actividad_id}`, { token: tokens.luis })).datos;
    const clavesCarta = formularioCarta.campos.map((c) => c.clave);
    assert.ok(clavesCarta.includes('domicilio_dependencia'));
    assert.ok(!clavesCarta.includes('edad') && !clavesCarta.includes('actividades'));

    const formulario = (await api(`/estudiante/solicitudes/${completa.actividad_id}`, { token: tokens.luis })).datos;
    assert.ok(formulario.campos.some((c) => c.clave === 'actividades' && c.columnas.length === 4));

    const datos = {
        sexo: 'Hombre', edad: 22, telefono: '9531234567', domicilio: 'Calle Hidalgo 5, Centro, Tlaxiaco, Oaxaca',
        periodo_escolar: 'Agosto - Diciembre', semestre: 'Octavo', creditos: 180,
        dependencia: 'Instituto Tecnológico de Tlaxiaco', domicilio_dependencia: 'Boulevard Tecnológico km 2.5',
        titular_dependencia: 'Titular de Prueba', puesto_titular: 'Director', responsable_programa: 'Responsable de Prueba',
        programa: 'Elaboración de una base de datos', objetivo: 'Integrar la información de los clubes',
        modalidad: 'Interno', fecha_inicio: '2026-08-17', fecha_termino: '2027-02-17', tipo_programa: 'Otros',
        tipo_actividades: ['Administrativas'], dentro_instalaciones: 'Sí', lugar: 'Actividades extraescolares', ciudad: 'Tlaxiaco', jefe_oficina: 'Lic. Jefa Capturada',
        actividades: [{ actividad: 'Elaborar formulario', descripcion: 'Formulario de registro', periodo: 'Agosto', resultados: 'Formulario listo' }]
    };
    assert.equal((await api(`/estudiante/solicitudes/${completa.actividad_id}`, { metodo: 'POST', token: tokens.luis, cuerpo: { datos } })).estado, 400);
    datos.actividades = [1, 2, 3, 4].map((n) => ({ actividad: `Actividad ${n}`, descripcion: `Descripción ${n}`, periodo: 'Agosto', resultados: `Resultado ${n}` }));
    const enviar = (cuerpo) => api(`/estudiante/solicitudes/${completa.actividad_id}`, { metodo: 'POST', token: tokens.luis, cuerpo });

    assert.equal((await enviar({ datos: { ...datos, domicilio: '' } })).estado, 400);
    assert.equal((await enviar({ datos: { ...datos, fecha_termino: '2026-01-01' } })).estado, 400);
    assert.equal((await enviar({ datos: { ...datos, actividades: [{ actividad: 'Sin detalle' }] } })).estado, 400);
    const seis = Array.from({ length: 6 }, () => ({ ...datos.actividades[0] }));
    const excedida = await enviar({ datos: { ...datos, actividades: seis } });
    assert.equal(excedida.estado, 400);
    assert.match(excedida.datos.message, /máximo 5 actividades/);

    assert.equal((await enviar({ datos })).estado, 400);
    const foto = new FormData();
    foto.append('archivo', new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])]), 'foto.jpg');
    assert.equal((await api('/estudiante/foto', { metodo: 'POST', token: tokens.luis, formulario: foto })).estado, 200);

    const envio = await enviar({ datos: { ...datos, campo_extra: '<script>' } });
    assert.equal(envio.estado, 201);
    const id = envio.datos.entrega_id;

    assert.equal((await api(`/documentos/${id}`, { token: tokens.antonia })).estado, 404);
    const propios = (await api(`/documentos/${id}`, { token: tokens.luis })).datos;
    assert.equal(propios.documentos.length, 4);
    assert.equal(propios.datos.programa, 'Elaboración de una base de datos');
    assert.equal(propios.datos.campo_extra, undefined);
    assert.equal(propios.entrega.estatus, 'entregado');

    assert.equal((await api(`/documentos/${id}`, { token: tokens.admin })).datos.entrega.estatus, 'en_revision');
    assert.equal((await enviar({ datos })).estado, 409);

    const pendientes = (await api('/admin/entregas?bimestre=solicitud', { token: tokens.admin })).datos.entregas;
    assert.ok(pendientes.some((e) => e.id === id && e.tipo === 'solicitud'));
    const devuelta = await api(`/admin/entregas/${id}/revision`, {
        metodo: 'POST', token: tokens.admin, cuerpo: { resultado: 'con_observaciones', comentarios: 'Corrige el domicilio' }
    });
    assert.equal(devuelta.estado, 200);
    assert.equal((await enviar({ datos })).datos.version, 2);
    const aprobada = await api(`/admin/entregas/${id}/revision`, { metodo: 'POST', token: tokens.admin, cuerpo: { resultado: 'aprobado' } });
    assert.equal(aprobada.estado, 200);
    assert.equal(aprobada.datos.reporte_adicional, null);

    const solicitudDeLuis = async () => (await api('/estudiante/solicitudes', { token: tokens.luis })).datos.solicitudes
        .find((s) => s.entrega_id === id);
    assert.equal((await solicitudDeLuis()).estatus, 'pendiente_firmas');
    const aviso = (await api('/estudiante/notificaciones', { token: tokens.luis })).datos.notificaciones
        .find((n) => n.tipo === 'revision' && /firmados y sellados/.test(n.asunto));
    assert.ok(aviso && /PDF/.test(aviso.mensaje) && /Oficina de Servicio Social/.test(aviso.mensaje));
    assert.equal((await enviar({ datos })).estado, 409, 'ya no se modifica el formulario');
    assert.equal((await api(`/admin/entregas/${id}/revision`, { metodo: 'POST', token: tokens.admin, cuerpo: { resultado: 'aprobado' } })).estado, 409);

    const subirFirmados = (nombre, contenido, cuantos = 1) => {
        const formulario = new FormData();
        for (let i = 0; i < cuantos; i++) formulario.append('archivos', new Blob([contenido]), cuantos > 1 ? `${i + 1}-${nombre}` : nombre);
        return api(`/estudiante/solicitudes/${completa.actividad_id}/firmados`, { metodo: 'POST', token: tokens.luis, formulario });
    };
    assert.equal((await subirFirmados('firmados.docx', 'PK\u0003\u0004')).estado, 400);
    assert.equal((await subirFirmados('firmados.pdf', 'no es pdf')).estado, 400);
    const siete = await subirFirmados('firmados.pdf', '%PDF-1.4 firmados', 7);
    assert.equal(siete.estado, 400);
    assert.match(siete.datos.message, /máximo 6 archivos/);
    assert.equal((await subirFirmados('firmados.pdf', '%PDF-1.4 firmados', 6)).estado, 200);
    const conFirmados = await solicitudDeLuis();
    assert.equal(conFirmados.estatus, 'firmas_entregadas');
    assert.deepEqual(conFirmados.firmados, ['1-firmados.pdf', '2-firmados.pdf', '3-firmados.pdf', '4-firmados.pdf', '5-firmados.pdf', '6-firmados.pdf']);
    const delAdmin = (await api('/admin/entregas?bimestre=solicitud', { token: tokens.admin })).datos.entregas.find((e) => e.id === id);
    assert.equal(delAdmin.firmados.length, 6);
    assert.equal((await api(`/documentos/${id}`, { token: tokens.admin })).datos.entrega.firmados.length, 6);
    assert.equal((await api(`/firmados/${id}/3`, { token: tokens.admin })).estado, 200);
    assert.equal((await api(`/firmados/${id}/0`, { token: tokens.antonia })).estado, 404);
    assert.equal((await api(`/firmados/${id}/6`, { token: tokens.admin })).estado, 404);

    await api(`/admin/entregas/${id}/revision`, {
        metodo: 'POST', token: tokens.admin, cuerpo: { resultado: 'con_observaciones', comentarios: 'Falta el sello' }
    });
    assert.equal((await solicitudDeLuis()).estatus, 'pendiente_firmas');
    assert.equal((await subirFirmados('firmados2.pdf', '%PDF-1.4 con sello')).estado, 200);

    const sinFisica = await api(`/admin/entregas/${id}/revision`, { metodo: 'POST', token: tokens.admin, cuerpo: { resultado: 'aprobado' } });
    assert.equal(sinFisica.estado, 400);
    const final = await api(`/admin/entregas/${id}/revision`, {
        metodo: 'POST', token: tokens.admin, cuerpo: { resultado: 'aprobado', entrega_fisica: true }
    });
    assert.equal(final.estado, 200);
    assert.equal((await solicitudDeLuis()).estatus, 'aprobado');
    assert.equal((await subirFirmados('otro.pdf', '%PDF-1.4')).estado, 409);

    const luis = (await api('/estudiante/resumen', { token: tokens.luis })).datos.estudiante;
    assert.equal(luis.horas_acumuladas, 0);
    assert.equal(luis.programa, 'Elaboración de una base de datos');
    const expediente = (await api(`/admin/estudiantes/${luis.id}`, { token: tokens.admin })).datos;
    assert.equal(expediente.solicitudes.find((s) => s.entrega_id === id).estatus, 'aprobado');
});

test('notificaciones: la campana cuenta las no leídas y lleva a la pantalla relacionada', async () => {
    const { datos } = await api('/estudiante/notificaciones', { token: tokens.luis });
    assert.ok(datos.notificaciones.length > 0);
    assert.equal(datos.sin_leer, datos.notificaciones.filter((n) => !n.leida).length);

    const revision = datos.notificaciones.find((n) => n.tipo === 'revision');
    assert.equal(revision.enlace, '/modulos/estudiante/solicitud.html');
    assert.ok(datos.notificaciones.some((n) => n.tipo === 'actividad' && n.enlace));

    await api('/estudiante/notificaciones/leidas', { metodo: 'POST', token: tokens.luis, cuerpo: { ids: [revision.id] } });
    const despues = (await api('/estudiante/notificaciones', { token: tokens.luis })).datos;
    assert.equal(despues.sin_leer, datos.sin_leer - 1);
    await api('/estudiante/notificaciones/leidas', { metodo: 'POST', token: tokens.luis, cuerpo: {} });
    assert.equal((await api('/estudiante/notificaciones', { token: tokens.luis })).datos.sin_leer, 0);

    const deMaria = (await api('/estudiante/notificaciones', { token: tokens.maria })).datos;
    const aviso = deMaria.notificaciones.find((n) => n.tipo === 'aviso' && !n.leida);
    assert.ok(aviso && aviso.id.startsWith('a-'));
    await api('/estudiante/notificaciones/leidas', { metodo: 'POST', token: tokens.maria, cuerpo: { ids: [aviso.id] } });
    assert.equal((await api('/estudiante/notificaciones', { token: tokens.maria })).datos.sin_leer, deMaria.sin_leer - 1);

    const deAntonia = (await api('/estudiante/notificaciones', { token: tokens.antonia })).datos;
    const ajena = deAntonia.notificaciones.find((n) => !n.leida);
    await api('/estudiante/notificaciones/leidas', { metodo: 'POST', token: tokens.luis, cuerpo: { ids: [ajena.id] } });
    assert.equal((await api('/estudiante/notificaciones', { token: tokens.antonia })).datos.sin_leer, deAntonia.sin_leer);
});

test('reportes adicionales: se asignan hasta completar las horas', async () => {
    const entregarYAprobar = async (actividad, horas) => {
        const formulario = new FormData();
        formulario.append('horas', String(horas));
        formulario.append('archivos', new Blob(['%PDF-1.4 prueba']), 'reporte.pdf');
        const entrega = await api(`/estudiante/reportes/${actividad}/llenados`, { metodo: 'POST', token: tokens.antonia, formulario });
        assert.equal(entrega.estado, 201);
        const otraVez = new FormData();
        otraVez.append('archivos', new Blob(['%PDF-1.4 firmado']), 'firmado.pdf');
        assert.equal((await api(`/estudiante/reportes/${actividad}/firmados`, { metodo: 'POST', token: tokens.antonia, formulario: otraVez })).estado, 409);
        const final = await aprobarReporte(entrega.datos.entrega_id);
        assert.equal(final.estado, 200);
        return final.datos;
    };
    const resumen = async () => (await api('/estudiante/resumen', { token: tokens.antonia })).datos;
    assert.equal((await api('/estudiante/fecha-inicio-solicitud', { metodo: 'PUT', token: tokens.antonia, cuerpo: { fecha: '2026-08-17' } })).estado, 200);

    let datos = await resumen();
    const segundo = await entregarYAprobar(datos.bimestres[1].actividad_id, 100);
    assert.equal(segundo.reporte_adicional, null, 'aún falta el 4to bimestre');

    const cuarto = await entregarYAprobar(datos.bimestres[3].actividad_id, 100);
    assert.equal(cuarto.reporte_adicional.titulo, 'Reporte adicional 1');
    assert.equal(cuarto.reporte_adicional.horas_faltantes, 50);

    datos = await resumen();
    assert.equal(datos.bimestres.length, 5);
    assert.equal(datos.liberacion.elegible, false);
    assert.ok((await campana(tokens.antonia)).some((n) => n.asunto.includes('Reporte adicional 1')));

    const deLuis = (await api('/estudiante/resumen', { token: tokens.luis })).datos;
    assert.equal(deLuis.bimestres.length, 4);
    const ajeno = await api('/estudiante/entregas', {
        metodo: 'POST', token: tokens.luis,
        formulario: formularioEntrega(datos.bimestres[4].actividad_id, 50, 'reporte.pdf', '%PDF-1.4 prueba')
    });
    assert.equal(ajeno.estado, 404);

    const primero = await entregarYAprobar(datos.bimestres[4].actividad_id, 30);
    assert.equal(primero.reporte_adicional.titulo, 'Reporte adicional 2');
    assert.equal(primero.reporte_adicional.horas_faltantes, 20);

    datos = await resumen();
    const ultimo = await entregarYAprobar(datos.bimestres[5].actividad_id, 20);
    assert.equal(ultimo.reporte_adicional, null);
    datos = await resumen();
    assert.equal(datos.estudiante.horas_acumuladas, 500);
    assert.equal(datos.bimestres.length, 6);
    assert.equal(datos.liberacion.elegible, true);
});

test('el chatbot responde con los datos reales del estudiante', async () => {
    const inicio = (await api('/chatbot/inicio', { token: tokens.luis })).datos;
    assert.ok(inicio.opciones.length > 0);

    const estatus = (await api('/chatbot/mensaje', { metodo: 'POST', token: tokens.luis, cuerpo: { opcion: 'estatus' } })).datos;
    assert.match(estatus.html, /21620245/);

    const porTexto = (await api('/chatbot/mensaje', {
        metodo: 'POST', token: tokens.luis, cuerpo: { texto: '¿Cuándo es la fecha límite?' }
    })).datos;
    assert.match(porTexto.html, /Fechas límite/);
});

test('el chatbot canaliza a la oficina lo que no sabe responder', async () => {
    const pregunta = '¿Puedo hacer mi servicio en otra ciudad <script>alert(1)</script>?';
    const r = (await api('/chatbot/mensaje', { metodo: 'POST', token: tokens.luis, cuerpo: { texto: pregunta } })).datos;
    assert.equal(r.canalizada, true);

    const consultas = (await api('/admin/consultas', { token: tokens.admin })).datos.consultas;
    const consulta = consultas.find((c) => c.estatus === 'pendiente' && c.numero_control === '21620245');
    assert.ok(consulta);

    const respuesta = await api(`/admin/consultas/${consulta.id}/responder`, {
        metodo: 'POST', token: tokens.admin, cuerpo: { respuesta: 'Sí, con autorización de la oficina.' }
    });
    assert.equal(respuesta.estado, 200);

    const inicio = (await api('/chatbot/inicio', { token: tokens.luis })).datos;
    assert.equal(inicio.novedades, 1 + inicio.nuevas.length, 'respuesta de la oficina más notificaciones nuevas');

    const mias = (await api('/chatbot/mensaje', { metodo: 'POST', token: tokens.luis, cuerpo: { opcion: 'mis_consultas' } })).datos;
    assert.match(mias.html, /con autorización de la oficina/);
    assert.ok(!mias.html.includes('<script>'), 'el texto del usuario debe ir escapado');
});

test('el chatbot del personal informa pendientes y no expone datos a estudiantes', async () => {
    const pendientes = (await api('/chatbot/mensaje', { metodo: 'POST', token: tokens.admin, cuerpo: { opcion: 'pendientes' } })).datos;
    assert.match(pendientes.html, /Luis Pérez Hernández|No hay reportes pendientes/);

    const comoEstudiante = (await api('/chatbot/mensaje', { metodo: 'POST', token: tokens.antonia, cuerpo: { opcion: 'pendientes' } })).datos;
    assert.match(comoEstudiante.html, /no disponible/);
});

const vigenciaHoras = (token) => {
    const { iat, exp } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    return (exp - iat) / 3600;
};

test('recordarme: la sesión dura 30 días; sin marcarlo, 8 horas', async () => {
    const corta = await login('21620245', '123456', 'estudiante');
    const larga = await api('/auth/login', { metodo: 'POST', cuerpo: { identifier: '21620245', password: '123456', recordar: true } });
    assert.equal(vigenciaHoras(corta.datos.token), 8);
    assert.equal(vigenciaHoras(larga.datos.token), 30 * 24);
});

test('olvidé mi contraseña: enlace de un solo uso para crear una nueva', async () => {
    const recuperar = (identifier) => api('/auth/recuperar', { metodo: 'POST', cuerpo: { identifier } });
    const restablecer = (token, password) => api('/auth/restablecer', { metodo: 'POST', cuerpo: { token, password } });
    const ultimoEnlace = () => {
        const enlaces = [...salidaServidor.matchAll(/restablecer\.html\?token=([\w-]+)/g)];
        return enlaces.length ? enlaces[enlaces.length - 1][1] : null;
    };

    const inexistente = await recuperar('99999999');
    const real = await recuperar('21620267');
    assert.equal(inexistente.estado, 200);
    assert.equal(real.datos.message, inexistente.datos.message);

    await new Promise((r) => setTimeout(r, 300));
    const token = ultimoEnlace();
    assert.ok(token, 'en desarrollo el enlace aparece en la consola del servidor');

    await recuperar('21620267');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(ultimoEnlace(), token);

    assert.equal((await restablecer(token, 'corta')).estado, 400);
    assert.equal((await restablecer('token-falso', 'NuevaClave2026')).estado, 400);
    assert.equal((await restablecer(token, 'NuevaClave2026')).estado, 400);
    assert.equal((await restablecer(token, 'NuevaClave#2026')).estado, 200);

    assert.equal((await login('21620267', 'NuevaClave#2026', 'estudiante')).estado, 200);
    assert.equal((await login('21620267', '123456', 'estudiante')).estado, 401);
    assert.equal((await restablecer(token, 'OtraClave#2026')).estado, 400);
});

test('la oficina puede asignar una contraseña temporal', async () => {
    const { estudiantes } = (await api('/admin/estudiantes?busqueda=21620267', { token: tokens.admin })).datos;
    assert.equal((await api(`/admin/estudiantes/${estudiantes[0].id}/password`, { metodo: 'POST', token: tokens.antonia })).estado, 403);

    const r = await api(`/admin/estudiantes/${estudiantes[0].id}/password`, { metodo: 'POST', token: tokens.admin });
    assert.equal(r.estado, 200);
    assert.equal((await login('21620267', r.datos.password_temporal, 'estudiante')).estado, 200);
});

test('mi perfil: cada quien ve sus datos y puede cambiar su contraseña', async () => {
    const alumno = (await api('/perfil', { token: tokens.luis })).datos;
    assert.equal(alumno.rol, 'estudiante');
    assert.equal(alumno.perfil.numero_control, '21620245');
    assert.equal(alumno.perfil.password_hash, undefined);
    assert.equal(alumno.solicitud, undefined);
    assert.equal(alumno.reportes, undefined);

    const personal = (await api('/perfil', { token: tokens.admin })).datos;
    assert.equal(personal.rol, 'administrador');
    assert.equal(personal.perfil.nombre_usuario, 'coordinador');
    assert.equal(personal.perfil.ocupacion, 'Jefe del Departamento de Gestión Tecnológica y Vinculación');
    assert.equal((await api('/perfil')).estado, 401);

    const alumnoCambia = (cuerpo) => api('/perfil/password', { metodo: 'POST', token: tokens.luis, cuerpo });
    assert.equal((await alumnoCambia({ actual: 'incorrecta', nueva: 'ClaveAlumno2026' })).estado, 400);
    for (const debil of ['Co#1', 'sinmayuscula#1', 'SINMINUSCULA#1', 'SinNumero#ab', 'SinSimbolo123', 'Clave#21620245']) {
        assert.equal((await alumnoCambia({ actual: '123456', nueva: debil })).estado, 400, debil);
    }
    assert.equal((await alumnoCambia({ actual: '123456', nueva: 'ClaveAlumno#2026' })).estado, 200);
    assert.equal((await login('21620245', 'ClaveAlumno#2026', 'estudiante')).estado, 200);
    assert.equal((await login('21620245', '123456', 'estudiante')).estado, 401);

    const cambiar = (cuerpo) => api('/perfil/password', { metodo: 'POST', token: tokens.admin, cuerpo });
    assert.equal((await cambiar({ actual: 'incorrecta', nueva: 'ClaveSegura2026' })).estado, 400);
    assert.equal((await cambiar({ actual: 'admin123', nueva: 'corta' })).estado, 400);
    assert.equal((await cambiar({ actual: 'admin123', nueva: 'ClaveSegura2026' })).estado, 400);
    assert.equal((await cambiar({ actual: 'admin123', nueva: 'ClaveSegura#2026' })).estado, 200);
    assert.equal((await login('coordinador', 'ClaveSegura#2026', 'administrador')).estado, 200);
});

test('carreras: incluye las licenciaturas y la oficina puede agregar nuevas', async () => {
    const nombres = (await api('/admin/carreras', { token: tokens.admin })).datos.carreras.map((c) => c.nombre);
    for (const carrera of ['Licenciatura en Administración', 'Licenciatura en Arquitectura', 'Licenciatura en Contador Público']) {
        assert.ok(nombres.includes(carrera), carrera);
    }

    const agregar = (nombre, token = tokens.admin) => api('/admin/carreras', { metodo: 'POST', token, cuerpo: { nombre } });
    assert.equal((await agregar('Ingeniería en Energías Renovables')).estado, 201);
    assert.equal((await agregar('ingeniería en energías renovables')).estado, 409);
    assert.equal((await agregar('')).estado, 400);
    assert.equal((await agregar('Otra carrera', tokens.luis)).estado, 403);

    const registrar = (carrera, control) => api('/admin/estudiantes', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { sexo: 'Femenino', telefono: '9531234567', numero_control: control, nombre: 'Alumna Nueva Carrera', carrera, correo: control + '@prueba.mx', fecha_inicio: '2026-02-01' }
    });
    assert.equal((await registrar('Ingeniería en Energías Renovables', '21620400')).estado, 201);
    assert.equal((await registrar('Carrera Inexistente', '21620401')).estado, 400);
});

test('personal: solo la Jefa o el Jefe del departamento administra las cuentas del personal', async () => {
    const JEFA = 'Jefa del Departamento de Gestión Tecnológica y Vinculación';
    const COORDINACION = 'Coordinador de Servicio Social';
    const comoJefe = (ruta, metodo = 'GET', cuerpo) => api('/admin/personal' + ruta, { metodo, token: tokens.admin, cuerpo });

    const inicial = (await comoJefe('')).datos;
    assert.deepEqual(inicial.ocupaciones.length, 3);
    assert.ok(inicial.personal.find((p) => p.soy_yo).administrador_sistema);

    const nuevo = { nombre: 'Auxiliar De Prueba', ocupacion: COORDINACION, sexo: 'Femenino', nombre_usuario: 'auxiliar', correo: 'auxiliar@prueba.mx', telefono: '9531234567' };
    assert.equal((await comoJefe('', 'POST', { ...nuevo, ocupacion: 'Rector' })).estado, 400);
    assert.equal((await comoJefe('', 'POST', { ...nuevo, sexo: '' })).estado, 400);
    assert.equal((await comoJefe('', 'POST', { ...nuevo, telefono: '123' })).estado, 400);
    assert.equal((await comoJefe('', 'POST', { ...nuevo, telefono: '' })).estado, 400, 'el teléfono es obligatorio');
    const alta = await comoJefe('', 'POST', nuevo);
    assert.equal(alta.estado, 201);
    assert.equal((await comoJefe('', 'POST', nuevo)).estado, 409);

    const enLista = (await comoJefe('', 'GET')).datos.personal.find((p) => p.nombre_usuario === 'auxiliar');
    assert.deepEqual([enLista.password.valor, enLista.password.tipo], [alta.datos.password_temporal, 'temporal']);

    const sesionAuxiliar = await login('auxiliar', alta.datos.password_temporal, 'administrador');
    assert.equal(sesionAuxiliar.estado, 200);
    const auxiliar = sesionAuxiliar.datos.token;
    assert.equal(sesionAuxiliar.datos.user.administrador_sistema, undefined);

    assert.equal((await api('/admin/estudiantes', { token: auxiliar })).estado, 200);
    assert.equal((await api('/admin/personal', { token: auxiliar })).estado, 403);
    assert.equal((await api('/admin/personal', { metodo: 'POST', token: auxiliar, cuerpo: { ...nuevo, nombre_usuario: 'otro', correo: 'otro@prueba.mx' } })).estado, 403);

    const id = (await comoJefe('')).datos.personal.find((p) => p.nombre_usuario === 'auxiliar').id;
    assert.equal((await comoJefe('')).datos.personal.find((p) => p.id === id).telefono, '9531234567');
    const editar = (cambios) => comoJefe(`/${id}`, 'PUT', { ...nuevo, estatus: 'activo', ...cambios });
    assert.equal((await editar({ nombre: 'Auxiliar Editada', ocupacion: JEFA })).estado, 200);
    assert.equal((await api('/admin/personal', { token: auxiliar })).estado, 200);
    assert.equal((await editar({ ocupacion: COORDINACION })).estado, 200);

    const yo = inicial.personal.find((p) => p.soy_yo);
    assert.equal((await comoJefe(`/${yo.id}`, 'DELETE')).estado, 409);
    assert.equal((await comoJefe(`/${yo.id}`, 'PUT', {
        nombre: yo.nombre, ocupacion: COORDINACION, sexo: 'Masculino', telefono: '9531234567', nombre_usuario: yo.nombre_usuario, correo: yo.correo, estatus: 'activo'
    })).estado, 409);

    assert.equal((await editar({ estatus: 'inactivo' })).estado, 200);
    assert.equal((await api('/admin/estudiantes', { token: auxiliar })).estado, 401);
    assert.equal((await comoJefe(`/${id}`, 'DELETE')).estado, 200);
    assert.ok(!(await comoJefe('')).datos.personal.some((p) => p.id === id));
    assert.equal((await login('auxiliar', alta.datos.password_temporal, 'administrador')).estado, 401);
    assert.equal((await comoJefe('', 'POST', nuevo)).estado, 201);
});

test('teléfonos: se convierten a formato internacional para el SMS', () => {
    const { numeroInternacional } = require('../src/services/credencialesService');
    assert.equal(numeroInternacional('953 123 4567'), '+529531234567');
    assert.equal(numeroInternacional('52 953 123 4567'), '+529531234567');
    assert.equal(numeroInternacional('+1 (555) 010-2030'), '+15550102030');
    assert.equal(numeroInternacional('12345'), null);
    assert.equal(numeroInternacional(''), null);
});

test('agregar administrador: usuario recomendado y contraseña segura', async () => {
    const JEFE = 'Jefe del Departamento de Gestión Tecnológica y Vinculación';
    const JEFA_DEPTO = 'Jefa del Departamento de Gestión Tecnológica y Vinculación';
    const COORD = 'Coordinador de Servicio Social';
    const sugerir = async (nombre, ocupacion = '') =>
        (await api('/admin/personal/sugerir-usuario?' + new URLSearchParams({ nombre, ocupacion }), { token: tokens.admin })).datos.usuario;
    assert.equal(await sugerir('joel perez', JEFE), 'JPerez.Lider');
    assert.equal(await sugerir('antonia mtz', JEFA_DEPTO), 'AMtz.Lider');
    assert.equal(await sugerir('Alvaro Froylan', COORD), 'AFroylan.Planificador');
    assert.equal(await sugerir('María Fernanda López Cruz', COORD), 'MLopez.Planificador');
    assert.equal(await sugerir('Ing. Ángel Núñez Ruiz'), 'ANunez');

    const cuenta = {
        nombre: 'María Fernanda López Cruz', ocupacion: 'Coordinador de Servicio Social', sexo: 'Femenino', telefono: '9531234567',
        nombre_usuario: 'MLopez.Planificador', correo: 'mlopez@prueba.mx'
    };
    const alta = (password) => api('/admin/personal', { metodo: 'POST', token: tokens.admin, cuerpo: { ...cuenta, password } });
    for (const debil of ['Corta1!', 'sinmayusculas1!', 'SinNumeros!!', 'SinSimbolo123', 'Mlopez2026!!']) {
        assert.equal((await alta(debil)).estado, 400, debil);
    }
    assert.equal((await alta('Tlaxiaco#2026')).estado, 201);
    assert.equal((await login('MLopez.Planificador', 'Tlaxiaco#2026', 'administrador')).estado, 200);
    assert.equal((await login('mlopez.planificador', 'Tlaxiaco#2026', 'administrador')).estado, 200);

    assert.equal(await sugerir('María López Cruz', COORD), 'MLopez2.Planificador');
});

test('editar y eliminar estudiantes desde la lista', async () => {
    const alta = await api('/admin/estudiantes', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { sexo: 'Femenino', telefono: '9531234567', numero_control: '21620500', nombre: 'Para Editar', carrera: 'ISC', correo: 'editar@prueba.mx', fecha_inicio: '2026-09-01' }
    });
    assert.equal(alta.estado, 201);
    const id = alta.datos.estudiante_id;
    const datos = {
        sexo: 'Femenino', telefono: '9531234567', numero_control: '21620501', nombre: 'Nombre Corregido', carrera: 'Licenciatura en Arquitectura', semestre: 9,
        correo: 'corregido@prueba.mx', telefono: '9531112233', fecha_inicio: '2026-09-15', estado: 'Activo'
    };
    const editarDatos = (cuerpo, token = tokens.admin) => api(`/admin/estudiantes/${id}/datos`, { metodo: 'PUT', token, cuerpo });

    assert.equal((await editarDatos(datos, tokens.luis)).estado, 403);
    assert.equal((await editarDatos({ ...datos, correo: 'mal' })).estado, 400);
    assert.equal((await editarDatos({ ...datos, numero_control: '21620245' })).estado, 409);
    assert.equal((await editarDatos(datos)).estado, 200);

    const e = (await api(`/admin/estudiantes/${id}`, { token: tokens.admin })).datos.estudiante;
    assert.equal(e.nombre, 'Nombre Corregido');
    assert.equal(e.numero_control, '21620501');
    assert.equal(e.carrera, 'Licenciatura en Arquitectura');
    assert.equal(e.correo, 'corregido@prueba.mx');
    assert.equal(e.fecha_inicio, '2026-09-15');
    assert.equal((await login('21620501', alta.datos.password_temporal, 'estudiante')).estado, 200);

    assert.equal((await api(`/admin/estudiantes/${id}`, { metodo: 'DELETE', token: tokens.luis })).estado, 403);
    assert.equal((await api(`/admin/estudiantes/${id}`, { metodo: 'DELETE', token: tokens.admin })).estado, 200);
    assert.equal((await api(`/admin/estudiantes/${id}`, { token: tokens.admin })).estado, 404);
    assert.equal((await login('21620501', alta.datos.password_temporal, 'estudiante')).estado, 401);

});

test('expediente: la oficina ve la contraseña temporal vigente, guardada cifrada', async () => {
    const alta = await api('/admin/estudiantes', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { sexo: 'Femenino', telefono: '9531234567', numero_control: '21620600', nombre: 'Con Temporal', carrera: 'ISC', correo: 'temporal@prueba.mx', fecha_inicio: '2026-09-01' }
    });
    assert.equal(alta.estado, 201);
    const id = alta.datos.estudiante_id;
    const expediente = async () => (await api(`/admin/estudiantes/${id}`, { token: tokens.admin })).datos.password_temporal;

    assert.equal((await expediente()).valor, alta.datos.password_temporal);
    assert.ok((await expediente()).asignada_en);

    const nueva = await api(`/admin/estudiantes/${id}/password`, { metodo: 'POST', token: tokens.admin });
    assert.equal((await expediente()).valor, nueva.datos.password_temporal);

    assert.equal(JSON.stringify((await api('/admin/estudiantes?busqueda=21620600', { token: tokens.admin })).datos)
        .includes(nueva.datos.password_temporal), false);
});

test('expediente: al cambiar su contraseña, el personal ve la nueva contraseña personal del alumno', async () => {
    const alta = await api('/admin/estudiantes', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { sexo: 'Femenino', telefono: '9531234567', numero_control: '21620700', nombre: 'Cambia Clave', carrera: 'ISC', correo: 'cambia@prueba.mx', fecha_inicio: '2026-09-01' }
    });
    const id = alta.datos.estudiante_id;
    const expediente = async () => (await api(`/admin/estudiantes/${id}`, { token: tokens.admin })).datos.password_temporal;
    assert.equal((await expediente()).tipo, 'temporal');

    const sesion = (await login('21620700', alta.datos.password_temporal, 'estudiante')).datos.token;
    const cambio = await api('/perfil/password', {
        metodo: 'POST', token: sesion, cuerpo: { actual: alta.datos.password_temporal, nueva: 'MiClave#Personal1' }
    });
    assert.equal(cambio.estado, 200);
    assert.equal((await login('21620700', 'MiClave#Personal1', 'estudiante')).estado, 200);

    const vigente = await expediente();
    assert.equal(vigente.tipo, 'personal');
    assert.equal(vigente.valor, 'MiClave#Personal1');
});

test('semestre: se aceptan del 1 al 18', async () => {
    const registrar = (semestre, control) => api('/admin/estudiantes', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { sexo: 'Femenino', telefono: '9531234567', numero_control: control, nombre: 'Semestre Prueba', carrera: 'ISC', semestre, correo: control + '@prueba.mx', fecha_inicio: '2026-09-01' }
    });
    assert.equal((await registrar(18, '21620800')).estado, 201);
    assert.equal((await registrar(19, '21620801')).estado, 400);
});

test('campana del personal: el historial de notificaciones con leídas por persona', async () => {
    const campana = async () => (await api('/admin/notificaciones/campana', { token: tokens.admin })).datos.notificaciones;
    assert.equal((await api('/admin/notificaciones/campana', { token: tokens.luis })).estado, 403);

    const lista = await campana();
    const historial = (await api('/admin/notificaciones', { token: tokens.admin })).datos.historial;
    assert.equal(lista.length, historial.length);
    assert.ok(lista.every((n) => n.id && n.asunto && n.enlace));

    const primera = lista.find((n) => !n.leida);
    if (primera) {
        await api('/admin/notificaciones/leidas', { metodo: 'POST', token: tokens.admin, cuerpo: { ids: [primera.id] } });
        assert.equal((await campana()).find((n) => n.id === primera.id).leida, true);
    }
    await api('/admin/notificaciones/leidas', { metodo: 'POST', token: tokens.admin, cuerpo: {} });
    assert.ok((await campana()).every((n) => n.leida));
});

test('vencidos: recordatorio al estudiante y deja de aparecer cuando entrega', async () => {
    const indicadores = async () => (await api('/admin/indicadores', { token: tokens.admin })).datos;
    const enviar = (cuerpo, token = tokens.admin) => api('/admin/recordatorios/vencidos', { metodo: 'POST', token, cuerpo });

    const alta = await api('/admin/estudiantes', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { sexo: 'Femenino', telefono: '9531234567', numero_control: '21620900', nombre: 'Alumna Atrasada', carrera: 'ISC', correo: 'atrasada@prueba.mx', fecha_inicio: '2026-08-17' }
    });
    const id = alta.datos.estudiante_id;
    const crearReporte = () => api('/admin/actividades', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { tipo: 'reporte_bimestral', titulo: 'Reporte vencido de prueba', fecha_limite: '2026-01-15' }
    });
    const maximo = (valor) => api('/admin/configuracion', { metodo: 'PUT', token: tokens.admin, cuerpo: { max_reportes_bimestrales: valor } });
    assert.equal((await maximo(0)).estado, 400);
    assert.equal((await maximo(4)).estado, 200);
    const bloqueado = await crearReporte();
    assert.equal(bloqueado.estado, 409);
    assert.match(bloqueado.datos.message, /reportes adicionales automáticamente/);
    assert.equal((await maximo(5)).estado, 200);
    const conNumero = (bimestre) => api('/admin/actividades', {
        metodo: 'POST', token: tokens.admin, cuerpo: { tipo: 'reporte_bimestral', titulo: 'Reporte numerado', fecha_limite: '2026-01-15', bimestre }
    });
    assert.equal((await conNumero(2)).estado, 409, 'el 2.º ya existe');
    assert.equal((await conNumero(6)).estado, 400, 'pasa del máximo');
    const reportes = (await api('/admin/actividades', { token: tokens.admin })).datos.actividades.filter((x) => x.bimestre !== null);
    const cuarto = reportes.find((x) => x.bimestre === 4);
    const editarNumero = (bimestre) => api(`/admin/actividades/${cuarto.id}`, {
        metodo: 'PUT', token: tokens.admin, cuerpo: { titulo: cuarto.titulo, fecha_limite: cuarto.fecha_limite, descripcion: cuarto.descripcion, bimestre }
    });
    assert.equal((await editarNumero(1)).estado, 409, 'el 1.º ya existe');
    assert.equal((await editarNumero(5)).estado, 200);
    assert.equal((await editarNumero(4)).estado, 200);
    const actividad = await crearReporte();
    assert.equal(actividad.estado, 201);
    assert.equal((await maximo(4)).estado, 200);
    const fila = (await indicadores()).rezago.find((r) => r.id === id && r.actividad === 'Reporte vencido de prueba');
    assert.ok(fila, 'aparece en vencidos');
    assert.equal(fila.ultimo_recordatorio, null);

    assert.equal((await enviar({ estudiante_id: id, actividad_id: fila.actividad_id }, tokens.luis)).estado, 403);
    assert.equal((await enviar({ estudiante_id: id, actividad_id: fila.actividad_id })).estado, 200);
    const despues = (await indicadores()).rezago.find((r) => r.id === id && r.actividad_id === fila.actividad_id);
    assert.ok(despues.ultimo_recordatorio, 'queda registrado cuándo se envió');

    const sesion = (await login('21620900', alta.datos.password_temporal, 'estudiante')).datos.token;
    const notificaciones = (await api('/estudiante/notificaciones', { token: sesion })).datos.notificaciones;
    assert.ok(notificaciones.some((n) => n.asunto === 'Recordatorio: Reporte vencido de prueba vencida'));

    const subida = await api('/estudiante/entregas', {
        metodo: 'POST', token: sesion, formulario: formularioEntrega(fila.actividad_id, 100, 'reporte.pdf', '%PDF-1.4 prueba')
    });
    assert.equal(subida.estado, 201, 'la entrega se recibe');
    assert.ok(!(await indicadores()).rezago.some((r) => r.id === id && r.actividad_id === fila.actividad_id));
    assert.equal((await enviar({ estudiante_id: id, actividad_id: fila.actividad_id })).estado, 409);
});

test('actividades: ocultar y mostrar; al cambiar el periodo se ocultan las anteriores', async () => {
    const lista = async () => (await api('/admin/actividades', { token: tokens.admin })).datos;
    const nueva = await api('/admin/actividades', {
        metodo: 'POST', token: tokens.admin, cuerpo: { tipo: 'evento', titulo: 'Evento para ocultar', fecha_limite: '2026-12-10' }
    });
    assert.equal(nueva.estado, 201);
    const evento = (await lista()).actividades.find((a) => a.titulo === 'Evento para ocultar');
    assert.equal(evento.oculta, false);

    const ocultar = (oculta, token = tokens.admin) => api(`/admin/actividades/${evento.id}/oculta`, { metodo: 'PUT', token, cuerpo: { oculta } });
    assert.equal((await ocultar(true, tokens.luis)).estado, 403);
    assert.equal((await ocultar(true)).estado, 200);
    assert.equal((await lista()).actividades.find((a) => a.id === evento.id).oculta, true);
    assert.equal((await ocultar(false)).estado, 200);
    assert.equal((await lista()).actividades.find((a) => a.id === evento.id).oculta, false);

    const { periodo } = await lista();
    const cambio = await api('/admin/periodo', {
        metodo: 'PUT', token: tokens.admin, cuerpo: { nombre: 'Periodo siguiente', fecha_inicio: '2026-12-01', fecha_termino: '2027-06-30' }
    });
    assert.equal(cambio.estado, 200);
    const despues = (await lista()).actividades;
    assert.ok(despues.filter((a) => a.fecha_limite < '2026-12-01').every((a) => a.oculta));
    assert.equal(despues.find((a) => a.id === evento.id).oculta, false);

    await api('/admin/periodo', { metodo: 'PUT', token: tokens.admin, cuerpo: { nombre: periodo.nombre, fecha_inicio: periodo.fecha_inicio, fecha_termino: periodo.fecha_termino } });
});

test('actividades: la oficina adjunta archivos de apoyo y el estudiante los descarga', async () => {
    const nueva = await api('/admin/actividades', {
        metodo: 'POST', token: tokens.admin, cuerpo: { tipo: 'evento', titulo: 'Taller con formato', fecha_limite: '2026-12-15' }
    });
    assert.equal(nueva.estado, 201);
    const id = nueva.datos.actividad_id;
    assert.ok(id);

    const adjuntar = (nombre, contenido, token = tokens.admin) => {
        const datos = new FormData();
        datos.append('archivo', new Blob([contenido]), nombre);
        return api(`/admin/actividades/${id}/archivos`, { metodo: 'POST', token, formulario: datos });
    };
    assert.equal((await adjuntar('virus.exe', 'MZ')).estado, 400);
    assert.equal((await adjuntar('falso.pdf', 'no soy pdf')).estado, 400);
    assert.equal((await adjuntar('guia.pdf', '%PDF-1.4 guia', tokens.luis)).estado, 403);
    const subido = await adjuntar('Formato de asistencia.pdf', '%PDF-1.4 guia del taller');
    assert.equal(subido.estado, 201);

    const actividad = (await api('/admin/actividades', { token: tokens.admin })).datos.actividades.find((a) => a.id === id);
    assert.deepEqual(actividad.archivos.map((x) => x.nombre), ['Formato de asistencia.pdf']);
    const calendario = (await api('/estudiante/calendario', { token: tokens.antonia })).datos.actividades;
    const enCalendario = calendario.find((a) => a.id === id);
    assert.equal(enCalendario.archivos.length, 1);

    const descarga = await api(`/actividades/${id}/archivos/${subido.datos.archivo_id}`, { token: tokens.antonia });
    assert.equal(descarga.estado, 200);
    assert.equal(Buffer.from(descarga.datos).toString(), '%PDF-1.4 guia del taller');
    assert.equal((await api(`/actividades/${id}/archivos/${subido.datos.archivo_id}`)).estado, 401);

    assert.equal((await api(`/admin/actividades/${id}/archivos/${subido.datos.archivo_id}`, { metodo: 'DELETE', token: tokens.admin })).estado, 200);
    assert.equal((await api(`/actividades/${id}/archivos/${subido.datos.archivo_id}`, { token: tokens.antonia })).estado, 404);
});

test('actividades: se asignan a todos o a un estudiante en específico', async () => {
    const { estudiantes } = (await api('/admin/estudiantes?busqueda=21620245', { token: tokens.admin })).datos;
    const luis = estudiantes[0];
    const asignar = (cuerpo) => api('/admin/actividades', { metodo: 'POST', token: tokens.admin, cuerpo });

    assert.equal((await asignar({ tipo: 'reporte_bimestral', titulo: 'Sin alumno', fecha_limite: '2027-01-20', destinatarios: 'especifico' })).estado, 400);
    const individual = await asignar({
        tipo: 'reporte_bimestral', titulo: 'Reporte especial de Luis', fecha_limite: '2027-01-20',
        destinatarios: 'especifico', estudiante_id: luis.id
    });
    assert.equal(individual.estado, 201);
    assert.match(individual.datos.message, /Luis/);

    const reportesDe = async (token) => (await api('/estudiante/resumen', { token })).datos.bimestres.map((b) => b.titulo);
    assert.ok((await reportesDe(tokens.luis)).includes('Reporte especial de Luis'));
    assert.ok(!(await reportesDe(tokens.antonia)).includes('Reporte especial de Luis'));
    const enLista = (await api('/admin/actividades', { token: tokens.admin })).datos.actividades.find((a) => a.id === individual.datos.actividad_id);
    assert.equal(enLista.para_estudiante, luis.nombre);
    assert.equal(enLista.bimestre, null);

    const datos = (await api('/admin/actividades', { token: tokens.admin })).datos;
    const libre = Array.from({ length: datos.bimestrales.maximo + 5 }, (_, i) => i + 1)
        .find((n) => !datos.bimestrales.usados.includes(n) && !(datos.bimestrales.por_estudiante[luis.id] || []).includes(n));
    await api('/admin/configuracion', { metodo: 'PUT', token: tokens.admin, cuerpo: { max_reportes_bimestrales: Math.max(libre, datos.bimestrales.maximo) } });
    const numerado = (bimestre) => asignar({
        tipo: 'reporte_bimestral', titulo: 'Reporte numerado de Luis', fecha_limite: '2027-01-20',
        destinatarios: 'especifico', estudiante_id: luis.id, bimestre
    });
    const conNumero = await numerado(libre);
    assert.equal(conNumero.estado, 201);
    assert.equal((await numerado(libre)).estado, 409, 'Luis ya tiene ese número');
    const actualizado = (await api('/admin/actividades', { token: tokens.admin })).datos;
    assert.ok(actualizado.bimestrales.por_estudiante[luis.id].includes(libre));
    assert.ok(!actualizado.bimestrales.usados.includes(libre), 'no ocupa el número de los demás');
    await api('/admin/configuracion', { metodo: 'PUT', token: tokens.admin, cuerpo: { max_reportes_bimestrales: 4 } });
});

test('solicitud con enlace: se valida, se guarda y lo ve el estudiante', async () => {
    const asignar = (enlace) => api('/admin/actividades', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { tipo: 'solicitud', titulo: 'Solicitud con enlace', fecha_limite: '2027-01-25', documentos: ['solicitud'], enlace }
    });
    assert.equal((await asignar('javascript:alert(1)')).estado, 400);
    assert.equal((await asignar('no es un enlace')).estado, 400);
    const creada = await asignar('https://forms.gle/ejemplo123');
    assert.equal(creada.estado, 201);

    const solicitudes = (await api('/estudiante/solicitudes', { token: tokens.antonia })).datos.solicitudes;
    assert.equal(solicitudes.find((s) => s.actividad_id === creada.datos.actividad_id).enlace, 'https://forms.gle/ejemplo123');

    const editar = (enlace) => api(`/admin/actividades/${creada.datos.actividad_id}`, {
        metodo: 'PUT', token: tokens.admin, cuerpo: { titulo: 'Solicitud con enlace', fecha_limite: '2027-01-25', enlace }
    });
    assert.equal((await editar('ftp://otro.mx')).estado, 400);
    assert.equal((await editar('')).estado, 200);
    const lista = (await api('/admin/actividades', { token: tokens.admin })).datos.actividades;
    assert.equal(lista.find((a) => a.id === creada.datos.actividad_id).enlace, null);
});

test('documentos de solicitud: se descargan en su formato original (Word) con los datos del alumno', async () => {
    const PizZip = require('pizzip');
    const solicitud = (await api('/estudiante/solicitudes', { token: tokens.luis })).datos.solicitudes
        .find((s) => s.entrega_id && s.documentos.length === 4);
    assert.ok(solicitud, 'Luis tiene una solicitud enviada con los 4 documentos');
    const id = solicitud.entrega_id;

    for (const clave of ['solicitud', 'carta_compromiso', 'plan_trabajo', 'carta_asignacion']) {
        const descarga = await api(`/documentos/${id}/${clave}`, { token: tokens.luis });
        assert.equal(descarga.estado, 200, clave);
        assert.match(descarga.tipo, /wordprocessingml/);
        const texto = new PizZip(Buffer.from(descarga.datos)).file('word/document.xml').asText().replace(/<[^>]+>/g, '');
        const nombre = clave === 'carta_asignacion' ? 'Pérez Hernández Luis' : 'Luis Pérez Hernández';
        assert.ok(texto.includes(nombre), `${clave}: lleva el nombre`);
        assert.ok(!texto.includes('INSTRUCTIVO DE LLENADO'), `${clave}: sin la hoja del instructivo`);
        assert.ok(!/\{[a-z_0-9]+\}/.test(texto), `${clave}: no quedan marcadores sin rellenar`);
    }
    assert.equal((await api(`/documentos/${id}/solicitud`, { token: tokens.antonia })).estado, 404);
    assert.equal((await api(`/documentos/${id}/solicitud`, { token: tokens.admin })).estado, 200);
    assert.equal((await api(`/documentos/${id}/inexistente`, { token: tokens.luis })).estado, 404);
});

test('formulario de solicitud: muestra el instructivo con su número; el archivo generado no lleva números', async () => {
    const PizZip = require('pizzip');
    const solicitud = (await api('/estudiante/solicitudes', { token: tokens.luis })).datos.solicitudes
        .find((s) => s.entrega_id && s.documentos.length === 4);
    const formulario = (await api(`/estudiante/solicitudes/${solicitud.actividad_id}`, { token: tokens.luis })).datos;

    const domicilio = formulario.campos.find((c) => c.clave === 'domicilio');
    assert.deepEqual(domicilio.instrucciones.map((i) => `${i.documento} (${i.numero})`),
        ['Solicitud (4)', 'Carta compromiso (3)', 'Carta de asignación (5)']);
    const actividades = formulario.campos.find((c) => c.clave === 'actividades');
    assert.equal(actividades.columnas.find((c) => c.clave === 'periodo').instrucciones[0].numero, 7);
    assert.equal(formulario.instrucciones_fijas.nombre[0].numero, 1);

    for (const clave of ['solicitud', 'carta_compromiso', 'plan_trabajo', 'carta_asignacion']) {
        const descarga = await api(`/documentos/${solicitud.entrega_id}/${clave}`, { token: tokens.luis });
        const parrafos = new PizZip(Buffer.from(descarga.datos)).file('word/document.xml').asText().match(/<w:p[ >][\s\S]*?<\/w:p>/g);
        const conNumero = parrafos.map((p) => p.replace(/<[^>]+>/g, '')).filter((t) => /\(\d{1,2}\)/.test(t));
        assert.deepEqual(conNumero, [], `${clave}: sin números entre paréntesis`);
    }
});

test('foto del alumno: va en los recuadros de los documentos y es su foto de perfil', async () => {
    const PizZip = require('pizzip');
    const subir = (contenido, nombre) => {
        const datos = new FormData();
        datos.append('archivo', new Blob([contenido]), nombre);
        return api('/estudiante/foto', { metodo: 'POST', token: tokens.luis, formulario: datos });
    };
    assert.equal((await subir('no soy imagen', 'foto.jpg')).estado, 400);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    assert.equal((await subir(png, 'foto.png')).estado, 200);

    const perfil = (await api('/perfil', { token: tokens.luis })).datos.perfil;
    assert.equal(perfil.tiene_foto, true);
    const propia = await api(`/fotos/${perfil.estudiante_id}`, { token: tokens.luis });
    assert.equal(propia.estado, 200);
    assert.match(propia.tipo, /image\/png/);
    assert.equal((await api(`/fotos/${perfil.estudiante_id}`, { token: tokens.antonia })).estado, 404);
    assert.equal((await api(`/fotos/${perfil.estudiante_id}`, { token: tokens.admin })).estado, 200);

    const solicitud = (await api('/estudiante/solicitudes', { token: tokens.luis })).datos.solicitudes
        .find((s) => s.entrega_id && s.documentos.length === 4);
    for (const clave of ['solicitud', 'carta_asignacion']) {
        const zip = new PizZip(Buffer.from((await api(`/documentos/${solicitud.entrega_id}/${clave}`, { token: tokens.luis })).datos));
        assert.ok(zip.file('word/media/foto_alumno.png'), `${clave}: incluye la foto`);
        const xml = zip.file('word/document.xml').asText();
        assert.ok(xml.includes('r:embed="rIdFotoAlumno"'), `${clave}: la foto está colocada`);
        assert.ok(!xml.includes('%%FOTO%%') && !/>Foto</.test(xml), `${clave}: sin la palabra Foto ni marcas`);
        assert.ok(zip.file('word/_rels/document.xml.rels').asText().includes('media/foto_alumno.png'));
    }
});

test('documentos: se cumple el instructivo (oficina, jefe de la oficina y lugar)', async () => {
    const PizZip = require('pizzip');
    const textoDe = (descarga) => new PizZip(Buffer.from(descarga.datos)).file('word/document.xml').asText().replace(/<[^>]+>/g, '');
    const solicitud = (await api('/estudiante/solicitudes', { token: tokens.luis })).datos.solicitudes
        .find((s) => s.entrega_id && s.documentos.length === 4);
    const id = solicitud.entrega_id;

    const asignacion = textoDe(await api(`/documentos/${id}/carta_asignacion`, { token: tokens.luis }));
    assert.ok(asignacion.includes('JEFE DE LA OFNA. DE SERV. SOCIAL Lic. Jefa Capturada'));
    assert.ok(!asignacion.includes('d/m/a'), 'la fecha no lleva la guía d/m/a');
    assert.equal((await api('/admin/configuracion', { metodo: 'PUT', token: tokens.admin, cuerpo: { jefe_oficina: 'Lic. Rosa Jefa Oficina' } })).estado, 200);
    const puesto = (firmante_puesto) => api('/admin/configuracion', { metodo: 'PUT', token: tokens.admin, cuerpo: { firmante_puesto } });
    assert.equal((await puesto('Coordinador de Servicio Social')).estado, 400);
    assert.equal((await puesto('Jefa del Departamento de Gestión Tecnológica y Vinculación')).estado, 200);
    assert.equal((await api('/admin/configuracion', { token: tokens.admin })).datos.configuracion.firmante_puesto,
        'Jefa del Departamento de Gestión Tecnológica y Vinculación');
    const pide = (await api(`/estudiante/solicitudes/${solicitud.actividad_id}`, { token: tokens.luis })).datos;
    const campoJefe = pide.campos.find((c) => c.clave === 'jefe_oficina');
    assert.equal(campoJefe.instrucciones[0].numero, 18);
    assert.ok(/DONDE:\s*$/m.test(asignacion) || !asignacion.includes('DONDE: Actividades extraescolares'));

    const aprobada = textoDe(await api(`/documentos/${id}/solicitud`, { token: tokens.luis }));
    assert.match(aprobada, /SI\s*\(\s*X\s*\);\s*NO\s*\(\s*\)/);
    const documentos = require('../src/services/documentosService');
    const devuelta = new PizZip(documentos.generar('solicitud', {
        datos: {}, estudiante: { nombre: 'Prueba', numero_control: '1', carrera: 'ISC' },
        entrega: { estatus: 'con_observaciones', comentarios: 'Falta la firma del titular', fecha_entrega: '2026-11-12' }, oficina: {}
    })).file('word/document.xml').asText().replace(/<[^>]+>/g, '');
    assert.match(devuelta, /NO\s*\(\s*X\s*\)/);
    assert.ok(devuelta.includes('MOTIVO: Falta la firma del titular'));

    const formulario = (await api(`/estudiante/solicitudes/${solicitud.actividad_id}`, { token: tokens.luis })).datos;
    assert.equal(formulario.campos.find((c) => c.clave === 'lugar').opcional, true);
});

test('documentos: la tabla y las listas de actividades tienen una fila por actividad', async () => {
    const PizZip = require('pizzip');
    const documentos = require('../src/services/documentosService');
    const generar = (clave, n) => {
        const actividades = Array.from({ length: n }, (_, i) => ({
            actividad: `Actividad ${i + 1}`, descripcion: `Descripción ${i + 1}`, periodo: `Mes ${i + 1}`, resultados: `Resultado ${i + 1}`
        }));
        const xml = new PizZip(documentos.generar(clave, {
            datos: { actividades }, estudiante: { nombre: 'Prueba Uno Dos', numero_control: '1', carrera: 'ISC' },
            entrega: { estatus: 'entregado', fecha_entrega: '2026-11-12' }, oficina: {}
        })).file('word/document.xml').asText();
        return { xml, texto: xml.replace(/<[^>]+>/g, ' ') };
    };
    for (const n of [1, 3, 7]) {
        const plan = generar('plan_trabajo', n);
        const tabla = plan.xml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g).find((t) => /Resultados esperados/.test(t.replace(/<[^>]+>/g, '')));
        const filas = tabla.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g).filter((f) => /Actividad \d/.test(f.replace(/<[^>]+>/g, '')));
        assert.equal(filas.length, n, `plan con ${n} actividades`);
        const renglones = (xml) => xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g).map((p) => p.replace(/<[^>]+>/g, ''))
            .filter((t) => /Actividad \d/.test(t));
        for (const clave of ['carta_asignacion', 'solicitud']) {
            const lineas = renglones(generar(clave, n).xml);
            assert.equal(lineas.length, n, `${clave} con ${n} actividades: una por renglón`);
            lineas.forEach((t) => assert.equal((t.match(/Actividad \d/g) || []).length, 1));
        }
    }

    const asignacion = generar('carta_asignacion', 1).xml;
    const runDe = (texto) => asignacion.match(/<w:r\b[^>]*>(?:(?!<w:r\b|<\/w:r>)[\s\S])*?<\/w:r>/g).find((r) => r.includes(texto));
    assert.ok(/<w:u w:val="single"\/>/.test(runDe('Uno Dos Prueba')), 'el nombre va subrayado');
    assert.ok(!/<w:u w:val="single"\/>/.test(runDe('Actividad 1')), 'la actividad no va subrayada');
    assert.ok(!generar('carta_asignacion', 1).texto.includes('2.-'));
});

test('solicitud manual: se llena fuera del sistema, se sube en PDF, se firma, se sella y se entrega en físico', async () => {
    const pdf = (nombre, contenido = '%PDF-1.4 prueba') => {
        const formulario = new FormData();
        formulario.append('archivos', new Blob([contenido]), nombre);
        return formulario;
    };
    const maria = (await api('/estudiante/resumen', { token: tokens.luis })).datos.estudiante;
    const alta = await api('/admin/actividades', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { tipo: 'solicitud', manual: true, titulo: 'Solicitud manual de prueba', fecha_limite: '2030-01-31',
            descripcion: 'Llena el formato a mano', destinatarios: 'especifico', estudiante_id: maria.id }
    });
    assert.equal(alta.estado, 201);
    const actividadId = alta.datos.actividad_id;
    const adjuntar = (nombre, contenido) => {
        const formulario = new FormData();
        formulario.append('archivo', new Blob([contenido]), nombre);
        return api(`/admin/actividades/${actividadId}/archivos`, { metodo: 'POST', token: tokens.admin, formulario });
    };
    assert.equal((await adjuntar('formato.docx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0]))).estado, 201);
    assert.equal((await adjuntar('croquis.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).estado, 201);
    assert.equal((await adjuntar('falsa.png', 'no es imagen')).estado, 400);
    assert.equal((await adjuntar('formato-anterior.doc', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]))).estado, 201);
    assert.equal((await adjuntar('falso.doc', 'no es word')).estado, 400);
    assert.ok((await api('/admin/actividades', { token: tokens.admin })).datos.actividades.find((a) => a.id === actividadId).manual);

    const deMaria = async () => (await api('/estudiante/solicitudes', { token: tokens.luis })).datos.solicitudes
        .find((s) => s.actividad_id === actividadId);
    const vista = await deMaria();
    assert.equal(vista.manual, true);
    assert.equal(vista.archivos.length, 3);
    assert.equal((await api(`/estudiante/solicitudes/${actividadId}`, { token: tokens.luis })).estado, 400);

    const subir = (destino, formulario) =>
        api(`/estudiante/solicitudes/${actividadId}/${destino}`, { metodo: 'POST', token: tokens.luis, formulario });
    assert.equal((await subir('llenados', pdf('llenado.docx', 'PK\u0003\u0004'))).estado, 400);
    assert.equal((await subir('firmados', pdf('antes.pdf'))).estado, 404, 'aún no hay entrega');
    assert.equal((await subir('llenados', pdf('equivocado.pdf'))).estado, 201);
    assert.equal((await api(`/estudiante/solicitudes/${actividadId}/llenados/0`, { metodo: 'DELETE', token: tokens.luis })).estado, 200);
    assert.equal((await deMaria()).entrega_id, null);
    const envio = await subir('llenados', pdf('llenado.pdf'));
    assert.equal(envio.estado, 201);
    const id = envio.datos.entrega_id;
    assert.deepEqual((await deMaria()).llenados, ['llenado.pdf']);
    const paquete = (await api(`/documentos/${id}`, { token: tokens.admin })).datos;
    assert.deepEqual([paquete.documentos.length, paquete.entrega.manual, paquete.entrega.llenados], [0, true, ['llenado.pdf']]);
    assert.equal((await api(`/llenados/${id}/0`, { token: tokens.admin })).estado, 200);

    assert.equal((await api(`/admin/entregas/${id}/revision`, { metodo: 'POST', token: tokens.admin, cuerpo: { resultado: 'aprobado' } })).estado, 200);
    assert.equal((await deMaria()).estatus, 'pendiente_firmas');
    const aviso = (await campana(tokens.luis)).find((n) => /recolectar firma y sello/.test(n.asunto));
    assert.ok(aviso && /PDF/.test(aviso.mensaje) && /físicamente/.test(aviso.mensaje));

    assert.equal((await subir('firmados', pdf('sellado.docx', 'PK\u0003\u0004'))).estado, 400);
    assert.equal((await subir('firmados', pdf('sellado.pdf'))).estado, 200);
    assert.equal((await api(`/estudiante/solicitudes/${actividadId}/firmados/0`, { metodo: 'DELETE', token: tokens.luis })).estado, 200);
    assert.equal((await deMaria()).estatus, 'pendiente_firmas');
    assert.equal((await subir('firmados', pdf('sellado.pdf'))).estado, 200);
    assert.equal((await api(`/admin/entregas/${id}/revision`, { metodo: 'POST', token: tokens.admin, cuerpo: { resultado: 'aprobado' } })).estado, 400);
    assert.equal((await api(`/admin/entregas/${id}/revision`, {
        metodo: 'POST', token: tokens.admin, cuerpo: { resultado: 'aprobado', entrega_fisica: true }
    })).estado, 200);
    const final = (await api('/admin/entregas?bimestre=solicitud', { token: tokens.admin })).datos.entregas.find((e) => e.id === id);
    assert.equal(final.estatus, 'aprobado');
    assert.ok(final.entrega_fisica);
    assert.deepEqual(final.firmados, ['sellado.pdf']);
});

test('chatbot: avisa al estudiante de lo que le manda la oficina y le recuerda sus fechas límite', async () => {
    const luis = (await api('/estudiante/resumen', { token: tokens.luis })).datos.estudiante;
    assert.equal((await api('/chatbot/visto', { metodo: 'POST', token: tokens.luis })).estado, 200);
    assert.equal((await api('/chatbot/inicio', { token: tokens.luis })).datos.nuevas.length, 0);

    const envio = await api('/admin/notificaciones', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { destinatarios: 'especifico', estudiante_id: luis.id, asunto: 'Reunión del viernes', mensaje: 'Preséntate a las 10:00 en la oficina.' }
    });
    assert.ok([200, 201].includes(envio.estado));
    const inicio = (await api('/chatbot/inicio', { token: tokens.luis })).datos;
    assert.equal(inicio.nuevas.length, 1);
    assert.equal(inicio.nuevas[0].asunto, 'Reunión del viernes');
    assert.match(inicio.burbuja, /Reunión del viernes/);
    assert.match(inicio.html, /Preséntate a las 10:00/);
    assert.ok(inicio.novedades >= 1);
    assert.ok(Array.isArray(inicio.recordatorios));

    await api('/chatbot/visto', { metodo: 'POST', token: tokens.luis });
    assert.equal((await api('/chatbot/inicio', { token: tokens.luis })).datos.nuevas.length, 0);
    assert.ok(!(await api('/chatbot/inicio', { token: tokens.antonia })).datos.nuevas.some((n) => n.asunto === 'Reunión del viernes'));
});

test('chatbot del personal: avisa lo que mandaron los estudiantes y lo que falta por revisar', async () => {
    await api('/chatbot/visto', { metodo: 'POST', token: tokens.admin });
    assert.equal((await api('/chatbot/inicio', { token: tokens.admin })).datos.nuevas.length, 0);

    const bimestres = (await api('/estudiante/resumen', { token: tokens.luis })).datos.bimestres;
    const pendiente = bimestres.find((b) => !b.entrega_id);
    const entrega = await api('/estudiante/entregas', {
        metodo: 'POST', token: tokens.luis, formulario: formularioEntrega(pendiente.actividad_id, 100, 'reporte.pdf', '%PDF-1.4 prueba')
    });
    assert.equal(entrega.estado, 201);
    const inicio = (await api('/chatbot/inicio', { token: tokens.admin })).datos;
    assert.ok(inicio.nuevas.some((n) => /Nueva entrega/.test(n.asunto)));
    assert.ok(inicio.recordatorios.some((r) => r.includes('Luis Pérez Hernández')));
    assert.match(inicio.html, /Te falta por revisar/);
    assert.ok(inicio.burbuja);

    await api('/chatbot/visto', { metodo: 'POST', token: tokens.admin });
    const despues = (await api('/chatbot/inicio', { token: tokens.admin })).datos;
    assert.equal(despues.nuevas.length, 0);
    assert.ok(despues.recordatorios.length > 0);
});

test('configuración: horas que deben acumular los estudiantes', async () => {
    const poner = (horas_requeridas) => api('/admin/configuracion', { metodo: 'PUT', token: tokens.admin, cuerpo: { horas_requeridas } });
    assert.equal((await poner(0)).estado, 400);
    assert.equal((await poner(3000)).estado, 400);
    assert.equal((await poner(480)).estado, 200);
    assert.equal((await api('/admin/configuracion', { token: tokens.admin })).datos.configuracion.horas_requeridas, '480');

    assert.equal((await api('/estudiante/resumen', { token: tokens.luis })).datos.estudiante.horas_requeridas, 480);

    const alta = await api('/admin/estudiantes', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { sexo: 'Masculino', telefono: '9531234567', numero_control: '21629990', nombre: 'Horas Prueba', carrera: 'ISC', correo: 'horas@prueba.mx', fecha_inicio: '2026-09-01' }
    });
    assert.equal(alta.estado, 201);
    assert.equal((await api(`/admin/estudiantes/${alta.datos.estudiante_id}`, { token: tokens.admin })).datos.estudiante.horas_requeridas, 480);

    assert.equal((await poner(500)).estado, 200);
});

test('reportes bimestrales: un reporte oculto deja libre su número', async () => {
    const lista = async () => (await api('/admin/actividades', { token: tokens.admin })).datos;
    await api('/admin/configuracion', { metodo: 'PUT', token: tokens.admin, cuerpo: { max_reportes_bimestrales: 3 } });
    const segundo = (await lista()).actividades.find((a) => a.bimestre === 2 && !a.oculta);
    const crear = () => api('/admin/actividades', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { tipo: 'reporte_bimestral', titulo: 'Nuevo 2do reporte', fecha_limite: '2027-01-20', bimestre: 2 }
    });
    assert.equal((await crear()).estado, 409, 'el 2.º está visible');

    await api(`/admin/actividades/${segundo.id}/oculta`, { metodo: 'PUT', token: tokens.admin, cuerpo: { oculta: true } });
    assert.ok(!(await lista()).bimestrales.usados.includes(2));
    assert.equal((await crear()).estado, 201);

    assert.equal((await api(`/admin/actividades/${segundo.id}/oculta`, { metodo: 'PUT', token: tokens.admin, cuerpo: { oculta: false } })).estado, 409);
    await api('/admin/configuracion', { metodo: 'PUT', token: tokens.admin, cuerpo: { max_reportes_bimestrales: 4 } });
});

test('actividades: eliminar una actividad con sus entregas', async () => {
    const alta = await api('/admin/actividades', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { tipo: 'solicitud', manual: true, titulo: 'Solicitud para eliminar', fecha_limite: '2030-03-01', descripcion: 'Prueba' }
    });
    assert.equal(alta.estado, 201);
    const id = alta.datos.actividad_id;
    const pdf = new FormData();
    pdf.append('archivos', new Blob(['%PDF-1.4 prueba']), 'llenado.pdf');
    assert.equal((await api(`/estudiante/solicitudes/${id}/llenados`, { metodo: 'POST', token: tokens.luis, formulario: pdf })).estado, 201);

    assert.equal((await api(`/admin/actividades/${id}`, { metodo: 'DELETE', token: tokens.luis })).estado, 403);
    const borrada = await api(`/admin/actividades/${id}`, { metodo: 'DELETE', token: tokens.admin });
    assert.equal(borrada.estado, 200);
    assert.match(borrada.datos.message, /1 entrega/);

    assert.ok(!(await api('/admin/actividades', { token: tokens.admin })).datos.actividades.some((a) => a.id === id));
    assert.ok(!(await api('/estudiante/solicitudes', { token: tokens.luis })).datos.solicitudes.some((s) => s.actividad_id === id));
    assert.equal((await api(`/admin/actividades/${id}`, { metodo: 'DELETE', token: tokens.admin })).estado, 404);
});

test('reportes: periodo reportado de cada reporte (Reporte No. 01, 02, …)', async () => {
    const alta = await api('/admin/estudiantes', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { sexo: 'Femenino', telefono: '9531234567', numero_control: '21629980', nombre: 'Periodo Prueba', carrera: 'ISC', correo: 'periodo@prueba.mx', fecha_inicio: '2025-08-01' }
    });
    assert.equal(alta.estado, 201);
    const token = (await login('21629980', alta.datos.password_temporal, 'estudiante')).datos.token;
    const resumen = async () => (await api('/estudiante/resumen', { token })).datos;

    let datos = await resumen();
    assert.deepEqual(datos.inicio_reportes, { fecha: null, manual: true });
    assert.equal(datos.bimestres[0].numero_reporte, 1);
    assert.equal(datos.bimestres[0].periodo.captura, true, 'sin fecha todavía');
    assert.equal(datos.bimestres[0].periodo.texto, null);

    const subir = (actividad) => {
        const formulario = new FormData();
        formulario.append('horas', '120');
        formulario.append('archivos', new Blob(['%PDF-1.4 reporte']), 'reporte.pdf');
        return api(`/estudiante/reportes/${actividad}/llenados`, { metodo: 'POST', token, formulario });
    };
    assert.equal((await subir(datos.bimestres[0].actividad_id)).estado, 400, 'primero la fecha de inicio');

    const poner = (fecha) => api('/estudiante/fecha-inicio-solicitud', { metodo: 'PUT', token, cuerpo: { fecha } });
    assert.equal((await poner('no-es-fecha')).estado, 400);
    assert.equal((await poner('2025-08-18')).estado, 200);
    datos = await resumen();
    assert.deepEqual(datos.inicio_reportes, { fecha: '2025-08-18', manual: true });
    assert.equal(datos.bimestres[0].periodo.texto, 'Del día: 18 mes Agosto año 2025; al día: 18 mes Octubre año 2025');
    assert.equal(datos.bimestres[1].periodo.texto, 'Del día: 19 mes Octubre año 2025; al día: 19 mes Diciembre año 2025');

    const segundo = await subir(datos.bimestres[1].actividad_id);
    assert.equal(segundo.estado, 201);
    const paquete = (await api(`/documentos/${segundo.datos.entrega_id}`, { token: tokens.admin })).datos;
    assert.equal(paquete.entrega.periodo, 'Del día: 19 mes Octubre año 2025; al día: 19 mes Diciembre año 2025');
});

test('reportes: el número de reporte es el que eligió la oficina, aunque la fecha límite vaya en otro orden', async () => {
    const alta = await api('/admin/estudiantes', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { sexo: 'Masculino', telefono: '9531234567', numero_control: '21629970', nombre: 'Orden Prueba', carrera: 'ISC', correo: 'orden@prueba.mx', fecha_inicio: '2026-08-18' }
    });
    assert.equal(alta.estado, 201);
    const id = alta.datos.estudiante_id;
    const token = (await login('21629970', alta.datos.password_temporal, 'estudiante')).datos.token;
    await api('/estudiante/fecha-inicio-solicitud', { metodo: 'PUT', token, cuerpo: { fecha: '2026-08-18' } });

    await api('/admin/configuracion', { metodo: 'PUT', token: tokens.admin, cuerpo: { max_reportes_bimestrales: 12 } });
    const asignar = (cuerpo) => api('/admin/actividades', { metodo: 'POST', token: tokens.admin, cuerpo: { tipo: 'reporte_bimestral', destinatarios: 'especifico', estudiante_id: id, ...cuerpo } });
    assert.equal((await asignar({ titulo: 'Mi reporte 11', fecha_limite: '2026-11-18', bimestre: 11 })).estado, 201);
    assert.equal((await asignar({ titulo: 'Mi reporte 12', fecha_limite: '2026-11-17', bimestre: 12 })).estado, 201);
    assert.equal((await asignar({ titulo: 'Mi reporte sin número', fecha_limite: '2026-11-10' })).estado, 201);

    const reportes = (await api('/estudiante/resumen', { token })).datos.bimestres;
    const de = (titulo) => reportes.find((r) => r.titulo === titulo);
    assert.equal(de('Mi reporte 11').numero_reporte, 11);
    assert.equal(de('Mi reporte 12').numero_reporte, 12);
    assert.ok(reportes.indexOf(de('Mi reporte 11')) < reportes.indexOf(de('Mi reporte 12')), 'van en orden de número');
    assert.equal(de('Mi reporte sin número').numero_reporte, 13);
    const primero = (await api('/estudiante/resumen', { token })).datos.bimestres.find((r) => r.numero_reporte === 1);
    assert.equal(primero.periodo.texto, 'Del día: 18 mes Agosto año 2026; al día: 18 mes Octubre año 2026');
    const segundo = reportes.find((r) => r.numero_reporte === 2);
    assert.equal(segundo.periodo.texto, 'Del día: 19 mes Octubre año 2026; al día: 19 mes Diciembre año 2026');
    assert.ok(de('Mi reporte 12').periodo.inicio > de('Mi reporte 11').periodo.fin);

    const lista = (await api('/admin/actividades', { token: tokens.admin })).datos.actividades;
    const sinNumero = lista.find((a) => a.titulo === 'Mi reporte sin número');
    const editar = (bimestre) => api(`/admin/actividades/${sinNumero.id}`, {
        metodo: 'PUT', token: tokens.admin, cuerpo: { titulo: sinNumero.titulo, fecha_limite: sinNumero.fecha_limite, descripcion: '', bimestre }
    });
    assert.equal((await editar(11)).estado, 409, 'el 11 ya lo tiene su otro reporte');
    assert.equal((await editar(10)).estado, 200);
    await api('/admin/configuracion', { metodo: 'PUT', token: tokens.admin, cuerpo: { max_reportes_bimestrales: 4 } });
});

test('reportes: no se pueden registrar más horas que las que deben acumular', async () => {
    const alta = await api('/admin/estudiantes', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { sexo: 'Femenino', telefono: '9531234567', numero_control: '21629960', nombre: 'Tope Horas', carrera: 'ISC', correo: 'tope@prueba.mx', fecha_inicio: '2026-08-18' }
    });
    assert.equal(alta.estado, 201);
    const token = (await login('21629960', alta.datos.password_temporal, 'estudiante')).datos.token;
    await api('/estudiante/fecha-inicio-solicitud', { metodo: 'PUT', token, cuerpo: { fecha: '2026-08-18' } });
    const reportes = async () => (await api('/estudiante/resumen', { token })).datos.bimestres;
    const subir = (actividad, horas) => {
        const formulario = new FormData();
        formulario.append('horas', String(horas));
        formulario.append('archivos', new Blob(['%PDF-1.4 reporte']), 'reporte.pdf');
        return api(`/estudiante/reportes/${actividad}/llenados`, { metodo: 'POST', token, formulario });
    };

    let lista = await reportes();
    assert.equal(lista[0].horas_disponibles, 500);
    assert.equal((await subir(lista[0].actividad_id, 501)).estado, 400, 'más de 500 en un solo reporte');

    const primero = await subir(lista[0].actividad_id, 452);
    assert.equal(primero.estado, 201);
    assert.equal((await api(`/admin/entregas/${primero.datos.entrega_id}/revision`, { metodo: 'POST', token: tokens.admin, cuerpo: { resultado: 'aprobado' } })).estado, 200);

    lista = await reportes();
    assert.equal(lista[1].horas_disponibles, 48);
    const denegado = await subir(lista[1].actividad_id, 50);
    assert.equal(denegado.estado, 400);
    assert.match(denegado.datos.message, /máximo 48 hora/);
    assert.equal((await subir(lista[1].actividad_id, 48)).estado, 201);

    lista = await reportes();
    assert.equal(lista[2].horas_disponibles, 0);
    assert.equal((await subir(lista[2].actividad_id, 1)).estado, 400);
});

test('constancia de terminación (TecNM-VI-PO-002-05): datos automáticos y lo que llena el personal', async () => {
    const PizZip = require('pizzip');
    const { liberados } = (await api('/admin/liberaciones', { token: tokens.admin })).datos;
    assert.ok(liberados.length > 0, 'hay al menos un estudiante liberado');
    const alumno = liberados[0];
    await api('/admin/configuracion', { metodo: 'PUT', token: tokens.admin, cuerpo: { horas_requeridas: 500, firmante_puesto: 'Jefa del Departamento de Gestión Tecnológica y Vinculación', firmante_nombre: 'Antonia Martínez' } });

    const datos = (await api(`/admin/constancia-terminacion/${alumno.id}`, { token: tokens.admin })).datos;
    assert.equal(datos.automaticos.numero_control, alumno.numero_control);
    assert.equal(datos.automaticos.horas, '500');
    assert.equal(datos.automaticos.puesto_jefe, 'JEFA');
    assert.equal(datos.automaticos.nombre_jefe, 'ANTONIA MARTÍNEZ');
    assert.ok(['el', 'la'].includes(datos.automaticos.articulo));

    const generar = (cambios = {}) => api(`/admin/constancia-terminacion/${alumno.id}`, {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { desempeno: 'Excelente', ciudad: 'Heroica Ciudad de Tlaxiaco, Oaxaca', dia: 16, mes: 'noviembre', anio: 2026,
            director_nombre: 'Juan Pérez Ruiz', director_puesto: 'DIRECTORA', ...cambios }
    });
    assert.equal((await generar({ director_nombre: '' })).estado, 400, 'falta el (16)');
    assert.equal((await generar({ mes: 'mes' })).estado, 400, 'mes no válido');
    assert.equal((await api(`/admin/constancia-terminacion/${alumno.id}`, { token: tokens.luis })).estado, 403);

    const archivo = await generar();
    assert.equal(archivo.estado, 200);
    const texto = new PizZip(Buffer.from(archivo.datos)).file('word/document.xml').asText().replace(/<[^>]+>/g, '');
    assert.ok(texto.includes(alumno.nombre));
    assert.ok(texto.includes('cubriendo un total de 500 horas'));
    assert.ok(!texto.includes('480'));
    assert.ok(texto.includes('JEFA DEL DEPARTAMENTO DE GESTIÓN'));
    assert.ok(texto.includes('JUAN PÉREZ RUIZ') && texto.includes('DIRECTORA'));
    assert.ok(texto.includes('a los 16 días del mes de noviembre del año 2026'));
    assert.ok(texto.includes('DEPARTAMENTO: GESTIÓN TECNOLÓGICA Y VINCULACIÓN'));
    assert.ok(texto.includes('con un nivel de desempeño EXCELENTE'));
    assert.equal((await generar({ oficio: 'GTV/' })).estado, 400, '(2) solo con GTV/ no se acepta');
    const conOficio = await generar({ oficio: 'gt-001/2026' });
    assert.ok(new PizZip(Buffer.from(conOficio.datos)).file('word/document.xml').asText().replace(/<[^>]+>/g, '').includes('No. DE OFICIO: GT-001/2026'));
    assert.ok(!/\(\d+\)/.test(texto), 'sin los números del instructivo');
    const xmlConstancia = new PizZip(Buffer.from(archivo.datos)).file('word/document.xml').asText();
    assert.ok(!(xmlConstancia.match(/<w:r>[\s\S]*?<\/w:r>/g) || []).some((r) => r.includes('<w:u w:val="single"/>')));
    const runDe = (valor) => xmlConstancia.match(new RegExp(`<w:r>(?:(?!</w:r>).)*>${valor}</w:t></w:r>`))[0];
    assert.ok(!runDe('noviembre').includes('<w:b/>'), '(13) sin negritas');
    assert.ok(runDe(alumno.numero_control).includes('<w:b/>'), '(4) en negritas');

    const corregida = await generar({ actividades: '1. Primera actividad. 2. Segunda actividad' });
    const textoCorregido = new PizZip(Buffer.from(corregida.datos)).file('word/document.xml').asText().replace(/<[^>]+>/g, '');
    assert.ok(textoCorregido.includes('actividades: 1. Primera actividad. 2. Segunda actividad, cubriendo'));
    assert.ok(!texto.includes('INSTRUCTIVO'), 'sin la página del instructivo');

    const otra = (await api(`/admin/constancia-terminacion/${alumno.id}`, { token: tokens.admin })).datos;
    assert.equal(otra.capturados.director_nombre, 'Juan Pérez Ruiz');
    assert.equal(otra.capturados.director_puesto, 'DIRECTORA');
    await api('/admin/configuracion', { metodo: 'PUT', token: tokens.admin, cuerpo: { firmante_puesto: 'Jefe del Departamento de Gestión Tecnológica y Vinculación', firmante_nombre: 'Isaac Aquino Aquino' } });
});

test('constancia de terminación: fecha para recogerla, el alumno la sube en PDF y la oficina la aprueba', async () => {
    const alta = await api('/admin/estudiantes', {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { sexo: 'Femenino', telefono: '9531234567', numero_control: '21629950', nombre: 'Terminación Prueba', carrera: 'ISC', correo: 'terminacion@prueba.mx', fecha_inicio: '2026-08-18' }
    });
    const id = alta.datos.estudiante_id;
    const token = (await login('21629950', alta.datos.password_temporal, 'estudiante')).datos.token;
    const mia = async () => (await api('/estudiante/constancia-terminacion', { token })).datos.constancia;
    assert.equal(await mia(), null);

    const llenar = (cambios = {}) => api(`/admin/constancia-terminacion/${id}`, {
        metodo: 'POST', token: tokens.admin,
        cuerpo: { desempeno: 'Notable', ciudad: 'Tlaxiaco, Oaxaca', dia: 16, mes: 'noviembre', anio: 2026, director_nombre: 'Juan Pérez', director_puesto: 'DIRECTOR', actividades: '1. Una actividad', ...cambios }
    });
    assert.equal((await llenar()).estado, 200);
    assert.equal((await mia()).estatus, 'en_preparacion', 'sin fechas, el alumno solo ve que se prepara');

    const edicion = (await api(`/admin/constancia-terminacion/${id}`, { token: tokens.admin })).datos;
    assert.equal(edicion.capturados.desempeno, 'Notable');
    assert.equal(edicion.automaticos.actividades, '1. Una actividad');
    assert.equal(edicion.guardada.estatus, 'generada');

    const fechas = (fecha_recoger, fecha_limite) => api(`/admin/constancia-terminacion/${id}/entrega`, { metodo: 'PUT', token: tokens.admin, cuerpo: { fecha_recoger, fecha_limite } });
    assert.equal((await fechas('2026-11-20', '2026-11-19')).estado, 400, 'el límite no puede ser antes de recogerla');
    assert.equal((await fechas('2026-11-20', '2026-11-30')).estado, 200);
    let c = await mia();
    assert.deepEqual([c.estatus, c.fecha_recoger, c.fecha_limite], ['por_subir', '2026-11-20', '2026-11-30']);
    assert.ok((await campana(token)).some((n) => n.asunto === 'Tu Constancia de Terminación está lista'));

    assert.equal((await api(`/admin/constancia-terminacion/${id}/recordatorio`, { metodo: 'POST', token: tokens.admin })).estado, 200);
    assert.ok((await campana(token)).some((n) => /sube tu Constancia de Terminación/.test(n.asunto)));

    const subir = (nombre, contenido) => {
        const formulario = new FormData();
        formulario.append('archivo', new Blob([contenido]), nombre);
        return api('/estudiante/constancia-terminacion', { metodo: 'POST', token, formulario });
    };
    assert.equal((await subir('constancia.docx', 'PK\u0003\u0004')).estado, 400);
    assert.equal((await subir('constancia.pdf', '%PDF-1.4 constancia')).estado, 200);
    assert.equal((await mia()).estatus, 'subida');
    assert.equal((await api(`/constancia-terminacion/${id}/archivo`, { token: tokens.admin })).estado, 200);
    assert.equal((await api(`/constancia-terminacion/${id}/archivo`, { token: tokens.luis })).estado, 404);

    const revisar = (resultado, comentarios) => api(`/admin/constancia-terminacion/${id}/revision`, { metodo: 'POST', token: tokens.admin, cuerpo: { resultado, comentarios } });
    assert.equal((await revisar('con_observaciones', '')).estado, 400);
    assert.equal((await revisar('con_observaciones', 'No se lee el sello')).estado, 200);
    c = await mia();
    assert.deepEqual([c.estatus, c.comentarios], ['con_observaciones', 'No se lee el sello']);
    assert.equal((await subir('constancia2.pdf', '%PDF-1.4 legible')).estado, 200);
    assert.equal((await revisar('aprobada')).estado, 200);
    assert.equal((await mia()).estatus, 'aprobada');
    assert.equal((await subir('otra.pdf', '%PDF-1.4')).estado, 409);

    assert.equal((await api(`/admin/constancia-terminacion/${id}`, { metodo: 'DELETE', token: tokens.admin })).estado, 200);
    assert.equal(await mia(), null);
    assert.equal((await api(`/admin/constancia-terminacion/${id}`, { metodo: 'DELETE', token: tokens.admin })).estado, 404);

    assert.equal((await api(`/admin/estudiantes/${id}`, { metodo: 'DELETE', token: tokens.admin })).estado, 200);
    assert.equal((await api(`/admin/estudiantes/${id}`, { token: tokens.admin })).estado, 404);
});

test('liberación: un liberado sin Constancia de Terminación regresa a Listos para liberación', async () => {
    const lista = async () => (await api('/admin/liberaciones', { token: tokens.admin })).datos;
    const liberado = (await lista()).liberados[0];
    assert.ok(liberado, 'debe haber al menos un liberado');
    const regresar = (token) => api(`/admin/liberaciones/${liberado.id}`, { metodo: 'DELETE', token });
    if (liberado.constancia_estatus) {
        assert.equal((await regresar(tokens.admin)).estado, 409);
        assert.equal((await api(`/admin/constancia-terminacion/${liberado.id}`, { metodo: 'DELETE', token: tokens.admin })).estado, 200);
    }
    assert.equal((await regresar(tokens.luis)).estado, 403);
    assert.equal((await regresar(tokens.admin)).estado, 200);
    const despues = await lista();
    assert.ok(!despues.liberados.some((e) => e.id === liberado.id));
    const { liberacion } = (await api(`/admin/estudiantes/${liberado.id}`, { token: tokens.admin })).datos;
    assert.equal(liberacion.liberado, false);
    assert.equal(despues.elegibles.some((e) => e.id === liberado.id), liberacion.elegible, 'Listos para liberación según requisitos');
    const e = (await api(`/admin/estudiantes/${liberado.id}`, { token: tokens.admin })).datos.estudiante;
    assert.deepEqual([e.estado, e.folio_liberacion, e.fecha_liberacion], ['Activo', null, null]);
    assert.equal((await regresar(tokens.admin)).estado, 409);
});

test('copia de seguridad: se crea, se descarga y el día se guarda solo', async () => {
    const config = async () => (await api('/admin/configuracion', { token: tokens.admin })).datos;
    const inicial = await config();
    assert.equal(inicial.respaldo.dia_maximo, 28);
    assert.equal(inicial.configuracion.respaldo_dia, '28');

    // El día de la copia se puede cambiar (1 a 28); fuera de rango se rechaza
    assert.equal((await api('/admin/configuracion', { metodo: 'PUT', token: tokens.admin, cuerpo: { respaldo_dia: 31 } })).estado, 400);
    assert.equal((await api('/admin/configuracion', { metodo: 'PUT', token: tokens.admin, cuerpo: { respaldo_dia: 15 } })).estado, 200);
    assert.equal((await config()).configuracion.respaldo_dia, '15');

    const creada = await api('/admin/respaldo', { metodo: 'POST', token: tokens.admin });
    assert.equal(creada.estado, 200);
    assert.match(creada.datos.message, /registro\(s\)/);
    assert.ok(creada.datos.carpeta);

    const despues = await config();
    assert.ok(despues.configuracion.respaldo_ultimo, 'se guarda sola la fecha de la última copia');

    const descarga = await api('/admin/respaldo/descargar', { token: tokens.admin });
    assert.equal(descarga.estado, 200);
    assert.ok(descarga.datos.tablas.estudiantes && descarga.datos.tablas.configuracion, 'incluye las tablas');

    assert.equal((await api('/admin/respaldo', { metodo: 'POST', token: tokens.luis })).estado, 403);
    assert.equal((await api('/admin/configuracion', { metodo: 'PUT', token: tokens.admin, cuerpo: { respaldo_automatico: false } })).estado, 200);
    assert.equal((await config()).configuracion.respaldo_automatico, 'false');
});
