import { randomUUID } from 'node:crypto';
import { CATEGORIAS, ESTADOS } from '../estados.js';
import { REGIONES } from '../validacion.js';

export const ESQUEMA_PANEL = `
CREATE TABLE IF NOT EXISTS usuarios (
  id TEXT PRIMARY KEY, nombre TEXT NOT NULL, correo TEXT NOT NULL UNIQUE, rol TEXT NOT NULL, clave TEXT NOT NULL,
  activo INTEGER NOT NULL DEFAULT 1, debe_cambiar INTEGER NOT NULL DEFAULT 1, creado_en TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sesiones (huella TEXT PRIMARY KEY, usuario_id TEXT NOT NULL, expira INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS observaciones (
  id TEXT PRIMARY KEY, codigo TEXT NOT NULL, texto TEXT NOT NULL, autor TEXT NOT NULL, creado_en TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS observaciones_codigo ON observaciones (codigo);
CREATE TABLE IF NOT EXISTS alertas (
  id TEXT PRIMARY KEY, codigo TEXT NOT NULL, tipo TEXT NOT NULL, origen TEXT NOT NULL, fragmento TEXT, creado_en TEXT NOT NULL,
  atendida_en TEXT, nota TEXT, atendida_por TEXT
);
CREATE INDEX IF NOT EXISTS alertas_codigo ON alertas (codigo);
CREATE TABLE IF NOT EXISTS auditoria (
  id INTEGER PRIMARY KEY, usuario_id TEXT, usuario TEXT, accion TEXT NOT NULL, entidad TEXT NOT NULL, entidad_id TEXT, detalle TEXT, creado_en TEXT NOT NULL
);`;

const DIA = 864e5;
const REVISADAS = ['en_investigacion', 'preseleccionada', 'destacada', 'descartada', 'por_definir'];
const ORDEN = {
  recibida: 'h.recibida_en', actualizada: 'h.actualizada_en', titulo: 'plano(h.titulo)', remitente: 'plano(h.nombre)',
  region: 'h.region', estado: 'h.estado', puntaje: 'h.puntaje',
};
const regionNombre = (c) => REGIONES.find((r) => r.codigo === c)?.nombre ?? 'No informado';
const plano = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const enChile = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' });
const fechaChile = (iso) => enChile.format(new Date(iso));
// Primer instante UTC de un día en Chile (UTC-3 o UTC-4 según la época; algunos cambios de hora caen a medianoche).
function inicioDia(fecha) {
  for (const h of [3, 4]) {
    const t = Date.parse(`${fecha}T00:00:00Z`) + h * 36e5;
    if (fechaChile(t) === fecha) return new Date(t).toISOString();
  }
}
const sumarDias = (fecha, n) => new Date(Date.parse(`${fecha}T00:00:00Z`) + n * DIA).toISOString().slice(0, 10);

const contar = (lista, clave) => {
  const n = {};
  for (const x of lista) { const k = clave(x); n[k] = (n[k] ?? 0) + 1; }
  return n;
};
const ordenar = (n, nombre) =>
  Object.entries(n).map(([clave, v]) => ({ clave, nombre: nombre(clave), n: v })).sort((a, b) => b.n - a.n || a.nombre.localeCompare(b.nombre, 'es'));

