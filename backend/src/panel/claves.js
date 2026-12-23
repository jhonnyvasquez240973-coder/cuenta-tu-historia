import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derivar = promisify(scrypt);
const OPCIONES = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function cifrarClave(clave) {
  const sal = randomBytes(16);
  return `${sal.toString('hex')}:${(await derivar(clave, sal, 32, OPCIONES)).toString('hex')}`;
}

// Se calcula siempre, exista o no la cuenta, para no revelar por el tiempo qué correos están registrados.
const VACIA = `${'0'.repeat(32)}:${'0'.repeat(64)}`;
export async function claveCorrecta(clave, guardada) {
  const [sal, hash] = (guardada ?? VACIA).split(':').map((x) => Buffer.from(x, 'hex'));
  return timingSafeEqual(await derivar(clave, sal, 32, OPCIONES), hash) && !!guardada;
}

const LETRAS = 'abcdefghjkmnpqrstuvwxyz23456789';
export const claveTemporal = () =>
  Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => LETRAS[randomInt(LETRAS.length)]).join('')).join('-');

export const nuevoToken = () => randomBytes(32).toString('base64url');
export const huellaToken = (t) => createHash('sha256').update(t).digest('hex');
