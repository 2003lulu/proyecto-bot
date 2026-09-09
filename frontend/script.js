// =============================================
// 1. CONFIGURACIÓN Y DATOS DE SIMULACIÓN
// =============================================

// Datos simulados del estudiante
const studentData = {
    nombre: "Antonia Martínez Sandoval",
    noControl: "21620233",
    horasRegistradas: 350,
    horasTotales: 500,
    porcentaje: 70,
    estado: "Activo",
    fechaInicio: "Agosto 2026",
    fechaTermino: "Enero 2027",
    bimestres: [
        { numero: 1, calificacion: 85, entregado: true },
        { numero: 2, calificacion: 70, entregado: true },
        { numero: 3, calificacion: 0, entregado: false },
        { numero: 4, calificacion: 0, entregado: false }
    ]
};

// Base de datos de FAQs (simulada)
const faqDatabase = {
    "horas registradas": "📊 Has registrado 350 de 500 horas (70% completado). Te faltan 150 horas para terminar.",
    "estatus": "✅ Tu servicio social está ACTIVO. Iniciaste en Agosto 2026 y tienes programado terminar en Enero 2027.",
    "reporte": "📝 Los reportes bimestrales se entregan en formato PDF o DOCX. Las fechas límite son el 15 de cada bimestre.",
    "fecha limite": "📅 Las fechas límite de entrega son: 15 de octubre, 15 de diciembre, 15 de febrero y 15 de abril.",
    "progreso": "📊 Llevas 350 horas de 500 (70%). Has entregado 2 de 4 reportes bimestrales.",
    "liberacion": "🎓 Tu carta de liberación se generará automáticamente cuando completes las 500 horas y todos tus reportes estén aprobados.",
    "contacto": "💬 Puedes contactar al coordinador de Servicio Social en servicio.social@tlaxiaco.tecnm.mx o llamar al (953) 55 21322 ext. 123.",
    "ayuda": "🆘 Para soporte técnico, escribe a sistemas@tlaxiaco.tecnm.mx. También puedes consultar los tutoriales en la sección de ayuda.",
    "default": "📝 No tengo una respuesta específica para esa pregunta. Por favor, selecciona una opción del menú o contacta al coordinador."
};

// =============================================
// 2. ESTADO DEL BOT
// =============================================

let isBotOpen = false;
let isProcessing = false;
let messageCount = 0;

// =============================================
// 3. FUNCIONES DEL BOT
// =============================================

/**
 * Alterna la visibilidad del panel del bot
 */
function toggleBot() {
    const panel = document.getElementById('bot-panel');
    if (!panel) return;
    
    isBotOpen = !isBotOpen;
    
    if (isBotOpen) {
        panel.classList.remove('hidden');
        const badge = document.querySelector('.notification-badge');
        if (badge) badge.style.display = 'none';
        if (messageCount === 0) {
            showWelcomeMessage();
        }
        scrollToBottom();
    } else {
        panel.classList.add('hidden');
    }
}

/**
 * Muestra el mensaje de bienvenida
 */
function showWelcomeMessage() {
    const welcomeHTML = `
        <strong>🤖 ¡Hola, Antonia!</strong><br><br>
        Soy tu asistente virtual para el Servicio Social. Puedes consultar:
        <br><br>
        📋 <strong>Tu estatus</strong> - Horas, calificaciones y fechas<br>
        📝 <strong>Reportes</strong> - Formatos, fechas y revisiones<br>
        📚 <strong>Documentación</strong> - Normativa y guías<br>
        💬 <strong>Contacto</strong> - Coordinador y soporte<br><br>
        Selecciona una opción del menú o escribe tu pregunta 👇
    `;
    addBotMessage(welcomeHTML);
    messageCount++;
    showMainMenu();
}

/**
 * Muestra el menú principal de opciones
 */
