import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { PAGINA_FORMULARIO } from '../config.js';
import { CATEGORIAS, ESTADOS, ESTADOS_EQUIPO, ESTADOS_SISTEMA } from '../estados.js';
import { porCampo } from '../validacion.js';
import { cifrarClave, claveCorrecta, claveTemporal, huellaToken, nuevoToken } from './claves.js';

// Los mismos permisos que usa la pantalla; aquí es donde de verdad se hacen cumplir.
const ROLES = ['administrador', 'productor', 'periodista', 'lector'];
const PERMISOS = {
  ver_contacto: ['administrador', 'productor', 'periodista'],
  gestionar: ['administrador', 'productor', 'periodista'],
  resolver_eliminacion: ['administrador', 'productor'],
  administrar: ['administrador'],
};
const DURACION = 12 * 3600 * 1000;
const COOKIE = 'historias_ia';

const opcional = (t) => z.preprocess((v) => (v === '' ? undefined : v), t.optional());
const fecha = z.string().regex(/^\d{4}-\d\d-\d\d$/).refine((f) => !Number.isNaN(Date.parse(f)) && f >= '2000-01-01' && f <= '2100-12-31');
const FILTROS = {
  q: opcional(z.string().trim().max(200)), region: opcional(z.string().max(5)), comuna: opcional(z.string().max(60)),
  categoria: opcional(z.enum(CATEGORIAS)), canal: opcional(z.string().max(60)), desde: opcional(fecha), hasta: opcional(fecha),
  alerta: opcional(z.string().max(20)), analisis: opcional(z.enum(['listo', 'pendiente'])), revision: opcional(z.string().max(20)),
  puntajeMin: opcional(z.coerce.number().int().min(0).max(100)), estado: opcional(z.enum(Object.keys(ESTADOS))),
};
const pagina = z.coerce.number().int().min(1).max(1e6).default(1);
const esquemas = {
  indicadores: z.object(FILTROS),
  lista: z.object({
    ...FILTROS, pagina, porPagina: z.coerce.number().int().min(1).max(100).default(25), sentido: opcional(z.enum(['asc', 'desc'])),
    orden: z.enum(['recibida', 'actualizada', 'titulo', 'remitente', 'region', 'estado', 'puntaje']).default('recibida'),
  }),
  auditoria: z.object({ pagina }),
  ingreso: z.object({ correo: z.string().trim().toLowerCase().max(160), clave: z.string().min(1).max(200) }),
  clave: z.object({ actual: z.string().min(1).max(200), nueva: z.string().min(12, 'Usa al menos 12 caracteres.').max(200) }),
  estado: z.object({
    estado: z.enum(ESTADOS_EQUIPO), motivo: z.string().trim().max(1000).default(''), version: z.number().int(),
  }).refine((d) => d.estado !== 'descartada' || d.motivo, { path: ['motivo'], message: 'Escribe el motivo del descarte.' }),
  observacion: z.object({ texto: z.string().trim().min(1, 'Escribe la observación.').max(4000) }),
  categorias: z.object({ ids: z.array(z.enum(CATEGORIAS)).max(CATEGORIAS.length) }),
  alerta: z.object({ nota: z.string().trim().min(3, 'Cuenta brevemente qué se hizo.').max(1000) }),
  rechazo: z.object({ motivo: z.string().trim().min(5, 'Escribe el motivo.').max(500) }),
  usuario: z.object({
    nombre: z.string().trim().min(2, 'Escribe el nombre.').max(100), rol: z.enum(ROLES),
    correo: z.string().trim().toLowerCase().max(160).regex(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, 'Revisa el correo.'),
  }),
  cambioUsuario: z.object({ rol: z.enum(ROLES).optional(), activo: z.boolean().optional() }),
};

class Falla extends Error {
  constructor(estado, mensaje, campos) { super(mensaje); this.estado = estado; this.campos = campos; }
}

