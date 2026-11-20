const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CARPETA_LOCAL = process.env.UPLOADS_DIR || path.join(__dirname, '..', '..', 'uploads');
const usaCloudinary = () => !!process.env.CLOUDINARY_URL;

const TIPOS = {
    '.pdf': 'application/pdf',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png'
};

async function guardar(buffer, nombreOriginal) {
    const extension = path.extname(nombreOriginal).toLowerCase();
    const nombre = crypto.randomUUID() + extension;

    if (usaCloudinary()) {
        const cloudinary = require('cloudinary').v2;
        const resultado = await new Promise((resolve, reject) => {
            cloudinary.uploader
                .upload_stream({ resource_type: 'raw', folder: 'servicio-social', public_id: nombre },
                    (error, res) => (error ? reject(error) : resolve(res)))
                .end(buffer);
        });
        return resultado.secure_url;
    }

    fs.mkdirSync(CARPETA_LOCAL, { recursive: true });
    await fs.promises.writeFile(path.join(CARPETA_LOCAL, nombre), buffer);
    return nombre;
}

async function leer(ruta) {
    if (/^https?:\/\//.test(ruta)) {
        const respuesta = await fetch(ruta);
        if (!respuesta.ok) throw new Error('No se pudo recuperar el archivo del repositorio');
        return Buffer.from(await respuesta.arrayBuffer());
    }
    return fs.promises.readFile(path.join(CARPETA_LOCAL, path.basename(ruta)));
}

async function eliminar(ruta) {
    try {
        if (/^https?:\/\//.test(ruta)) {
            if (!usaCloudinary()) return;
            const cloudinary = require('cloudinary').v2;
            await cloudinary.uploader.destroy('servicio-social/' + path.basename(new URL(ruta).pathname),
                { resource_type: 'raw' });
            return;
        }
        await fs.promises.unlink(path.join(CARPETA_LOCAL, path.basename(ruta)));
    } catch (error) {
        if (error.code !== 'ENOENT') console.error('No se pudo borrar el archivo:', error.message);
    }
}

const tipoMime = (nombre) => TIPOS[path.extname(nombre).toLowerCase()] || 'application/octet-stream';

module.exports = { guardar, leer, eliminar, tipoMime, usaCloudinary };
