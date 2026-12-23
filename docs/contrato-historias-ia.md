# Contrato con el panel "Historias IA"

> El Panel de Producción incluido en `/panel/` no necesita este contrato: lee la misma base de datos. Úsalo solo para conectar otro sistema.

El panel puede enterarse de las historias de dos formas: recibiendo eventos (webhook) o consultando la API.

## 1. Webhook (backend → panel)

Configura en `backend/.env`:

- `HISTORIAS_IA_WEBHOOK_URL`: dirección del panel que recibe los eventos.
- `HISTORIAS_IA_WEBHOOK_SECRET`: secreto compartido para firmarlos.

Cada evento es un `POST` JSON:

```json
{
  "id": "6d0c…",
  "tipo": "historia.analizada",
  "creadoEn": "2026-12-23T17:00:00.000Z",
  "codigo": "LEA-W8X7-SS8K",
  "historia": {
    "codigo": "LEA-W8X7-SS8K",
    "estado": "pendiente_revision",
    "estadoNombre": "Pendiente de revisión humana",
    "titulo": "…", "relato": "…", "rol": "protagonista",
    "contacto": { "nombre": "…", "apellido": "…", "telefono": "+569…", "correo": "…", "region": "13", "comuna": "Maipú" },
    "campana": "estreno-marzo",
    "consentimiento": { "version": "borrador-0", "aceptadoEn": "…" },
    "analisis": {
      "estado": "listo", "indicador": "Analizada por IA", "error": null, "puntaje": 72,
      "resultado": { "resumen": "…", "categorias": ["Empatía"], "puntaje": 72, "justificacion": "…", "informacionFaltante": [], "alerta": null, "modelo": "…" },
      "analizadaEn": "…"
    },
    "recibidaEn": "…", "actualizadaEn": "…",
    "cambios": [{ "de": null, "a": "recibida", "motivo": null, "autor": "sistema", "creadoEn": "…" }]
  }
}
```

| `tipo` | Cuándo |
|---|---|
| `historia.recibida` | Se guardó una historia nueva |
| `historia.analizada` | La IA terminó |
| `historia.analisis_error` | La IA falló; la historia está en revisión humana con `analisis.estado = "error"` |
| `historia.estado` | El equipo cambió el estado |
| `historia.eliminada` | Se borró; `historia` viene en `null` y el panel debe borrar su copia |

Reglas para quien recibe:

- Responder `2xx` en menos de 10 segundos. Cualquier otra respuesta se reintenta con espera creciente, hasta una vez por hora.
- `historia` trae siempre los datos **actuales** al momento de la entrega. Si llega un evento atrasado, vale el `actualizadaEn` más reciente.
- Un evento puede repetirse: usa `id` para ignorar los ya procesados.
- Verificar la cabecera `X-Historias-Firma`: `sha256=` + HMAC-SHA256 de `<X-Historias-Fecha>.<cuerpo tal cual llegó>` con el secreto. Rechazar fechas de más de 5 minutos.

## 2. API para el equipo

Todas llevan la cabecera `Authorization: Bearer <ADMIN_TOKEN>`. El token se usa de servidor a servidor: no lo pongas en una página pública.

| Ruta | Uso |
|---|---|
| `GET /api/historias?estado=&analisis=&campana=&limite=&pagina=` | Listar. `analisis` admite `pendiente`, `listo` y `error` |
| `GET /api/historias/:codigo` | Una historia con su historial |
| `PATCH /api/historias/:codigo/estado` | `{ "estado": "en_investigacion", "motivo": "…", "autor": "…" }` |
| `POST /api/historias/:codigo/analizar` | Volver a pedir el análisis |
| `DELETE /api/historias/:codigo` | Borrar la historia y sus datos |
| `GET /api/eliminaciones` | Solicitudes de borrado del público |
| `GET /api/estados` | Claves y nombres de los estados |

Estados: `recibida`, `pendiente_analisis`, `analizada_ia` (los pone el sistema), `pendiente_revision`, `en_investigacion`, `preseleccionada`, `destacada`, `descartada`, `por_definir` (los decide el equipo).
