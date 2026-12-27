# Integridad por intento · Laboratorio Windows F3

Solo en una copia de trabajo aislada. El launcher habitual conserva Protected v2. La prueba visible usa un punto de entrada Electron independiente y un servicio Next.js local. La API del ensayo requiere credenciales opacas temporales y una base privada en `127.0.0.1:56643/hsl_f3`. No cargar variables de producción. No usar una instalación del jugador como destino.

## Entorno reproducible

1. Partir de una carpeta vacía con `src` como raíz del checkout, `evidencias` y `distribution` como hermanas. Instalar según los lockfiles de raíz, `local/hsl-local-app` y `lab`. Ensayado con Windows x64, Node 24, Electron 43.4.0, MAME 0.287 y PostgreSQL portátil 17.12. Las órdenes de Node de los apartados siguientes se ejecutan en `lab` salvo indicación distinta.
2. Preparar `runs` y `library/Space Invaders` con una **copia** de r2 y su recibo auténtico en `provenance.json`. No copiar cuentas ni sesiones. Los recursos de juego, la biblioteca, los perfiles y las bases se mantienen fuera de Git. Para Pac-Man hacen falta un set `pacman.zip` completo de Midway autorizado por el usuario y una portada PNG. No se convierte ningún pack v1.
3. En la raíz ejecutar `npm.cmd test`, `.\node_modules\.bin\tsc.cmd --noEmit` y `npm.cmd run build`. En el directorio del launcher ejecutar `npm.cmd run prepare:package` y `.\node_modules\.bin\electron-builder.cmd --config ../../lab/desktop.cjs --win --x64 --dir --publish never`. La aplicación en `dist/lab/win-unpacked` es solo de ensayo.
4. Con puertos libres, ejecutar `node postgres.cjs init` una vez en una consola independiente. Cuando el clúster nuevo termine de cargar la base, ejecutar `node postgres.cjs apply` en otra. No reinicializar un clúster existente. El arranque posterior sería `node postgres.cjs start`. Las migraciones históricas solo se leen para crear la base desechable.
5. Ejecutar `node pac-pack.cjs "ruta\pacman.zip" "ruta\portada.png"` y `node pac-pack.cjs seed` una vez. La verificación de MAME se hace desde la copia de la ROM. El manifiesto de laboratorio incluye el lector, la ROM y pack.json. El recibo local de prueba y su inscripción en un catálogo ficticio **no acreditan distribución oficial**. El ZIP generado es privado.
6. Ejecutar `node server.cjs` en una consola separada. Sirve únicamente rutas permitidas en `127.0.0.1:36643`. Comprobar `node auth.cjs`. Los tokens duran 24 horas. No reutilizar una semana vencida ni cambiar la hora del equipo.

## Pruebas

- `node pac-play.cjs` y `node pac-play.cjs practice` usan MAME real con controles de laboratorio, vídeo y sonido desactivados. En Competition se cotejan las seis posiciones de vídeo, los eventos, SQLite, el digest, la ROM y la tabla web. `node reader.cjs pac-boundary` usa observaciones simuladas. Para `node reader.cjs pac-negative` poner SCENARIO sucesivamente a `players`, `service`, `rack`, `difficulty`, `pause` y `reset`. Quitar SCENARIO al terminar.
- `node reader.cjs two` y `node reader.cjs boundary` cubren Space Invaders. Ejecutar `node play.cjs pair online1` y `node play.cjs practice practice1` en directorios nuevos. `node matrix.cjs`, `node deadline.cjs`, `node recovery.cjs`, `node process.cjs` y `node process.cjs busy` incluyen incidencias inducidas, entradas sintéticas y operaciones administrativas ficticias. Nunca se ejecutan contra una base externa.
- Para cada jugador ejecutar una vez `node profile.cjs pac` o `node profile.cjs`. Elegir `human-pac` o `human` respectivamente. Usar su ruta absoluta como HSL_F3_PROFILE, HSL_USER_DATA_DIR y argumento `--user-data-dir`. Aislar también APPDATA, LOCALAPPDATA, TEMP y TMP. Abrir el ejecutable de laboratorio. Pulsar Jugar, introducir crédito con 5, empezar con 1, usar flechas y en Invaders Ctrl izquierdo. Esperar la demostración, salir con Esc, revisar Actividad y Clasificación. Cerrar el launcher antes de verificar.
- Para un pendiente real ejecutar `node play.cjs offline offline1`. Tras `ready` detener solo la consola de `server.cjs`. Esperar el final, ejecutar `node play.cjs wait offline1` y reabrir el servidor. Mantener el original sin reenviar hasta disponer de las copias para la prueba de actualización.