function showMainMenu() {
    const optionsContainer = document.getElementById('bot-options');
    if (!optionsContainer) return;
    
    optionsContainer.innerHTML = `
        <button class="option-btn" onclick="handleOption('status')">
            <span class="option-icon">📋</span> Mi Estatus
        </button>
        <button class="option-btn" onclick="handleOption('deliveries')">
            <span class="option-icon">📝</span> Entregas y Reportes
        </button>
        <button class="option-btn" onclick="handleOption('calendar')">
            <span class="option-icon">⏰</span> Calendario y Fechas
        </button>
        <button class="option-btn" onclick="handleOption('docs')">
            <span class="option-icon">📚</span> Documentación
        </button>
        <button class="option-btn" onclick="handleOption('help')">
            <span class="option-icon">🆘</span> Ayuda y Soporte
        </button>
        <button class="option-btn" onclick="handleOption('progress')">
            <span class="option-icon">📊</span> Progreso y Calificaciones
        </button>
        <button class="option-btn" onclick="handleOption('contact')">
            <span class="option-icon">💬</span> Contacto con Coordinador
        </button>
        <button class="option-btn" onclick="handleOption('faq')">
            <span class="option-icon">❓</span> Preguntas Frecuentes
        </button>
    `;
}

/**
 * Maneja la selección de una opción del menú
 */
function handleOption(option) {
    const optionLabels = {
        'status': '📋 Mi Estatus',
        'deliveries': '📝 Entregas y Reportes',
        'calendar': '⏰ Calendario y Fechas',
        'docs': '📚 Documentación',
        'help': '🆘 Ayuda y Soporte',
        'progress': '📊 Progreso y Calificaciones',
        'contact': '💬 Contacto con Coordinador',
        'faq': '❓ Preguntas Frecuentes'
    };
    
    addUserMessage(optionLabels[option] || option);
    showTypingIndicator();
    
    setTimeout(() => {
        hideTypingIndicator();
        
        switch(option) {
            case 'status':
                showStatusInfo();
                break;
            case 'deliveries':
                showDeliveriesInfo();
                break;
            case 'calendar':
                showCalendarInfo();
                break;
            case 'docs':
                showDocumentationInfo();
                break;
            case 'help':
                showHelpInfo();
                break;
            case 'progress':
                showProgressInfo();
                break;
            case 'contact':
                showContactInfo();
                break;
            case 'faq':
                showFaqInfo();
                break;
            default:
                showMainMenu();
        }
    }, 800);
}

/**
 * Muestra información del estatus del estudiante
 */
function showStatusInfo() {
    const statusHTML = `
        <strong>📋 Tu Estatus Actual</strong><br><br>
        <strong>Nombre:</strong> ${studentData.nombre}<br>
        <strong>No. Control:</strong> ${studentData.noControl}<br>
        <strong>Horas registradas:</strong> ${studentData.horasRegistradas} / ${studentData.horasTotales}<br>
        <strong>Porcentaje de avance:</strong> ${studentData.porcentaje}%<br>
        <strong>Estado:</strong> ✅ ${studentData.estado}<br>
        <strong>Fecha de inicio:</strong> ${studentData.fechaInicio}<br>
        <strong>Fecha estimada de término:</strong> ${studentData.fechaTermino}<br>
        <br>
        📌 Puedes ver más detalles en la sección "Mi Perfil" del sistema.
    `;
    addBotMessage(statusHTML);
    showMainMenu();
}

/**
 * Muestra información sobre entregas y reportes
 */
function showDeliveriesInfo() {
    const optionsContainer = document.getElementById('bot-options');
    optionsContainer.innerHTML = `
        <button class="option-btn" onclick="handleSubOption('format')">
            <span class="option-icon">📄</span> Formato de reporte bimestral
        </button>
        <button class="option-btn" onclick="handleSubOption('upload')">
            <span class="option-icon">📤</span> ¿Cómo subir mi reporte?
        </button>
        <button class="option-btn" onclick="handleSubOption('review')">
            <span class="option-icon">✅</span> Revisión y retroalimentación
        </button>
        <button class="option-btn" onclick="handleSubOption('liberation')">
            <span class="option-icon">📜</span> Reporte de liberación
        </button>
        <button class="option-btn" onclick="handleSubOption('activities')">
            <span class="option-icon">📋</span> Tipos de actividades válidas
        </button>
        <button class="option-btn" onclick="handleOption('main')" style="border-color: #1a237e; background: #e8eaf6;">
            <span class="option-icon">🔙</span> Volver al menú principal
        </button>
    `;
}

