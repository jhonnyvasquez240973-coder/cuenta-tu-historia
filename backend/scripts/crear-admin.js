// npm run crear-admin                → crea una cuenta administradora, o recupera el acceso de una existente
// node scripts/crear-admin.js --inicial → solo pregunta si todavía no hay ninguna cuenta (lo usa iniciar-backend.bat)
import { createInterface } from 'node:readline/promises';
import { abrirAlmacen } from '../src/almacen.js';
import { leerConfig } from '../src/config.js';
import { cifrarClave, claveTemporal } from '../src/panel/claves.js';

const almacen = abrirAlmacen(leerConfig().db);
const datos = almacen.panel;

if (!process.argv.includes('--inicial') || !datos.hayUsuarios()) {
  console.log('\nPanel de Producción: cuenta administradora');
  const consola = createInterface({ input: process.stdin, output: process.stdout });
  const preguntar = async (texto, valido) => {
    for (;;) {
      const v = (await consola.question(texto)).trim();
      if (valido(v)) return v;
      console.log('  Revisa ese dato y vuelve a escribirlo.');
    }
  };
  const correo = (await preguntar('Correo: ', (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) && v.length <= 160)).toLowerCase();
  const temporal = claveTemporal();
  const clave = await cifrarClave(temporal);
  const existente = datos.usuarioPorCorreo(correo);
  if (existente) {
    datos.modificarUsuario(existente.id, { rol: 'administrador', activo: true });
    datos.guardarClave(existente.id, clave, true);
    datos.auditar(null, 'restablecer_clave', 'usuario', existente.id);
  } else {
    const nombre = await preguntar('Nombre y apellido: ', (v) => v.length >= 2 && v.length <= 100);
    datos.auditar(null, 'crear_usuario', 'usuario', datos.crearUsuario({ nombre, correo, rol: 'administrador', clave }), { rol: 'administrador' });
  }
  consola.close();
  console.log(`\n  Clave temporal: ${temporal}\n  Anótala: se muestra una sola vez. Al entrar al panel te pedirá crear la tuya.\n`);
}
almacen.cerrar();
