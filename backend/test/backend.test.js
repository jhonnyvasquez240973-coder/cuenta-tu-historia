import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { crearAlmacenYApp } from '../src/arranque.js';
import { leerConfig } from '../src/config.js';
import { ESTADOS } from '../src/estados.js';
import { firmar } from '../src/webhook.js';

const ORIGEN = 'https://ejemplo.github.io';
const cierres = [];
after(() => cierres.forEach((c) => c()));

const escuchar = (manejador) => new Promise((ok) => {
  const s = createServer(manejador).listen(0, '127.0.0.1', () => {
    cierres.push(() => { s.closeAllConnections(); s.close(); });
    ok(`http://127.0.0.1:${s.address().port}`);
  });
});

async function montar({ analizar, env = {}, db } = {}) {
  const config = leerConfig({ ADMIN_TOKEN: 'secreto', ALLOWED_ORIGINS: ORIGEN, ...env });
  config.db = db ?? ':memory:';
  const partes = crearAlmacenYApp(config, { analizar: analizar ?? (async () => ({ resumen: 'R', categorias: ['Empatía'], puntaje: 72 })) });
  const url = await escuchar(partes.app);
  const pedir = async (metodo, ruta, cuerpo, cabeceras = { Authorization: 'Bearer secreto' }) => {
    const r = await fetch(url + ruta, { method: metodo, headers: { ...(cuerpo && { 'Content-Type': 'application/json' }), ...cabeceras }, body: cuerpo && JSON.stringify(cuerpo) });
    const texto = await r.text();
    return { status: r.status, headers: r.headers, body: texto ? JSON.parse(texto) : null };
  };
  return { ...partes, url, pedir };
}

const datos = (extra) => ({
  envioId: randomUUID(), titulo: 'Mi vecina me ayudó', relato: 'Una tarde de invierno mi vecina me acompañó al hospital.',
  rol: 'protagonista', nombre: 'Ana', apellido: 'Prueba', telefono: '9 1234 5678', correo: 'Ana@Example.com',
  region: '13', comuna: 'Maipú', campana: 'Estreno Marzo', mayorEdad: true, acepta: true, textoLegalVersion: 'borrador-0', ...extra,
});

