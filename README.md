# Cuenta tu historia: del QR a Historias IA

El público de Levante el Alma escanea un QR, escribe su historia y la envía. El backend la guarda con un código, la IA la analiza y el equipo decide. Solo texto: no se reciben fotos ni videos.

- `frontend/`: formulario (`formulario-cuenta-tu-historia.html`, con la marca en `marca-chv.css`; `index.html` solo redirige a él), generador de QR (`qr.html`) y `config.js`. Se publica solo en GitHub Pages con cada push a `main`.
- `backend/`: servidor Node.js + Express con base de datos SQLite (`backend/data/`).
- `backend/panel/`: Panel de Producción. Lo entrega el backend en `/panel/`; no se publica en GitHub Pages.
- `docs/contrato-historias-ia.md`: webhook y API para el panel.

| | Dirección |
|---|---|
| Formulario | https://jhonnyvasquez240973-coder.github.io/cuenta-tu-historia/formulario-cuenta-tu-historia |
| Código QR listo para usar | https://jhonnyvasquez240973-coder.github.io/cuenta-tu-historia/qr-cuenta-tu-historia.png (también en `.svg`) |
| Panel de demostración | https://jhonnyvasquez240973-coder.github.io/cuenta-tu-historia/panel-historias.html |
| Generador de QR | https://jhonnyvasquez240973-coder.github.io/cuenta-tu-historia/qr.html |

## Probar en tu computador (Windows)

1. Instala [Node.js](https://nodejs.org) LTS (22.13 o superior).
2. Abre `iniciar-backend.bat`. La primera vez instala todo y crea `backend/.env`.
3. Abre http://localhost:3000, envía una historia inventada y anota el código.
4. Desde el celular, en el mismo Wi-Fi, abre la dirección `http://192.168.…:3000` que muestra la ventana. Si no carga, permite Node.js en el Firewall de Windows.
5. Abre http://localhost:3000/panel/ y entra con la cuenta que creaste al iniciar. La historia aparece sola en unos 15 segundos.

Para activar la IA escribe `ANTHROPIC_API_KEY` en `backend/.env` y reinicia. Sin clave, o si la IA falla, la historia pasa igual a revisión humana con el indicador "Análisis pendiente / error".

## Conectar el formulario público

GitHub Pages solo muestra el formulario: para recibir envíos, el backend necesita una dirección **https** pública.

- **Prueba rápida:** con el backend abierto, instala [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) y ejecuta `cloudflared tunnel --url http://localhost:3000`. La dirección que entrega cambia cada vez.
- **Uso real:** un hosting Node.js con disco persistente (sin él, las historias se pierden en cada reinicio), con las variables de `backend/.env.example` y respaldo de `backend/data/`.

Luego escribe esa dirección en `API_BASE_URL` de `frontend/config.js` y haz push. Si el formulario cambia de dominio, agrégalo a `ALLOWED_ORIGINS`.

## Demostración en GitHub Pages

Mientras `API_BASE_URL` esté vacía y `MODO_PRUEBA` sea `true`, el formulario publicado guarda los envíos en el navegador y `panel-historias.html` los recoge. Solo funciona con ambas páginas en el mismo navegador del mismo equipo: un envío desde el celular no llega al panel del computador. No pide clave y no tiene datos reales. Al escribir `API_BASE_URL`, los envíos van al backend y se ven en su `/panel/`, no en esta página.

### Buzón de pruebas (celular → panel en otro equipo)

1. Crea un proyecto gratuito en [Supabase](https://supabase.com).
2. En **SQL Editor** ejecuta `supabase/buzon-de-pruebas.sql` y guarda la clave del panel que muestra.
3. Escribe `BUZON_URL` (`https://….supabase.co`) y `BUZON_CLAVE_PUBLICA` (clave *publishable* o *anon*) en `frontend/config.js`.
4. En `panel-historias.html` presiona **Conectar** y pega la clave.

El formulario solo puede dejar mensajes; leerlos exige la clave. Los mensajes se eliminan del buzón a los 30 días. Los cambios hechos en el panel (estados, observaciones, borrados) quedan solo en ese navegador. Es para datos inventados: las historias reales van al backend.

## Panel de Producción

Formulario, QR y panel usan el mismo backend y la misma base de datos: lo que se envía queda disponible en el panel sin copiarlo.

- **Primera cuenta:** `iniciar-backend.bat` la pide la primera vez. A mano, desde `backend/`: `npm run crear-admin`. El mismo comando recupera el acceso si se olvida la clave.
- **Demás cuentas:** se crean en el panel, sección Usuarios. Roles: administrador, productor, periodista y lector (no ve datos de contacto).
- **QR:** la sección Enlaces y QR usa la dirección de `FORM_URL` en `backend/.env`.
- **Pendiente (segunda etapa, oculto):** reportes en Excel y PDF, ajustes de la IA y textos legales.
- El diseño viene de `panel-para-revisar.html`. `panel.js` es código compilado: el original de React no está en este repositorio.

## Código QR

Los QR y enlaces compartidos van sin `.html`: con esa terminación, un celular descargaba el formulario en vez de abrirlo.

En `qr.html` escribe la campaña (opcional) y descarga PNG o SVG. También desde `backend/`: `npm run qr -- estreno-marzo`. La campaña viaja como `?campana=estreno-marzo` y queda guardada en cada historia.

## Antes de usarlo con público

- [ ] Reemplazar `TEXTO_LEGAL` y `TEXTO_LEGAL_VERSION` en `frontend/config.js` por el texto aprobado por Legal.
- [ ] Backend en un hosting definitivo, con respaldo, y `API_BASE_URL` apuntando a él.
- [ ] `MODO_PRUEBA: false`.

Pruebas automáticas: `cd backend` y `npm test`.
