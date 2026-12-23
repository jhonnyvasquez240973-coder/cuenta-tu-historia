'use strict';
// Dibuja el QR en el navegador con la dirección real del formulario. Usa frontend/vendor/qrcode.js.
window.QRPanel = {
  // Misma regla que normalizarCampana en src/validacion.js.
  campana: (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60),
  enlace(base, campana) {
    const url = new URL(base);
    if (campana) url.searchParams.set('campana', campana);
    return url.href;
  },
  dibujar(texto) {
    const margen = 4; // zona blanca mínima que exige el estándar
    const qr = window.qrcode(0, 'M');
    qr.addData(texto);
    qr.make();
    const n = qr.getModuleCount();
    const lado = n + margen * 2;
    const px = Math.ceil(1200 / lado);
    const lienzo = document.createElement('canvas');
    lienzo.width = lienzo.height = lado * px;
    const g = lienzo.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, lienzo.width, lienzo.height);
    g.fillStyle = '#04060d';
    let trazo = '';
    for (let f = 0; f < n; f++) for (let c = 0; c < n; c++) {
      if (!qr.isDark(f, c)) continue;
      g.fillRect((c + margen) * px, (f + margen) * px, px, px);
      trazo += `M${c + margen} ${f + margen}h1v1h-1z`;
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${lado} ${lado}" width="1024" height="1024" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${lado}v${lado}H0z"/><path fill="#04060d" d="${trazo}"/></svg>`;
    return { png: lienzo.toDataURL('image/png'), svg: `data:image/svg+xml,${encodeURIComponent(svg)}` };
  },
};
