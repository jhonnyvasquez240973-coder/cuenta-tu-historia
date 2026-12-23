// Crea backend/.env la primera vez, con un ADMIN_TOKEN al azar. Nunca pisa uno existente.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const destino = new URL('../.env', import.meta.url);
if (!existsSync(destino)) {
  const ejemplo = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
  writeFileSync(destino, ejemplo.replace(/^ADMIN_TOKEN=.*$/m, `ADMIN_TOKEN=${randomBytes(24).toString('hex')}`), { mode: 0o600 });
  console.log('Se creó backend/.env. Ahí está tu ADMIN_TOKEN y ahí se escribe ANTHROPIC_API_KEY.');
}
