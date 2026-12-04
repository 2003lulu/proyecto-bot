
CREATE TABLE IF NOT EXISTS usuarios (
    id              SERIAL PRIMARY KEY,
    correo          VARCHAR(150) NOT NULL UNIQUE,
    nombre_usuario  VARCHAR(50) UNIQUE,
    password_hash   VARCHAR(100) NOT NULL,
    rol             VARCHAR(20) NOT NULL CHECK (rol IN ('administrador', 'estudiante')),
    estatus         VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estatus IN ('activo', 'inactivo')),
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS password_temporal TEXT;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS password_temporal_en TIMESTAMPTZ;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS password_tipo VARCHAR(10);

CREATE TABLE IF NOT EXISTS administradores (
    id          SERIAL PRIMARY KEY,
    usuario_id  INTEGER NOT NULL UNIQUE REFERENCES usuarios(id) ON DELETE CASCADE,
    nombre      VARCHAR(150) NOT NULL,
    puesto      VARCHAR(100)
);
ALTER TABLE administradores ADD COLUMN IF NOT EXISTS ocupacion VARCHAR(150);
ALTER TABLE administradores ADD COLUMN IF NOT EXISTS sexo VARCHAR(10);
ALTER TABLE administradores ADD COLUMN IF NOT EXISTS telefono VARCHAR(20);
ALTER TABLE administradores ADD COLUMN IF NOT EXISTS eliminado_en TIMESTAMPTZ;
UPDATE administradores SET nombre = 'Isaac Aquino Aquino' WHERE nombre = 'Ing. Isaac Aquino Aquino';
UPDATE administradores SET ocupacion = 'Jefe del Departamento de Gestión Tecnológica y Vinculación'
WHERE nombre = 'Isaac Aquino Aquino' AND ocupacion IS NULL;

CREATE TABLE IF NOT EXISTS periodos (
    id             SERIAL PRIMARY KEY,
    nombre         VARCHAR(100) NOT NULL,
    fecha_inicio   DATE NOT NULL,
    fecha_termino  DATE NOT NULL,
    activo         BOOLEAN NOT NULL DEFAULT false,
    CHECK (fecha_termino > fecha_inicio)
);

CREATE TABLE IF NOT EXISTS dependencias (
    id           SERIAL PRIMARY KEY,
    nombre       VARCHAR(200) NOT NULL UNIQUE,
    tipo         VARCHAR(50),
    responsable  VARCHAR(150),
    contacto     VARCHAR(150)
);

CREATE TABLE IF NOT EXISTS programas (
    id              SERIAL PRIMARY KEY,
    dependencia_id  INTEGER NOT NULL REFERENCES dependencias(id),
    nombre          VARCHAR(200) NOT NULL,
    objetivo        TEXT,
    modalidad       VARCHAR(50),
    cupo            INTEGER CHECK (cupo IS NULL OR cupo > 0)
);