export function crearDatosPanel({ db, q, tx, ahora, fila, borrar }) {
  db.function('plano', { deterministic: true }, plano);

  const auditar = (usuario, accion, entidad, entidadId = null, detalle = null) =>
    q('INSERT INTO auditoria (usuario_id, usuario, accion, entidad, entidad_id, detalle, creado_en) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(usuario?.id ?? null, usuario?.nombre ?? null, accion, entidad, entidadId, detalle && JSON.stringify(detalle), ahora());

  // `conContacto` evita que un lector descubra teléfonos o correos usando el buscador.
  function filtrar(f, conContacto, omitirEstado = false) {
    const si = [];
    const v = [];
    const y = (sql, ...valores) => { si.push(sql); v.push(...valores); };
    if (f.q) {
      const campos = ['titulo', 'relato', 'codigo', "nombre || ' ' || h.apellido", ...(conContacto ? ['correo', 'telefono'] : [])];
      const texto = plano(f.q);
      y(`(${campos.map((c) => `instr(plano(h.${c}), ?) > 0`).join(' OR ')})`, ...campos.map(() => texto));
    }
    if (f.region) y('h.region = ?', f.region);
    if (f.comuna) y('h.comuna = ?', f.comuna);
    if (f.canal === '-') y('h.campana IS NULL');
    else if (f.canal) y('h.campana = ?', f.canal);
    if (f.categoria) y('EXISTS (SELECT 1 FROM json_each(h.categorias) WHERE value = ?)', f.categoria);
    if (f.desde) y('h.recibida_en >= ?', inicioDia(f.desde));
    if (f.hasta) y('h.recibida_en < ?', inicioDia(sumarDias(f.hasta, 1)));
    if (f.alerta) y('EXISTS (SELECT 1 FROM alertas a WHERE a.codigo = h.codigo AND a.atendida_en IS NULL)');
    if (f.analisis === 'listo') y('h.puntaje IS NOT NULL');
    if (f.analisis === 'pendiente') y("h.analisis_estado <> 'listo'");
    if (f.puntajeMin) y('h.puntaje >= ?', f.puntajeMin);
    if (f.revision) y(`h.estado NOT IN (${REVISADAS.map(() => '?').join(', ')})`, ...REVISADAS);
    if (f.estado && !omitirEstado) y('h.estado = ?', f.estado);
    return [si.length ? `WHERE ${si.join(' AND ')}` : '', v];
  }
  const CON_ALERTA = 'EXISTS (SELECT 1 FROM alertas a WHERE a.codigo = h.codigo AND a.atendida_en IS NULL) AS alerta';
  const categorias = (f) => JSON.parse(f.categorias ?? '[]');

  function listar(f, conContacto) {
    const [donde, v] = filtrar(f, conContacto);
    const [sinEstado, v2] = filtrar(f, conContacto, true);
    const { total } = q(`SELECT COUNT(*) AS total FROM historias h ${donde}`).get(...v);
    const col = ORDEN[f.orden];
    const dir = f.sentido === 'asc' ? 'ASC' : 'DESC';
    const filas = q(`SELECT h.*, ${CON_ALERTA} FROM historias h ${donde} ORDER BY ${col} IS NULL, ${col} ${dir}, h.rowid DESC LIMIT ? OFFSET ?`)
      .all(...v, f.porPagina, (f.pagina - 1) * f.porPagina);
    return {
      total, pagina: f.pagina, porPagina: f.porPagina,
      porEstado: Object.fromEntries(q(`SELECT h.estado, COUNT(*) AS n FROM historias h ${sinEstado} GROUP BY h.estado`).all(...v2).map((x) => [x.estado, x.n])),
      filas: filas.map((h) => ({
        id: h.codigo, codigo: h.codigo, titulo: h.titulo, nombre: `${h.nombre} ${h.apellido}`,
        telefono: conContacto ? h.telefono : null, correo: conContacto ? h.correo : null,
        region: h.region, comuna: h.comuna, canal: h.campana, estado: h.estado, puntaje: h.puntaje,
        enCola: h.analisis_estado !== 'listo', esDemo: false, resumen: h.analisis ? JSON.parse(h.analisis).resumen : null,
        recibidaEn: h.recibida_en, alerta: !!h.alerta, adjuntos: 0, categorias: categorias(h),
      })),
    };
  }

  function indicadores(f) {
    const [donde, v] = filtrar(f, false);
    const l = q(`SELECT h.codigo, h.titulo, h.comuna, h.region, h.estado, h.puntaje, h.analisis_estado, h.categorias, h.recibida_en, ${CON_ALERTA} FROM historias h ${donde}`).all(...v);
    const fechas = l.map((h) => fechaChile(h.recibida_en)).sort();
    const desde = f.desde || fechas[0];
    const hasta = f.hasta || fechas.at(-1);
    let unidad = 'dia';
    const serie = [];
    if (desde && hasta && desde <= hasta) {
      const dias = (Date.parse(hasta) - Date.parse(desde)) / DIA;
      unidad = dias <= 62 ? 'dia' : dias <= 370 ? 'semana' : 'mes';
      const grupo = (fecha) => {
        if (unidad === 'mes') return `${fecha.slice(0, 7)}-01`;
        return unidad === 'semana' ? sumarDias(fecha, -((new Date(`${fecha}T00:00:00Z`).getUTCDay() + 6) % 7)) : fecha;
      };
      const n = contar(fechas, grupo);
      for (let d = grupo(desde); d <= hasta && serie.length < 1000;) {
        serie.push({ fecha: d, n: n[d] ?? 0 });
        d = unidad === 'mes' ? grupo(sumarDias(d, 31)) : sumarDias(d, unidad === 'semana' ? 7 : 1);
      }
    }
    return {
      prueba: false, total: l.length,
      porAnalizar: l.filter((h) => h.analisis_estado !== 'listo').length,
      analizadas: l.filter((h) => h.puntaje !== null).length,
      sinRevisar: l.filter((h) => !REVISADAS.includes(h.estado)).length,
      alertas: l.filter((h) => h.alerta).length,
      porEstado: contar(l, (h) => h.estado),
      porRegion: ordenar(contar(l, (h) => h.region), regionNombre),
      porCategoria: ordenar(contar(l.flatMap(categorias), (c) => c), (c) => c),
      unidad, serie,
      mejores: l.filter((h) => h.puntaje !== null).sort((a, b) => b.puntaje - a.puntaje || (a.recibida_en < b.recibida_en ? 1 : -1)).slice(0, 10)
        .map((h) => ({ id: h.codigo, codigo: h.codigo, titulo: h.titulo, puntaje: h.puntaje, comuna: h.comuna, region: h.region, estado: h.estado, recibidaEn: h.recibida_en })),
    };
  }

  const version = (codigo) => q('SELECT COUNT(*) AS n FROM cambios WHERE codigo = ?').get(codigo).n;

  function ficha(codigo, conContacto, iaActiva) {
    const h = fila(codigo);
    if (!h) return null;
    const lista = categorias(h);
    return {
      id: h.codigo, codigo: h.codigo, titulo: h.titulo, relato: h.relato, rol: h.rol, region: h.region, comuna: h.comuna, canal: h.campana,
      estado: h.estado, version: version(codigo), puntaje: h.puntaje, categoriasRevisadas: !!h.categorias_equipo, esDemo: false,
      recibidaEn: h.recibida_en, actualizadaEn: h.actualizada_en, nombre: `${h.nombre} ${h.apellido}`,
      telefono: conContacto ? h.telefono : null, correo: conContacto ? h.correo : null,
      categorias: lista.map((c) => ({ id: c, nombre: c, origen: h.categorias_equipo ? 'persona' : 'ia' })),
      adjuntos: [],
      cambios: q('SELECT id, de, a, motivo, autor, creado_en AS creadoEn FROM cambios WHERE codigo = ? ORDER BY id DESC').all(codigo)
        .map(({ autor, ...c }) => ({ ...c, usuario: autor === 'sistema' ? null : autor === 'ia' ? 'IA' : autor })),
      observaciones: q('SELECT id, texto, autor AS usuario, creado_en AS creadoEn FROM observaciones WHERE codigo = ? ORDER BY rowid DESC').all(codigo),
      alertas: q('SELECT id, tipo, origen, fragmento, atendida_en AS atendidaEn, nota, atendida_por AS atendidaPor FROM alertas WHERE codigo = ? ORDER BY rowid').all(codigo),
      consentimiento: { version: h.consentimiento_version, aprobado: !/^borrador/i.test(h.consentimiento_version), aceptadoEn: h.consentimiento_en },
      eliminacionPendiente: !!q("SELECT 1 FROM eliminaciones WHERE codigo = ? AND coincide = 1 AND estado = 'pendiente'").get(codigo),
      iaActiva,
      cola: h.analisis_estado === 'listo' ? null
        : { intentos: 0, detenida: h.analisis_estado === 'error', error: h.analisis_error, proximoIntento: h.actualizada_en },
      analisis: h.analisis && {
        id: h.analizada_en, proveedor: 'claude', modelo: JSON.parse(h.analisis).modelo ?? 'IA', creadoEn: h.analizada_en,
        resultado: { informacionFaltante: [], ...JSON.parse(h.analisis) }, solicitadoPor: null, cantidad: 1, criterios: [], criteriosNuevos: [],
      },
    };
  }

  const usuario = (u) => u && { id: u.id, nombre: u.nombre, correo: u.correo, rol: u.rol, activo: !!u.activo, debeCambiarClave: !!u.debe_cambiar };

  return {
    auditar, listar, indicadores, ficha, version,

    // Reabrir o refrescar una ficha no repite el registro durante 10 minutos.
    auditarLectura(u, codigo) {
      const hace = new Date(Date.now() - 600000).toISOString();
      if (!q("SELECT 1 FROM auditoria WHERE accion = 'ver_ficha' AND usuario_id = ? AND entidad_id = ? AND creado_en > ?").get(u.id, codigo, hace)) auditar(u, 'ver_ficha', 'historia', codigo);
    },
    auditoria(pagina, porPagina = 50) {
      const filas = q('SELECT id, usuario_id AS usuarioId, usuario, accion, entidad, entidad_id AS entidadId, detalle, creado_en AS creadoEn FROM auditoria ORDER BY id DESC LIMIT ? OFFSET ?')
        .all(porPagina, (pagina - 1) * porPagina).map((a) => ({ ...a, detalle: a.detalle && JSON.parse(a.detalle) }));
      return { total: q('SELECT COUNT(*) AS n FROM auditoria').get().n, pagina, porPagina, filas };
    },

    campanas: () => q('SELECT DISTINCT campana FROM historias WHERE campana IS NOT NULL ORDER BY campana').all().map((x) => x.campana),
    categorias: () => CATEGORIAS.map((c) => ({ id: c, nombre: c })),
    observar: (codigo, texto, autor) =>
      q('INSERT INTO observaciones (id, codigo, texto, autor, creado_en) VALUES (?, ?, ?, ?, ?)').run(randomUUID(), codigo, texto, autor, ahora()),
    categorizar: (codigo, lista) =>
      q('UPDATE historias SET categorias = ?, categorias_equipo = 1, actualizada_en = ? WHERE codigo = ?').run(JSON.stringify(lista), ahora(), codigo),
    alerta: (id) => q('SELECT * FROM alertas WHERE id = ?').get(id),
    atenderAlerta: (id, nota, autor) =>
      q('UPDATE alertas SET atendida_en = ?, nota = ?, atendida_por = ? WHERE id = ? AND atendida_en IS NULL').run(ahora(), nota, autor, id).changes > 0,

    // ---------- Eliminación de datos ----------
    eliminaciones: () => q(`SELECT e.*, h.codigo AS existe FROM eliminaciones e LEFT JOIN historias h ON h.codigo = e.codigo ORDER BY e.id DESC`).all().map((e) => ({
      id: e.id, codigo: e.codigo, contacto: e.contacto, coincide: !!e.coincide, historiaId: e.coincide ? e.existe : null,
      estado: e.estado === 'resuelta' ? 'ejecutada' : e.estado, motivo: e.motivo, creadoEn: e.creado_en, resueltaEn: e.resuelta_en, resueltaPor: e.resuelta_por,
    })),
    solicitarEliminacion(codigo) {
      if (q("SELECT 1 FROM eliminaciones WHERE codigo = ? AND coincide = 1 AND estado = 'pendiente'").get(codigo)) return false;
      q('INSERT INTO eliminaciones (codigo, coincide, creado_en) VALUES (?, 1, ?)').run(codigo, ahora());
      return true;
    },
    eliminacion: (id) => q("SELECT * FROM eliminaciones WHERE id = ? AND estado = 'pendiente'").get(id),
    ejecutarEliminacion: (codigo, autor) => borrar(codigo, autor),
    rechazarEliminacion: (id, motivo, autor) =>
      q("UPDATE eliminaciones SET estado = 'rechazada', contacto = NULL, motivo = ?, resuelta_en = ?, resuelta_por = ? WHERE id = ?").run(motivo, ahora(), autor, id),

    // ---------- Usuarios y sesiones ----------
    usuarios: () => q('SELECT * FROM usuarios ORDER BY activo DESC, nombre').all().map(usuario),
    hayUsuarios: () => !!q('SELECT 1 FROM usuarios LIMIT 1').get(),
    usuarioPorCorreo: (correo) => q('SELECT * FROM usuarios WHERE correo = ?').get(correo),
    usuario: (id) => q('SELECT * FROM usuarios WHERE id = ?').get(id),
    crearUsuario({ nombre, correo, rol, clave }) {
      const id = randomUUID();
      q('INSERT INTO usuarios (id, nombre, correo, rol, clave, creado_en) VALUES (?, ?, ?, ?, ?, ?)').run(id, nombre, correo, rol, clave, ahora());
      return id;
    },
    modificarUsuario: (id, { rol, activo }) => tx(() => {
      if (rol) q('UPDATE usuarios SET rol = ? WHERE id = ?').run(rol, id);
      if (activo !== undefined) q('UPDATE usuarios SET activo = ? WHERE id = ?').run(activo ? 1 : 0, id);
      if (activo === false) q('DELETE FROM sesiones WHERE usuario_id = ?').run(id);
    }),
    // Cambiar una clave cierra todas las sesiones de esa persona, salvo la que se indique.
    guardarClave: (id, clave, debeCambiar, conservar = '') => tx(() => {
      q('UPDATE usuarios SET clave = ?, debe_cambiar = ? WHERE id = ?').run(clave, debeCambiar ? 1 : 0, id);
      q('DELETE FROM sesiones WHERE usuario_id = ? AND huella <> ?').run(id, conservar);
    }),
    abrirSesion(huella, usuarioId, expira) {
      q('DELETE FROM sesiones WHERE expira < ?').run(Date.now());
      q('INSERT INTO sesiones (huella, usuario_id, expira) VALUES (?, ?, ?)').run(huella, usuarioId, expira);
    },
    sesion: (huella) =>
      usuario(q('SELECT u.* FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id WHERE s.huella = ? AND s.expira > ? AND u.activo = 1').get(huella, Date.now())),
    cerrarSesion: (huella) => q('DELETE FROM sesiones WHERE huella = ?').run(huella),
  };
}
