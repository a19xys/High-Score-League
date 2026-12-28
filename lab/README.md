# Pruebas de integración F4 en Windows

El candidato de QA arranca en `gui/main.js`, con la misma interfaz y servicios del launcher ordinario. La única identidad de aplicación de estas pruebas es High Score League QA. El laboratorio mantiene fuera del paquete las ROM, bibliotecas, perfiles, recibos, herramientas, claves y bases. No versionar ni redistribuir esos datos. Los ensayos de F1 a F3 y sus herramientas retiradas siguen en el historial hasta `42edb4e`.

## Reabrir esta instalación de QA

Desde la raíz del checkout, con Node 24, los cinco puertos libres y las ventanas de ensayo cerradas, ejecutar `node lab/run-qa.cjs`. Se requiere la copia completa local F4 con su base y sus herramientas. El script inicia PostgreSQL, Auth, PostgREST, el enrutador HTTP y Next en loopback. Abre el ejecutable de `dist/qa3/win-unpacked` con el perfil `lab/ordinary`. La cuenta ficticia se introduce en la pantalla de login si hace falta. No introducir datos reales. Cerrar el launcher normalmente para detener los servicios. `node lab/run-qa.cjs --check` comprueba Jugar y Actividad y sale sin jugar. La disponibilidad de Competition sigue el calendario de prueba y vencerá sin que el script cambie fecha o políticas.

Para abrir Pac-Man usar `node lab/run-qa.cjs --pacman`. Para ver la cuenta ficticia y su clave usar `node lab/run-qa.cjs --clave` en otra ventana. Solo sirven para `http://localhost:36643/login` durante la sesión. No redirigir la salida de ese comando a ficheros. La pasarela responde al navegador desde los dos orígenes locales admitidos. Ejecutar `node lab/browser-login.cjs` con los servicios disponibles para comprobar el formulario, la recarga y el historial de los dos juegos con Edge. Las puntuaciones quedan en `lab/ordinary/hsl/attempts/<identidad>/attempts.sqlite` y en PostgreSQL `lab/pgdata`. Conservar ambos, la biblioteca, las claves locales y los perfiles. Nunca transferirlos al servicio público.

El ZIP por separado es una entrega de QA. Necesita esos servicios y biblioteca locales. No instalarlo sobre el producto distribuido. La cuenta ficticia, los procesos nativos y el servidor local no se incluyen en el ZIP. No copiar un perfil del usuario. Mantener las rutas con espacios entre comillas.

## Reproducir desde una carpeta vacía

1. Crear un checkout `src` y dos carpetas hermanas `tools` y `evidencias`. Instalar según los lockfiles de raíz, `local/hsl-local-app` y `lab`. Preparar MAME 0.287 y Electron 43.4.0 según el procedimiento de compilación del launcher. Instalar Playwright Core 1.66.1 solo en `tools`. PostgreSQL 17.12 viene del paquete Windows de `lab`.
2. En la copia probada, `tools/rest14.18/postgrest.exe` usa libpq del PostgreSQL portátil. `tools/gotrue.exe` corresponde a Supabase Auth v2.200.0, fuente `auth-2732acc2ae3ded09b71f5964decc631b8a2fe6bb` en `tools`. Para Windows se omitieron la importación unix y la llamada SO_REUSEPORT en `cmd/serve_cmd.go` de la herramienta externa. Se compiló con Go 1.27.5, CGO desactivado y `go build -mod=readonly`. No se alteró la autenticación. `platform.cjs` espera esos nombres. No usar secretos ni variables remotas. El reenvío HTTP local para Auth y REST y los objetos mínimos de Storage no equivalen a toda la plataforma gestionada.
3. En `lab` crear `runs` y `library/Space Invaders` con una copia autorizada de r2 y su recibo en `provenance.json`. En una carpeta nueva ejecutar una sola vez `node postgres.cjs cluster`, `node platform.cjs migrate` y `node postgres.cjs platform`. El nombre interno hsl_f3 se conserva por reproducibilidad, con directorio físico exclusivo `lab/pgdata` y puerto 56643. El cliente comprueba host, puerto, usuario, base y directorio. La preparación de la plataforma usa las migraciones históricas hasta 0035 exclusivamente en este clúster nuevo.
4. En consolas locales separadas lanzar `node platform.cjs auth`, `node platform.cjs rest` y `node platform.cjs gateway`. Se usan 56645, 56646 y 56644. Ejecutar `node platform.cjs accounts` y después `node postgres.cjs product` una sola vez. El primer comando también permite renovar los tokens de los ensayos de API cuando caducan. El segundo prepara esquema y datos sintéticos. No repetirlo sobre una base existente.
5. Con un set de Midway autorizado por el usuario y una portada privada, ejecutar `node pac-pack.cjs "ruta\pacman.zip" "ruta\portada.png"` y `node pac-pack.cjs seed`. Nunca publicar ese ZIP o su recibo de laboratorio. No se convierte ningún pack anterior.
6. Compilar la web desde la raíz con las variables públicas de la configuración de QA. Después ejecutar `node lab/platform.cjs web` en otra consola. El servidor escucha en 127.0.0.1 y el origen canónico usado en el launcher es `http://localhost:36643`.

