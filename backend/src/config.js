import { fileURLToPath } from 'node:url';
import path from 'node:path';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entero = (v, defecto) => {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : defecto;
};

// Una clave vacía en .env cuenta como "sin clave".
if (!process.env.ANTHROPIC_API_KEY?.trim()) delete process.env.ANTHROPIC_API_KEY;

export const PAGINA_FORMULARIO = 'formulario-cuenta-tu-historia.html';
// Los .env anteriores traen solo la carpeta (terminada en "/"): se completa con la página.
export function direccionFormulario(valor) {
  const url = valor?.trim() ?? '';
  if (!/^https?:\/\/[^/\s]+/.test(url)) return '';
  const u = new URL(url);
  if (u.pathname.endsWith('/')) u.pathname += PAGINA_FORMULARIO;
  // GitHub Pages también la entrega sin ".html"; con esa terminación, un celular la descargaba en vez de abrirla.
  if (u.hostname.endsWith('.github.io')) u.pathname = u.pathname.replace(/\.html$/, '');
  return u.href;
}

export function leerConfig(env = process.env) {
  return {
    puerto: entero(env.PORT, 3000),
    db: path.resolve(raiz, env.DB_PATH || 'data/historias.db'),
    tokenEquipo: env.ADMIN_TOKEN?.trim() || '',
    origenes: (env.ALLOWED_ORIGINS || '').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean),
    // "loopback" cubre un túnel local (cloudflared). En un hosting con proxy, pon la cantidad de saltos: 1.
    proxy: /^\d+$/.test(env.TRUST_PROXY || '') ? Number(env.TRUST_PROXY) : env.TRUST_PROXY || 'loopback',
    limiteEnvios: entero(env.LIMITE_ENVIOS_10MIN, 60),
    // Dirección pública del formulario: es la que llevan los QR del panel.
    formulario: direccionFormulario(env.FORM_URL),
    ia: { activa: !!(env.ANTHROPIC_API_KEY?.trim() || env.ANTHROPIC_AUTH_TOKEN?.trim()), modelo: env.IA_MODELO || 'claude-opus-5-6', esperaMs: entero(env.IA_TIMEOUT_MS, 60000) },
    webhook: { url: env.HISTORIAS_IA_WEBHOOK_URL?.trim() || '', secreto: env.HISTORIAS_IA_WEBHOOK_SECRET?.trim() || '' },
    frontend: path.resolve(raiz, '../frontend'),
    panel: path.resolve(raiz, 'panel'),
  };
}
