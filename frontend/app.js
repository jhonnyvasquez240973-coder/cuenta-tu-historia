'use strict';
(() => {
  const CFG = window.CONFIG;
  const $ = (id) => document.getElementById(id);
  const form = $('formulario');
  const API = String(CFG.API_BASE_URL || '').trim().replace(/\/+$/, '');
  // Pages no recibe envíos: sin URL de backend hay que decirlo claro, no fingir un problema de conexión.
  const SIN_BACKEND = !API && location.hostname.endsWith('.github.io');
  // Demostración: sin backend y en modo de prueba, el envío queda en este navegador y lo recoge panel-historias.html.
  const DEMO = SIN_BACKEND && CFG.MODO_PRUEBA;
  // Con el buzón de pruebas configurado, el envío llega a ese panel desde cualquier equipo.
  const BUZON = DEMO ? String(CFG.BUZON_URL || '').trim().replace(/\/+$/, '') : '';
  const ESPERA_MS = 30000;
  const MAX_RELATO = 10000;
  const AYUDA_RELATO = $('relato-ayuda').textContent;

  const ETIQUETAS = {
    titulo: 'Título', relato: 'Tu historia', rol: 'Tu participación', nombre: 'Nombre', apellido: 'Apellido',
    telefono: 'Teléfono', correo: 'Correo', region: 'Región', comuna: 'Comuna',
    mayorEdad: 'Mayoría de edad', acepta: 'Autorización',
  };

  const uuid = () => crypto.randomUUID?.() ??
    '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
      (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16));

  // Se mantiene entre reintentos: si la respuesta se perdió, el backend devuelve el mismo código.
  let envioId = uuid();
  let enviando = false;

  const campana = (new URLSearchParams(location.search).get('campana') || '').trim().slice(0, 60);

  // ---------- Validación ----------
  function telefonoValido(valor) {
    const limpio = valor.replace(/[\s().-]/g, '');
    if (/^\+(?!56)\d{8,15}$/.test(limpio)) return true;
    return /^[2-9]\d{8}$/.test(limpio.replace(/^\+?56(?=\d{9}$)/, ''));
  }

  function leer() {
    const d = Object.fromEntries(new FormData(form));
    for (const k of Object.keys(d)) d[k] = d[k].trim();
    return {
      titulo: d.titulo, relato: d.relato, rol: d.rol || '',
      nombre: d.nombre, apellido: d.apellido, telefono: d.telefono, correo: d.correo,
      region: d.region, comuna: d.comuna || '',
      mayorEdad: form.elements.mayorEdad.checked, acepta: form.elements.acepta.checked,
    };
  }

  function validar(d) {
    const e = {};
    if (d.titulo.length < 4) e.titulo = 'Ponle un título a tu historia.';
    if (d.relato.length < 30) e.relato = 'Cuéntanos un poco más: al menos 30 caracteres.';
    if (!d.rol) e.rol = 'Indica cómo participaste.';
    if (d.nombre.length < 2) e.nombre = 'Escribe tu nombre.';
    if (d.apellido.length < 2) e.apellido = 'Escribe tu apellido.';
    if (!d.telefono) e.telefono = 'Escribe un teléfono de contacto.';
    else if (!telefonoValido(d.telefono)) e.telefono = 'Revisa el teléfono. Ejemplo: 9 1234 5678.';
    if (!d.correo) e.correo = 'Escribe tu correo.';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.correo)) e.correo = 'Revisa el correo. Ejemplo: nombre@correo.cl.';
    if (!d.region) e.region = 'Elige tu región.';
    if (!d.comuna) e.comuna = 'Elige tu comuna.';
    if (!d.mayorEdad) e.mayorEdad = 'Debes confirmar que tienes 18 años o más.';
    if (!d.acepta) e.acepta = 'Necesitamos tu aceptación para recibir la historia.';
    return e;
  }

  // ---------- Errores en pantalla ----------
  const contenedor = (campo) => form.querySelector(`[data-campo="${campo}"]`) || $(campo).parentElement;
  const controles = (campo) => form.querySelectorAll(`[name="${campo}"]`);

  function ponerError(campo, mensaje) {
    const id = `${campo}-error`;
    $(id)?.remove();
    const ayuda = $(`${campo}-ayuda`) ? `${campo}-ayuda` : '';
    if (mensaje) {
      const p = document.createElement('p');
      p.id = id;
      p.className = 'mt-1.5 text-sm font-semibold text-(--error)';
      p.textContent = mensaje;
      contenedor(campo).append(p);
    }
    for (const c of controles(campo)) {
      c.setAttribute('aria-invalid', String(!!mensaje));
      const desc = [ayuda, mensaje && id].filter(Boolean).join(' ');
      if (desc) c.setAttribute('aria-describedby', desc); else c.removeAttribute('aria-describedby');
    }
  }

  function mostrarErrores(mensaje, errores = {}) {
    const caja = $('resumen-errores');
    const [titulo, lista] = caja.children;
    for (const campo of Object.keys(ETIQUETAS)) ponerError(campo, errores[campo]);
    titulo.textContent = mensaje;
    lista.replaceChildren();
    for (const campo of Object.keys(ETIQUETAS)) {
      if (!errores[campo]) continue;
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'min-h-8 text-left underline underline-offset-4';
      b.textContent = `${ETIQUETAS[campo]}: ${errores[campo]}`;
      b.addEventListener('click', () => {
        const c = controles(campo)[0];
        c.scrollIntoView({ block: 'center' });
        c.focus({ preventScroll: true });
      });
      li.append(b);
      lista.append(li);
    }
    lista.hidden = !lista.children.length;
    caja.hidden = !mensaje;
    if (mensaje) caja.focus();
  }

  // ---------- Demostración ----------
  async function guardarDemo(ruta, d) {
    const letras = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    const azar = [...crypto.getRandomValues(new Uint8Array(8))].map((n) => letras[n % letras.length]).join('');
    const esHistoria = ruta === '/api/historias';
    const codigo = esHistoria ? `LEA-${azar.slice(0, 4)}-${azar.slice(4)}` : d.codigo.trim().toUpperCase();
    const entrada = esHistoria
      ? { tipo: 'historia', codigo, historia: { ...d, correo: d.correo.toLowerCase(), canal: canalDemo(d.campana) }, consentimiento: { version: d.textoLegalVersion, aprobado: false } }
      : { tipo: 'eliminacion', codigo, contacto: d.contacto.trim() };
    if (BUZON) {
      return enviarJson(`${BUZON}/rest/v1/rpc/buzon_enviar`, { envio: esHistoria ? d.envioId : uuid(), datos: entrada }, { apikey: CFG.BUZON_CLAVE_PUBLICA });
    }
    try {
      localStorage.setItem(`lea-demo:entrada:${esHistoria ? d.envioId : `${codigo}-${Date.now()}`}`, JSON.stringify({ ...entrada, creadoEn: new Date().toISOString() }));
    } catch {
      throw { error: 'Este navegador no permite guardar la demostración. Prueba con Chrome o Edge, fuera del modo incógnito.' };
    }
    return { codigo };
  }
  // Misma regla que normalizarCampana en el backend.
  const canalDemo = (c) => (c || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'web';

  // ---------- Envío ----------
  async function publicar(ruta, datos) {
    if (DEMO) return guardarDemo(ruta, datos);
    if (SIN_BACKEND) {
      throw { error: 'El envío todavía no está conectado: falta escribir la URL del backend en config.js. Tu texto sigue aquí.' };
    }
    return enviarJson(API + ruta, datos);
  }

  async function enviarJson(url, datos, cabeceras = {}) {
    const corte = new AbortController();
    const reloj = setTimeout(() => corte.abort(), ESPERA_MS);
    let r, cuerpo;
    try {
      r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...cabeceras },
        body: JSON.stringify(datos),
        signal: corte.signal,
      });
      cuerpo = await r.json().catch(() => ({}));
    } catch {
      throw { error: 'Se cortó la conexión. Lo que escribiste sigue aquí: vuelve a tocar Enviar.' };
    } finally {
      clearTimeout(reloj);
    }
    if (!r.ok) throw { error: cuerpo.error || 'No pudimos recibir tu envío. Vuelve a intentarlo.', campos: cuerpo.campos };
    return cuerpo;
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (enviando) return;
    const datos = leer();
    const errores = validar(datos);
    if (Object.keys(errores).length) return mostrarErrores('Falta completar algunos datos', errores);
    mostrarErrores('');
    enviando = true;
    $('enviar').disabled = true;
    $('enviar').textContent = 'Enviando tu historia';
    try {
      const r = await publicar('/api/historias', {
        ...datos, envioId, campana: campana || null, textoLegalVersion: CFG.TEXTO_LEGAL_VERSION,
      });
      if (!r.codigo) throw { error: 'No pudimos recibir tu historia. Vuelve a intentarlo.' };
      $('codigo').textContent = r.codigo;
      $('ayuda').hidden = !r.ayuda;
      $('copiar').firstElementChild.textContent = 'Copiar código';
      vista('gracias');
      form.reset();
      cargarComunas();
      contarRelato();
      envioId = uuid();
    } catch (e) {
      mostrarErrores(e.error || 'No pudimos recibir tu historia. Vuelve a intentarlo.', e.campos);
    } finally {
      enviando = false;
      $('enviar').disabled = false;
      $('enviar').textContent = 'Enviar mi historia';
    }
  });

  form.addEventListener('input', (ev) => {
    if (ETIQUETAS[ev.target.name]) ponerError(ev.target.name, '');
    if (ev.target.name === 'relato') contarRelato();
  });

  function contarRelato() {
    const n = $('relato').value.length;
    $('relato-ayuda').textContent = n > 8000
      ? `Llevas ${n.toLocaleString('es-CL')} de ${MAX_RELATO.toLocaleString('es-CL')} caracteres.`
      : AYUDA_RELATO;
  }

  // ---------- Región y comuna ----------
  const opcion = (valor, texto = valor) => new Option(texto, valor);
  $('region').append(...window.REGIONES.map((r) => opcion(r.codigo, r.nombre)));
  function cargarComunas() {
    const region = window.REGIONES.find((r) => r.codigo === $('region').value);
    $('comuna').disabled = !region;
    $('comuna').replaceChildren(
      opcion('', region ? 'Elige tu comuna' : 'Primero elige la región'),
      ...(region ? region.comunas.map((c) => opcion(c)) : []));
  }
  $('region').addEventListener('change', cargarComunas);

  // ---------- Confirmación ----------
  $('copiar').addEventListener('click', () => {
    navigator.clipboard?.writeText($('codigo').textContent).then(
      () => { $('copiar').firstElementChild.textContent = 'Código copiado'; }, () => {});
  });
  $('otra').addEventListener('click', () => vista('formulario'));

  // ---------- Borrado de datos ----------
  $('form-eliminar').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.currentTarget;
    const boton = f.querySelector('button');
    const error = $('error-eliminar');
    error.hidden = true;
    boton.disabled = true;
    boton.textContent = 'Enviando';
    try {
      await publicar('/api/eliminaciones', Object.fromEntries(new FormData(f)));
      f.hidden = true;
      $('eliminar-ok').hidden = false;
    } catch (e) {
      error.textContent = e.error;
      error.hidden = false;
    }
    boton.disabled = false;
    boton.textContent = 'Enviar solicitud';
  });

  // ---------- Vistas ----------
  function vista(nombre) {
    for (const v of ['formulario', 'gracias', 'eliminar']) $(`vista-${v}`).hidden = v !== nombre;
    const pie = $('enlace-pie');
    pie.textContent = nombre === 'eliminar' ? 'Contar una historia' : 'Pedir que borren mis datos';
    pie.href = nombre === 'eliminar' ? '#' : '#eliminar';
    scrollTo(0, 0);
    if (nombre === 'gracias') $('vista-gracias').querySelector('h1').focus();
  }
  const segunHash = () => vista(location.hash === '#eliminar' ? 'eliminar' : 'formulario');
  addEventListener('hashchange', () => {
    if (location.hash === '#eliminar') {
      $('form-eliminar').reset();
      $('form-eliminar').hidden = false;
      $('eliminar-ok').hidden = true;
      $('error-eliminar').hidden = true;
    }
    segunHash();
  });

  addEventListener('beforeunload', (ev) => { if ($('relato').value.length > 20) ev.preventDefault(); });

  $('franja-prueba').hidden = !CFG.MODO_PRUEBA;
  if (DEMO) {
    if (!BUZON) $('franja-prueba').textContent = 'Demostración: lo que envíes queda solo en este navegador. Usa datos inventados.';
    for (const e of document.querySelectorAll('[data-real]')) e.hidden = true;
    for (const e of document.querySelectorAll(BUZON ? '[data-buzon]' : '[data-demo]')) e.hidden = false;
  }
  $('texto-legal').textContent = CFG.TEXTO_LEGAL;
  cargarComunas();
  segunHash();
})();
