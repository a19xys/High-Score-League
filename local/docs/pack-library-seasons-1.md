# LOCAL-PACK-LIBRARY-SEASONS-1

La biblioteca agrupa packs instalados usando datos locales:

- Los packs v2 se agrupan por `seasonId` y `seasonName` cuando están disponibles.
- Las entradas sin asociación aparecen en «Sin temporada». Un formato no
  admitido muestra el error en su carpeta, sin activar recursos ni ofrecer
  acciones de juego. No hay un filtro específico para el formato retirado.

No consulta la web por pack y no inventa estados remotos. Los packs siguen
viviendo en un único directorio y `locations.json` solo se usa como fallback
legacy no destructivo.

