import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { abrirAlmacen } from '../src/almacen.js';
import { crearAlmacenYApp } from '../src/arranque.js';
import { leerConfig } from '../src/config.js';
import { cifrarClave } from '../src/panel/claves.js';

const cierres = [];
after(() => cierres.forEach((c) => c()));
const CLAVE = 'clave-de-prueba-larga';
const cifrada = await cifrarClave(CLAVE);

const historia = (extra) => ({
  envioId: randomUUID(), titulo: 'Mi vecina me ayudó', relato: 'Una tarde de invierno mi vecina me acompañó al hospital.',
  rol: 'protagonista', nombre: 'Ana', apellido: 'Prueba', telefono: '9 1234 5678', correo: 'ana@example.com',
  region: '13', comuna: 'Maipú', campana: 'estreno-marzo', mayorEdad: true, acepta: true, textoLegalVersion: 'borrador-0', ...extra,
});

async function montar(analizar = async () => ({ resumen: 'R', categorias: ['Empatía'], puntaje: 72, justificacion: 'J', informacionFaltante: [], alerta: null })) {
  const config = leerConfig({ ADMIN_TOKEN: 'secreto', ALLOWED_ORIGINS: 'https://ejemplo.github.io', FORM_URL: 'https://ejemplo.github.io/f/' });
  config.db = ':memory:';
  const partes = crearAlmacenYApp(config, { analizar });
  const url = await new Promise((ok) => {
    const s = partes.app.listen(0, '127.0.0.1', () => { cierres.push(() => { s.closeAllConnections(); s.close(); }); ok(`http://127.0.0.1:${s.address().port}`); });
  });
  const pedir = async (cookie, metodo, ruta, cuerpo, extra = { 'x-historias-ia': '1' }) => {
    const r = await fetch(`${url}/api${ruta}`, { method: metodo, headers: { ...(cuerpo && { 'Content-Type': 'application/json' }), ...(cookie && { Cookie: cookie }), ...extra }, body: cuerpo && JSON.stringify(cuerpo) });
    return { status: r.status, headers: r.headers, body: await r.json() };
  };
  const cuenta = async (rol, opciones = {}) => {
    const correo = `${rol}-${randomUUID().slice(0, 6)}@example.com`;
    const id = partes.almacen.panel.crearUsuario({ nombre: `Persona ${rol}`, correo, rol, clave: cifrada });
    if (!opciones.temporal) partes.almacen.panel.guardarClave(id, cifrada, false);
    const r = await pedir(null, 'POST', '/panel/sesion', { correo, clave: CLAVE });
    assert.equal(r.status, 200);
    const cabecera = r.headers.get('set-cookie');
    const cookie = cabecera.split(';')[0];
    return { id, correo, cabecera, pedir: (m, ruta, cuerpo) => pedir(cookie, m, `/panel${ruta}`, cuerpo) };
  };
  const enviar = async (extra) => {
    const r = await pedir(null, 'POST', '/historias', historia(extra));
    await partes.cola.vacia();
    return r.body.codigo;
  };
  return { ...partes, url, pedir, cuenta, enviar };
}

test('lo enviado desde el formulario del QR llega al panel con su campaña y se puede gestionar', async () => {
  const { cuenta, enviar } = await montar();
  const p = await cuenta('productor');
  assert.equal((await p.pedir('GET', '/historias')).body.total, 0);
  const codigo = await enviar();
  const lista = (await p.pedir('GET', '/historias?canal=estreno-marzo')).body;
  assert.equal(lista.filas[0].codigo, codigo);
  assert.equal(lista.filas[0].canal, 'estreno-marzo');
  assert.equal(lista.filas[0].telefono, '+56912345678');
  assert.deepEqual((await p.pedir('GET', '/campanas')).body, ['estreno-marzo']);
  assert.deepEqual((await p.pedir('GET', '/enlaces')).body, { base: 'https://ejemplo.github.io/f/formulario-cuenta-tu-historia.html', local: false });

  let f = (await p.pedir('GET', `/historias/${codigo}`)).body;
  assert.equal(f.estado, 'pendiente_revision');
  assert.equal(f.analisis.resultado.resumen, 'R');
  const sinMotivo = await p.pedir('POST', `/historias/${codigo}/estado`, { estado: 'descartada', motivo: '', version: f.version });
  assert.equal(sinMotivo.status, 400);
  assert.ok(sinMotivo.body.campos.motivo);
  assert.equal((await p.pedir('POST', `/historias/${codigo}/estado`, { estado: 'preseleccionada', motivo: 'Buen caso', version: f.version })).status, 200);
  // Una segunda persona con la ficha antigua abierta no pisa la decisión.
  assert.equal((await p.pedir('POST', `/historias/${codigo}/estado`, { estado: 'destacada', motivo: '', version: f.version })).status, 409);
  await p.pedir('POST', `/historias/${codigo}/observaciones`, { texto: 'Llamar el lunes' });
  await p.pedir('PUT', `/historias/${codigo}/categorias`, { ids: ['Valentía'] });
  f = (await p.pedir('GET', `/historias/${codigo}`)).body;
  assert.equal(f.estado, 'preseleccionada');
  assert.equal(f.cambios[0].usuario, 'Persona productor');
  assert.equal(f.observaciones[0].texto, 'Llamar el lunes');
  assert.deepEqual(f.categorias.map((c) => [c.nombre, c.origen]), [['Valentía', 'persona']]);
  // Repetir el análisis no pisa las categorías elegidas por el equipo.
  await p.pedir('POST', `/historias/${codigo}/analizar`);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await p.pedir('GET', '/historias?categoria=Valent%C3%ADa')).body.total, 1);

  const i = (await p.pedir('GET', '/indicadores')).body;
  assert.equal(i.total, 1);
  assert.equal(i.serie.reduce((a, x) => a + x.n, 0), 1);
});

