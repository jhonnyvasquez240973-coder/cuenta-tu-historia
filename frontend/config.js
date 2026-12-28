// ÚNICO archivo que necesitas editar en el formulario.
window.CONFIG = {
  // URL pública (https) del backend, sin "/" al final. Ejemplo: 'https://historias.midominio.cl'
  // Vacío = el mismo servidor que entrega el formulario (sirve para probar en http://localhost:3000).
  // En GitHub Pages SIEMPRE hay que escribirla: Pages solo aloja archivos, no recibe envíos.
  API_BASE_URL: '',

  // Buzón de pruebas (supabase/buzon-de-pruebas.sql): lleva los envíos al panel de demostración desde cualquier equipo.
  // Solo se usa si API_BASE_URL está vacía y MODO_PRUEBA es true. Vacío = los envíos quedan en el mismo navegador.
  // BUZON_CLAVE_PUBLICA es la clave "publishable" (o "anon"): está hecha para ser pública.
  // Nunca escribas aquí la clave "secret" / "service_role" ni la clave del panel.
  BUZON_URL: '',
  BUZON_CLAVE_PUBLICA: '',

  // true muestra la franja "Versión de prueba. No envíes historias reales."
  MODO_PRUEBA: true,

  // TEXTO LEGAL DEFINITIVO: reemplaza el contenido entre comillas invertidas y
  // cambia la versión. La versión queda guardada con cada historia recibida.
  TEXTO_LEGAL_VERSION: 'borrador-0',
  TEXTO_LEGAL: `[PENDIENTE: validación Legal] Este es un borrador tomado del prototipo. No está aprobado para usarse con público.

Tu historia la analiza una IA y la lee el equipo del programa. La guardamos solo para evaluarla y contactarte. Puedes pedir que la borremos. Contarla no te obliga a salir en televisión.

[PENDIENTE: Legal] Plazo de conservación, responsable de los datos y uso del texto enviado.`,
};
