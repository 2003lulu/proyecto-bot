const fs = require('fs');
const path = require('path');
const PizZip = require('pizzip');
const Docxtemplater = require('docxtemplater');
const formatos = require('./formatosService');

const CARPETA = path.join(__dirname, '..', 'plantillas');
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const TIPOS_PROGRAMA = ['Educación para adultos', 'Desarrollo de comunidad', 'Actividades deportivas', 'Actividades culturales',
    'Actividades cívicas', 'Desarrollo Sustentable', 'Apoyo a la salud', 'Medio ambiente', 'Otros'];

const aFecha = (valor) => {
    if (!valor) return null;
    const texto = valor instanceof Date ? valor.toISOString() : String(valor);
    const [anio, mes, dia] = texto.slice(0, 10).split('-').map(Number);
    return anio ? { dia, mes, anio } : null;
};
const fechaCorta = (valor) => {
    const f = aFecha(valor);
    return f ? `${String(f.dia).padStart(2, '0')}/${String(f.mes).padStart(2, '0')}/${f.anio}` : '';
};
const fechaLarga = (valor) => {
    const f = aFecha(valor);
    return f ? `${f.dia} de ${MESES[f.mes - 1]} de ${f.anio}` : '';
};
const marca = (si) => (si ? ' X ' : '   ');
const linea = (largo) => '_'.repeat(largo);

function apellidosPrimero(nombre) {
    const palabras = String(nombre || '').trim().split(/\s+/);
    if (palabras.length < 3) return palabras.reverse().join(' ');
    return [...palabras.slice(-2), ...palabras.slice(0, -2)].join(' ');
}

const alMenosUna = (lista, vacia) => (lista.length ? lista : [vacia]);

function valores(clave, { datos: d, estudiante, entrega, oficina }) {
    const actividades = d.actividades || [];
    const elaborado = entrega.fecha_entrega;
    const comunes = {
        nombre: estudiante.nombre,
        numero_control: estudiante.numero_control,
        carrera: estudiante.carrera,
        telefono: d.telefono,
        domicilio: d.domicilio,
        semestre: d.semestre,
        dependencia: d.dependencia,
        programa: d.programa,
        objetivo: d.objetivo,
        responsable: d.responsable_programa
    };

    if (clave === 'solicitud') {
        const tipos = Object.fromEntries(TIPOS_PROGRAMA.map((tipo, i) => [`tp_${i + 1}`, marca(d.tipo_programa === tipo)]));
        const aceptada = ['pendiente_firmas', 'firmas_entregadas', 'aprobado'].includes(entrega.estatus);
        const rechazada = entrega.estatus === 'con_observaciones';
        return {
            ...comunes, ...tipos,
            aceptado_si: aceptada ? '  X  ' : '    ',
            aceptado_no: rechazada ? '  X  ' : '    ',
            motivo: rechazada && entrega.comentarios ? entrega.comentarios : linea(43),
            observaciones: aceptada && entrega.comentarios ? entrega.comentarios : linea(70),
            sexo: d.sexo === 'Mujer' ? 'M' : d.sexo === 'Hombre' ? 'H' : '',
            periodo_escolar: d.periodo_escolar,
            titular: d.titular_dependencia,
            puesto: d.puesto_titular,
            modalidad: d.modalidad,
            fecha_inicio: fechaCorta(d.fecha_inicio),
            fecha_termino: fechaCorta(d.fecha_termino),
            otras_actividades: actividades.map((a, i) => {
                const texto = String(a.actividad || '').trim();
                return { texto: `${i + 1}. ${texto}${/[.!?]$/.test(texto) ? '' : '.'}` };
            })
        };
    }

    if (clave === 'carta_compromiso') {
        const f = aFecha(d.fecha_inicio || elaborado) || {};
        return {
            ...comunes,
            domicilio_dependencia: d.domicilio_dependencia,
            fecha_inicio: fechaCorta(d.fecha_inicio),
            fecha_termino: fechaCorta(d.fecha_termino),
            ciudad: d.ciudad,
            dia: f.dia || '',
            mes: f.mes ? MESES[f.mes - 1] : '',
            anio: f.anio || ''
        };
    }

    if (clave === 'plan_trabajo') {
        const filas = actividades.map((a, i) => ({
            actividad: `${i + 1}.- ${a.actividad}`, descripcion: a.descripcion || '', periodo: a.periodo || '', resultados: a.resultados || ''
        }));
        return {
            ...comunes,
            actividades: alMenosUna(filas, { actividad: '', descripcion: '', periodo: '', resultados: '' }),
            fecha_elaboracion: fechaLarga(d.fecha_inicio || elaborado)
        };
    }

    if (clave === 'carta_asignacion') {
        const elegidas = d.tipo_actividades || [];
        const dentro = d.dentro_instalaciones === 'Sí';
        return {
            ...comunes,
            nombre: apellidosPrimero(estudiante.nombre),
            instituto: 'DE TLAXIACO',
            edad: d.edad,
            sexo_f: d.sexo === 'Mujer' ? '(X)' : '( )',
            sexo_m: d.sexo === 'Hombre' ? '(X)' : '( )',
            creditos: d.creditos,
            actividades: alMenosUna(actividades.map((a, i) => ({ numero: i + 1, texto: a.actividad })), { numero: 1, texto: '' }),
            ta_administrativas: marca(elegidas.includes('Administrativas')),
            ta_tecnicas: marca(elegidas.includes('Técnicas')),
            ta_asesoria: marca(elegidas.includes('Asesoría')),
            ta_investigacion: marca(elegidas.includes('Investigación')),
            ta_docentes: marca(elegidas.includes('Docentes')),
            otras: elegidas.includes('Otras') ? d.otras_actividades : '',
            dentro_si: dentro ? '(X)' : '( )',
            dentro_no: d.dentro_instalaciones === 'No' ? '(X)' : '( )',
            lugar: d.dentro_instalaciones === 'No' ? d.lugar : '',
            jefe_oficina: d.jefe_oficina || oficina.jefe || linea(20),
            fecha: fechaCorta(d.fecha_inicio || elaborado)
        };
    }
    throw new Error(`Documento desconocido: ${clave}`);
}