test('acceso: sin sesión, sin cabecera, clave errada y clave temporal', async () => {
  const { pedir, cuenta, enviar } = await montar();
  await enviar();
  for (const r of ['/panel/historias', '/panel/usuarios', '/panel/sesion']) assert.equal((await pedir(null, 'GET', r)).status, 401);
  const a = await cuenta('administrador', { temporal: true });
  assert.match(a.cabecera, /HttpOnly/i);
  assert.match(a.cabecera, /SameSite=Strict/i);
  assert.equal((await pedir(a.cabecera.split(';')[0], 'GET', '/panel/sesion', undefined, {})).status, 403);
  assert.equal((await pedir(null, 'POST', '/panel/sesion', { correo: a.correo, clave: 'otra' })).status, 400);
  assert.equal((await pedir(null, 'POST', '/panel/sesion', { correo: 'nadie@example.com', clave: 'otra' })).status, 400);
  assert.equal((await a.pedir('GET', '/historias')).status, 403);
  assert.equal((await a.pedir('POST', '/clave', { actual: CLAVE, nueva: 'corta' })).status, 400);
  assert.equal((await a.pedir('POST', '/clave', { actual: CLAVE, nueva: 'una-clave-nueva-larga' })).status, 200);
  assert.equal((await a.pedir('GET', '/historias')).body.total, 1);
  await a.pedir('DELETE', '/sesion');
  assert.equal((await a.pedir('GET', '/historias')).status, 401);
  const cruzado = await pedir(null, 'GET', '/panel/sesion', undefined, { 'x-historias-ia': '1', Origin: 'https://ejemplo.github.io' });
  assert.equal(cruzado.headers.get('access-control-allow-origin'), null);
});

test('permisos por rol: el lector no ve contacto ni lo descubre buscando, y no gestiona', async () => {
  const { cuenta, enviar } = await montar();
  const codigo = await enviar();
  const l = await cuenta('lector');
  assert.equal((await l.pedir('GET', '/historias')).body.filas[0].telefono, null);
  assert.equal((await l.pedir('GET', '/historias?q=ana@example.com')).body.total, 0);
  assert.equal((await l.pedir('GET', '/historias?q=ayudo')).body.total, 1);
  const f = (await l.pedir('GET', `/historias/${codigo}`)).body;
  assert.equal(f.correo, null);
  assert.equal((await l.pedir('POST', `/historias/${codigo}/estado`, { estado: 'destacada', version: f.version })).status, 403);
  assert.equal((await l.pedir('GET', '/eliminaciones')).status, 403);
  const per = await cuenta('periodista');
  assert.equal((await per.pedir('GET', '/usuarios')).status, 403);
  assert.equal((await per.pedir('GET', '/auditoria')).status, 403);
  assert.equal((await per.pedir('GET', '/historias?q=ana@example.com')).body.total, 1);
});

test('usuarios: crear, desactivar corta la sesión, nadie se bloquea a sí mismo y queda auditado', async () => {
  const { pedir, cuenta } = await montar();
  const a = await cuenta('administrador');
  const n = { nombre: 'Persona Nueva', correo: 'Nueva@Example.com', rol: 'periodista' };
  const { claveTemporal } = (await a.pedir('POST', '/usuarios', n)).body;
  assert.equal((await pedir(null, 'POST', '/panel/sesion', { correo: 'nueva@example.com', clave: claveTemporal })).status, 200);
  assert.equal((await a.pedir('POST', '/usuarios', n)).status, 409);
  const p = await cuenta('productor');
  await a.pedir('PATCH', `/usuarios/${p.id}`, { activo: false });
  assert.equal((await p.pedir('GET', '/historias')).status, 401);
  assert.equal((await a.pedir('PATCH', `/usuarios/${a.id}`, { rol: 'lector' })).status, 400);
  const usuarios = JSON.stringify((await a.pedir('GET', '/usuarios')).body);
  assert.doesNotMatch(usuarios, /"clave"/);
  const acciones = (await a.pedir('GET', '/auditoria')).body.filas.map((x) => x.accion);
  assert.ok(acciones.includes('crear_usuario') && acciones.includes('modificar_usuario') && acciones.includes('ingresar'));
});

