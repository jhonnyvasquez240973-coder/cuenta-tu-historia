// Estados del flujograma. Las claves coinciden con las del panel "Historias IA".
export const ESTADOS = {
  recibida: 'Recibida',
  pendiente_analisis: 'Pendiente de análisis',
  analizada_ia: 'Analizada por IA',
  pendiente_revision: 'Pendiente de revisión humana',
  en_investigacion: 'En investigación',
  preseleccionada: 'Preseleccionada',
  destacada: 'Destacada',
  descartada: 'Descartada',
  por_definir: 'Por definir',
};

// Los tres primeros los pone solo el sistema; el resto los decide el equipo.
export const ESTADOS_SISTEMA = ['recibida', 'pendiente_analisis', 'analizada_ia'];
export const ESTADOS_EQUIPO = Object.keys(ESTADOS).filter((e) => !ESTADOS_SISTEMA.includes(e));

export const INDICADOR_ANALISIS = {
  pendiente: 'En espera de análisis',
  listo: 'Analizada por IA',
  error: 'Análisis pendiente / error',
};

export const CATEGORIAS = [
  'Solidaridad', 'Ayuda a terceros', 'Empatía', 'Valentía', 'Defensa de otras personas', 'Superación',
  'Comunidad', 'Experiencias extraordinarias', 'Experimentos sociales', 'Otros',
];
