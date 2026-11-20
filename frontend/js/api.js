
const SS = (() => {
    const API = (window.API_BASE || '') + '/api';

    const leer = (clave) => {
        try {
            return sessionStorage.getItem(clave) || localStorage.getItem(clave);
        } catch {
            return null;
        }
    };

    const token = () => leer('token');

    function usuario() {
        try {
            return JSON.parse(leer('user'));
        } catch {
            return null;
        }
    }

    function borrarSesion() {
        for (const almacen of [localStorage, sessionStorage]) {
            try {
                almacen.removeItem('token');
                almacen.removeItem('user');
            } catch {
            }
        }
    }

    function guardarSesion(datos, recordar = false) {
        borrarSesion();
        const almacen = recordar ? localStorage : sessionStorage;
        almacen.setItem('token', datos.token);
        almacen.setItem('user', JSON.stringify(datos.user));
    }

    function cerrarSesion() {
        borrarSesion();
        location.replace('/index.html');
    }

    function usuarioRecordado(perfil, identificador) {
        const clave = 'recordar_' + perfil;
        try {
            if (identificador === undefined) return localStorage.getItem(clave);
            if (identificador) localStorage.setItem(clave, identificador);
            else localStorage.removeItem(clave);
        } catch {
        }
        return null;
    }

    async function api(ruta, opciones = {}) {
        const headers = {};
        if (token()) headers.Authorization = 'Bearer ' + token();

        let body = opciones.body;
        if (body && !(body instanceof FormData)) {
            headers['Content-Type'] = 'application/json';
            body = JSON.stringify(body);
        }

        let respuesta;
        try {
            respuesta = await fetch(API + ruta, { method: opciones.method || 'GET', headers, body });
        } catch {
            throw new Error('No se pudo conectar con el servidor');
        }

        if (respuesta.status === 401 && !opciones.esLogin) {
            cerrarSesion();
            throw new Error('Tu sesión expiró');
        }
        if (opciones.blob && respuesta.ok) return respuesta.blob();

        const datos = await respuesta.json().catch(() => ({}));
        if (!respuesta.ok) throw new Error(datos.message || 'Error en el servidor');
        return datos;
    }

    const esc = (texto) => String(texto ?? '').replace(/[&<>"']/g, (c) => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));

    function aFecha(valor) {
        if (!valor) return null;
        if (/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
            const [anio, mes, dia] = valor.split('-').map(Number);
            return new Date(anio, mes - 1, dia);
        }
        return new Date(valor);
    }

    const fechaLarga = (valor) => (valor
        ? aFecha(valor).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })
        : '—');

    const fechaCorta = (valor) => (valor ? aFecha(valor).toLocaleDateString('es-MX') : '—');

    const fechaHora = (valor) => (valor
        ? aFecha(valor).toLocaleString('es-MX', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
        : '—');

    const ESTATUS = {
        entregado: { texto: 'Entregado', clase: 'pendiente' },
        en_revision: { texto: 'En revisión', clase: 'revision' },
        con_observaciones: { texto: 'Con observaciones', clase: 'pendiente' },
        pendiente_firmas: { texto: 'Falta subir firmados (PDF)', clase: 'pendiente' },
        firmas_entregadas: { texto: 'Firmados por revisar', clase: 'revision' },
        aprobado: { texto: 'Aprobado', clase: 'aprobado' }
    };

    function aviso(mensaje, tipo = 'exito') {
        let contenedor = document.getElementById('ss-avisos');
        if (!contenedor) {
            contenedor = document.createElement('div');
            contenedor.id = 'ss-avisos';
            document.body.appendChild(contenedor);
        }
        const caja = document.createElement('div');
        caja.className = `ss-aviso ${tipo}`;
        caja.setAttribute('role', 'status');
        caja.textContent = mensaje;
        contenedor.appendChild(caja);
        setTimeout(() => caja.remove(), 6000);
    }

    async function conBoton(boton, accion) {
        const original = boton.innerHTML;
        boton.disabled = true;
        boton.textContent = 'Procesando...';
        try {
            return await accion();
        } catch (error) {
            aviso(error.message, 'error');
            return null;
        } finally {
            boton.disabled = false;
            boton.innerHTML = original;
        }
    }

    function confirmarEnvio(pregunta, detalle = '') {
        return confirm(`⚠ ${pregunta}${detalle ? '\n\n' + detalle : ''}`);
    }

    function abrirVentana(url = '', nombre = '_blank') {
        const ancho = Math.min(1100, screen.availWidth - 60);
        const alto = screen.availHeight - 80;
        const izquierda = Math.max(0, Math.round((screen.availWidth - ancho) / 2));
        const arriba = Math.max(0, Math.round((screen.availHeight - alto) / 2));
        return window.open(url, nombre, `popup=yes,width=${ancho},height=${alto},left=${izquierda},top=${arriba},resizable=yes,scrollbars=yes`);
    }

    async function abrirArchivo(entregaId, ruta = `/archivos/${entregaId}`, { enVentana = false } = {}) {
        const ventana = enVentana ? abrirVentana() : window.open('', '_blank');
        try {
            const blob = await api(ruta, { blob: true });
            ventana.location = URL.createObjectURL(blob);
        } catch (error) {
            ventana.close();
            aviso(error.message, 'error');
        }
    }

    function archivosActividad(actividadId, archivos, { quitar = false, titulo = 'Archivos de apoyo' } = {}) {
        if (!archivos || !archivos.length) return '';
        return `<div class="ss-archivos-actividad"><strong>${esc(titulo)}:</strong>
            ${archivos.map((x) => `<span class="ss-archivo">
                <button type="button" class="ss-archivo-enlace" data-archivo-actividad="${actividadId}" data-archivo="${x.id}" data-nombre="${esc(x.nombre)}" title="Descargar ${esc(x.nombre)}">${esc(x.nombre)}</button>
                ${quitar ? `<button type="button" class="ss-archivo-quitar" data-quitar-archivo="${x.id}" aria-label="Quitar ${esc(x.nombre)}">Quitar</button>` : ''}
            </span>`).join('')}</div>`;
    }

    document.addEventListener('click', async (evento) => {
        const enlace = evento.target.closest('[data-archivo-actividad]');
        if (!enlace) return;
        try {
            const blob = await api(`/actividades/${enlace.dataset.archivoActividad}/archivos/${enlace.dataset.archivo}`, { blob: true });
            const descarga = document.createElement('a');
            descarga.href = URL.createObjectURL(blob);
            descarga.download = enlace.dataset.nombre || enlace.textContent.trim();
            document.body.appendChild(descarga);
            descarga.click();
            descarga.remove();
            setTimeout(() => URL.revokeObjectURL(descarga.href), 1000);
        } catch (error) {
            aviso(error.message, 'error');
        }
    });

    function descargarCSV(nombre, columnas, filas) {
        const celda = (valor) => `"${String(valor ?? '').replace(/"/g, '""')}"`;
        const lineas = [columnas, ...filas].map((fila) => fila.map(celda).join(','));
        const blob = new Blob(['﻿' + lineas.join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const enlace = document.createElement('a');
        enlace.href = URL.createObjectURL(blob);
        enlace.download = nombre + '.csv';
        enlace.click();
        URL.revokeObjectURL(enlace.href);
    }

    function imprimirTabla(titulo, subtitulo, columnas, filas) {
        const ventana = window.open('', '_blank');
        ventana.document.write(`<!DOCTYPE html><html lang="es-MX"><head><meta charset="UTF-8"><title>${esc(titulo)}</title>
            <style>
                body { font-family: Arial, sans-serif; margin: 32px; color: #222; }
                h1 { font-size: 18px; margin: 0; } h2 { font-size: 13px; font-weight: normal; color: #555; margin: 4px 0 16px; }
                table { border-collapse: collapse; width: 100%; font-size: 12px; }
                th, td { border: 1px solid #999; padding: 6px 8px; text-align: left; }
                th { background: #e8eaf6; }
            </style></head><body>
            <h1>Instituto Tecnológico de Tlaxiaco — ${esc(titulo)}</h1>
            <h2>${esc(subtitulo)} · Generado el ${new Date().toLocaleDateString('es-MX')}</h2>
            <table><thead><tr>${columnas.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
            <tbody>${filas.map((f) => `<tr>${f.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>
            </body></html>`);
        ventana.document.close();
        ventana.focus();
        ventana.print();
    }

    function dibujarEncabezado(datos) {
        const encabezado = document.getElementById('encabezado');
        if (!encabezado) return;
        const esPersonal = datos.rol === 'administrador';
        encabezado.className = 'page-header' + (esPersonal ? ' personal-header' : '');
        encabezado.innerHTML = `
            <div class="header-container">
                <div class="header-logo">
                    <img src="/assets/logo-tecnm.png" alt="TecNM Logo" class="logo-img">
                    <h1>Sistema de Servicio Social</h1>
                </div>
                <div class="header-user">
                    <div class="ss-campana" id="campana"></div>
                    <a class="user-name" href="/perfil.html" title="Ver mi perfil">${esc(datos.nombre)}</a>
                    <span class="user-role${esPersonal ? ' personal-role' : ''}">${esPersonal ? esc(datos.ocupacion || 'Personal') : 'Estudiante'}</span>
                    ${datos.numero_control ? `<span class="user-control">${esc(datos.numero_control)}</span>` : ''}
                    <a href="#" class="btn-salir" id="btn-salir" title="Cerrar sesión" aria-label="Cerrar sesión">
                        <i class="fas fa-sign-out-alt"></i>
                    </a>
                </div>
            </div>`;
        document.getElementById('btn-salir').addEventListener('click', (evento) => {
            evento.preventDefault();
            cerrarSesion();
        });
        montarCampana(esPersonal ? CAMPANA_PERSONAL : CAMPANA_ESTUDIANTE);
    }

    const CATEGORIAS = [
        { clave: 'todas', nombre: 'Todas', tipos: null },
        { clave: 'revisiones', nombre: 'Revisiones', tipos: ['revision', 'liberacion'] },
        { clave: 'actividades', nombre: 'Actividades', tipos: ['actividad', 'recordatorio'] },
        { clave: 'oficina', nombre: 'Oficina', tipos: ['general', 'consulta', 'registro'] }
    ];

    const enCategoria = (n, categoria) => !categoria.tipos
        || categoria.tipos.includes(n.tipo)
        || (categoria.clave === 'oficina' && !CATEGORIAS.some((c) => c.tipos && c.tipos.includes(n.tipo)));

    const CAMPANA_ESTUDIANTE = {
        categorias: CATEGORIAS,
        enCategoria,
        ruta: '/estudiante/notificaciones',
        rutaLeidas: '/estudiante/notificaciones/leidas'
    };

    const CAMPANA_PERSONAL = {
        categorias: [
            { clave: 'todas', nombre: 'Todas' },
            { clave: 'recibidas', nombre: 'Recibidas' },
            { clave: 'enviadas', nombre: 'Enviadas' }
        ],
        enCategoria: (n, categoria) => categoria.clave === 'todas'
            || (categoria.clave === 'recibidas') === n.para_oficina,
        ruta: '/admin/notificaciones/campana',
        rutaLeidas: '/admin/notificaciones/leidas'
    };

    function montarCampana(config) {
        const campana = document.getElementById('campana');
        if (!campana) return;
        const CATEGORIAS = config.categorias;
        const enCategoria = config.enCategoria;

        let notificaciones = [];
        let categoria = 'todas';

        campana.innerHTML = `
            <button type="button" class="ss-campana-boton" aria-label="Notificaciones" aria-haspopup="true" aria-expanded="false">
                <i class="far fa-bell"></i>
                <span class="ss-campana-insignia" hidden></span>
            </button>
            <div class="ss-notif-panel" role="dialog" aria-label="Notificaciones" hidden>
                <div class="ss-notif-cabecera">
                    <h3>Notificaciones</h3>
                    <button type="button" class="ss-notif-todas" title="Marcar todas como leídas">Marcar leídas</button>
                </div>
                <div class="ss-notif-pestanas" role="tablist">
                    ${CATEGORIAS.map((c) => `
                        <button type="button" role="tab" data-categoria="${c.clave}">
                            <span class="ss-notif-nombre-pestana">${c.nombre}<i class="ss-notif-punto" hidden></i></span>
                        </button>`).join('')}
                </div>
                <div class="ss-notif-lista"></div>
            </div>`;

        const boton = campana.querySelector('.ss-campana-boton');
        const panel = campana.querySelector('.ss-notif-panel');
        const insignia = campana.querySelector('.ss-campana-insignia');
        const lista = campana.querySelector('.ss-notif-lista');

        const dosDigitos = (numero) => String(numero).padStart(2, '0');

        function dibujar() {
            const sinLeer = notificaciones.filter((n) => !n.leida).length;
            insignia.hidden = sinLeer === 0;
            insignia.textContent = sinLeer > 9 ? '9+' : sinLeer;
            boton.setAttribute('aria-label', sinLeer ? `Notificaciones, ${sinLeer} sin leer` : 'Notificaciones');

            campana.querySelectorAll('[data-categoria]').forEach((pestana) => {
                const c = CATEGORIAS.find((x) => x.clave === pestana.dataset.categoria);
                pestana.classList.toggle('activa', c.clave === categoria);
                pestana.setAttribute('aria-selected', c.clave === categoria);
                pestana.querySelector('.ss-notif-punto').hidden = !notificaciones.some((n) => !n.leida && enCategoria(n, c));
            });

            const visibles = notificaciones.filter((n) => enCategoria(n, CATEGORIAS.find((c) => c.clave === categoria)));
            lista.innerHTML = visibles.length
                ? visibles.map((n) => {
                    const fecha = aFecha(n.fecha_envio);
                    const mensaje = n.mensaje.replace(/^Hola, [^.]*\.\s*/, '');
                    return `
                        <button type="button" class="ss-notif-item${n.leida ? '' : ' sin-leer'}" data-id="${n.id}">
                            <span class="ss-notif-texto">
                                <span class="ss-notif-titulo">
                                    <strong>${esc(n.asunto)}</strong>
                                    <small>${dosDigitos(fecha.getDate())}/${dosDigitos(fecha.getMonth() + 1)}</small>
                                </span>
                                <span class="ss-notif-mensaje">${esc(mensaje)}</span>
                            </span>
                        </button>`;
                }).join('')
                : '<div class="ss-vacio">No tienes notificaciones aquí.</div>';
        }

        async function cargar() {
            try {
                notificaciones = (await api(config.ruta)).notificaciones;
                dibujar();
            } catch (error) {
                if (!notificaciones.length) {
                    lista.innerHTML = `<div class="ss-vacio">No se pudieron cargar las notificaciones (${esc(error.message)}). Intenta de nuevo en un momento.</div>`;
                }
            }
        }

        async function marcarLeidas(ids) {
            notificaciones.forEach((n) => { if (!ids || ids.includes(n.id)) n.leida = true; });
            dibujar();
            try {
                await api(config.rutaLeidas, { method: 'POST', body: ids ? { ids } : {} });
            } catch (error) {
                aviso(error.message, 'error');
            }
        }

        function abrir(abierto) {
            panel.hidden = !abierto;
            boton.setAttribute('aria-expanded', abierto);
            if (abierto) cargar();
        }

        boton.addEventListener('click', () => abrir(panel.hidden));
        campana.querySelector('.ss-notif-todas').addEventListener('click', () => marcarLeidas(null));

        campana.querySelector('.ss-notif-pestanas').addEventListener('click', (evento) => {
            const pestana = evento.target.closest('[data-categoria]');
            if (!pestana) return;
            categoria = pestana.dataset.categoria;
            dibujar();
        });

        lista.addEventListener('click', async (evento) => {
            const item = evento.target.closest('[data-id]');
            if (!item) return;
            const n = notificaciones.find((x) => x.id === item.dataset.id);
            if (!n.leida) await marcarLeidas([n.id]);

            if (n.enlace === '#chatbot') {
                abrir(false);
                const chatbot = document.getElementById('bot-panel');
                if (typeof toggleBot === 'function' && chatbot && chatbot.classList.contains('hidden')) toggleBot();
            } else if (n.enlace) {
                location.href = n.enlace;
            } else {
                lista.querySelector(`[data-id="${n.id}"]`).classList.add('expandida');
            }
        });

        document.addEventListener('click', (evento) => {
            if (!panel.hidden && !campana.contains(evento.target)) abrir(false);
        });
        document.addEventListener('keydown', (evento) => {
            if (evento.key === 'Escape' && !panel.hidden) {
                abrir(false);
                boton.focus();
            }
        });

        cargar();
        setInterval(() => { if (!document.hidden) cargar(); }, 60000);
    }

    function cerrarPorFlechas(datos) {
        borrarSesion();
        const perfil = datos && datos.rol === 'administrador' ? 'perfil=personal&' : '';
        location.replace('/index.html?' + perfil + 'aviso=flechas');
    }

    function iniciarPagina(rol = null) {
        const datos = usuario();
        if (!token() || !datos || (rol && datos.rol !== rol)) {
            if (!rol) {
                location.replace('/index.html');
                return null;
            }
            location.replace(rol === 'administrador' ? '/index.html?perfil=personal' : '/index.html');
            return null;
        }
        const navegacion = performance.getEntriesByType('navigation')[0];
        if (navegacion && navegacion.type === 'back_forward') {
            cerrarPorFlechas(datos);
            return null;
        }
        window.addEventListener('pageshow', (evento) => {
            if (evento.persisted) cerrarPorFlechas(datos);
        });
        dibujarEncabezado(datos);
        return datos;
    }

    const REQUISITOS_PASSWORD = [
        ['largo', 'Al menos 8 caracteres (ideal 12 o más)', (p) => p.length >= 8],
        ['mayuscula', 'Una letra mayúscula', (p) => /[A-Z]/.test(p)],
        ['minuscula', 'Una letra minúscula', (p) => /[a-z]/.test(p)],
        ['numero', 'Un número', (p) => /\d/.test(p)],
        ['simbolo', 'Un símbolo (! @ # $ % * …)', (p) => /[^A-Za-z0-9]/.test(p)]
    ];

    function requisitosPassword(campo, contenedor) {
        contenedor.innerHTML = `
            <ul class="ss-requisitos">${REQUISITOS_PASSWORD.map(([clave, texto]) => `<li data-regla="${clave}">${texto}</li>`).join('')}</ul>
            <p class="ss-fuerza" aria-live="polite"></p>`;
        const pintar = () => {
            const p = campo.value;
            REQUISITOS_PASSWORD.forEach(([clave, , cumple]) =>
                contenedor.querySelector(`[data-regla="${clave}"]`).classList.toggle('cumple', !!p && cumple(p)));
            const todos = REQUISITOS_PASSWORD.every(([, , cumple]) => cumple(p));
            const fuerza = contenedor.querySelector('.ss-fuerza');
            fuerza.className = 'ss-fuerza' + (todos ? (p.length >= 12 ? ' fuerte' : ' aceptable') : '');
            fuerza.textContent = !p ? '' : !todos ? 'Aún no cumple los requisitos'
                : p.length >= 12 ? 'Contraseña fuerte' : 'Aceptable: con 12 caracteres o más será más segura';
        };
        campo.addEventListener('input', pintar);
        campo.form && campo.form.addEventListener('reset', () => setTimeout(pintar));
        pintar();
        return () => REQUISITOS_PASSWORD.every(([, , cumple]) => cumple(campo.value));
    }

    function agregarOjo(campo) {
        const envoltura = document.createElement('div');
        envoltura.className = 'ss-con-ojo';
        campo.parentNode.insertBefore(envoltura, campo);
        envoltura.appendChild(campo);

        const boton = document.createElement('button');
        boton.type = 'button';
        boton.className = 'ss-ojo';
        boton.setAttribute('aria-label', 'Mostrar contraseña');
        boton.innerHTML = '<i class="fas fa-eye"></i>';
        boton.addEventListener('click', () => {
            const visible = campo.type === 'password';
            campo.type = visible ? 'text' : 'password';
            boton.innerHTML = `<i class="fas fa-eye${visible ? '-slash' : ''}"></i>`;
            boton.setAttribute('aria-label', visible ? 'Ocultar contraseña' : 'Mostrar contraseña');
        });
        campo.form && campo.form.addEventListener('reset', () => {
            campo.type = 'password';
            boton.innerHTML = '<i class="fas fa-eye"></i>';
            boton.setAttribute('aria-label', 'Mostrar contraseña');
        });
        envoltura.appendChild(boton);
    }

    async function fotoDe(estudianteId) {
        try {
            return URL.createObjectURL(await api(`/fotos/${encodeURIComponent(estudianteId)}`, { blob: true }));
        } catch {
            return null;
        }
    }

    return {
        requisitosPassword, agregarOjo, archivosActividad, fotoDe,
        api, token, usuario, guardarSesion, borrarSesion, cerrarSesion, usuarioRecordado, iniciarPagina,
        esc, aFecha, fechaLarga, fechaCorta, fechaHora, ESTATUS,
        aviso, conBoton, abrirArchivo, abrirVentana, confirmarEnvio, descargarCSV, imprimirTabla
    };
})();
