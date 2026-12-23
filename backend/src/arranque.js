import { abrirAlmacen } from './almacen.js';
import { crearApp } from './app.js';
import { crearCola } from './cola.js';
import { crearAnalizador } from './ia.js';
import { crearWebhook } from './webhook.js';

// `analizar` se puede reemplazar en las pruebas.
export function crearAlmacenYApp(config, { analizar } = {}) {
  const almacen = abrirAlmacen(config.db);
  const webhook = crearWebhook({ almacen, ...config.webhook });
  // Si el cliente de IA no se puede crear, cada análisis falla y la historia pasa igual a revisión.
  let real;
  const porDefecto = async (h, señal) => (real ??= crearAnalizador(config.ia))(h, señal);
  const cola = crearCola({ almacen, analizar: analizar ?? porDefecto, esperaMs: config.ia.esperaMs, alTerminar: () => webhook.avisar() });
  return { almacen, webhook, cola, app: crearApp({ config, almacen, cola, webhook }) };
}
