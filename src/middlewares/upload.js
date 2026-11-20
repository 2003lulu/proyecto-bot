const multer = require('multer');
const path = require('path');

const LIMITE_ABSOLUTO_MB = 50;

const FIRMAS = {
    '.pdf': Buffer.from('%PDF'),
    '.docx': Buffer.from([0x50, 0x4b, 0x03, 0x04])
};

const subida = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: LIMITE_ABSOLUTO_MB * 1024 * 1024, files: 1 }
}).single('archivo');

function recibirArchivo(req, res, next) {
    subida(req, res, (error) => {
        if (error) {
            const mensaje = error.code === 'LIMIT_FILE_SIZE'
                ? `El archivo supera el tamaño máximo permitido (${LIMITE_ABSOLUTO_MB} MB)`
                : 'No se pudo recibir el archivo';
            return res.status(400).json({ success: false, message: mensaje });
        }
        if (req.file) req.file.originalname = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
        next();
    });
}

const MAXIMO_FIRMADOS = 6;
const subidaVarios = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: LIMITE_ABSOLUTO_MB * 1024 * 1024, files: MAXIMO_FIRMADOS }
}).array('archivos', MAXIMO_FIRMADOS);

function recibirArchivos(req, res, next) {
    subidaVarios(req, res, (error) => {
        if (error) {
            const mensaje = error.code === 'LIMIT_FILE_SIZE'
                ? `El archivo supera el tamaño máximo permitido (${LIMITE_ABSOLUTO_MB} MB)`
                : ['LIMIT_FILE_COUNT', 'LIMIT_UNEXPECTED_FILE'].includes(error.code)
                    ? `Solo puedes subir máximo ${MAXIMO_FIRMADOS} archivos`
                    : 'No se pudieron recibir los archivos';
            return res.status(400).json({ success: false, message: mensaje });
        }
        (req.files || []).forEach((archivo) => {
            archivo.originalname = Buffer.from(archivo.originalname, 'latin1').toString('utf8');
        });
        next();
    });
}

function validarDocumento(archivo, tamanoMaximoMb) {
    if (!archivo) return 'Selecciona un archivo PDF o DOCX';

    const extension = path.extname(archivo.originalname).toLowerCase();
    const firma = FIRMAS[extension];
    if (!firma) return 'Formato no permitido. Solo se aceptan archivos PDF y DOCX';

    if (!archivo.buffer.subarray(0, firma.length).equals(firma)) {
        return 'El contenido del archivo no corresponde a un PDF o DOCX válido';
    }
    if (archivo.size > tamanoMaximoMb * 1024 * 1024) {
        return `El archivo supera el tamaño máximo permitido (${tamanoMaximoMb} MB)`;
    }
    return null;
}

function validarApoyo(archivo, tamanoMaximoMb) {
    if (!archivo) return 'Selecciona un archivo';
    const extension = path.extname(archivo.originalname).toLowerCase();
    if (['.jpg', '.jpeg', '.png'].includes(extension)) {
        if (validarFoto({ ...archivo, size: 0 }).error) return 'El contenido del archivo no corresponde a una imagen JPG o PNG válida';
        if (archivo.size > tamanoMaximoMb * 1024 * 1024) return `El archivo supera el tamaño máximo permitido (${tamanoMaximoMb} MB)`;
        return null;
    }
    if (extension === '.doc') {
        if (!archivo.buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) {
            return 'El contenido del archivo no corresponde a un documento Word (DOC) válido';
        }
        if (archivo.size > tamanoMaximoMb * 1024 * 1024) return `El archivo supera el tamaño máximo permitido (${tamanoMaximoMb} MB)`;
        return null;
    }
    if (!FIRMAS[extension]) return 'Formato no permitido. Solo se aceptan archivos Word (DOC o DOCX), PDF e imágenes (JPG o PNG)';
    return validarDocumento(archivo, tamanoMaximoMb);
}

function validarPdfs(archivos, tamanoMaximoMb) {
    if (!archivos || !archivos.length) return 'Selecciona tus documentos en PDF';
    if (archivos.length > MAXIMO_FIRMADOS) return `Solo puedes subir máximo ${MAXIMO_FIRMADOS} archivos`;
    for (const archivo of archivos) {
        if (path.extname(archivo.originalname).toLowerCase() !== '.pdf') {
            return `"${archivo.originalname}" no es PDF. Solo se aceptan documentos en formato PDF`;
        }
        const problema = validarDocumento(archivo, tamanoMaximoMb);
        if (problema) return `"${archivo.originalname}": ${problema.replace(' o DOCX', '')}`;
    }
    return null;
}

const FOTO_MAXIMA_MB = 3;
function validarFoto(archivo) {
    if (!archivo) return { error: 'Selecciona tu foto' };
    const inicio = archivo.buffer.subarray(0, 8);
    let foto = null;
    if (inicio[0] === 0xff && inicio[1] === 0xd8 && inicio[2] === 0xff) foto = { extension: '.jpg', tipo: 'image/jpeg' };
    if (inicio.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) foto = { extension: '.png', tipo: 'image/png' };
    if (!foto) return { error: 'La foto debe ser una imagen JPG o PNG' };
    if (archivo.size > FOTO_MAXIMA_MB * 1024 * 1024) return { error: `La foto no debe pasar de ${FOTO_MAXIMA_MB} MB` };
    return foto;
}

module.exports = { recibirArchivo, recibirArchivos, MAXIMO_FIRMADOS, validarDocumento, validarFoto, validarApoyo, validarPdfs };
