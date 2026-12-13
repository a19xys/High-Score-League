# LOCAL-PACK-READINESS-1

Estado de preparacion del pack activo antes de jugar.

## Objetivo

La GUI resume si el pack activo esta listo para practicar, competir, capturar
puntuaciones y sincronizarlas. El jugador ve una tarjeta corta con una decision
clara; los detalles tecnicos quedan en `Herramientas de desarrollo`.

Esta capa no cambia el contrato del pack, no modifica `config.json`, no ejecuta
MAME, no sube puntuaciones y no toca el endpoint web.

## Resultado visible

El panel principal muestra `Estado del pack` con uno de estos estados:

- `ready`: el pack esta listo para practicar, competir y sincronizar.
- `warning`: se puede usar el pack, pero hay avisos que conviene revisar.
- `blocked`: falta algo necesario para jugar o competir.
- `unknown`: no hay suficiente informacion para decidir.

La tarjeta usa mensajes de jugador, por ejemplo:

```text
Listo para jugar
Puedes practicar, competir y sincronizar puntuaciones.
```

o:

```text
Requiere atencion
No encuentro mame.exe. Revisa la carpeta del pack.
```

## Checks evaluados

La evaluacion revisa, sin efectos secundarios:

- `pack.json` cargado y errores de pack.
- Carpeta raiz del pack y archivo `pack.json`.
- Identidad basica del pack, ROM y `weekId`.
- Metadata opcional y assets como avisos no bloqueantes.
- Runtime compartido disponible y ROM presente.
- Perfil de captura, adaptador y plugin controlado.
- Revisión publicada, manifiesto verificado y recibo de procedencia.
- Sesion local.
- Cola scoped de cuenta y pack.
- Membership de temporada.
- `webBaseUrl` para sincronizar.
- Cola `failed`.
- Estado de auto-sync.

Los detalles muestran rutas y motivos tecnicos, pero no tokens, passwords,
cabeceras `Authorization`, access tokens ni refresh tokens.

## MAME compartido y revisión

Solo se puede practicar con un pack v2 válido y sus recursos. Los datos
incompatibles se muestran como incidencia sin generar un ámbito de actividad.
La cola global de CLI se mantiene separada de los candidatos por ejecución.
El launcher informa de instalación limpia para una revisión sin garantías de
sustitución, incluso cuando Practice está disponible.

## Reglas de disponibilidad

`canPractice` requiere MAME y ROM configurados.

`canCapture` requiere plugin configurado y sin error de carpeta cuando la ruta
puede comprobarse.

Una nueva partida Protected requiere además de la preparación local una
revisión íntegra, procedencia autorizada, publicación confirmada y las
comprobaciones vigentes de sesión, semana y afiliación. Un recibo histórico
sin hash no acredita procedencia. Véase [el contrato actual](pack-contract-2.md).

`canSubmit` requiere sesion, cola scoped, `weekId`, `webBaseUrl` y
`membership.canSubmit === true`.

## Relacion con membership

La comprobacion de readiness no sustituye la membership. La consume como una de
sus entradas.

Si el usuario no pertenece a la temporada del pack, el resumen bloquea
competicion y subida, pero mantiene practica si MAME/ROM estan disponibles.

Si no se confirma la afiliación, la aplicación mantiene el bloqueo que
determine la autoridad de acceso. Una partida ya iniciada conserva su propia
identidad y puede dejar una puntuación pendiente.

## Relacion con auto-sync

Readiness no dispara auto-sync ni cambia sus reglas. Solo muestra si el estado
actual de auto-sync esta limpio o requiere atencion.

La sincronizacion sigue dependiendo de la cola scoped, la sesion y la membership
verificada.

## Relacion con scoped queue

La cola scoped sigue siendo la fuente local segura para la cuenta y pack
activos:

```text
userData/players/<playerKey>/packs/<packKey>/events/{pending,failed,sent}
```

Readiness solo comprueba que exista un scope activo para poder competir y subir.
No mueve archivos ni adopta staging.

Sin sesion, readiness no inventa un scope. Con sesion y pack activo, la GUI
prepara el scope bajo `userData/players/<playerKey>/packs/<packKey>/events`.
Para pack v2, los warnings de staging global se omiten porque la competicion v2
prepara staging aislado por ejecucion bajo `userData/runtime/runs/<runId>`.

## Relacion con la biblioteca visual

`LOCAL-PACK-LIBRARY-GRID-1` muestra estados simples para todos los packs
detectados: `Listo`, `Con avisos`, `Requiere atencion` y `No disponible`.
Esos estados salen del escaneo local de `pack.json`, metadata y assets.

La readiness completa sigue siendo solo del pack activo. La card activa puede
mostrar un resumen de `state.readiness` si ya esta disponible, pero la
biblioteca no ejecuta MAME, no evalua ROM/plugin/staging para todos los packs y
no consulta membership remota para cada card.

Desde `LOCAL-PACK-DIRECTORY-MODEL-1`, la biblioteca depende de
`userData/libraries/pack-directory.json`. Si no hay directorio configurado, la
biblioteca muestra empty state, pero un pack abierto manualmente puede seguir
teniendo readiness propia. Cambiar directorio no borra colas scoped ni invalida
el pack activo por fuerza.

## Relacion con el selector de cuenta

Cada cuenta tiene una sesion canonica y `lastActiveUserId` selecciona la activa.
Readiness usa siempre esa sesion y el scope derivado de cuenta + pack. Al cerrar sesion,
readiness puede dejar practica disponible si MAME y ROM estan listos, pero
bloquea competicion y subida hasta activar o iniciar sesion con una cuenta.

## Lo que no implementa

- No ejecuta MAME.
- No prueba el plugin en runtime.
- No crea carpetas automaticamente.
- No modifica `config.json`.
- No cambia payloads ni `duplicateKey`.
- No cambia `/api/submissions/ingest`.
- No toca migraciones ni RLS.
- No implementa multi-sesion compleja ni vinculacion web.
- No implementa grid final de biblioteca.
- No implementa installer ni empaquetado.

## Checks v2 actuales

Readiness separa `capture.mode`, `capture.pluginName`, existencia de
`capture.adapter` y disponibilidad del cargador competitivo. Desde
`LOCAL-MAME-PACK-PLUGIN-LOADING-2`, un pack v2 valido puede quedar listo para
competicion si runtime, sesion, scope, membership, adapter y preparacion segura
estan disponibles. Practica v2 sigue sin activar captura.
