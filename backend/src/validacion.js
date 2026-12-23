import { readFileSync } from 'node:fs';
import { z } from 'zod';

export const REGIONES = JSON.parse(readFileSync(new URL('./regiones.json', import.meta.url), 'utf8'));

const texto = (min, max, mensaje) =>
  z.string({ error: mensaje }).trim().min(min, mensaje).max(max, `Usa como máximo ${max} caracteres.`);

export function normalizarTelefono(valor) {
  const limpio = valor.replace(/[\s().-]/g, '');
  if (/^\+(?!56)\d{8,15}$/.test(limpio)) return limpio;
  const local = limpio.replace(/^\+?56(?=\d{9}$)/, '');
  return /^[2-9]\d{8}$/.test(local) ? `+56${local}` : null;
}

// Una campaña mal escrita nunca debe impedir que se guarde la historia.
export function normalizarCampana(valor) {
  if (typeof valor !== 'string') return null;
  return valor.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || null;
}

export const esquemaHistoria = z.object({
  envioId: z.uuid({ error: 'Falta el identificador del envío.' }),
  titulo: texto(4, 120, 'Ponle un título a tu historia.'),
  relato: texto(30, 10000, 'Cuéntanos un poco más: al menos 30 caracteres.'),
  rol: z.enum(['protagonista', 'testigo'], { error: 'Indica cómo participaste.' }),
  nombre: texto(2, 60, 'Escribe tu nombre.'),
  apellido: texto(2, 80, 'Escribe tu apellido.'),
  telefono: texto(1, 25, 'Escribe un teléfono de contacto.').transform((v, ctx) => {
    const t = normalizarTelefono(v);
    if (!t) ctx.addIssue({ code: 'custom', message: 'Revisa el teléfono. Ejemplo: 9 1234 5678.' });
    return t ?? z.NEVER;
  }),
  correo: texto(1, 160, 'Escribe tu correo.')
    .refine((v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v), 'Revisa el correo. Ejemplo: nombre@correo.cl.')
    .transform((v) => v.toLowerCase()),
  region: z.string({ error: 'Elige tu región.' }).refine((c) => REGIONES.some((r) => r.codigo === c), 'Elige tu región.'),
  comuna: texto(1, 60, 'Elige tu comuna.'),
  campana: z.unknown().transform(normalizarCampana),
  mayorEdad: z.literal(true, { error: 'Debes confirmar que tienes 18 años o más.' }),
  acepta: z.literal(true, { error: 'Necesitamos tu aceptación para recibir la historia.' }),
  textoLegalVersion: texto(1, 60, 'Falta la versión del texto legal.'),
}).superRefine((d, ctx) => {
  if (!REGIONES.find((r) => r.codigo === d.region)?.comunas.includes(d.comuna)) {
    ctx.addIssue({ code: 'custom', path: ['comuna'], message: 'Elige una comuna de esa región.' });
  }
});

export const esquemaEliminacion = z.object({
  codigo: texto(4, 30, 'Escribe el código de tu historia.').transform((v) => v.toUpperCase()),
  contacto: texto(5, 160, 'Escribe tu correo o teléfono.'),
});

export function porCampo(error) {
  const campos = {};
  for (const i of error.issues) campos[String(i.path[0] ?? 'general')] ??= i.message;
  return campos;
}

// Muestra teléfonos de ayuda en la confirmación. Es una red simple de palabras, no un diagnóstico.
const SENALES = /suicid|matarme|quitarme la vida|quiero morir|no quiero (seguir viviendo|vivir)|autolesi|me (pega|golpea|amenaza)|violencia intrafamiliar|abus\w* sexual|me viol/;
const sinTildes = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const necesitaAyuda = (t) => SENALES.test(sinTildes(t));

// Trozo del relato que activó la señal, para mostrarlo en la alerta del panel.
export function fragmentoRiesgo(texto) {
  const t = texto.normalize('NFC');
  const m = SENALES.exec(sinTildes(t));
  if (!m) return null;
  return t.slice(Math.max(0, m.index - 60), m.index + m[0].length + 60).replace(/\s+/g, ' ').trim();
}