export function crearRutasPanel({ config, almacen, cola, webhook }) {
  const datos = almacen.panel;
  const r = express.Router();
  const leer = (esquema, valor) => {
    const x = esquema.safeParse(valor ?? {});
    if (x.success) return x.data;
    const campos = porCampo(x.error);
    throw new Falla(400, 'Hay datos que no son válidos. Revisa y vuelve a intentarlo.', campos);
  };
  const huellaDe = (req) => {
    const t = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.cookie ?? '')?.[1];
    return t ? huellaToken(t) : null;
  };
  const opcionesCookie = (req) => ({ httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/api/panel' });
  const puede = (req, permiso) => PERMISOS[permiso].includes(req.usuario.rol);
  const exige = (permiso) => (req, _res, next) => next(puede(req, permiso) ? undefined : new Falla(403, 'Tu rol no permite esta acción.'));
  const historia = (req, _res, next) => {
    req.historia = almacen.obtener(req.params.id.toUpperCase());
    next(req.historia ? undefined : new Falla(404, 'Esa historia ya no existe.'));
  };
  const listo = (res) => res.json({ ok: true });

  r.use((req, _res, next) => {
    // Otro sitio web no puede agregar esta cabecera sin permiso: protege la sesión frente a envíos falsificados.
    if (req.get('x-historias-ia') !== '1') throw new Falla(403, 'Solicitud no permitida.');
    next();
  });

  // ---------- Sesión ----------
  const intentos = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 20, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Demasiados intentos. Espera 15 minutos y vuelve a probar.' },
  });
  r.post('/sesion', intentos, async (req, res) => {
    const d = leer(esquemas.ingreso, req.body);
    const u = datos.usuarioPorCorreo(d.correo);
    const correcta = await claveCorrecta(d.clave, u?.clave);
    if (!correcta || !u.activo) {
      datos.auditar(u, 'ingreso_fallido', 'sesion');
      // 400 y no 401: para la pantalla, 401 significa "sesión vencida" y recarga el ingreso.
      throw new Falla(400, 'El correo o la clave no son correctos.');
    }
    const token = nuevoToken();
    datos.abrirSesion(huellaToken(token), u.id, Date.now() + DURACION);
    datos.auditar(u, 'ingresar', 'sesion');
    res.cookie(COOKIE, token, { ...opcionesCookie(req), maxAge: DURACION });
    listo(res);
  });
  r.delete('/sesion', (req, res) => {
    const h = huellaDe(req);
    if (h) datos.cerrarSesion(h);
    res.clearCookie(COOKIE, opcionesCookie(req));
    listo(res);
  });

  r.use((req, _res, next) => {
    const h = huellaDe(req);
    req.usuario = h && datos.sesion(h);
    next(req.usuario ? undefined : new Falla(401, 'Inicia sesión.'));
  });
  r.get('/sesion', (req, res) => res.json(req.usuario));
  r.post('/clave', intentos, async (req, res) => {
    const d = leer(esquemas.clave, req.body);
    const { clave } = datos.usuario(req.usuario.id);
    if (!await claveCorrecta(d.actual, clave)) throw new Falla(400, 'Revisa tu clave actual.', { actual: 'La clave actual no es correcta.' });
    if (d.actual === d.nueva) throw new Falla(400, 'Elige una clave distinta.', { nueva: 'Debe ser distinta de la actual.' });
    datos.guardarClave(req.usuario.id, await cifrarClave(d.nueva), false, huellaDe(req));
    datos.auditar(req.usuario, 'cambiar_clave', 'usuario', req.usuario.id);
    listo(res);
  });
  r.use((req, _res, next) => next(req.usuario.debeCambiarClave ? new Falla(403, 'Primero crea tu clave.') : undefined));

  // ---------- Historias ----------
  r.get('/historias', (req, res) => res.json(datos.listar(leer(esquemas.lista, req.query), puede(req, 'ver_contacto'))));
  r.get('/indicadores', (req, res) => res.json(datos.indicadores(leer(esquemas.indicadores, req.query))));
  r.get('/categorias', (_req, res) => res.json(datos.categorias()));
  r.get('/campanas', (_req, res) => res.json(datos.campanas()));
  r.get('/historias/:id', historia, (req, res) => {
    datos.auditarLectura(req.usuario, req.historia.codigo);
    res.json(datos.ficha(req.historia.codigo, puede(req, 'ver_contacto'), config.ia.activa));
  });
  r.get('/historias/:id/cola', historia, (req, res) =>
    res.json({ intentos: req.historia.analisis.estado === 'pendiente' ? 0 : null, detenida: false }));

  r.post('/historias/:id/estado', exige('gestionar'), historia, (req, res) => {
    const d = leer(esquemas.estado, req.body);
    const { codigo, estado } = req.historia;
    if (ESTADOS_SISTEMA.includes(estado)) throw new Falla(409, 'La historia aún espera el análisis. Intenta en unos segundos.');
    if (d.version !== datos.version(codigo)) throw new Falla(409, 'Otra persona cambió esta historia. Revisa el historial y vuelve a intentarlo.');
    if (d.estado === estado) throw new Falla(400, 'La historia ya está en ese estado.');
    almacen.cambiarEstado(codigo, d.estado, req.usuario.nombre, d.motivo || null);
    datos.auditar(req.usuario, 'cambiar_estado', 'historia', codigo, { de: estado, a: d.estado });
    listo(res);
    webhook.avisar();
  });
  r.post('/historias/:id/observaciones', exige('gestionar'), historia, (req, res) => {
    datos.observar(req.historia.codigo, leer(esquemas.observacion, req.body).texto, req.usuario.nombre);
    datos.auditar(req.usuario, 'observar', 'historia', req.historia.codigo);
    listo(res);
  });
  r.put('/historias/:id/categorias', exige('gestionar'), historia, (req, res) => {
    const { ids } = leer(esquemas.categorias, req.body);
    const lista = CATEGORIAS.filter((c) => ids.includes(c));
    datos.categorizar(req.historia.codigo, lista);
    datos.auditar(req.usuario, 'categorizar', 'historia', req.historia.codigo, { categorias: lista });
    listo(res);
  });
  r.post('/historias/:id/analizar', exige('gestionar'), historia, (req, res) => {
    almacen.pedirAnalisis(req.historia.codigo);
    datos.auditar(req.usuario, 'pedir_analisis', 'historia', req.historia.codigo);
    listo(res);
    cola.avisar();
  });
  r.post('/alertas/:id/atender', exige('gestionar'), (req, res) => {
    const a = datos.alerta(req.params.id);
    if (!a) throw new Falla(404, 'Esa alerta ya no existe.');
    if (!datos.atenderAlerta(a.id, leer(esquemas.alerta, req.body).nota, req.usuario.nombre)) throw new Falla(409, 'Otra persona ya atendió esta alerta.');
    datos.auditar(req.usuario, 'atender_alerta', 'historia', a.codigo);
    listo(res);
  });

  // ---------- Eliminación de datos ----------
  r.post('/historias/:id/eliminacion', exige('gestionar'), historia, (req, res) => {
    if (datos.solicitarEliminacion(req.historia.codigo)) datos.auditar(req.usuario, 'solicitar_eliminacion', 'historia', req.historia.codigo);
    listo(res);
  });
  r.get('/eliminaciones', exige('resolver_eliminacion'), (_req, res) => res.json(datos.eliminaciones()));
  const solicitud = (req, _res, next) => {
    req.solicitud = datos.eliminacion(Number(req.params.id) || 0);
    next(req.solicitud ? undefined : new Falla(409, 'Esa solicitud ya fue resuelta.'));
  };
  r.post('/eliminaciones/:id/ejecutar', exige('resolver_eliminacion'), solicitud, (req, res) => {
    const { codigo, coincide } = req.solicitud;
    if (!coincide || !datos.ejecutarEliminacion(codigo, req.usuario.nombre)) throw new Falla(409, 'La solicitud no corresponde a una historia guardada.');
    datos.auditar(req.usuario, 'eliminar_datos', 'historia', codigo);
    listo(res);
    webhook.avisar();
  });
  r.post('/eliminaciones/:id/rechazar', exige('resolver_eliminacion'), solicitud, (req, res) => {
    datos.rechazarEliminacion(req.solicitud.id, leer(esquemas.rechazo, req.body).motivo, req.usuario.nombre);
    datos.auditar(req.usuario, 'rechazar_eliminacion', 'solicitud', req.solicitud.codigo);
    listo(res);
  });

  // ---------- Enlaces ----------
  r.get('/enlaces', (req, res) => {
    const base = config.formulario || `${req.protocol}://${req.get('host')}/${PAGINA_FORMULARIO}`;
    const { hostname } = new URL(base);
    res.json({ base, local: /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(hostname) });
  });

  // ---------- Administración ----------
  r.use(['/usuarios', '/auditoria'], exige('administrar'));
  r.get('/auditoria', (req, res) => res.json(datos.auditoria(leer(esquemas.auditoria, req.query).pagina)));
  r.get('/usuarios', (_req, res) => res.json(datos.usuarios()));
  r.post('/usuarios', async (req, res) => {
    const d = leer(esquemas.usuario, req.body);
    const temporal = claveTemporal();
    const clave = await cifrarClave(temporal);
    if (datos.usuarioPorCorreo(d.correo)) throw new Falla(409, 'Ya existe un usuario con ese correo.', { correo: 'Ya está registrado.' });
    datos.auditar(req.usuario, 'crear_usuario', 'usuario', datos.crearUsuario({ ...d, clave }), { rol: d.rol });
    res.json({ claveTemporal: temporal });
  });
  // Nadie se quita el acceso a sí mismo, así siempre queda al menos una persona administradora.
  const otra = (req, _res, next) => {
    if (req.params.id === req.usuario.id) throw new Falla(400, 'No puedes cambiar tu propia cuenta desde aquí.');
    if (!datos.usuario(req.params.id)) throw new Falla(404, 'Ese usuario no existe.');
    next();
  };
  r.patch('/usuarios/:id', otra, (req, res) => {
    const d = leer(esquemas.cambioUsuario, req.body);
    datos.modificarUsuario(req.params.id, d);
    datos.auditar(req.usuario, 'modificar_usuario', 'usuario', req.params.id, d);
    listo(res);
  });
  r.post('/usuarios/:id/restablecer', otra, async (req, res) => {
    const temporal = claveTemporal();
    datos.guardarClave(req.params.id, await cifrarClave(temporal), true);
    datos.auditar(req.usuario, 'restablecer_clave', 'usuario', req.params.id);
    res.json({ claveTemporal: temporal });
  });

  r.use(() => { throw new Falla(404, 'Esta acción no está disponible.'); });
  r.use((err, _req, res, next) => {
    if (!(err instanceof Falla)) return next(err);
    res.status(err.estado).json({ error: err.message, campos: err.campos ?? {} });
  });
  return r;
}
