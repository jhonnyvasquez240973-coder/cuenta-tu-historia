import { DatabaseSync } from 'node:sqlite';
import { randomInt, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { ESTADOS, INDICADOR_ANALISIS } from './estados.js';
import { crearDatosPanel, ESQUEMA_PANEL } from './panel/datos.js';
import { fragmentoRiesgo, normalizarTelefono } from './validacion.js';

// Sin 0/O, 1/I/L: el código se dicta y se copia a mano.
const LETRAS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const bloque = () => Array.from({ length: 4 }, () => LETRAS[randomInt(LETRAS.length)]).join('');
export const nuevoCodigo = () => `LEA-${bloque()}-${bloque()}`;

const ESQUEMA = `
CREATE TABLE IF NOT EXISTS historias (
  codigo TEXT PRIMARY KEY, envio_id TEXT NOT NULL UNIQUE,
  titulo TEXT NOT NULL, relato TEXT NOT NULL, rol TEXT NOT NULL,
  nombre TEXT NOT NULL, apellido TEXT NOT NULL, telefono TEXT NOT NULL, correo TEXT NOT NULL,
  region TEXT NOT NULL, comuna TEXT NOT NULL, campana TEXT,
  consentimiento_version TEXT NOT NULL, consentimiento_en TEXT NOT NULL,
  estado TEXT NOT NULL,
  analisis_estado TEXT NOT NULL DEFAULT 'pendiente', analisis_error TEXT, analisis TEXT, puntaje INTEGER, analizada_en TEXT,
  recibida_en TEXT NOT NULL, actualizada_en TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS historias_estado ON historias (estado, recibida_en);
CREATE INDEX IF NOT EXISTS historias_analisis ON historias (analisis_estado, recibida_en);
CREATE TABLE IF NOT EXISTS cambios (
  id INTEGER PRIMARY KEY, codigo TEXT NOT NULL, de TEXT, a TEXT NOT NULL, motivo TEXT, autor TEXT NOT NULL, creado_en TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS cambios_codigo ON cambios (codigo);
CREATE TABLE IF NOT EXISTS eliminaciones (
  id INTEGER PRIMARY KEY, codigo TEXT NOT NULL, contacto TEXT, coincide INTEGER NOT NULL, estado TEXT NOT NULL DEFAULT 'pendiente', creado_en TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS eventos (
  id TEXT PRIMARY KEY, tipo TEXT NOT NULL, codigo TEXT NOT NULL, intentos INTEGER NOT NULL DEFAULT 0,
  proximo INTEGER NOT NULL DEFAULT 0, creado_en TEXT NOT NULL
);`;

function presentar(f) {
  if (!f) return null;
  return {
    codigo: f.codigo,
    estado: f.estado,
    estadoNombre: ESTADOS[f.estado],
    titulo: f.titulo,
    relato: f.relato,
    rol: f.rol,
    contacto: { nombre: f.nombre, apellido: f.apellido, telefono: f.telefono, correo: f.correo, region: f.region, comuna: f.comuna },
    campana: f.campana,
    consentimiento: { version: f.consentimiento_version, aceptadoEn: f.consentimiento_en },
    analisis: {
      estado: f.analisis_estado,
      indicador: INDICADOR_ANALISIS[f.analisis_estado],
      error: f.analisis_error,
      puntaje: f.puntaje,
      resultado: f.analisis ? JSON.parse(f.analisis) : null,
      analizadaEn: f.analizada_en,
    },
    recibidaEn: f.recibida_en,
    actualizadaEn: f.actualizada_en,
  };
}

export function abrirAlmacen(ruta) {
  if (ruta !== ':memory:') mkdirSync(path.dirname(ruta), { recursive: true });
  const db = new DatabaseSync(ruta);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;');
  db.exec(ESQUEMA + ESQUEMA_PANEL);
  // Columnas agregadas después de la primera versión: las bases ya creadas se actualizan solas.
  for (const [tabla, columna] of [
    ['historias', 'categorias TEXT'], ['historias', 'categorias_equipo INTEGER NOT NULL DEFAULT 0'],
    ['eliminaciones', 'motivo TEXT'], ['eliminaciones', 'resuelta_en TEXT'], ['eliminaciones', 'resuelta_por TEXT'],
  ]) {
    if (!db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(tabla, columna.split(' ')[0])) db.exec(`ALTER TABLE ${tabla} ADD COLUMN ${columna}`);
  }
  db.exec("UPDATE historias SET categorias = json_extract(analisis, '$.categorias') WHERE categorias IS NULL AND analisis IS NOT NULL");

  const q = (sql) => db.prepare(sql);
  const ahora = () => new Date().toISOString();
  const fila = (codigo) => q('SELECT * FROM historias WHERE codigo = ?').get(codigo);
  const evento = (tipo, codigo) =>
    q('INSERT INTO eventos (id, tipo, codigo, creado_en) VALUES (?, ?, ?, ?)').run(randomUUID(), tipo, codigo, ahora());

  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      db.exec('COMMIT');
      return r;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  function mover(codigo, a, autor, motivo = null) {
    const de = fila(codigo)?.estado ?? null;
    q('UPDATE historias SET estado = ?, actualizada_en = ? WHERE codigo = ?').run(a, ahora(), codigo);
    q('INSERT INTO cambios (codigo, de, a, motivo, autor, creado_en) VALUES (?, ?, ?, ?, ?, ?)').run(codigo, de, a, motivo, autor, ahora());
  }

  function codigoLibre() {
    for (;;) {
      const c = nuevoCodigo();
      // Tampoco se reutiliza el código de una historia ya borrada.
      if (!fila(c) && !q('SELECT 1 FROM eliminaciones WHERE codigo = ?').get(c)) return c;
    }
  }

  const alertar = (codigo, tipo, origen, fragmento) =>
    q('INSERT INTO alertas (id, codigo, tipo, origen, fragmento, creado_en) VALUES (?, ?, ?, ?, ?, ?)').run(randomUUID(), codigo, tipo, origen, fragmento, ahora());

  const borrar = (codigo, autor = null) => tx(() => {
    if (!q('DELETE FROM historias WHERE codigo = ?').run(codigo).changes) return false;
    for (const tabla of ['cambios', 'eventos', 'observaciones', 'alertas']) q(`DELETE FROM ${tabla} WHERE codigo = ?`).run(codigo);
    const { changes } = q(`UPDATE eliminaciones SET estado = 'resuelta', contacto = NULL, resuelta_en = ?, resuelta_por = ? WHERE codigo = ? AND estado = 'pendiente'`)
      .run(ahora(), autor, codigo);
    if (!changes) q(`INSERT INTO eliminaciones (codigo, coincide, estado, creado_en, resuelta_en, resuelta_por) VALUES (?, 1, 'resuelta', ?, ?, ?)`).run(codigo, ahora(), ahora(), autor);
    evento('historia.eliminada', codigo);
    return true;
  });

  return {
    panel: crearDatosPanel({ db, q, tx, ahora, fila, borrar }),
    cerrar: () => db.close(),

    // Recibida → Pendiente de análisis. Repetir el mismo envioId devuelve la historia ya guardada.
    crear: (d) => tx(() => {
      const previa = q('SELECT * FROM historias WHERE envio_id = ?').get(d.envioId);
      if (previa) return { nueva: false, historia: presentar(previa) };
      const codigo = codigoLibre();
      const t = ahora();
      q(`INSERT INTO historias (codigo, envio_id, titulo, relato, rol, nombre, apellido, telefono, correo, region, comuna, campana,
           consentimiento_version, consentimiento_en, estado, recibida_en, actualizada_en)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'recibida', ?, ?)`)
        .run(codigo, d.envioId, d.titulo, d.relato, d.rol, d.nombre, d.apellido, d.telefono, d.correo, d.region, d.comuna, d.campana,
          d.textoLegalVersion, t, t, t);
      q(`INSERT INTO cambios (codigo, de, a, autor, creado_en) VALUES (?, NULL, 'recibida', 'sistema', ?)`).run(codigo, t);
      mover(codigo, 'pendiente_analisis', 'sistema');
      const riesgo = fragmentoRiesgo(`${d.titulo}. ${d.relato}`);
      if (riesgo) alertar(codigo, 'riesgo', 'reglas', riesgo);
      evento('historia.recibida', codigo);
      return { nueva: true, historia: presentar(fila(codigo)) };
    }),

    obtener(codigo) {
      const h = presentar(fila(codigo));
      if (h) h.cambios = q('SELECT de, a, motivo, autor, creado_en AS creadoEn FROM cambios WHERE codigo = ? ORDER BY id').all(codigo);
      return h;
    },

    listar({ estado, analisis, campana, limite = 50, pagina = 1 } = {}) {
      const filtros = Object.entries({ estado, analisis_estado: analisis, campana }).filter(([, v]) => v);
      const donde = filtros.length ? `WHERE ${filtros.map(([k]) => `${k} = ?`).join(' AND ')}` : '';
      const valores = filtros.map(([, v]) => v);
      const { total } = q(`SELECT COUNT(*) AS total FROM historias ${donde}`).get(...valores);
      const historias = q(`SELECT * FROM historias ${donde} ORDER BY recibida_en DESC, rowid DESC LIMIT ? OFFSET ?`)
        .all(...valores, limite, (pagina - 1) * limite).map(presentar);
      const porEstado = Object.fromEntries(Object.keys(ESTADOS).map((e) => [e, 0]));
      for (const f of q('SELECT estado, COUNT(*) AS n FROM historias GROUP BY estado').all()) porEstado[f.estado] = f.n;
      return { total, pagina, limite, porEstado, historias };
    },

    cambiarEstado: (codigo, estado, autor, motivo) => tx(() => {
      mover(codigo, estado, autor, motivo);
      evento('historia.estado', codigo);
      return presentar(fila(codigo));
    }),

    // ---------- Análisis ----------
    porAnalizar: (excluir) =>
      q(`SELECT * FROM historias WHERE analisis_estado = 'pendiente' ORDER BY recibida_en LIMIT ?`).all(excluir.size + 1)
        .map(presentar).find((h) => !excluir.has(h.codigo)),

    pedirAnalisis: (codigo) => {
      q(`UPDATE historias SET analisis_estado = 'pendiente', analisis_error = NULL, actualizada_en = ? WHERE codigo = ?`).run(ahora(), codigo);
      return presentar(fila(codigo));
    },

    // Analizada por IA → Pendiente de revisión humana. En un reanálisis no toca lo que ya decidió el equipo.
    guardarAnalisis: (codigo, resultado) => tx(() => {
      const f = fila(codigo);
      if (!f) return;
      q(`UPDATE historias SET analisis_estado = 'listo', analisis_error = NULL, analisis = ?, puntaje = ?, analizada_en = ?, actualizada_en = ? WHERE codigo = ?`)
        .run(JSON.stringify(resultado), resultado.puntaje, ahora(), ahora(), codigo);
      if (!f.categorias_equipo) q('UPDATE historias SET categorias = ? WHERE codigo = ?').run(JSON.stringify(resultado.categorias ?? []), codigo);
      // La alerta del último análisis reemplaza a la anterior si nadie la había atendido.
      q("DELETE FROM alertas WHERE codigo = ? AND origen = 'ia' AND atendida_en IS NULL").run(codigo);
      if (resultado.alerta) alertar(codigo, 'ia', 'ia', resultado.alerta);
      if (f.estado === 'pendiente_analisis') {
        mover(codigo, 'analizada_ia', 'ia');
        mover(codigo, 'pendiente_revision', 'sistema');
      }
      evento('historia.analizada', codigo);
    }),

    // Regla de respaldo: si la IA falla, la historia pasa igual a revisión humana, marcada con el error.
    guardarFalloAnalisis: (codigo, error) => tx(() => {
      const f = fila(codigo);
      if (!f) return;
      q(`UPDATE historias SET analisis_estado = 'error', analisis_error = ?, actualizada_en = ? WHERE codigo = ?`).run(error, ahora(), codigo);
      if (f.estado === 'pendiente_analisis') mover(codigo, 'pendiente_revision', 'sistema', 'La IA no pudo analizarla');
      evento('historia.analisis_error', codigo);
    }),

    // ---------- Borrado ----------
    pedirEliminacion({ codigo, contacto }) {
      const f = fila(codigo);
      const tel = normalizarTelefono(contacto);
      const coincide = !!f && (f.correo === contacto.toLowerCase() || (!!tel && f.telefono === tel));
      // Sin coincidencia no se guarda el contacto: no hay motivo para conservarlo.
      q('INSERT INTO eliminaciones (codigo, contacto, coincide, creado_en) VALUES (?, ?, ?, ?)').run(codigo, coincide ? contacto : null, coincide ? 1 : 0, ahora());
    },
    eliminaciones: () =>
      q('SELECT id, codigo, contacto, coincide, estado, creado_en AS creadoEn FROM eliminaciones ORDER BY id DESC').all()
        .map((e) => ({ ...e, coincide: !!e.coincide })),
    borrar,

    // ---------- Cola de salida del webhook ----------
    eventosListos: () => q('SELECT * FROM eventos WHERE proximo <= ? ORDER BY creado_en, rowid LIMIT 50').all(Date.now()),
    eventoEntregado: (id) => q('DELETE FROM eventos WHERE id = ?').run(id),
    eventoFallido: (id, intentos) =>
      q('UPDATE eventos SET intentos = ?, proximo = ? WHERE id = ?').run(intentos, Date.now() + Math.min(30000 * 2 ** (intentos - 1), 3600000), id),
  };
}