CREATE TABLE IF NOT EXISTS estudiantes (
    id                SERIAL PRIMARY KEY,
    usuario_id        INTEGER NOT NULL UNIQUE REFERENCES usuarios(id) ON DELETE CASCADE,
    numero_control    VARCHAR(20) NOT NULL UNIQUE,
    nombre            VARCHAR(150) NOT NULL,
    carrera           VARCHAR(120) NOT NULL,
    semestre          INTEGER,
    telefono          VARCHAR(20),
    horas_acumuladas  INTEGER NOT NULL DEFAULT 0 CHECK (horas_acumuladas >= 0),
    horas_requeridas  INTEGER NOT NULL DEFAULT 500 CHECK (horas_requeridas > 0),
    periodo_id        INTEGER REFERENCES periodos(id),
    programa_id       INTEGER REFERENCES programas(id),
    fecha_inicio      DATE,
    estado            VARCHAR(10) NOT NULL DEFAULT 'Activo' CHECK (estado IN ('Activo', 'Inactivo', 'Liberado')),
    fecha_liberacion  DATE,
    folio_liberacion  VARCHAR(30) UNIQUE,
    creado_en         TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS foto_ruta TEXT;
ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS sexo VARCHAR(10);
ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS fecha_inicio_solicitud DATE;

CREATE TABLE IF NOT EXISTS actividades (
    id            SERIAL PRIMARY KEY,
    periodo_id    INTEGER NOT NULL REFERENCES periodos(id),
    titulo        VARCHAR(150) NOT NULL,
    descripcion   TEXT,
    tipo          VARCHAR(20) NOT NULL DEFAULT 'reporte_bimestral'
                  CHECK (tipo IN ('reporte_bimestral', 'solicitud', 'evento')),
    documentos    TEXT,
    bimestre      INTEGER,
    fecha_limite  DATE NOT NULL,
    estudiante_id INTEGER REFERENCES estudiantes(id) ON DELETE CASCADE,
    creado_en     TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE actividades DROP CONSTRAINT IF EXISTS actividades_periodo_id_bimestre_key;

ALTER TABLE actividades ADD COLUMN IF NOT EXISTS estudiante_id INTEGER REFERENCES estudiantes(id) ON DELETE CASCADE;
ALTER TABLE actividades ADD COLUMN IF NOT EXISTS documentos TEXT;
ALTER TABLE actividades ADD COLUMN IF NOT EXISTS oculta BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE actividades ADD COLUMN IF NOT EXISTS enlace TEXT;
ALTER TABLE actividades ADD COLUMN IF NOT EXISTS manual BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE actividades DROP CONSTRAINT IF EXISTS actividades_tipo_check;
ALTER TABLE actividades ADD CONSTRAINT actividades_tipo_check CHECK (tipo IN ('reporte_bimestral', 'solicitud', 'evento', 'tarjeta_control'));

CREATE TABLE IF NOT EXISTS actividad_archivos (
    id            SERIAL PRIMARY KEY,
    actividad_id  INTEGER NOT NULL REFERENCES actividades(id) ON DELETE CASCADE,
    nombre        VARCHAR(255) NOT NULL,
    ruta          TEXT NOT NULL,
    tamano        INTEGER,
    creado_en     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS entregas (
    id               SERIAL PRIMARY KEY,
    actividad_id     INTEGER NOT NULL REFERENCES actividades(id),
    estudiante_id    INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
    tipo_documento   VARCHAR(10) NOT NULL,
    archivo_nombre   VARCHAR(255),
    archivo_ruta     TEXT,
    horas_reportadas INTEGER CHECK (horas_reportadas IS NULL OR horas_reportadas > 0),
    datos            JSONB,
    fecha_entrega    TIMESTAMPTZ NOT NULL DEFAULT now(),
    extemporanea     BOOLEAN NOT NULL DEFAULT false,
    version          INTEGER NOT NULL DEFAULT 1,
    estatus          VARCHAR(20) NOT NULL DEFAULT 'entregado'
                     CHECK (estatus IN ('entregado', 'en_revision', 'con_observaciones', 'pendiente_firmas', 'firmas_entregadas', 'aprobado')),
    calificacion     INTEGER CHECK (calificacion IS NULL OR calificacion BETWEEN 0 AND 100),
    UNIQUE (actividad_id, estudiante_id)
);

ALTER TABLE entregas ADD COLUMN IF NOT EXISTS datos JSONB;
ALTER TABLE entregas ALTER COLUMN archivo_nombre DROP NOT NULL;
ALTER TABLE entregas ALTER COLUMN archivo_ruta DROP NOT NULL;
ALTER TABLE entregas ALTER COLUMN horas_reportadas DROP NOT NULL;
ALTER TABLE entregas DROP CONSTRAINT IF EXISTS entregas_estatus_check;
ALTER TABLE entregas ADD CONSTRAINT entregas_estatus_check CHECK (estatus IN ('entregado', 'en_revision', 'con_observaciones', 'pendiente_firmas', 'firmas_entregadas', 'aprobado'));
ALTER TABLE entregas ADD COLUMN IF NOT EXISTS fecha_firmados TIMESTAMPTZ;
ALTER TABLE entregas ADD COLUMN IF NOT EXISTS firmados JSONB;
ALTER TABLE entregas ADD COLUMN IF NOT EXISTS llenados JSONB;
ALTER TABLE entregas ADD COLUMN IF NOT EXISTS periodo_inicio DATE;
ALTER TABLE entregas ADD COLUMN IF NOT EXISTS periodo_fin DATE;
UPDATE entregas SET estatus = 'en_revision'
 WHERE estatus IN ('pendiente_firmas', 'firmas_entregadas')
   AND actividad_id IN (SELECT id FROM actividades WHERE tipo = 'reporte_bimestral');
ALTER TABLE entregas ADD COLUMN IF NOT EXISTS entrega_fisica TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS revisiones (
    id                SERIAL PRIMARY KEY,
    entrega_id        INTEGER NOT NULL REFERENCES entregas(id) ON DELETE CASCADE,
    administrador_id  INTEGER NOT NULL REFERENCES administradores(id),
    fecha             TIMESTAMPTZ NOT NULL DEFAULT now(),
    resultado         VARCHAR(20) NOT NULL CHECK (resultado IN ('aprobado', 'con_observaciones')),
    comentarios       TEXT,
    calificacion      INTEGER CHECK (calificacion IS NULL OR calificacion BETWEEN 0 AND 100)
);

CREATE TABLE IF NOT EXISTS avisos (
    id                 SERIAL PRIMARY KEY,
    administrador_id   INTEGER REFERENCES administradores(id),
    titulo             VARCHAR(200) NOT NULL,
    contenido          TEXT NOT NULL,
    fecha_publicacion  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS avisos_leidos (
    estudiante_id  INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
    aviso_id       INTEGER NOT NULL REFERENCES avisos(id) ON DELETE CASCADE,
    PRIMARY KEY (estudiante_id, aviso_id)
);

CREATE TABLE IF NOT EXISTS notificaciones (
    id             SERIAL PRIMARY KEY,
    estudiante_id  INTEGER REFERENCES estudiantes(id) ON DELETE CASCADE,
    destinatario   VARCHAR(150) NOT NULL,
    asunto         VARCHAR(200) NOT NULL,
    mensaje        TEXT NOT NULL,
    tipo           VARCHAR(20) NOT NULL DEFAULT 'general',
    referencia_id  INTEGER,
    lote           VARCHAR(40),
    enviado        BOOLEAN NOT NULL DEFAULT false,
    error          TEXT,
    leida          BOOLEAN NOT NULL DEFAULT false,
    fecha_envio    TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE notificaciones ADD COLUMN IF NOT EXISTS leida BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE estudiantes ADD COLUMN IF NOT EXISTS chatbot_visto_en TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS consultas_chatbot (
    id              SERIAL PRIMARY KEY,
    estudiante_id   INTEGER NOT NULL REFERENCES estudiantes(id) ON DELETE CASCADE,
    pregunta        TEXT NOT NULL,
    respuesta       TEXT,
    estatus         VARCHAR(12) NOT NULL DEFAULT 'pendiente' CHECK (estatus IN ('pendiente', 'respondida')),
    vista           BOOLEAN NOT NULL DEFAULT false,
    respondido_por  INTEGER REFERENCES administradores(id),
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
    respondido_en   TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS recuperaciones (
    id          SERIAL PRIMARY KEY,
    usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    token_hash  CHAR(64) NOT NULL UNIQUE,
    expira      TIMESTAMPTZ NOT NULL,
    usado       BOOLEAN NOT NULL DEFAULT false,
    creado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS carreras (
    id         SERIAL PRIMARY KEY,
    clave      VARCHAR(10) UNIQUE,
    nombre     VARCHAR(120) NOT NULL,
    creado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_carreras_nombre ON carreras (lower(nombre));

INSERT INTO carreras (clave, nombre) VALUES
    ('ISC', 'Ingeniería en Sistemas Computacionales'),
    ('IC', 'Ingeniería Civil'),
    ('II', 'Ingeniería Industrial'),
    ('IM', 'Ingeniería Mecatrónica'),
    ('IGE', 'Ingeniería en Gestión Empresarial'),
    ('LA', 'Licenciatura en Administración'),
    ('LARQ', 'Licenciatura en Arquitectura'),
    ('LCP', 'Licenciatura en Contador Público')
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS configuracion (
    clave  VARCHAR(50) PRIMARY KEY,
    valor  TEXT NOT NULL
);

UPDATE configuracion SET valor = 'Isaac Aquino Aquino'
WHERE clave = 'firmante_nombre' AND valor = 'Ing. Isaac Aquino Aquino';

CREATE TABLE IF NOT EXISTS notificaciones_personal_leidas (
    administrador_id  INTEGER NOT NULL REFERENCES administradores(id) ON DELETE CASCADE,
    clave             VARCHAR(60) NOT NULL,
    PRIMARY KEY (administrador_id, clave)
);
ALTER TABLE administradores ADD COLUMN IF NOT EXISTS notificaciones_vistas_en TIMESTAMPTZ;
ALTER TABLE administradores ADD COLUMN IF NOT EXISTS chatbot_visto_en TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS constancias_terminacion (
    id                   SERIAL PRIMARY KEY,
    estudiante_id        INTEGER NOT NULL UNIQUE REFERENCES estudiantes(id) ON DELETE CASCADE,
    datos                JSONB NOT NULL,
    fecha_recoger        DATE,
    fecha_limite         DATE,
    archivo_nombre       VARCHAR(255),
    archivo_ruta         TEXT,
    fecha_subida         TIMESTAMPTZ,
    estatus              VARCHAR(20) NOT NULL DEFAULT 'generada'
                         CHECK (estatus IN ('generada', 'por_subir', 'subida', 'con_observaciones', 'aprobada')),
    comentarios          TEXT,
    ultimo_recordatorio  TIMESTAMPTZ,
    creado_en            TIMESTAMPTZ NOT NULL DEFAULT now(),
    actualizado_en       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_entregas_estudiante ON entregas(estudiante_id);
CREATE INDEX IF NOT EXISTS idx_entregas_estatus ON entregas(estatus);
CREATE INDEX IF NOT EXISTS idx_revisiones_entrega ON revisiones(entrega_id);
CREATE INDEX IF NOT EXISTS idx_notificaciones_estudiante ON notificaciones(estudiante_id);
CREATE INDEX IF NOT EXISTS idx_consultas_estatus ON consultas_chatbot(estatus);
