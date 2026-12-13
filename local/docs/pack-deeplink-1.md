# Enlace de importación de packs de formato 2

## Contrato estable

El launcher para Windows reconoce exclusivamente:

```text
highscoreleague://import-pack/<packId>
```

La gramática exacta exige `scheme=highscoreleague:`, host `import-pack`, un único segmento de ruta y ausencia de query, fragmento, puerto y credenciales. El identificador remoto cumple:

```regex
^[a-z0-9][a-z0-9_-]{0,127}$
```

El URI sólo transporta `packId`. Nunca transporta URL de descarga, ruta local, token, hash, tamaño, object key, proveedor de almacenamiento, `gameId` ni `weekId`. Estas identidades no son intercambiables: `packId` identifica la unidad instalable; `gameId`, el juego; y `weekId`, la jornada competitiva.

## Arranque e instancia única

En arranque en frío se analiza todo `process.argv`, sin asumir que el enlace sea el último argumento. Cero candidatos no produce intent; más de un candidato `highscoreleague:` hace que esa invocación sea ambigua y no produzca intent.

En arranque en caliente la segunda instancia analiza su propio `argv` y llama a `requestSingleInstanceLock(additionalData)` con esta única forma normalizada:

```json
{
  "packDeepLink": {
    "version": 1,
    "type": "import-pack",
    "packId": "space-invaders-week-1"
  }
}
```

La primaria revalida la estructura y, haya o no intent válido, conserva el comportamiento de restaurar, mostrar y enfocar su ventana. La URL original no se conserva.

## Cola y presentación

`main` mantiene una cola sólo en memoria, FIFO, deduplicada por `packId` y limitada a ocho identidades distintas. Cada entrada recibe UUID y fecha interna. `peek` no consume; Cancelar o un resultado terminal sí. No hay persistencia ni polling.

El renderer avisa al alcanzar el milestone `interactive`. A partir de ahí, `main` anuncia que existe trabajo y el renderer consulta la cabeza. Una recarga puede volver a consultar la misma entrada. El renderer la difiere mientras haya `busy`, MAME en curso, otro diálogo, overlay/selector, login, activación de Biblioteca o una actualización de Windows pendiente. Una transición normal de estado vuelve a intentar la presentación; no se usan temporizadores de readiness.

## IPC renderer ↔ main

El preload expone sólo estas operaciones semánticas:

```text
getPendingPackImportIntent()
onPackImportIntentAvailable(callback)
acceptPackImportIntent(intentId)
cancelPackImportIntent(intentId)
```

La vista de intent es exactamente:

```js
{ intentId, packId, alreadyInstalled, libraryReady }
```

No cruza al renderer la URL original, `downloadUrl`, token, ruta temporal ni una API genérica para abrir/importar recursos. La red sigue en `main`; se mantienen `contextIsolation`, sandbox, `nodeIntegration: false` y `connect-src 'none'`.

## Autoridad local antes de red

La biblioteca se refresca antes del descriptor. El formato incompatible,
la revisión sin sustitución segura, el conflicto y la autoridad inconcluyente
se explican sin iniciar una actualización. Una copia exacta solo está al día
si publicación, manifiesto verificado y recibo concuerdan. Si la biblioteca
no está disponible se ofrece el selector antes de continuar.

## Contrato remoto

El launcher solicita el descriptor por el canal autenticado de HSL.

```http
GET /api/launcher/packs/<packId>/download
Authorization: Bearer <sesión canónica>
Accept: application/json
```

El origen procede del `hslOrigin` confiable del producto. Se reutilizan `resolveCanonicalSessionResult` y `executeCanonicalAuthenticatedRequest`, incluido un único refresh canónico y segundo intento tras 401.

Descriptor v1:

```json
{
  "version": 1,
  "packId": "space-invaders-week-1",
  "artifact": {
    "sizeBytes": 31457280,
    "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    "downloadUrl": "https://objects.example/temporary.zip?signature=..."
  }
}
```

El JSON se limita a 32 KiB. Se exige versión 1, identidad exacta, tamaño entero positivo dentro del máximo local (1 GiB), SHA-256 hexadecimal de 64 caracteres y URL HTTPS absoluta sin credenciales, fragmento ni host localhost. Se permiten query strings firmadas. No se aceptan `http:`, `file:`, `ftp:`, `data:`, `javascript:` ni rutas locales.

Sólo la petición HSL lleva bearer. La petición al artefacto lleva únicamente `Accept: application/zip`, usa `redirect: "error"` y no conoce R2, S3 ni otro proveedor. La URL temporal no se registra ni se devuelve al renderer.

Los errores HTTP conservan la autoridad de cada frontera: en el endpoint HSL autenticado, `401/403` significa sesión/autorización y produce `requires-login`; en la URL temporal del artefacto, `401/403` describe un fallo de esa capacidad y produce `remote-error`, nunca un problema de login. En ambas fronteras, `404/410/503` produce `pack-unavailable`.

## Estado operativo posterior

El endpoint `/api/launcher/packs/<packId>/download` entrega el descriptor. La prueba anterior con r1 solo describe esa revisión y su fecha. Para acreditar la disponibilidad de r2 hace falta una descarga oficial independiente.

## Streaming, verificación e importación