```powershell
$env:NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:56644'
$env:NEXT_PUBLIC_SUPABASE_ANON_KEY = node -p "require('./lab/platform.cjs').env.NEXT_PUBLIC_SUPABASE_ANON_KEY"
npm.cmd run build
```

7. Empaquetar desde `local/hsl-local-app`. Usar un destino nuevo. La configuración de QA incorpora únicamente la clave pública local de rol anon. La actualización automática se mantiene inactiva en el candidato local.

```powershell
npm.cmd run prepare:package
.\node_modules\.bin\electron-builder.cmd --config ../../lab/candidate.cjs --config.directories.output=dist/qa3 --win --x64 --dir --publish never
node -e "require('./scripts/smoke-packaged').smokePackaged({unpackedDir:require('node:path').resolve('dist/qa3/win-unpacked'),expectedName:'High Score League QA',expectedOrigin:'http://localhost:36643',timeoutMs:60000})"
```

## Pruebas y alcance

- En `lab`, `node ordinary.cjs qa3 "Space Invaders" inspect` comprueba el estado sin jugar. Con `manual`, el jugador decide cuándo pulsar Jugar y cierra la ventana al terminar. Para Pac-Man se usa el título de la ficha `"Pac Man"`. `node leaderboard.cjs` contrasta la página SSR autenticada y las filas. `node transition.cjs` usa una semana sintética para comprobar cookies, revisión, revocación y separación de protocolos.
- `node auth.cjs`, `node matrix.cjs`, `node deadline.cjs`, `node recovery.cjs` y `node process.cjs` ejercitan el entorno local. Los casos de servidor construyen entradas sintéticas y algunos cambian temporalmente la inscripción ficticia. Ejecutarlos sin partidas simultáneas. `node history.cjs` crea dos bases de ensayo nuevas una sola vez en el mismo clúster. Usa 46 filas generadas, recrea el esquema 0035, clona la base y compara los contenidos después de las tres migraciones.
- `node play.cjs late late` conduce MAME con entradas automáticas tras la demostración. `node play.cjs lost-ack lost4` pierde intencionadamente la respuesta posterior a la inserción. `node ordinary.cjs qa3 "Space Invaders" inspect resume-qa` copia la obligación incierta una sola vez y permite al producto resolverla. `node pac-play.cjs` ejercita Pac-Man. `node verify.cjs` contrasta los perfiles de esta secuencia, sus firmas y acuses, y requiere haber jugado también en ordinary. `node schema.cjs` migra una copia SQLite. Usar destinos nuevos para repetir pruebas.
- `check-profile.ps1` ejecuta los módulos de los ASAR conservados de F3 y del paquete F4 en Electron, con perfiles de prueba. Hacer `init` y `verify` para cada origen, 0.3.0 y 0.3.1. No equivale a reinstalar NSIS. `node artifacts.cjs` compara los recursos con la biblioteca anterior y los módulos con las fuentes. Se puede indicar otra referencia local mediante `QA_PACK`.
- Desde `local/hsl-local-app` ejecutar `npm.cmd test`. Para las catorce pruebas de ventanas habilitar la captura en una carpeta nueva y ejecutar en serie en un escritorio interactivo. La ventana oculta puede ralentizar el ensayo de desplazamiento.

```powershell
$env:HSL_RUN_BROWSERWINDOW_TESTS='1'
$env:HSL_RUN_ALPHA_BROWSERWINDOW_TESTS='1'
$env:HSL_RUN_ACCOUNT_PROFILE_BROWSERWINDOW='1'
$env:HSL_LIBRARY_SMOKE_DIR=(New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))).FullName
node --test --test-reporter=spec --test-concurrency=1 "test/*browserwindow*.test.js"
```

Si se han usado consolas separadas, cerrar los cuatro servicios y ejecutar `node postgres.cjs stop` desde `lab`. Reservar `run-qa.cjs` para una instalación ya preparada y detenida.
