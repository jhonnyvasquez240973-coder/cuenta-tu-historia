import { createHmac } from 'node:crypto';

export const firmar = (secreto, fecha, cuerpo) =>
  `sha256=${createHmac('sha256', secreto).update(`${fecha}.${cuerpo}`).digest('hex')}`;

// Entrega los eventos al panel "Historias IA". Contrato: docs/contrato-historias-ia.md
// Sin URL configurada los eventos quedan guardados y salen cuando se configure.
export function crearWebhook({ almacen, url, secreto, esperaMs = 10000 }) {
  let ocupado = false;
  let otraVez = false;

  async function entregar(ev) {
    const datos = { id: ev.id, tipo: ev.tipo, creadoEn: ev.creado_en, codigo: ev.codigo, historia: almacen.obtener(ev.codigo) };
    const cuerpo = JSON.stringify(datos);
    const fecha = new Date().toISOString();
    const cabeceras = { 'Content-Type': 'application/json', 'X-Historias-Id': ev.id, 'X-Historias-Evento': ev.tipo, 'X-Historias-Fecha': fecha };
    if (secreto) cabeceras['X-Historias-Firma'] = firmar(secreto, fecha, cuerpo);
    const r = await fetch(url, { method: 'POST', headers: cabeceras, body: cuerpo, redirect: 'error', signal: AbortSignal.timeout(esperaMs) });
    if (!r.ok) throw new Error(`respondió ${r.status}`);
  }

  async function avisar() {
    if (!url) return;
    if (ocupado) { otraVez = true; return; }
    ocupado = true;
    try {
      do {
        otraVez = false;
        for (const ev of almacen.eventosListos()) {
          try {
            await entregar(ev);
            almacen.eventoEntregado(ev.id);
            otraVez = true;
          } catch (e) {
            almacen.eventoFallido(ev.id, ev.intentos + 1);
            console.error(`[webhook] ${ev.tipo} ${ev.codigo}: ${e.message}. Se reintentará.`);
          }
        }
      } while (otraVez);
    } finally {
      ocupado = false;
    }
  }
  return { avisar };
}
