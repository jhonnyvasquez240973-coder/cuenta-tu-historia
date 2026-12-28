'use strict';
// Panel de demostración: recoge los mensajes del buzón de pruebas (supabase/buzon-de-pruebas.sql) enviados desde cualquier equipo.
(() => {
  const CFG = window.CONFIG;
  const URL_BUZON = String(CFG.BUZON_URL || '').trim().replace(/\/+$/, '');
  if (!URL_BUZON || !CFG.MODO_PRUEBA || String(CFG.API_BASE_URL || '').trim()) return;

  const CLAVE = 'lea-buzon:clave', DESDE = 'lea-buzon:desde', ENTRADA = 'lea-demo:entrada:';
  const CADA_MS = 8000;
  const $ = (id) => document.getElementById(id);
  const aviso = $('aviso-copia'), boton = $('buzon-boton'), dialogo = $('buzon-dialogo'), error = $('buzon-error');

  function estado(texto) {
    if (aviso.textContent !== texto) aviso.textContent = texto;
    boton.textContent = localStorage.getItem(CLAVE) ? 'Desconectar' : 'Conectar';
    boton.hidden = false;
  }
  const SIN_CLAVE = 'Prueba: conecta el panel para recibir lo enviado desde otros equipos.';

  async function pedir(clave, desde) {
    const r = await fetchReal(`${URL_BUZON}/rest/v1/rpc/buzon_leer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: CFG.BUZON_CLAVE_PUBLICA },
      body: JSON.stringify({ clave, desde }),
      signal: AbortSignal.timeout(15000),
    });
    if (r.status === 403) throw Object.assign(new Error('clave'), { clave: true });
    if (!r.ok) throw new Error(`Respuesta ${r.status}`);
    return r.json();
  }

  function dejar(filas) {
    for (const f of filas) {
      const valor = JSON.stringify({ ...f.datos, creadoEn: f.creado_en });
      localStorage.setItem(ENTRADA + f.envio, valor);
      localStorage.setItem(DESDE, String(f.id));
    }
    // El panel ya escucha este aviso para mostrar lo nuevo; el navegador solo lo da entre pestañas distintas.
    if (filas.length) dispatchEvent(new StorageEvent('storage', { key: ENTRADA + filas[0].envio, newValue: '1' }));
  }

  // Con dos pestañas del panel abiertas, solo una recoge a la vez: así nada se duplica.
  const conTurno = (f) => (navigator.locks ? navigator.locks.request('lea-buzon', f) : f());

  const recoger = () => conTurno(async () => {
    const clave = localStorage.getItem(CLAVE);
    if (!clave) return estado(SIN_CLAVE);
    try {
      let filas;
      do {
        filas = await pedir(clave, Number(localStorage.getItem(DESDE)) || 0);
        if (localStorage.getItem(CLAVE) !== clave) return;
        dejar(filas);
      } while (filas.length === 200);
      estado('Prueba: conectado. Recibe lo enviado desde cualquier equipo. Usa datos inventados.');
    } catch (e) {
      if (e.clave) localStorage.removeItem(CLAVE);
      estado(e.clave ? 'La clave del panel cambió. Conéctalo de nuevo.' : 'Sin conexión con el buzón. Se reintenta solo.');
    }
  });

  boton.addEventListener('click', () => {
    if (localStorage.getItem(CLAVE)) {
      localStorage.removeItem(CLAVE);
      return estado(SIN_CLAVE);
    }
    error.hidden = true;
    $('buzon-clave').value = '';
    dialogo.showModal();
  });
  $('buzon-cancelar').addEventListener('click', () => dialogo.close());
  $('buzon-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const clave = $('buzon-clave').value.trim();
    const conectar = $('buzon-conectar');
    error.hidden = true;
    conectar.disabled = true;
    try {
      await pedir(clave, Number.MAX_SAFE_INTEGER);
      localStorage.setItem(CLAVE, clave);
      dialogo.close();
      await recoger();
    } catch (e) {
      error.textContent = e.clave ? 'La clave no es correcta. Cópiala completa, sin espacios.' : 'No hay conexión con el buzón. Intenta de nuevo.';
      error.hidden = false;
    }
    conectar.disabled = false;
  });

  (async function ciclo() {
    await recoger();
    setTimeout(ciclo, CADA_MS);
  })();
})();
