
let isBotOpen = false;
let isProcessing = false;
let botIniciado = false;

function crearWidget() {
    const widget = document.createElement('div');
    widget.id = 'bot-widget';
    widget.className = 'bot-container';
    widget.innerHTML = `
        <button id="bot-toggle" class="bot-toggle-btn" aria-label="Abrir chatbot">
            <i class="fas fa-robot"></i>
            <span class="notification-badge" style="display: none;"></span>
        </button>
        <div id="bot-burbuja" class="bot-burbuja" role="status" hidden>
            <button type="button" class="bot-burbuja-cerrar" aria-label="Ocultar aviso">✕</button>
            <span class="bot-burbuja-texto"></span>
        </div>
        <div id="bot-panel" class="bot-panel hidden">
            <div class="bot-header">
                <div class="bot-header-info">
                    <div>
                        <h4>Chatbot de Servicio Social</h4>
                        <p class="bot-status">En línea</p>
                    </div>
                </div>
                <button class="bot-close-btn" id="bot-close" aria-label="Cerrar chatbot">✕</button>
            </div>
            <div id="bot-messages" class="bot-messages" aria-live="polite"></div>
            <div id="bot-options" class="bot-options"></div>
            <div class="bot-input-area">
                <input type="text" id="bot-input" placeholder="Escribe tu pregunta..." class="bot-input" maxlength="500" aria-label="Escribe tu pregunta">
                <button class="bot-send-btn" id="bot-send" aria-label="Enviar">
                    Enviar
                </button>
            </div>
        </div>`;
    document.body.appendChild(widget);

    document.getElementById('bot-toggle').addEventListener('click', toggleBot);
    document.getElementById('bot-burbuja').addEventListener('click', (evento) => {
        ocultarBurbuja();
        if (!evento.target.closest('.bot-burbuja-cerrar') && !isBotOpen) toggleBot();
    });
    document.getElementById('bot-close').addEventListener('click', toggleBot);
    document.getElementById('bot-send').addEventListener('click', sendMessage);
    document.getElementById('bot-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') sendMessage();
    });
}

function toggleBot(automatico) {
    const panel = document.getElementById('bot-panel');
    isBotOpen = !isBotOpen;
    panel.classList.toggle('hidden', !isBotOpen);

    if (isBotOpen) {
        document.querySelector('.notification-badge').style.display = 'none';
        ocultarBurbuja();
        if (!botIniciado) iniciarConversacion();
        else if (pendientesDeMostrar.length) mostrarNuevas(pendientesDeMostrar);
        scrollToBottom();
        if (automatico !== true) document.getElementById('bot-input').focus();
    }
}

function mostrarOpciones(opciones) {
    const contenedor = document.getElementById('bot-options');
    contenedor.innerHTML = '';
    (opciones || []).forEach(({ clave, etiqueta }) => {
        const boton = document.createElement('button');
        boton.className = 'option-btn';
        boton.textContent = etiqueta;
        boton.addEventListener('click', () => handleOption(clave, etiqueta));
        contenedor.appendChild(boton);
    });
}

function showTypingIndicator() {
    const indicator = document.createElement('div');
    indicator.id = 'typing-indicator';
    indicator.className = 'message bot-message';
    indicator.innerHTML = '<div class="message-content typing-indicator"><span></span><span></span><span></span></div>';
    document.getElementById('bot-messages').appendChild(indicator);
    scrollToBottom();
}

function hideTypingIndicator() {
    const indicator = document.getElementById('typing-indicator');
    if (indicator) indicator.remove();
}

function getCurrentTime() {
    return new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
}

function addBotMessage(html) {
    const mensaje = document.createElement('div');
    mensaje.className = 'message bot-message';
    mensaje.innerHTML = `<div class="message-content">${html}<small class="message-time">${getCurrentTime()}</small></div>`;
    document.getElementById('bot-messages').appendChild(mensaje);
    scrollToBottom();
}

function addUserMessage(text) {
    const mensaje = document.createElement('div');
    mensaje.className = 'message user-message';
    const contenido = document.createElement('div');
    contenido.className = 'message-content';
    contenido.textContent = text;
    const hora = document.createElement('small');
    hora.className = 'message-time';
    hora.textContent = getCurrentTime();
    contenido.appendChild(hora);
    mensaje.appendChild(contenido);
    document.getElementById('bot-messages').appendChild(mensaje);
    scrollToBottom();
}

function scrollToBottom() {
    const contenedor = document.getElementById('bot-messages');
    if (contenedor) contenedor.scrollTop = contenedor.scrollHeight;
}