/**
 * Maneja las sub-opciones de entregas
 */
function handleSubOption(subOption) {
    const subLabels = {
        'format': '📄 Formato de reporte bimestral',
        'upload': '📤 ¿Cómo subir mi reporte?',
        'review': '✅ Revisión y retroalimentación',
        'liberation': '📜 Reporte de liberación',
        'activities': '📋 Tipos de actividades válidas'
    };
    
    addUserMessage(subLabels[subOption] || subOption);
    showTypingIndicator();
    
    setTimeout(() => {
        hideTypingIndicator();
        
        const responses = {
            'format': `
                <strong>📄 Formato de Reporte Bimestral</strong><br><br>
                Puedes descargar el formato oficial en los siguientes enlaces:<br><br>
                🔗 <a href="#" onclick="alert('Simulación: Descargando formato DOCX')">Descargar Formato (DOCX)</a><br>
                🔗 <a href="#" onclick="alert('Simulación: Descargando formato PDF')">Descargar Formato (PDF)</a><br><br>
                ⚠️ Recuerda que el reporte debe contener:<br>
                • Datos generales del estudiante<br>
                • Descripción de actividades realizadas<br>
                • Horas invertidas por actividad<br>
                • Evidencias (fotos, documentos, etc.)
            `,
            'upload': `
                <strong>📤 ¿Cómo subir tu reporte bimestral?</strong><br><br>
                <strong>Paso a paso:</strong><br>
                1. Ingresa al módulo <strong>"Mis Entregas"</strong><br>
                2. Selecciona el periodo bimestral correspondiente<br>
                3. Haz clic en <strong>"Subir Reporte"</strong><br>
                4. Selecciona el archivo (formato PDF o DOCX)<br>
                5. Confirma la carga<br><br>
                ⚠️ <strong>Requisitos del archivo:</strong><br>
                • Tamaño máximo: 10 MB<br>
                • Formatos permitidos: .pdf, .docx<br>
                • Nombre: Apellidos_Nombre_BimestreX.pdf
            `,
            'review': `
                <strong>✅ Revisión y Retroalimentación</strong><br><br>
                Después de subir tu reporte, el coordinador lo revisará en un plazo de <strong>3 a 5 días hábiles</strong>.<br><br>
                📌 <strong>¿Qué pasa después?</strong><br>
                • Recibirás una notificación por correo electrónico<br>
                • Podrás ver la retroalimentación en el sistema<br>
                • Si hay observaciones, deberás corregir y re-subir<br>
                • Una vez aprobado, se registra automáticamente<br><br>
                🔍 Puedes consultar el estado de revisión en "Mis Entregas".
            `,
            'liberation': `
                <strong>📜 Reporte de Liberación</strong><br><br>
                Tu carta de liberación se generará automáticamente cuando:<br><br>
                ✅ Completas las <strong>500 horas</strong> reglamentarias<br>
                ✅ Todos tus reportes bimestrales están <strong>aprobados</strong><br>
                ✅ Tienes el <strong>dictamen favorable</strong> del coordinador<br><br>
                📌 <strong>¿Cómo obtenerla?</strong><br>
                1. Ve a la sección <strong>"Liberación"</strong><br>
                2. Descarga el archivo en formato PDF<br>
                3. Imprime y firma (si es necesario)<br><br>
                📎 La carta incluye: datos del estudiante, horas realizadas, actividades y calificación final.
            `,
            'activities': `
                <strong>📋 Tipos de Actividades Válidas</strong><br><br>
                Las siguientes actividades son válidas para reportar en el Servicio Social:<br><br>
                • 🏛️ <strong>Vinculación comunitaria:</strong> Proyectos con beneficio social<br>
                • 📚 <strong>Proyectos de desarrollo social:</strong> Programas educativos o de salud<br>
                • 🎓 <strong>Asesorías académicas:</strong> Apoyo a estudiantes de niveles básicos<br>
                • 🛠️ <strong>Talleres y capacitaciones:</strong> Impartición de cursos técnicos<br>
                • 📊 <strong>Apoyo en programas institucionales:</strong> Proyectos del TecNM<br>
                • ✅ <strong>Otras actividades</strong> aprobadas por el departamento<br><br>
                ⚠️ Consulta con tu coordinador antes de iniciar una actividad no listada.
            `
        };
        
        addBotMessage(responses[subOption] || '❌ Opción no disponible');
        showDeliveriesInfo();
    }, 800);
}

