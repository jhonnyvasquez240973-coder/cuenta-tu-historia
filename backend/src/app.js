import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { ESTADOS, ESTADOS_EQUIPO, ESTADOS_SISTEMA, INDICADOR_ANALISIS } from './estados.js';
import { crearRutasPanel } from './panel/rutas.js';
import { esquemaEliminacion, esquemaHistoria, necesitaAyuda, porCampo } from './validacion.js';

const huella = (t) => createHash('sha256').update(t).digest();

const esquemaLista = z.object({
  estado: z.enum(Object.keys(ESTADOS)).optional(),
  analisis: z.enum(Object.keys(INDICADOR_ANALISIS)).optional(),
  campana: z.string().max(60).optional(),
  limite: z.coerce.number().int().min(1).max(200).default(50),
  pagina: z.coerce.number().int().min(1).max(1e6).default(1),
});
const esquemaEstado = z.object({
  estado: z.enum(ESTADOS_EQUIPO),
  motivo: z.string().trim().max(1000).nullish().transform((v) => v || null),
  autor: z.string().trim().min(1).max(80).default('equipo'),
});

export function crearApp({ config, almacen, cola, webhook }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.proxy);
  app.use((_req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
    next();
  });

  // Panel de Producción: solo desde este mismo servidor (sin CORS) y con cuenta personal.
  const panel = express.Router();
  panel.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  panel.use(express.json({ limit: '64kb' }), crearRutasPanel({ config, almacen, cola, webhook }));
  app.use('/api/panel', panel);
  app.use('/panel', (_req, res, next) => {
    res.set('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    next();
  }, express.static(config.panel));

  const api = express.Router();
  api.use(cors({ origin: config.origenes, methods: ['GET', 'POST', 'PATCH', 'DELETE'], allowedHeaders: ['Content-Type', 'Authorization'], maxAge: 86400 }));
  api.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  // Solo JSON liviano: 10.000 caracteres caben holgados y un archivo adjunto no.
  api.use((req, res, next) => {
    const conCuerpo = Number(req.headers['content-length']) > 0 || req.headers['transfer-encoding'];
    if (conCuerpo && !req.is('application/json')) return res.status(415).json({ error: 'Solo se acepta JSON (application/json). No se reciben archivos.' });
    next();
  });
  api.use(express.json({ limit: '64kb' }));

  const limite = rateLimit({
    windowMs: 10 * 60 * 1000, limit: config.limiteEnvios, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Hay muchos envíos desde tu conexión. Espera unos minutos y vuelve a intentarlo.' },
  });
  const equipo = (req, res, next) => {
    if (!config.tokenEquipo) return res.status(503).json({ error: 'Falta definir ADMIN_TOKEN en el servidor.' });
    const token = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1] ?? '';
    if (!timingSafeEqual(huella(token), huella(config.tokenEquipo))) return res.status(401).json({ error: 'Token del equipo ausente o incorrecto.' });
    next();
  };
  const invalido = (res, error, mensaje = 'Hay datos que no son válidos') => res.status(400).json({ error: mensaje, campos: porCampo(error) });
  const buscar = (req, res, next) => {
    req.historia = almacen.obtener(req.params.codigo.toUpperCase());
    if (!req.historia) return res.status(404).json({ error: 'No existe una historia con ese código.' });
    next();
  };

  // ---------- Público ----------
  api.get('/salud', (_req, res) => res.json({ ok: true }));

  api.post('/historias', limite, (req, res) => {
    const r = esquemaHistoria.safeParse(req.body ?? {});
    if (!r.success) return invalido(res, r.error, 'Falta completar algunos datos');
    const { nueva, historia } = almacen.crear(r.data);
    res.status(nueva ? 201 : 200).json({
      codigo: historia.codigo, estado: historia.estado, estadoNombre: historia.estadoNombre,
      ayuda: necesitaAyuda(`${historia.titulo} ${historia.relato}`),
    });
    // Después de responder: ni la IA ni el panel pueden demorar o botar la recepción.
    if (nueva) { cola.avisar(); webhook.avisar(); }
  });

  // Responde igual exista o no la historia, para no revelar quién escribió.
  api.post('/eliminaciones', limite, (req, res) => {
    const r = esquemaEliminacion.safeParse(req.body ?? {});
    if (!r.success) return invalido(res, r.error, 'Revisa el código y el contacto.');
    almacen.pedirEliminacion(r.data);
    res.status(202).json({ ok: true });
  });

  // ---------- Equipo (requiere token: aquí hay datos personales) ----------
  api.get('/estados', equipo, (_req, res) => res.json({ estados: ESTADOS, delEquipo: ESTADOS_EQUIPO, analisis: INDICADOR_ANALISIS }));

  api.get('/historias', equipo, (req, res) => {
    const r = esquemaLista.safeParse(req.query);
    if (!r.success) return invalido(res, r.error, 'Filtro no válido');
    res.json(almacen.listar(r.data));
  });
  api.get('/historias/:codigo', equipo, buscar, (req, res) => res.json(req.historia));

  api.patch('/historias/:codigo/estado', equipo, buscar, (req, res) => {
    const r = esquemaEstado.safeParse(req.body ?? {});
    if (!r.success) return invalido(res, r.error, `Estado no válido. Usa: ${ESTADOS_EQUIPO.join(', ')}`);
    if (ESTADOS_SISTEMA.includes(req.historia.estado)) return res.status(409).json({ error: 'La historia aún espera el análisis. Intenta en unos segundos.' });
    if (r.data.estado === req.historia.estado) return res.json(req.historia);
    res.json(almacen.cambiarEstado(req.historia.codigo, r.data.estado, r.data.autor, r.data.motivo));
    webhook.avisar();
  });

  api.post('/historias/:codigo/analizar', equipo, buscar, (req, res) => {
    res.status(202).json(almacen.pedirAnalisis(req.historia.codigo));
    cola.avisar();
  });

  api.delete('/historias/:codigo', equipo, buscar, (req, res) => {
    almacen.borrar(req.historia.codigo);
    res.status(204).end();
    webhook.avisar();
  });
  api.get('/eliminaciones', equipo, (_req, res) => res.json({ eliminaciones: almacen.eliminaciones() }));

  api.use((_req, res) => res.status(404).json({ error: 'Ruta no encontrada.' }));
  app.use('/api', api);

  // Para probar sin GitHub Pages: el backend también entrega el formulario.
  if (existsSync(config.frontend)) app.use(express.static(config.frontend));

  app.use((err, _req, res, _next) => {
    const estado = err.status >= 400 && err.status < 500 ? err.status : 500;
    if (estado === 500) console.error('[error]', err);
    res.status(estado).json({
      error: estado === 413 ? 'El mensaje es demasiado largo.' : estado === 500 ? 'No pudimos guardar tu envío. Vuelve a intentarlo.' : 'La solicitud no es válida.',
    });
  });
  return app;
}
