# Taboo Realm — Instrucciones permanentes para agentes

## 1. Continuidad del proyecto
- Leer `PROJECT_STATE.md` antes de comenzar cualquier tarea.
- Contrastar su contenido con el estado real del repositorio.
- No asumir que los resultados reportados por otros agentes están verificados.
- Al finalizar cada bloque de implementación autorizado, actualizar `PROJECT_STATE.md` con los cambios, pruebas, riesgos y siguiente tarea.
- Durante auditorías de solo lectura, entregar el resumen sin modificar archivos.
## 2. Trabajo con varios agentes
- El agente programador implementa los cambios autorizados.
- El agente auditor revisa de forma independiente, buscando errores y regresiones.
- El auditor debe justificar sus hallazgos con archivos, líneas y escenarios concretos.
- Los desacuerdos se resuelven mediante pruebas y evidencia, no por consenso entre agentes.
- Solo un agente puede modificar un mismo archivo a la vez.

## 3. Seguridad
- No ejecutar despliegues, migraciones, commits, push ni operaciones sobre producción sin autorización explícita.
- No acceder a servicios externos ni modificar secretos o variables de entorno sin autorización.
- No eliminar respaldos ni modificar archivos ajenos a la tarea.
- Solicitar aprobación antes de ejecutar comandos que modifiquen archivos o el estado del sistema.

## 4. Calidad
- Trabajar por fases y bloques pequeños.
- Ejecutar únicamente las pruebas permitidas por los permisos vigentes.
- No afirmar que una prueba pasó sin comprobar su resultado.
- No cerrar una fase con errores bloqueantes.
- Mantener compatibilidad con las funcionalidades existentes.

## 5. Estado actual
- La Fase 3.2 está congelada y pendiente de auditoría independiente.
- La primera tarea de Codex será una auditoría de solo lectura.
- No iniciar la Fase 3.3 ni aplicar correcciones sin autorización.