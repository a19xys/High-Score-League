# Ensayos de distribución sin publicar

Trabajar sin credenciales reales, usando directorios nuevos fuera de Git. No reutilizar las carpetas de los ensayos. Los ficheros empaquetados y los juegos son privados. No hay ninguna acción de publicación en estos comandos.

## Windows

- Comparar el código y los recursos de QA3 con el directorio que contiene win-unpacked del candidato ordinario mediante `node lab/compare-builds.cjs "directorio"`. El contenido de hslProduct y los metadatos de actualización dependen del destino. Nunca instalar la copia de QA como actualización.
- Para ensayar el actualizador local, apuntar `HSL_QA_WINDOWS_DIST` al directorio del instalador, latest.yml y blockmap y lanzar local-feed.cjs en Electron. El instalador se intercepta. No es un ensayo de instalación física.
- Para el retorno, copiar los perfiles sintéticos de runs/upgrade/profiles a una nueva carpeta runs/return/profiles. Con los servicios locales activos, ejecutar upgrade.cjs en Electron con `HSL_QA_RETURN=1` y perfil temporal. Para cada versión 0.3.0 y 0.3.1 hacer `verify VERSION` y después `preserved VERSION`. El segundo paso reabre el perfil de ensayo con los módulos del ASAR anterior. Comprueba cuentas y su cifrado, preferencias, biblioteca, recibo si procede y SQLite. No cambia la política ni promete que el lector antiguo tramite las obligaciones nuevas.

## Pac-Man

`node lab/pac-candidate.cjs "nuevo directorio privado"` prepara únicamente el candidato privado de la semana 2 de Temporada Test, según la fotografía de catálogo de 28 de diciembre de 2026. Revalidar identificación, reglas, derechos de distribución y disponibilidad del identificador antes de un alta. Requiere el conjunto del usuario, el recibo y el ZIP privados de laboratorio ya verificados y MAME de QA3. El archivo revision.json describe el artefacto. No acredita su procedencia. No copiar el recibo de laboratorio ni instalar estos ficheros en el perfil habitual. La distribución, importación oficial desde almacenamiento remoto y comprobación con el catálogo publicado quedan pendientes de autorización.

## Kit GNU/Linux x86-64

`node lab/linux-stage.cjs "nuevo directorio privado"` extrae el código de QA3, sus recursos comunes y las dependencias JavaScript para empaquetarlo en Linux. Reutiliza el material local del usuario. Mantener el kit fuera de Git. Al preparar el ZIP añadir extraer.py con las funciones de verificación y extracción del kit de prototipo, los cuatro archivos originales fijados en fuentes, el procedimiento y SHA256SUMS.txt. No hay claves de servidor ni cuentas en el kit.

En el escritorio nativo, `python3 linux-check.py` y después `python3 linux-check.py --manual`. El primer comando comprueba recursos, ASAR, SQLite en Electron, actualización con fixture, MAME, canal y marcadores de ambos títulos. El segundo usa los controles reales. No hay comunicación de puntuaciones. Esta validación técnica no cubre el E2E conectado, la distribución nativa, el almacén de credenciales del escritorio ni el retorno.