/**
 * Muestra información del calendario
 */
function showCalendarInfo() {
    const calendarHTML = `
        <strong>📅 Calendario de Fechas Importantes</strong><br><br>
        <strong>📝 Fechas límite de entrega de reportes:</strong><br>
        • 1er Bimestre: 15 de octubre<br>
        • 2do Bimestre: 15 de diciembre<br>
        • 3er Bimestre: 15 de febrero<br>
        • 4to Bimestre: 15 de abril<br><br>
        <strong>📆 Periodo de Servicio Social:</strong><br>
        • Inicio: Agosto 2026<br>
        • Término: Enero 2027<br><br>
        <strong>🎯 Eventos importantes:</strong><br>
        • Semana de inducción: 1ra semana de agosto<br>
        • Reuniones de seguimiento: Cada bimestre<br>
        • Clausura: 2da semana de enero<br><br>
        📌 <a href="#" onclick="alert('Simulación: Abriendo calendario completo')">Ver calendario completo</a>
    `;
    addBotMessage(calendarHTML);
    showMainMenu();
}

/**
 * Muestra información de documentación
 */
function showDocumentationInfo() {
    const docsHTML = `
        <strong>📚 Documentación Disponible</strong><br><br>
        📘 <a href="#" onclick="alert('Simulación: Abriendo normativa del TecNM')">Normativa del Servicio Social TecNM</a><br>
        📗 <a href="#" onclick="alert('Simulación: Abriendo guía del prestador')">Guía del prestador de servicio social</a><br>
        📕 <a href="#" onclick="alert('Simulación: Descargando plantillas')">Plantillas de cartas y oficios</a><br>
        📙 <a href="#" onclick="alert('Simulación: Abriendo reglamento interno')">Reglamento interno del IT Tlaxiaco</a><br>
        📄 <a href="#" onclick="alert('Simulación: Abriendo guía de uso del sistema')">Guía de uso del sistema</a><br><br>
        📌 También puedes consultar estos documentos en la sección <strong>"Documentación"</strong> del sistema.
    `;
    addBotMessage(docsHTML);
    showMainMenu();
}

/**
 * Muestra información de ayuda y soporte
 */
function showHelpInfo() {
    const helpHTML = `
        <strong>🆘 Centro de Ayuda</strong><br><br>
        📹 <a href="#" onclick="alert('Simulación: Abriendo tutoriales en video')">Tutoriales en video</a><br>
        📖 <a href="#" onclick="alert('Simulación: Abriendo guía de uso')">Guía de uso paso a paso</a><br>
        🔧 <a href="#" onclick="alert('Simulación: Abriendo solución de problemas')">Solución de problemas comunes</a><br>
        🐛 <a href="#" onclick="alert('Simulación: Abriendo reporte de fallas')">Reporte de fallas técnicas</a><br><br>
        ⚡ <strong>Soporte técnico:</strong><br>
        Correo: sistemas@tlaxiaco.tecnm.mx<br>
        Teléfono: (953) 55 21322 ext. 200<br><br>
        📌 <strong>Horario de soporte:</strong><br>
        Lunes a viernes de 9:00 a 17:00 hrs
    `;
    addBotMessage(helpHTML);
    showMainMenu();
}

/**
 * Muestra información de progreso y calificaciones
 */