const MARCA_FOTO = '%%FOTO%%';
const REL_FOTO = 'rIdFotoAlumno';
const FOTO_ASIGNACION = { ancho: 508000, alto: 501650, recorteLados: 4430 };

const relleno = `<a:blipFill><a:blip r:embed="${REL_FOTO}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>`;

const dibujoEnLinea = ({ ancho, alto, recorteLados }) => `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">
<wp:extent cx="${ancho}" cy="${alto}"/><wp:docPr id="9101" name="Foto del alumno"/>
<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>
<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="9101" name="foto"/><pic:cNvPicPr/></pic:nvPicPr>
<pic:blipFill><a:blip r:embed="${REL_FOTO}"/><a:srcRect l="${recorteLados}" r="${recorteLados}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${ancho}" cy="${alto}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`.replace(/\n/g, '');

function ajustarRecuadro(xml) {
    const posicion = xml.indexOf(MARCA_FOTO);
    const inicio = xml.lastIndexOf('<w:tc>', posicion);
    const fin = xml.indexOf('</w:tc>', posicion) + '</w:tc>'.length;
    if (inicio < 0 || fin < posicion) return xml;
    const celda = xml.slice(inicio, fin)
        .replace('</w:tcPr>', '<w:tcMar><w:top w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/>'
            + '<w:bottom w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tcMar><w:vAlign w:val="center"/></w:tcPr>')
        .replace(/<w:pPr>/, '<w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="center"/>');
    return xml.slice(0, inicio) + celda + xml.slice(fin);
}

function agregarFoto(zip, clave, foto) {
    const extension = foto.tipo === 'image/png' ? 'png' : 'jpg';
    zip.file(`word/media/foto_alumno.${extension}`, foto.contenido);

    const rels = zip.file('word/_rels/document.xml.rels').asText();
    zip.file('word/_rels/document.xml.rels', rels.replace('</Relationships>',
        `<Relationship Id="${REL_FOTO}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/foto_alumno.${extension}"/></Relationships>`));

    const tipos = zip.file('[Content_Types].xml').asText();
    if (!new RegExp(`Extension="${extension}"`, 'i').test(tipos)) {
        zip.file('[Content_Types].xml', tipos.replace(/(<Types[^>]*>)/,
            `$1<Default Extension="${extension}" ContentType="${foto.tipo}"/>`));
    }

    let xml = zip.file('word/document.xml').asText();
    if (clave === 'solicitud') {
        xml = xml.replace(/<wp:anchor\b(?:(?!<\/wp:anchor>)[\s\S])*?name="Rectangle 90"[\s\S]*?<\/wp:anchor>/, (ancla) =>
            ancla.replace(/(<wps:spPr\b[\s\S]*?<\/a:prstGeom>)<a:solidFill>[\s\S]*?<\/a:solidFill>/, `$1${relleno}`));
        xml = xml.replace(/<wp:anchor\b(?:(?!<\/wp:anchor>)[\s\S])*?name="Text Box 91"[\s\S]*?<\/wp:anchor>/, (ancla) =>
            ancla.replace(/(<wps:spPr\b[\s\S]*?<\/a:prstGeom>)<a:solidFill>[\s\S]*?<\/a:solidFill>/, '$1<a:noFill/>'));
    } else {
        xml = ajustarRecuadro(xml);
        xml = xml.replace(new RegExp(`<w:r>(?:(?!<w:r>)[\\s\\S])*?${MARCA_FOTO}[\\s\\S]*?</w:r>`), () => dibujoEnLinea(FOTO_ASIGNACION));
    }
    zip.file('word/document.xml', xml);
}

function generarConstancia(valoresConstancia) {
    const zip = new PizZip(fs.readFileSync(path.join(CARPETA, 'constancia_terminacion.docx')));
    const documento = new Docxtemplater(zip, { paragraphLoop: true, linebreaks: true, nullGetter: () => '' });
    documento.render(valoresConstancia);
    return documento.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function generarTarjeta(valoresTarjeta) {
    const zip = new PizZip(fs.readFileSync(path.join(CARPETA, 'tarjeta_control.docx')));
    const documento = new Docxtemplater(zip, { paragraphLoop: true, linebreaks: true, nullGetter: () => '' });
    documento.render(valoresTarjeta);
    return documento.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function generar(clave, paquete) {
    const zip = new PizZip(fs.readFileSync(path.join(CARPETA, `${clave}.docx`)));
    const documento = new Docxtemplater(zip, {
        paragraphLoop: true,
        linebreaks: true,
        nullGetter: () => ''
    });
    const foto = paquete.foto && ['solicitud', 'carta_asignacion'].includes(clave) ? paquete.foto : null;
    documento.render({
        ...valores(clave, paquete),
        foto_texto: foto ? '' : 'Foto',
        foto_marca: foto ? MARCA_FOTO : ''
    });
    const resultado = documento.getZip();
    if (foto) agregarFoto(resultado, clave, foto);
    return resultado.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

const nombreArchivo = (clave, numeroControl) =>
    `${formatos.DOCUMENTOS[clave].codigo} ${formatos.DOCUMENTOS[clave].nombre} - ${numeroControl}.docx`;

module.exports = { generar, nombreArchivo, generarConstancia, generarTarjeta, fechaLarga };
