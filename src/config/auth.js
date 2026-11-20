const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production') {
    throw new Error('Falta JWT_SECRET en las variables de entorno');
}

function secretoDeDesarrollo() {
    const archivo = path.join(__dirname, '..', '..', '.data', 'jwt-secret.txt');
    try {
        return fs.readFileSync(archivo, 'utf8').trim();
    } catch {
        const secreto = crypto.randomBytes(32).toString('hex');
        try {
            fs.mkdirSync(path.dirname(archivo), { recursive: true });
            fs.writeFileSync(archivo, secreto);
        } catch {
        }
        return secreto;
    }
}

const JWT_SECRET = process.env.JWT_SECRET || secretoDeDesarrollo();
const JWT_VIGENCIA = process.env.JWT_VIGENCIA || '8h';
const JWT_VIGENCIA_RECORDAR = process.env.JWT_VIGENCIA_RECORDAR || '30d';

module.exports = { JWT_SECRET, JWT_VIGENCIA, JWT_VIGENCIA_RECORDAR };