function showProgressInfo() {
    const progressHTML = `
        <strong>📊 Tu Progreso Actual</strong><br><br>
        <strong>📈 Avance general:</strong><br>
        • Horas registradas: ${studentData.horasRegistradas} / ${studentData.horasTotales} (${studentData.porcentaje}%)<br>
        • Reportes entregados: ${studentData.bimestres.filter(b => b.entregado).length} / 4 bimestres<br><br>
        <strong>📝 Calificaciones por bimestre:</strong><br>
        • 1er Bimestre: ${studentData.bimestres[0].calificacion}% ✅ Entregado<br>
        • 2do Bimestre: ${studentData.bimestres[1].calificacion}% ✅ Entregado<br>
        • 3er Bimestre: ${studentData.bimestres[2].calificacion}% ⏳ Pendiente<br>
        • 4to Bimestre: ${studentData.bimestres[3].calificacion}% ⏳ Pendiente<br><br>
        <strong>🎯 Promedio actual:</strong> ${Math.round(studentData.bimestres.filter(b => b.entregado).reduce((sum, b) => sum + b.calificacion, 0) / studentData.bimestres.filter(b => b.entregado).length)}%<br><br>
        📌 Para detalles completos, consulta la sección <strong>"Progreso"</strong> del sistema.
    `;
    addBotMessage(progressHTML);
    showMainMenu();
}

/**
 * Muestra información de contacto
 */
function showContactInfo() {
    const contactHTML = `
        <strong>💬 Contacto con el Área de Servicio Social</strong><br><br>
        <strong>👤 Coordinador de Servicio Social:</strong><br>
        • Nombre: Ing. Isaac Aquino Aquino<br>
        • Correo: servicio.social@tlaxiaco.tecnm.mx<br>
        • Teléfono: (953) 55 21322 ext. 123<br><br>
        <strong>🕐 Horario de atención:</strong><br>
        • Lunes a viernes: 9:00 - 17:00 hrs<br>
        • Oficina: Departamento de Gestión Tecnológica y Vinculación<br><br>
        <strong>📧 Para solicitar una cita o reunión:</strong><br>
        Envía un correo con tu No. de Control y el asunto de tu consulta.<br><br>
        📌 <a href="#" onclick="alert('Simulación: Abriendo formulario de contacto')">Enviar mensaje al coordinador</a>
    `;
    addBotMessage(contactHTML);
    showMainMenu();
}

/**
 * Muestra preguntas frecuentes
 */
function showFaqInfo() {
    const faqHTML = `
        <strong>❓ Preguntas Frecuentes</strong><br><br>
        <strong>❓ ¿Cuántas horas debo completar?</strong><br>
        Son ${studentData.horasTotales} horas reglamentarias, distribuidas en un periodo de 6 meses.<br><br>
        <strong>❓ ¿Qué formato debo usar para los reportes?</strong><br>
        El formato oficial está disponible en DOCX y PDF en la sección de documentación.<br><br>
        <strong>❓ ¿Cada cuándo entrego reportes?</strong><br>
        Los reportes son bimestrales, con fechas límite específicas en el calendario.<br><br>
        <strong>❓ ¿Qué pasa si no entrego a tiempo?</strong><br>
        Se aplican penalizaciones según la normativa. Consulta el reglamento interno.<br><br>
        <strong>❓ ¿Cómo solicito una prórroga?</strong><br>
        Debes enviar una solicitud formal al coordinador con justificación válida.<br><br>
        📌 <a href="#" onclick="alert('Simulación: Abriendo FAQ completo')">Ver todas las preguntas frecuentes</a>
    `;
    addBotMessage(faqHTML);
    showMainMenu();
}

/**
 * Muestra el indicador de "escribiendo..."
 */
function showTypingIndicator() {
    const messagesContainer = document.getElementById('bot-messages');
    if (!messagesContainer) return;
    
    const indicator = document.createElement('div');
    indicator.id = 'typing-indicator';
    indicator.className = 'message bot-message';
    indicator.innerHTML = `
        <div class="message-content typing-indicator">
            <span></span><span></span><span></span>
        </div>
    `;
    messagesContainer.appendChild(indicator);
    scrollToBottom();
}

