import { networkInterfaces } from 'node:os';
import { crearAlmacenYApp } from './arranque.js';
import { leerConfig } from './config.js';

const config = leerConfig();
const { app, almacen, cola, webhook } = crearAlmacenYApp(config);

const servidor = app.listen(config.puerto, (error) => {
  if (error) {
    console.error(error.code === 'EADDRINUSE' ? `El puerto ${config.puerto} ya está en uso. Cierra el otro programa o cambia PORT en .env.` : error);
    process.exit(1);
  }
  console.log(`\nCuenta tu historia: backend listo\n  En este computador:  http://localhost:${config.puerto}`);
  console.log(`  Panel de Producción: http://localhost:${config.puerto}/panel/`);
  for (const ip of Object.values(networkInterfaces()).flat()) {
    if (ip.family === 'IPv4' && !ip.internal) console.log(`  Celular, mismo Wi-Fi: http://${ip.address}:${config.puerto}`);
  }
  if (!almacen.panel.hayUsuarios()) console.warn('  AVISO: el panel aún no tiene cuentas. Crea la primera con: npm run crear-admin');
  if (!config.tokenEquipo) console.warn('  AVISO: sin ADMIN_TOKEN no se pueden consultar las historias.');
  if (!process.env.ANTHROPIC_API_KEY) console.warn('  AVISO: sin ANTHROPIC_API_KEY, salvo que exista otra credencial, las historias pasan a revisión con "análisis pendiente / error".');
  if (!config.webhook.url) console.log('  Webhook de Historias IA sin configurar: los eventos quedan en espera.');
  cola.avisar();
  webhook.avisar();
});
const reloj = setInterval(() => webhook.avisar(), 15000);

let cerrando = false;
async function cerrar() {
  if (cerrando) return;
  cerrando = true;
  clearInterval(reloj);
  cola.detener();
  servidor.close();
  // Lo que alcance a terminar se guarda; el resto queda pendiente y se retoma al iniciar.
  await Promise.race([cola.vacia(), new Promise((r) => setTimeout(r, 5000))]);
  almacen.cerrar();
  process.exit(0);
}
process.on('SIGINT', cerrar);
process.on('SIGTERM', cerrar);