test('eliminación: borra todo solo si coincide, y una solicitud ajena no permite borrar', async () => {
  const { pedir, cuenta, enviar } = await montar();
  const codigo = await enviar();
  const p = await cuenta('productor');
  await p.pedir('POST', `/historias/${codigo}/observaciones`, { texto: 'Nota' });
  await pedir(null, 'POST', '/eliminaciones', { codigo, contacto: 'otro@example.com' });
  assert.equal((await p.pedir('GET', `/historias/${codigo}`)).body.eliminacionPendiente, false);
  const [ajena] = (await p.pedir('GET', '/eliminaciones')).body;
  assert.equal(ajena.historiaId, null);
  assert.equal((await p.pedir('POST', `/eliminaciones/${ajena.id}/ejecutar`)).status, 409);
  assert.equal((await p.pedir('POST', `/eliminaciones/${ajena.id}/rechazar`, { motivo: 'No coincide' })).status, 200);
  await pedir(null, 'POST', '/eliminaciones', { codigo, contacto: 'ana@example.com' });
  const [propia] = (await p.pedir('GET', '/eliminaciones')).body;
  assert.equal((await p.pedir('POST', `/eliminaciones/${propia.id}/ejecutar`)).status, 200);
  assert.equal((await p.pedir('GET', `/historias/${codigo}`)).status, 404);
  const l = (await p.pedir('GET', '/eliminaciones')).body;
  assert.deepEqual(l.map((x) => x.estado), ['ejecutada', 'rechazada']);
  assert.equal(l[0].resueltaPor, 'Persona productor');
});

test('alertas: del relato y de la IA, y se marcan como atendidas', async () => {
  const { cuenta, enviar } = await montar(async () => ({ resumen: 'R', categorias: [], puntaje: 10, informacionFaltante: [], alerta: 'Posible riesgo' }));
  const codigo = await enviar({ relato: 'Durante mucho tiempo pensé en quitarme la vida, hasta que mi vecina me escuchó.' });
  const p = await cuenta('periodista');
  let { alertas } = (await p.pedir('GET', `/historias/${codigo}`)).body;
  assert.deepEqual(alertas.map((a) => a.origen), ['reglas', 'ia']);
  assert.match(alertas[0].fragmento, /quitarme la vida/);
  for (const a of alertas) assert.equal((await p.pedir('POST', `/alertas/${a.id}/atender`, { nota: 'Se llamó' })).status, 200);
  assert.equal((await p.pedir('GET', '/historias?alerta=abierta')).body.total, 0);
});

test('fechas en hora de Chile y base de la primera versión actualizada sin perder datos', async () => {
  const ruta = path.join(mkdtempSync(path.join(tmpdir(), 'panel-')), 'h.db');
  const primero = abrirAlmacen(ruta);
  const { historia: h } = primero.crear({ ...historia(), telefono: '+56912345678', textoLegalVersion: 'borrador-0' });
  primero.guardarAnalisis(h.codigo, { resumen: 'R', categorias: ['Comunidad'], puntaje: 50 });
  primero.cerrar();
  // Se deja como la creaba la primera versión: sin las columnas ni tablas del panel.
  const db = new DatabaseSync(ruta);
  db.exec(`ALTER TABLE historias DROP COLUMN categorias; ALTER TABLE historias DROP COLUMN categorias_equipo;
    ALTER TABLE eliminaciones DROP COLUMN motivo; ALTER TABLE eliminaciones DROP COLUMN resuelta_en; ALTER TABLE eliminaciones DROP COLUMN resuelta_por;
    DROP TABLE usuarios; DROP TABLE sesiones; DROP TABLE observaciones; DROP TABLE alertas; DROP TABLE auditoria;
    UPDATE historias SET recibida_en = '2026-12-24T02:30:00.000Z'`); // 23:30 del 23 en Chile
  db.close();
  const { panel, cerrar } = abrirAlmacen(ruta);
  const f = { orden: 'recibida', pagina: 1, porPagina: 25 };
  assert.deepEqual(panel.listar(f, true).filas[0].categorias, ['Comunidad']);
  assert.equal(panel.listar({ ...f, desde: '2026-12-23', hasta: '2026-12-23' }, true).total, 1);
  assert.equal(panel.listar({ ...f, desde: '2026-12-24' }, true).total, 0);
  assert.deepEqual(panel.indicadores({}).serie, [{ fecha: '2026-12-23', n: 1 }]);
  cerrar();
});
