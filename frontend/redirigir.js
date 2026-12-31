// Los QR y enlaces antiguos abren esta carpeta: se conservan la campaña (?campana=) y la sección (#eliminar).
// En GitHub Pages, sin ".html": con esa terminación, un celular descargaba el formulario en vez de abrirlo.
location.replace('formulario-cuenta-tu-historia' + (location.hostname.endsWith('.github.io') ? '' : '.html') + location.search + location.hash);
