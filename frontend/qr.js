'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const MARGEN = 4; // zona blanca mínima que exige el estándar para que el QR se lea
  let actual = null;

  const slug = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

  // En GitHub Pages el QR va sin ".html": con esa terminación, un celular descargaba el formulario en vez de abrirlo.
  const PAGINA = `formulario-cuenta-tu-historia${location.hostname.endsWith('.github.io') ? '' : '.html'}`;
  $('url').value = new URL(PAGINA, location.href.split(/[?#]/)[0]).href;

  function dibujar() {
    actual = null;
    let destino;
    try {
      destino = new URL($('url').value.trim());
      if (!/^https?:$/.test(destino.protocol)) throw 0;
    } catch {
      $('vista').hidden = true;
      $('destino').textContent = 'Escribe una dirección completa, que empiece con https://';
      $('png').disabled = $('svg').disabled = true;
      return;
    }
    const campana = slug($('campana').value);
    if (campana) destino.searchParams.set('campana', campana);

    const qr = qrcode(0, 'M');
    qr.addData(destino.href);
    qr.make();
    const n = qr.getModuleCount();
    const lado = n + MARGEN * 2;
    let trazo = '';
    for (let f = 0; f < n; f++) for (let c = 0; c < n; c++) {
      if (qr.isDark(f, c)) trazo += `M${c + MARGEN} ${f + MARGEN}h1v1h-1z`;
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${lado} ${lado}" width="1024" height="1024" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${lado}v${lado}H0z"/><path fill="#04060d" d="${trazo}"/></svg>`;
    actual = { qr, n, lado, svg, nombre: `qr-cuenta-tu-historia${campana ? `-${campana}` : ''}` };
    $('vista').hidden = false;
    $('vista').src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    $('destino').textContent = `Abre: ${destino.href}`;
    $('png').disabled = $('svg').disabled = false;
  }

  function descargar(blob, nombre) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nombre;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  $('svg').addEventListener('click', () => descargar(new Blob([actual.svg], { type: 'image/svg+xml' }), `${actual.nombre}.svg`));
  $('png').addEventListener('click', () => {
    const { qr, n, lado, nombre } = actual;
    const px = Math.ceil(1200 / lado); // módulos de tamaño entero: bordes nítidos en pantalla e impresión
    const lienzo = document.createElement('canvas');
    lienzo.width = lienzo.height = lado * px;
    const g = lienzo.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, lienzo.width, lienzo.height);
    g.fillStyle = '#04060d';
    for (let f = 0; f < n; f++) for (let c = 0; c < n; c++) {
      if (qr.isDark(f, c)) g.fillRect((c + MARGEN) * px, (f + MARGEN) * px, px, px);
    }
    lienzo.toBlob((b) => descargar(b, `${nombre}.png`), 'image/png');
  });

  $('datos').addEventListener('input', dibujar);
  $('datos').addEventListener('submit', (e) => e.preventDefault());
  dibujar();
})();
