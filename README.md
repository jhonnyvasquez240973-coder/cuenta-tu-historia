# Cuenta tu historia: del QR a Historias IA

El público de Levante el Alma escanea un QR, escribe su historia y la envía. El backend la guarda con un código, la IA la analiza y el equipo decide. Solo texto: no se reciben fotos ni videos.

- `frontend/`: formulario (`index.html`), generador de QR (`qr.html`) y `config.js`. Se publica solo en GitHub Pages con cada push a `main`.
- `backend/`: servidor Node.js + Express con base de datos SQLite (`backend/data/`).
- `docs/contrato-historias-ia.md`: webhook y API para el panel.

| | Dirección |
|---|---|
| Formulario | https://jhonnyvasquez240973-coder.github.io/cuenta-tu-historia/ |
| Generador de QR | https://jhonnyvasquez240973-coder.github.io/cuenta-tu-historia/qr.html |

## Probar en tu computador (Windows)

1. Instala [Node.js](https://nodejs.org) LTS (22.13 o superior).
2. Abre `iniciar-backend.bat`. La primera vez instala todo y crea `backend/.env`.
3. Abre http://localhost:3000, envía una historia inventada y anota el código.
4. Desde el celular, en el mismo Wi-Fi, abre la dirección `http://192.168.…:3000` que muestra la ventana. Si no carga, permite Node.js en el Firewall de Windows.
5. Mira las historias desde PowerShell, con el `ADMIN_TOKEN` que está en `backend/.env`:

```powershell
Invoke-RestMethod http://localhost:3000/api/historias -Headers @{ Authorization = "Bearer TU_ADMIN_TOKEN" } | ConvertTo-Json -Depth 8
```

Para activar la IA escribe `ANTHROPIC_API_KEY` en `backend/.env` y reinicia. Sin clave, o si la IA falla, la historia pasa igual a revisión humana con el indicador "Análisis pendiente / error".

## Conectar el formulario público

GitHub Pages solo muestra el formulario: para recibir envíos, el backend necesita una dirección **https** pública.

- **Prueba rápida:** con el backend abierto, instala [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) y ejecuta `cloudflared tunnel --url http://localhost:3000`. La dirección que entrega cambia cada vez.
- **Uso real:** un hosting Node.js con disco persistente (sin él, las historias se pierden en cada reinicio), con las variables de `backend/.env.example` y respaldo de `backend/data/`.

Luego escribe esa dirección en `API_BASE_URL` de `frontend/config.js` y haz push. Si el formulario cambia de dominio, agrégalo a `ALLOWED_ORIGINS`.

## Código QR

En `qr.html` escribe la campaña (opcional) y descarga PNG o SVG. También desde `backend/`: `npm run qr -- estreno-marzo`. La campaña viaja como `?campana=estreno-marzo` y queda guardada en cada historia.

## Antes de usarlo con público

- [ ] Reemplazar `TEXTO_LEGAL` y `TEXTO_LEGAL_VERSION` en `frontend/config.js` por el texto aprobado por Legal.
- [ ] Backend en un hosting definitivo, con respaldo, y `API_BASE_URL` apuntando a él.
- [ ] `MODO_PRUEBA: false`.

Pruebas automáticas: `cd backend` y `npm test`.
