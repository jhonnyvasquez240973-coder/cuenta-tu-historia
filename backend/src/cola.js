import { describirError } from './ia.js';

// Analiza las historias pendientes de a pocas. La cola vive en la base de datos:
// si el servidor se reinicia, retoma lo que quedó a medias.
export function crearCola({ almacen, analizar, esperaMs, simultaneas = 2, alTerminar = () => {} }) {
  const enCurso = new Map();
  let detenida = false;

  async function procesar(h) {
    const corte = new AbortController();
    let reloj;
    try {
      const limite = new Promise((_, rechazar) => {
        reloj = setTimeout(() => {
          rechazar(new Error(`La IA no respondió en ${Math.round(esperaMs / 1000)} segundos`));
          corte.abort();
        }, esperaMs);
      });
      almacen.guardarAnalisis(h.codigo, await Promise.race([analizar(h, corte.signal), limite]));
    } catch (e) {
      const motivo = describirError(e);
      console.error(`[ia] ${h.codigo}: ${motivo}. Pasa a revisión humana sin análisis.`);
      almacen.guardarFalloAnalisis(h.codigo, motivo);
    } finally {
      clearTimeout(reloj);
    }
  }

  function avisar() {
    while (!detenida && enCurso.size < simultaneas) {
      const h = almacen.porAnalizar(enCurso);
      if (!h) return;
      enCurso.set(h.codigo, procesar(h)
        .catch((e) => {
          // Ni siquiera se pudo guardar el fallo (p. ej. disco lleno): se reintenta al reiniciar, sin girar en vacío.
          detenida = true;
          console.error('[cola] Detenida, no se pudo escribir en la base de datos:', e.message);
        })
        .finally(() => { enCurso.delete(h.codigo); alTerminar(); avisar(); }));
    }
  }

  return {
    avisar,
    detener: () => { detenida = true; },
    vacia: async () => { while (enCurso.size) await Promise.all(enCurso.values()); },
  };
}