## Distribución y retorno

La versión 0.3.2 es una identidad local de empaquetado. No se cambia la versión publicada. En el directorio del launcher usar en una copia nueva

```powershell
.\node_modules\.bin\electron-builder.cmd --config electron-builder.config.cjs --config.extraMetadata.version=0.3.2 --config.directories.output=dist/regular --win nsis --x64 --publish never
node -e "require('./scripts/validate-update-artifacts').validateUpdateArtifacts({expectedVersion:'0.3.2',distDir:require('node:path').resolve('dist/regular')})"
node -e "require('./scripts/smoke-packaged').smokePackaged({expectedVersion:'0.3.2',unpackedDir:require('node:path').resolve('dist/regular/win-unpacked')})"
.\node_modules\electron\dist\electron.exe ..\..\lab\local-feed.cjs
```

El feed de prueba solo escucha en loopback. Intercepta `quitAndInstall` antes de ejecutar el instalador normal. La versión, nombre, tamaño y SHA-512 de la oferta se comparan con el evento de descarga. electron-updater comprueba los bytes. El caso alterado cambia un byte en tránsito. La prueba de aplazamiento controla el indicador de juego.

**No ejecutar el Setup ordinario sobre la máquina de pruebas.** Registrar el protocolo del usuario afectaría a su instalación. Para los ensayos de NSIS crear copias independientes en `distribution/0.3.0`, `0.3.1` y `0.3.2`. La primera parte del árbol de binarios instalado, excluyendo el desinstalador, sin perfiles. Las otras dos usan exclusivamente la carga 7z extraída de cada Setup tras verificar el SHA-512 con su latest.yml. Renombrar solo en cada copia `High Score League.exe` a `HSL F3 QA 9d287.exe`. Verificar la versión del ejecutable. En el directorio del launcher

```powershell
foreach ($v in '0.3.0','0.3.1','0.3.2') {
    $env:HSL_LAB_VERSION = $v
    $dir = (Resolve-Path "..\..\..\distribution\$v").Path
    .\node_modules\.bin\electron-builder.cmd --config ../../lab/install.cjs --win nsis --x64 --prepackaged "$dir" --publish never
    if ($LASTEXITCODE) {throw 'Fallo de empaquetado'}
}
```

`install.cjs` selecciona `windows-qa.nsh` expresamente para evitar la inclusión automática de `build/installer.nsh`. Mantener el GUID de QA separado, sin registro del protocolo ni accesos directos. Desde `lab` ejecutar la secuencia siguiente únicamente en un laboratorio nuevo y con el directorio instalado de QA libre. Si una orden falla, investigar antes de continuar.

```powershell
$ErrorActionPreference = 'Stop'
.\install.ps1 0.3.2
.\check-profile.ps1 init clean
.\install.ps1 uninstall
foreach ($v in '0.3.0','0.3.1') {
    .\install.ps1 $v
    .\check-profile.ps1 init $v
    .\install.ps1 0.3.2
    .\check-profile.ps1 verify $v
    .\install.ps1 uninstall
}
.\install.ps1 0.3.1
.\check-profile.ps1 preserved 0.3.1
.\install.ps1 uninstall
node resume.cjs
node verify.cjs
```

Los perfiles incluyen dos cuentas ficticias, sesión de prueba cifrada por safeStorage, preferencias, copia del pack y SQLite pendiente implantada como dato de prueba. Los módulos de lectura proceden del ASAR instalado. `resume.cjs` usa el núcleo de prueba sobre copias de las bases y finalmente el original. Una sola fila debe bastar para las tres recuperaciones. Para auditar las salidas indicar la ruta del pack r2 de referencia en QA_PACK y ejecutar `node artifacts.cjs`. Cerrar el servidor y ejecutar `node postgres.cjs stop`. Mantener todas las carpetas privadas fuera de los commits.