/**
 * Oculta el indicador de "escribiendo..."
 */
function hideTypingIndicator() {
    const indicator = document.getElementById('typing-indicator');
    if (indicator) {
        indicator.remove();
    }
}

/**
 * Agrega un mensaje del bot al chat
 */
function addBotMessage(html) {
    const messagesContainer = document.getElementById('bot-messages');
    if (!messagesContainer) return;
    
    const messageDiv = document.createElement('div');
    messageDiv.className = 'message bot-message';
    messageDiv.innerHTML = `
        <div class="message-content">
            ${html}
            <small class="message-time">${getCurrentTime()}</small>
        </div>
    `;
    messagesContainer.appendChild(messageDiv);
    messageCount++;
    scrollToBottom();
}

/**
 * Agrega un mensaje del usuario al chat
 */
function addUserMessage(text) {
    const messagesContainer = document.getElementById('bot-messages');
    if (!messagesContainer) return;
    
    const messageDiv = document.createElement('div');
    messageDiv.className = 'message user-message';
    messageDiv.innerHTML = `
        <div class="message-content">
            ${text}
            <small class="message-time">${getCurrentTime()}</small>
        </div>
    `;
    messagesContainer.appendChild(messageDiv);
    messageCount++;
    scrollToBottom();
}

/**
 * Obtiene la hora actual formateada
 */
function getCurrentTime() {
    const now = new Date();
    return now.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Desplaza el scroll al final del chat
 */
function scrollToBottom() {
    const messagesContainer = document.getElementById('bot-messages');
    if (messagesContainer) {
        messagesContainer.scrollTop = messagesContainer.scrollHeight;
    }
}

/**
 * Envía un mensaje desde el campo de texto
 */
function sendMessage() {
    const input = document.getElementById('bot-input');
    if (!input) return;
    
    const text = input.value.trim();
    if (!text || isProcessing) return;
    
    isProcessing = true;
    document.getElementById('bot-send').disabled = true;
    
    addUserMessage(text);
    input.value = '';
    showTypingIndicator();
    
    setTimeout(() => {
        hideTypingIndicator();
        
        let response = faqDatabase['default'];
        const lowerText = text.toLowerCase();
        
        for (const [key, value] of Object.entries(faqDatabase)) {
            if (key !== 'default' && lowerText.includes(key)) {
                response = value;
                break;
            }
        }
        
        addBotMessage(response);
        isProcessing = false;
        document.getElementById('bot-send').disabled = false;
        showMainMenu();
    }, 1200);
}

/**
 * Muestra la fecha actual
 */
function mostrarFecha() {
    const hoy = new Date();
    const opciones = { year: 'numeric', month: 'long', day: 'numeric' };
    const fechaFormateada = hoy.toLocaleDateString('es-MX', opciones);
    
    const fechaElement = document.getElementById('fecha-hoy');
    if (fechaElement) {
        fechaElement.textContent = fechaFormateada;
    }
}

// =============================================
// 4. INICIALIZACIÓN
// =============================================

document.addEventListener('DOMContentLoaded', () => {
    // Mostrar fecha actual
    mostrarFecha();
    
    // Configurar input para enviar con Enter
    const input = document.getElementById('bot-input');
    if (input) {
        input.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                sendMessage();
            }
        });
    }
    
    // Verificar sesión (solo para estudiantes)
    const fromLogin = sessionStorage.getItem('login_estudiante');
    if (!fromLogin) {
        console.log('⚠️ Modo demo - Sin sesión activa');
    } else {
        console.log('✅ Sesión iniciada como estudiante');
    }
});

// =============================================
// 5. EXPOSICIÓN DE FUNCIONES GLOBALES
// =============================================

window.toggleBot = toggleBot;
window.sendMessage = sendMessage;
window.handleOption = handleOption;
window.handleSubOption = handleSubOption;