# Retirada de Pack Contract v1

Se ha completado la retirada operativa del formato 1. La [guía de instalación
y recuperación](pack-contract-v1-retirement-1.md) sustituye las instrucciones
anteriores para ejecutar MAME desde un pack, copiar el plugin o adoptar
capturas de una carpeta externa. No existe conversión automática.

Se conserva la lectura no destructiva de `locations.json` para localizar la
biblioteca cuando falta la configuración actual. Esa información no autoriza
a ejecutar un pack. Los recibos históricos, la selección, las cuentas y la
autoridad de los pendientes tienen ciclos de vida independientes. Ningún
cambio de formato borra esos archivos.
