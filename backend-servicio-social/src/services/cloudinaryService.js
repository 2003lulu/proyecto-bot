const cloudinary = require('../config/cloudinary');

// Subir archivo a Cloudinary
const uploadToCloudinary = async (buffer, options = {}) => {
    try {
        // Convertir buffer a base64
        const base64String = buffer.toString('base64');
        const dataUri = `data:application/octet-stream;base64,${base64String}`;

        const result = await cloudinary.uploader.upload(dataUri, {
            resource_type: 'raw', // Para archivos que no son imágenes
            folder: options.folder || 'servicio-social',
            public_id: options.public_id || `documento_${Date.now()}`,
            ...options
        });

        return result;
    } catch (error) {
        console.error('Error subiendo a Cloudinary:', error);
        throw new Error('Error al subir el archivo');
    }
};

// Eliminar archivo de Cloudinary
const deleteFromCloudinary = async (publicId) => {
    try {
        const result = await cloudinary.uploader.destroy(publicId, {
            resource_type: 'raw'
        });
        return result;
    } catch (error) {
        console.error('Error eliminando de Cloudinary:', error);
        throw new Error('Error al eliminar el archivo');
    }
};

module.exports = {
    uploadToCloudinary,
    deleteFromCloudinary
};