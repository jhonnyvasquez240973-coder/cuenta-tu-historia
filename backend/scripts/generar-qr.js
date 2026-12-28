// npm run qr                      → QR del formulario
// npm run qr -- estreno-marzo     → QR con ?campana=estreno-marzo
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { direccionFormulario } from '../src/config.js';
import { normalizarCampana } from '../src/validacion.js';

const base = direccionFormulario(process.env.FORM_URL);
if (!base) {
  console.error('Falta FORM_URL en backend/.env (dirección pública del formulario).');
  process.exit(1);
}
const url = new URL(base);
const campana = normalizarCampana(process.argv[2]);
if (campana) url.searchParams.set('campana', campana);

const carpeta = new URL('../qr/', import.meta.url);
mkdirSync(carpeta, { recursive: true });
const nombre = `qr-cuenta-tu-historia${campana ? `-${campana}` : ''}`;
const opciones = { errorCorrectionLevel: 'M', margin: 4, width: 1200, color: { dark: '#04060d', light: '#ffffff' } };
writeFileSync(new URL(`${nombre}.png`, carpeta), await QRCode.toBuffer(url.href, opciones));
writeFileSync(new URL(`${nombre}.svg`, carpeta), await QRCode.toString(url.href, { ...opciones, type: 'svg' }));
console.log(`QR que abre ${url.href}\nGuardado en ${fileURLToPath(carpeta)} (${nombre}.png y .svg)`);
