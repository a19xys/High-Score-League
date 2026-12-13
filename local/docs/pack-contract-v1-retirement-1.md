# Instalación, actualización y recuperación de packs

El launcher admite únicamente `packVersion` numérico 2. La versión del pack es independiente de la revisión del juego y de las versiones del protocolo, recibo, manifiesto, estrategia automática y journal.

## Elegir una operación

| Situación | Acción | Qué se conserva |
|---|---|---|
| Formato 1 u otro formato incompatible | Consultar la incidencia por carpeta. Instalar una copia de formato 2 en una biblioteca nueva. | Carpeta original y datos históricos. No se cargan recursos ni se activa una cola. |
| Space Invaders r1 o v2 sin perfil Protected | Practicar si el runtime y los recursos están disponibles. Para competir, instalar r2 en otra biblioteca. | r1 permanece intacta. No se pide descriptor de actualización ni se crea journal. |
| Protected dañado o sin manifiesto | Revisar el diagnóstico e instalar una copia limpia. | La instalación incompleta no recibe el estado de actualizada. |
| Copia manual íntegra de la revisión publicada | Abrir el enlace oficial y confirmar la verificación. | La aplicación compara los archivos cubiertos con el artefacto autorizado antes de emitir un recibo. |
| Una revisión anterior gestionable y otra publicada | Aceptar la actualización de la misma familia. Cancelar mantiene la instalación. | Se conserva la ruta de instalación y la selección. Los pendientes y su autoridad siguen asociados al ID de origen. |
| Varias copias, recibo contradictorio o transacción ambigua | Conservar todas las carpetas y solicitar revisión local. | Sin elección arbitraria ni borrado de copias. |
| Publicación desconocida o caducada | Reintentar la consulta ordinaria de la semana. | Sin confirmación de vigencia ni inicio competitivo. |

## Instalación limpia de Space Invaders

1. Cerrar el juego y usar un perfil de QA aislado. Conservar la biblioteca previa y elegir otra carpeta vacía que no esté dentro del pack.
2. En la biblioteca nueva, abrir el enlace de la revisión publicada. Iniciar sesión desde la interfaz si es necesario. Confirmar la descarga una vez.
3. Comprobar tamaño y SHA-256 del archivo contra el descriptor. La aplicación comprueba el identificador, el perfil y el manifiesto canónico en el temporal, repite la verificación en el destino y coteja los hashes.
4. Si falla la escritura del recibo, la instalación queda sin acreditar. Repetir la verificación mediante el enlace oficial. No crear recibos manualmente ni reemplazar uno contradictorio.
5. Con la publicación confirmada, una copia íntegra con recibo puede aparecer como actual. La elegibilidad para una partida sigue dependiendo de sesión, afiliación, semana, runtime, plugin, snapshot y guardas de ejecución.

Un ZIP reconstruido con los mismos archivos puede tener otro tamaño y otro hash. La coincidencia del manifiesto por sí sola no acredita una descarga oficial.

## Recuperación local

El journal vincula biblioteca, familia, ruta, revisiones y huellas. Antes de mover datos se identifican destino, respaldo y temporal. Una carpeta presente pero ilegible, vacía o con identidad inesperada se conserva. Los journals antiguos sin huella de origen siguen siendo legibles.

Antes del commit se restaura la copia de origen si la maniobra es inequívoca. Solo se puede retirar el recibo que pertenece a esa transacción. Después del commit, el destino debe verificar los bytes del manifiesto registrado y coincidir con el recibo en ID, tamaño, SHA del ZIP y SHA del manifiesto. Se comprueba de nuevo antes de retirar el respaldo. En caso de duda, conservar el journal y las copias. No renombrar carpetas ni editar identificadores para forzar la recuperación.

## Superficie retirada

- Normalización ejecutable de formato 1, campos de deprecación y ejemplos de autoría antiguos.
- Resolución del ejecutable y directorio de MAME dentro del pack, configuración implícita de lanzamiento y arranque competitivo directo por CLI.
- Copia manual del plugin al pack, previsualización, comandos npm y CLI, IPC, preload, controles y estados asociados. El módulo `product-plugin.js` conserva solo la localización y enumeración requeridas por el producto.
- Observador de capturas externas, adopción por diferencia de archivos y filtro de packs antiguos. Se conserva la finalización de candidatos por ejecución y la sincronización de pendientes.

No se necesita ninguna migración. Los recibos nulos se leen como historial sin convertirlos en acreditación. Se mantienen los esquemas internos, el origen de HSL, el almacenamiento de sesiones, la lectura de ubicaciones históricas, las preferencias y las identidades de puntuaciones y colas.

## Referencias

- [Contrato de pack](pack-contract-2.md)
- [Importación desde el enlace oficial](pack-deeplink-1.md)
- [Transacciones y actualización](remote-pack-revision-import-1.md)
- [Colas y ejecución](scoped-event-staging-readiness-14.md)