test('flujo feliz: recibida → pendiente de análisis → analizada → revisión humana → decisión', async () => {
  const { pedir, cola } = await montar();
  const r = await pedir('POST', '/api/historias', datos(), { Origin: ORIGEN });
  assert.equal(r.status, 201);
  assert.match(r.body.codigo, /^LEA-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(r.body.estado, 'pendiente_analisis');
  assert.equal(r.headers.get('access-control-allow-origin'), ORIGEN);
  await cola.vacia();
  const h = (await pedir('GET', `/api/historias/${r.body.codigo}`)).body;
  assert.deepEqual(h.cambios.map((c) => c.a), ['recibida', 'pendiente_analisis', 'analizada_ia', 'pendiente_revision']);
  assert.equal(h.analisis.puntaje, 72);
  assert.equal(h.contacto.telefono, '+56912345678');
  assert.equal(h.contacto.correo, 'ana@example.com');
  assert.equal(h.campana, 'estreno-marzo');
  for (const estado of ['en_investigacion', 'preseleccionada', 'destacada', 'descartada', 'por_definir']) {
    assert.equal((await pedir('PATCH', `/api/historias/${h.codigo}/estado`, { estado })).body.estado, estado);
    assert.equal((await pedir('GET', `/api/historias?estado=${estado}`)).body.total, 1);
  }
  assert.equal((await pedir('PATCH', `/api/historias/${h.codigo}/estado`, { estado: 'recibida' })).status, 400);
});

test('si la IA falla, la historia se conserva y llega a revisión marcada con el error; se puede reanalizar', async () => {
  let falla = true;
  const { pedir, cola } = await montar({ analizar: async () => { if (falla) throw new Error('caída'); return { puntaje: 50 }; } });
  const { codigo } = (await pedir('POST', '/api/historias', datos())).body;
  await cola.vacia();
  const lista = (await pedir('GET', '/api/historias?estado=pendiente_revision&analisis=error')).body;
  assert.equal(lista.historias[0].codigo, codigo);
  assert.equal(lista.historias[0].analisis.indicador, 'Análisis pendiente / error');
  assert.equal(lista.historias[0].analisis.error, 'caída');
  falla = false;
  await pedir('PATCH', `/api/historias/${codigo}/estado`, { estado: 'en_investigacion' });
  assert.equal((await pedir('POST', `/api/historias/${codigo}/analizar`)).status, 202);
  await cola.vacia();
  const h = (await pedir('GET', `/api/historias/${codigo}`)).body;
  assert.equal(h.analisis.estado, 'listo');
  assert.equal(h.estado, 'en_investigacion', 'el reanálisis no pisa la decisión del equipo');
});

test('si la IA no responde nunca, corta por tiempo y pasa a revisión', async () => {
  const { pedir, cola } = await montar({ analizar: () => new Promise(() => {}), env: { IA_TIMEOUT_MS: '50' } });
  const { codigo } = (await pedir('POST', '/api/historias', datos())).body;
  assert.equal((await pedir('PATCH', `/api/historias/${codigo}/estado`, { estado: 'destacada' })).status, 409);
  await cola.vacia();
  const h = (await pedir('GET', `/api/historias/${codigo}`)).body;
  assert.equal(h.estado, 'pendiente_revision');
  assert.match(h.analisis.error, /no respondió/);
});

test('al reiniciar retoma las historias que quedaron pendientes', async () => {
  const db = path.join(mkdtempSync(path.join(tmpdir(), 'historias-')), 'a.db');
  const uno = await montar({ db });
  uno.cola.detener();
  const { codigo } = (await uno.pedir('POST', '/api/historias', datos())).body;
  uno.almacen.cerrar();
  const dos = await montar({ db });
  dos.cola.avisar();
  await dos.cola.vacia();
  assert.equal((await dos.pedir('GET', `/api/historias/${codigo}`)).body.estado, 'pendiente_revision');
});

test('repetir el mismo envío no duplica la historia', async () => {
  const { pedir } = await montar();
  const d = datos();
  const a = await pedir('POST', '/api/historias', d);
  const b = await pedir('POST', '/api/historias', d);
  assert.equal(b.status, 200);
  assert.equal(a.body.codigo, b.body.codigo);
  assert.equal((await pedir('GET', '/api/historias')).body.total, 1);
});

test('rechaza datos incompletos, falta de autorización, archivos y cuerpos enormes', async () => {
  const { pedir, url } = await montar();
  const vacio = await pedir('POST', '/api/historias', {});
  assert.equal(vacio.status, 400);
  for (const c of ['titulo', 'relato', 'rol', 'nombre', 'telefono', 'correo', 'region', 'acepta', 'mayorEdad']) assert.ok(vacio.body.campos[c], c);
  assert.deepEqual(Object.keys((await pedir('POST', '/api/historias', datos({ acepta: false }))).body.campos), ['acepta']);
  assert.deepEqual(Object.keys((await pedir('POST', '/api/historias', datos({ comuna: 'Arica' }))).body.campos), ['comuna']);
  const f = new FormData();
  f.append('archivos', new Blob(['x']), 'foto.jpg');
  assert.equal((await fetch(`${url}/api/historias`, { method: 'POST', body: f })).status, 415);
  assert.equal((await pedir('POST', '/api/historias', datos({ relato: 'x'.repeat(70000) }))).status, 413);
  assert.equal((await pedir('POST', '/api/historias', datos({ relato: 'ñ😀'.repeat(3300) }))).status, 201, 'un relato largo con emojis cabe');
});

test('los datos personales exigen token y CORS no se abre a otros sitios', async () => {
  const { pedir } = await montar();
  assert.equal((await pedir('GET', '/api/historias', undefined, {})).status, 401);
  assert.equal((await pedir('GET', '/api/historias', undefined, { Authorization: 'Bearer otro' })).status, 401);
  assert.equal((await (await montar({ env: { ADMIN_TOKEN: '' } })).pedir('GET', '/api/historias')).status, 503);
  const r = await pedir('GET', '/api/salud', undefined, { Origin: 'https://malo.example' });
  assert.equal(r.headers.get('access-control-allow-origin'), null);
});

test('solicitud de borrado: no revela si la historia existe y el equipo puede borrarla', async () => {
  const { pedir, cola } = await montar();
  const { codigo } = (await pedir('POST', '/api/historias', datos())).body;
  await cola.vacia();
  const si = await pedir('POST', '/api/eliminaciones', { codigo: codigo.toLowerCase(), contacto: '+56 9 1234 5678' });
  const no = await pedir('POST', '/api/eliminaciones', { codigo: 'LEA-AAAA-AAAA', contacto: 'x@example.com' });
  assert.deepEqual([si.status, si.body], [no.status, no.body]);
  assert.deepEqual((await pedir('GET', '/api/eliminaciones')).body.eliminaciones.map((e) => e.coincide), [false, true]);
  assert.equal((await pedir('DELETE', `/api/historias/${codigo}`)).status, 204);
  assert.equal((await pedir('GET', `/api/historias/${codigo}`)).status, 404);
  assert.equal((await pedir('GET', '/api/eliminaciones')).body.eliminaciones.find((e) => e.codigo === codigo).contacto, null);
});

test('muestra teléfonos de ayuda solo cuando corresponde', async () => {
  const { pedir } = await montar();
  assert.equal((await pedir('POST', '/api/historias', datos())).body.ayuda, false);
  assert.equal((await pedir('POST', '/api/historias', datos({ relato: 'Hubo un tiempo en que pensé en el suicidio y me ayudaron.' }))).body.ayuda, true);
});

test('webhook: entrega firmado y reintenta si el panel falla', async () => {
  const recibidos = [];
  let responder = 500;
  const panel = await escuchar((req, res) => {
    let c = '';
    req.on('data', (d) => (c += d)).on('end', () => { if (responder === 200) recibidos.push({ h: req.headers, c }); res.writeHead(responder).end(); });
  });
  const { pedir, cola, webhook, almacen } = await montar({ env: { HISTORIAS_IA_WEBHOOK_URL: panel, HISTORIAS_IA_WEBHOOK_SECRET: 's' } });
  assert.equal((await pedir('POST', '/api/historias', datos())).status, 201);
  await cola.vacia();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(almacen.eventosListos().length, 0, 'los fallidos esperan su turno');
  responder = 200;
  const reloj = Date.now;
  Date.now = () => reloj() + 3600e3;
  try { await webhook.avisar(); } finally { Date.now = reloj; }
  assert.deepEqual(recibidos.map((r) => r.h['x-historias-evento']).sort(), ['historia.analizada', 'historia.recibida']);
  const { h, c } = recibidos[0];
  assert.equal(h['x-historias-firma'], firmar('s', h['x-historias-fecha'], c));
  assert.equal(JSON.parse(c).historia.estado, 'pendiente_revision');
});

test('integración con el SDK de IA contra un servidor simulado: pide lo correcto y no envía datos de contacto', async () => {
  let pedido;
  let respuesta;
  const servidor = await escuchar((req, res) => {
    let c = '';
    req.on('data', (d) => (c += d)).on('end', () => {
      pedido = c;
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(respuesta));
    });
  });
  const antes = { ...process.env };
  Object.assign(process.env, { ANTHROPIC_BASE_URL: servidor, ANTHROPIC_API_KEY: 'prueba' });
  try {
    const mensaje = (texto, stop_reason = 'end_turn') => ({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason, content: texto ? [{ type: 'text', text: texto }] : [], usage: { input_tokens: 1, output_tokens: 1 } });
    const { crearAnalizador } = await import('../src/ia.js');
    const { pedir, cola } = await montar({ analizar: crearAnalizador({ modelo: 'claude-opus-5-6' }) });
    respuesta = mensaje(JSON.stringify({ resumen: 'R', categorias: ['Empatía'], puntaje: 81, justificacion: 'J', informacionFaltante: [], alerta: null }));
    const a = (await pedir('POST', '/api/historias', datos())).body.codigo;
    await cola.vacia();
    assert.equal((await pedir('GET', `/api/historias/${a}`)).body.analisis.puntaje, 81);
    assert.match(pedido, /hospital/);
    for (const privado of ['Prueba', 'ana@example.com', '912345678']) assert.ok(!pedido.includes(privado), privado);

    for (const mala of [mensaje('', 'refusal'), mensaje('{"resumen": "cort', 'max_tokens'), mensaje('{"puntaje": 900}')]) {
      respuesta = mala;
      const b = (await pedir('POST', '/api/historias', datos())).body.codigo;
      await cola.vacia();
      const h = (await pedir('GET', `/api/historias/${b}`)).body;
      assert.deepEqual([h.estado, h.analisis.estado], ['pendiente_revision', 'error']);
    }
  } finally {
    for (const k of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY']) if (k in antes) process.env[k] = antes[k]; else delete process.env[k];
  }
});

test('regiones del formulario y del backend son las mismas; existen los 9 estados', () => {
  const front = readFileSync(new URL('../../frontend/regiones.js', import.meta.url), 'utf8').replace(/^window\.REGIONES = /, '').replace(/;\s*$/, '');
  assert.deepEqual(JSON.parse(front), JSON.parse(readFileSync(new URL('../src/regiones.json', import.meta.url), 'utf8')));
  assert.equal(Object.keys(ESTADOS).length, 9);
});