El artefacto se lee por chunks desde `ReadableStream` y se escribe en un ZIP aleatorio dentro de un directorio temporal. Cada chunk incrementa el contador y el SHA-256; no se llama a `arrayBuffer()` para el ZIP completo. La descarga aborta si supera el tamaño declarado o el máximo local. Al finalizar deben coincidir exactamente bytes y hash. Timeout, señal externa, suspensión y shutdown cancelan la operación.

Tras verificar, el ZIP pasa al importador existente:

```js
importPackFromZip(zipPath, config, { expectedPackId, requireOfficialManifest: true })
```

La validación temporal exige `pack.json.packId === expectedPackId` antes del rename atómico; si no, lanza `PackImportError` con `unexpected_pack_id`. Las importaciones manuales omiten esa opción y mantienen su contrato anterior. El ZIP remoto y su directorio temporal se eliminan en `finally` tanto en éxito como en error, cancelación, fallo de integridad o rechazo del importador.

Antes de instalar se validan perfil, identidad y manifiesto en el temporal. Se vuelve a verificar el destino y se contrasta su hash con el del temporal antes de guardar el recibo. Solo entonces `activateImportedPack` refresca la biblioteca, selecciona el pack y devuelve el estado. Un fallo de persistencia conserva el destino y devuelve `verification-pending`.

## Resultados de producto

La frontera devuelve una clasificación segura, sin excepciones crudas:

```text
unsupported-pack-version
clean-install-required
revision-unknown
verification-pending
imported
already-installed
cancelled
library-unavailable
requires-login
offline
pack-unavailable
remote-error
download-integrity-failed
invalid-pack
unexpected-pack-id
```

Un 404/410/503 se presenta como pack no disponible. Un fallo de transporte se presenta como falta de conexión; un fallo de tamaño/hash como integridad; un ZIP rechazado por el importador como pack inválido. `invalid-pack` queda reservado a contenido que el importador ha inspeccionado y rechazado. Un fallo local creando o escribiendo el temporal, incluidos errores de filesystem o `download_io_failed`, produce `remote-error`. Una colisión de carpeta produce `installation-conflict`. Un duplicado de ID solo se acredita si la inspección oficial y los archivos locales coinciden y hay recibo válido. Ninguno de estos fallos modifica por sí solo la autoridad global de conectividad HSL.

## Registro Windows NSIS

electron-builder 26.15.7 incluye `build/installer.nsh`. `customInstall` crea por usuario:

```text
HKCU\Software\Classes\highscoreleague
HKCU\Software\Classes\highscoreleague\DefaultIcon
HKCU\Software\Classes\highscoreleague\shell\open\command
```

El comando queda conceptualmente como:

```text
"<instalación>\High Score League.exe" "%1"
```

`customUnInstall` elimina `HKCU\Software\Classes\highscoreleague`. No hay registro automático durante `npm run gui`; no cambian instalación per-user, one-click, updater, versión ni publicación.

## QA manual Windows

Usar un installer local en una cuenta o VM desechable; no publicar el artefacto ni sustituir una instalación 0.2.0 preservada.

1. Instalar y consultar `reg query HKCU\Software\Classes\highscoreleague /s`. Verificar `URL Protocol`, exe entrecomillado y `"%1"` entrecomillado.
2. Con launcher cerrado: `Start-Process "highscoreleague://import-pack/space-invaders-test"`. Debe abrir una instancia y conservar el intent hasta el diálogo.
3. Repetir con launcher abierto y luego minimizado. No debe aparecer una segunda ventana; la primaria se restaura y enfoca.
4. Abrir MAME y lanzar el enlace. No debe interrumpirse la partida; el diálogo aparece al volver y liberarse `busy`.
5. Repetir con otro modal/selector abierto. El modal no se sustituye y el intent se presenta después.
6. Repetir con publicación confirmada, instalación íntegra y recibo concordante. Debe devolver `already-current` sin descargar. Repetir con copia manual y verificarla mediante el artefacto oficial.
7. Sin endpoint remoto, confirmar un pack no instalado. Debe mostrar “no disponible”, sin crash, carpeta parcial ni ZIP residual.
8. Probar Biblioteca ausente: elegir una carpeta válida y comprobar que reaparece el mismo intent.
9. Desinstalar y confirmar que `reg query HKCU\Software\Classes\highscoreleague /s` ya no encuentra la clave.

El launcher `0.3.0` ya está publicado y se validó el updater real `0.2.0 → 0.3.0`. Cumplida esa condición, la web puede exponer el deep link mediante `WEB-PACK-IMPORT-DEEPLINK-1`; el navegador transporta únicamente el `packId` publicado y el launcher conserva la autoridad de descarga e importación.

## Extensión: actualización de una familia local

El protocolo no cambia. Cuando el `packId` solicitado es el
`publishedPackId` actual de una week ya representada en la Biblioteca, el
launcher compara identidades exactas y usa `weekId + gameId` como familia; no
interpreta números ni sufijos del identificador.

Si hay una única revisión anterior gestionable y verificada, el launcher
ofrece `update-available` y espera la confirmación. Cancelar mantiene la copia
anterior para Practice. Para `already-current` se exigen publicación vigente,
manifiesto íntegro y recibo concordante. La copia manual exacta se verifica
con el artefacto oficial. Las copias ambiguas producen `revision-conflict`.
La implementación completa está en
[`remote-pack-revision-import-1.md`](remote-pack-revision-import-1.md).