async function iniciarConversacion() {
    botIniciado = true;
    showTypingIndicator();
    try {
        const datos = await SS.api('/chatbot/inicio');
        hideTypingIndicator();
        addBotMessage(datos.html);
        mostrarOpciones(datos.opciones);
        pendientesDeMostrar = [];
        conocidas = datos.nuevas ? datos.nuevas.length : 0;
        marcarVisto(datos);
    } catch (error) {
        hideTypingIndicator();
        botIniciado = false;
        addBotMessage('No pude conectarme. Intenta de nuevo en un momento.');
    }
}

async function enviarAlBot(cuerpo, textoVisible) {
    if (isProcessing) return;
    isProcessing = true;
    document.getElementById('bot-send').disabled = true;

    addUserMessage(textoVisible);
    showTypingIndicator();
    try {
        const datos = await SS.api('/chatbot/mensaje', { method: 'POST', body: cuerpo });
        hideTypingIndicator();
        addBotMessage(datos.html);
        mostrarOpciones(datos.opciones);
    } catch (error) {
        hideTypingIndicator();
        addBotMessage('' + SS.esc(error.message));
    } finally {
        isProcessing = false;
        document.getElementById('bot-send').disabled = false;
    }
}

function handleOption(clave, etiqueta) {
    enviarAlBot({ opcion: clave }, etiqueta);
}

function sendMessage() {
    const input = document.getElementById('bot-input');
    const texto = input.value.trim();
    if (!texto || isProcessing) return;
    input.value = '';
    enviarAlBot({ texto }, texto);
}

let conocidas = 0;
let pendientesDeMostrar = [];

function mostrarBurbuja(texto) {
    const burbuja = document.getElementById('bot-burbuja');
    if (!texto || isBotOpen) return;
    burbuja.querySelector('.bot-burbuja-texto').textContent = texto;
    burbuja.hidden = false;
}

function ocultarBurbuja() {
    const burbuja = document.getElementById('bot-burbuja');
    if (burbuja) burbuja.hidden = true;
}

function ponerInsignia(total) {
    const badge = document.querySelector('.notification-badge');
    if (total > 0 && !isBotOpen) {
        badge.textContent = total > 9 ? '9+' : total;
        badge.style.display = '';
    } else {
        badge.style.display = 'none';
    }
}

function mostrarNuevas(nuevas) {
    if (!nuevas.length) return;
    const quien = SS.usuario().rol === 'estudiante' ? 'La oficina te envió' : 'Los estudiantes enviaron';
    addBotMessage(`<strong> ${quien} ${nuevas.length === 1 ? 'una notificación nueva' : nuevas.length + ' notificaciones nuevas'}:</strong><br>`
        + nuevas.map((n) => `• <strong>${SS.esc(n.asunto)}</strong><br><small>${SS.esc(n.mensaje)}</small>`).join('<br>')
        + '<br>Puedes verlas completas en la campana 🔔.');
    pendientesDeMostrar = [];
    marcarVisto({ nuevas });
}

function marcarVisto(datos) {
    if (!datos.nuevas || !datos.nuevas.length) return;
    SS.api('/chatbot/visto', { method: 'POST' }).catch(() => {});
}

async function revisarNovedades(primeraVez) {
    try {
        const datos = await SS.api('/chatbot/inicio');
        const nuevas = datos.nuevas || [];
        if (isBotOpen && botIniciado) {
            if (nuevas.length) mostrarNuevas(nuevas);
            return;
        }
        ponerInsignia(datos.novedades);
        const llegoAlgo = nuevas.length > conocidas || (primeraVez && nuevas.length > 0);
        const hayQueMostrar = (datos.recordatorios || []).length > 0 || datos.sin_leer > 0;
        const recordar = primeraVez && hayQueMostrar && (enInicio() || !avisoDeSesion());
        conocidas = nuevas.length;
        if (llegoAlgo && botIniciado) pendientesDeMostrar = nuevas;
        if (llegoAlgo || recordar) toggleBot(true);
    } catch {
    }
}

const enInicio = () => /^\/(estudiante|personal)\.html$/.test(location.pathname);

const claveRecordatorio = () => 'chatbot-recordatorio-' + String(SS.token()).slice(-16);

function avisoDeSesion() {
    try {
        if (sessionStorage.getItem(claveRecordatorio())) return true;
        sessionStorage.setItem(claveRecordatorio(), '1');
    } catch {
    }
    return false;
}

document.addEventListener('DOMContentLoaded', async () => {
    if (typeof SS === 'undefined' || !SS.token() || !SS.usuario()) return;

    crearWidget();

    await revisarNovedades(true);
    setInterval(() => { if (!document.hidden) revisarNovedades(false); }, 60000);
});
