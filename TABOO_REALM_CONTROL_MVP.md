# TABOO REALM — CONTROL DEL MVP

**Objetivo:** registro central del trabajo realizado, los problemas corregidos, los riesgos abiertos, los responsables y la evidencia de cierre.

**Regla fundamental:** ANALIZADO no significa CORREGIDO. IMPLEMENTADO no significa PROBADO. PROBADO no significa DESPLEGADO.

## 1. Estado de los bloques

| Bloque | Área | Responsable | Estado |
|---|---|---|---|
| 1 | Continuidad, inventario y manifiestos | Codex | ANÁLISIS COMPLETADO |
| 2 | Arquitectura, autenticación, persistencia, Python, IA y R2 | Codex | ANÁLISIS COMPLETADO |
| 3 | Stars, facturas, VIP, handlers, soporte y diagnóstico | Codex | ANÁLISIS COMPLETADO |
| 4 | TON, cripto, cron, economía cotidiana y migraciones económicas | Codex | ANÁLISIS COMPLETADO |
| 5 | Personajes, chat, niveles, onboarding, interfaz, audio y desbloqueos | Codex | ANÁLISIS COMPLETADO |
| 6 | Ruleta, outfits, regalos, inventario y adaptadores multimedia | Codex | ANÁLISIS COMPLETADO |
| 7 | Pruebas y calidad | ChatGPT | ANÁLISIS COMPLETADO (ESTÁTICO) |
| 8 | Componentes transversales | ChatGPT | ANÁLISIS COMPLETADO (ESTÁTICO) |
| 9 | Preparación del MVP | ChatGPT | ANÁLISIS COMPLETADO (ESTÁTICO) |

Las denominaciones de los bloques 1–6 se conservan de PROJECT_STATE.md. Los estados de los bloques 7–9 proceden del informe de ChatGPT aportado por el usuario; Codex no reprodujo esos análisis en esta actualización.

## 2. Estado de funcionalidades

| Funcionalidad | Estado conocido | Pendiente |
|---|---|---|
| Chat con personajes IA | Implementación existente | Validar fallos económicos y concurrencia |
| Pagos y gemas | Implementación existente | Cerrar riesgos críticos y probar flujos |
| VIP | Implementación existente | Validar ciclo de vida, cobros y cancelación |
| Ruleta | Implementación existente | Validar idempotencia y presentación |
| Inventario | Implementación existente | Validar operaciones persistentes y compatibilidad |
| Regalos y outfits | Implementación existente | Validar consistencia y recuperación |
| Imágenes IA | Implementación existente | Cerrar Fase 3.2 y validar proveedores |
| Audio IA | Audio anterior implementado | Fase 3.3 persistente pendiente |
| LoRAs de identidad | Integración técnica parcial | 72 entrenados, validados, registrados e integrados |
| Despliegue | Configuración existente | Verificación real del entorno y lanzamiento |

No declarar ninguna funcionalidad como completamente validada sin pruebas y evidencia.

## 3. Fases de operaciones persistentes

### Fase 3.2 — Imágenes

**Estado:** ABIERTA Y CONGELADA / CORRECCIONES PENDIENTES.

- S32-01: recuperación tras excepción posterior al consumo del token.
- S32-02: recuperación si falla la limpieza de `image_generations`.
- S32-03: compatibilidad con tokens antiguos.

Para cerrar la fase se requieren parches, pruebas de regresión y evidencia de ejecución.

### Fase 3.3 — Audio

**Estado:** PENDIENTE / NO INICIADA para operaciones persistidas.

El sistema anterior de generación de audio ya existe. Lo pendiente es la implementación o validación del mecanismo persistente de operaciones de audio, no la creación del audio desde cero.

### Fase 3.4 — Deduplicación cliente

**Estado:** PENDIENTE. Incorporar request_id estable y tratamiento de replay sin duplicados, sujeto a autorización.

### Fase 3.5 — Pruebas integrales

**Estado:** PENDIENTE. POST real, fallos y concurrencia en entorno aislado, solo cuando se autoricen.

## 4. Registro de correcciones

Mantener una fila por corrección realmente trabajada. Las filas siguientes siguen pendientes y no acreditan implementación:

| ID | Problema | Estado | Responsable | Archivos | Prueba | Evidencia |
|---|---|---|---|---|---|---|
| S32-01 | Recuperación tras error posterior al consumo | PENDIENTE | Sin asignar | Por confirmar | Pendiente | Sin evidencia de cierre |
| S32-02 | Fallo de limpieza SQL | PENDIENTE | Sin asignar | Por confirmar | Pendiente | Sin evidencia de cierre |
| S32-03 | Compatibilidad de tokens heredados | PENDIENTE | Sin asignar | Por confirmar | Pendiente | Sin evidencia de cierre |

**Estados permitidos:**

- PENDIENTE
- EN CURSO
- CORREGIDO SIN PROBAR
- PRUEBAS SUPERADAS
- CERRADO CON EVIDENCIA
- BLOQUEADO

Registrar cada corrección cuando realmente ocurra. No convertir los informes de auditoría en evidencia de solución.

## 5. Registro de problemas resueltos

Conservar cualquier corrección histórica que ya esté demostrada en los documentos o pruebas del repositorio.

En las lecturas documentales de esta actualización no se identificó una corrección con evidencia suficiente para declararla cerrada. Esto no afirma que no existan cambios anteriores; no se ha realizado una auditoría nueva ni ejecutado pruebas.

Para cada problema resuelto registrar:

- Identificador y descripción.
- Archivo o componente afectado.
- Qué se cambió.
- Quién lo realizó.
- Pruebas ejecutadas.
- Resultado y evidencia.
- Fecha, si está acreditada.

Si faltan pruebas, utilizar CORREGIDO SIN PROBAR en lugar de CERRADO CON EVIDENCIA.

No inventar fechas, autores ni resultados.

## 6. Objetivo obligatorio de LoRAs

**MVP: 72 personajes con 72 LoRAs de identidad.**

Para cada personaje controlar:

- Identificador.
- Dataset preparado.
- Imágenes revisadas.
- LoRA entrenado.
- LoRA validado.
- Perfil registrado.
- Entrega habilitada.
- Prueba de generación superada.

La estrategia de dataset prevista utiliza 15 imágenes por personaje: 5 primeros planos, 5 planos medios y 5 de cuerpo completo.

**Total mínimo previsto: 1.080 imágenes**, sin contar repeticiones y descartes.

No declarar datasets, entrenamientos o integraciones completados sin evidencia.

## 7. Responsabilidades

| Trabajo | Responsable previsto |
|---|---|
| Auditorías 1–6 | Codex |
| Auditorías 7–9 | ChatGPT |
| Correcciones complejas | Cline + Sol Medium, sujeto a disponibilidad |
| Tareas sencillas | Cline + DeepSeek |
| Revisión independiente crítica | Codex |
| Aprobación de cambios | Propietario del proyecto |

No trabajar con dos agentes modificando los mismos archivos simultáneamente.

## 8. Próximo hito

**Iniciar correcciones de Fase 3.2, únicamente tras autorización expresa del propietario.**

La autorización de esta actualización cubre documentación; no habilita parches, pruebas, migraciones o despliegues. La fase permanece congelada hasta autorización específica.

Orden:

1. Corregir S32-01.
2. Corregir S32-02.
3. Corregir S32-03.
4. Ejecutar pruebas de regresión y cerrar la fase únicamente con evidencia.
5. Continuar con Fase 3.3 y demás riesgos priorizados.

## 9. Reglas de mantenimiento

- Actualizar este control después de cada parche aprobado.
- Registrar resultados reales, no expectativas.
- No duplicar hallazgos de `PROJECT_RISKS.md`.
- Conservar el historial de problemas cerrados.
- Si un parche falla, devolverlo a EN CURSO o BLOQUEADO.
- No ejecutar despliegues, migraciones ni commits sin autorización.
- Distinguir siempre entorno local, pruebas y producción.

## 10. Historial y planificación conservados

**Fecha de creación del control anterior:** 2026-11-13.

**Fuente inicial conservada:** copia Taboo-Realm-Revision.zip compartida por el usuario, con PROJECT_STATE.md, PROJECT_ARCHITECTURE.md y PROJECT_RISKS.md de referencia 2026-11-13. Una copia ZIP es una instantánea y no incorpora automáticamente cambios locales posteriores.

### Trabajo ya realizado — no repetir

| Área | Evidencia y alcance | Estado |
| --- | --- | --- |
| Auditoría inicial de Fase 3.2 | Inspección estática de consumo de foto, publicación, migración 009 y arnés focalizado | ANÁLISIS COMPLETADO; fase abierta |
| Bloques 1–6 | Alcances exactos conservados en la sección 1 y en PROJECT_STATE.md | ANÁLISIS COMPLETADO; sin cierre automático de problemas |
| Bloques 7–9 | Informe de ChatGPT aportado por el usuario, incorporado en TABOO_REALM_BLOQUES_7_8_9_INFORME.md | ANÁLISIS COMPLETADO (ESTÁTICO), según fuente |
| Migraciones 007–009 y operaciones de inventario | Código y migraciones presentes; implementación de Cline reportada en PROJECT_STATE.md | IMPLEMENTACIÓN EXISTENTE / Fase 3.2 abierta; no reescribir desde cero |
| Pruebas de Cline | TypeScript exit 0, 146/146 y 38/38 según informes anteriores | REPORTADO; no verificado independientemente |
| Audio, ruleta, regalos, VIP, chat e imágenes | Flujos existentes descritos en PROJECT_ARCHITECTURE.md | IMPLEMENTADO por inspección; riesgos pendientes |
| Documentación de continuidad | Los tres documentos originales fueron leídos para esta actualización | Disponibles; no modificados en esta operación |

No hay correcciones nuevas cerradas con pruebas independientes en este registro. No repetir auditorías generales ni rediseñar módulos completos sin necesidad demostrada.

### Planificación técnica abierta conservada

| Prioridad | Referencias | Próxima acción | Responsable previsto | Estado |
| --- | --- | --- | --- | --- |
| Bloqueante Fase 3.2 | S32-01, S32-02 | Corregir fronteras de error y resolución; pruebas de fallos intermedios | Cline + DeepSeek; ajustar según dificultad | PENDIENTE |
| Alta Fase 3.2 | S32-03 | Compatibilidad legacy y regresión sin pérdida de identidad | Cline + DeepSeek | PENDIENTE |
| Alta economía | CHAT-01 a CHAT-05 | Corregir consumos/reembolsos y concurrencia | Cline + DeepSeek; Sol Medium según dificultad/disponibilidad | PENDIENTE |
| Alta pagos y VIP | ECO-01 a ECO-05 | Verificar escenarios y corregir lo confirmado; revisión puntual de parches sensibles | Cline + DeepSeek; Codex cuando se justifique | PENDIENTE |
| Audio persistente | APP-03 y Fase 3.3 | Mejorar persistencia conservando audio existente | Cline + DeepSeek | PENDIENTE |
| Deduplicación cliente | S32-05 y Fase 3.4 | Claves estables y replay seguro | Cline + DeepSeek | PENDIENTE |
| Pruebas integrales | Q-02 y Fase 3.5 | POST real, fallos y concurrencia aislada | Cline; cobertura según informes de ChatGPT | PENDIENTE |
| Migraciones | Q-04, Q-05 | Verificar orden, compatibilidad y recuperación en base aislada | Cline + DeepSeek | PENDIENTE |

Las asignaciones son previsiones de planificación, no acreditan trabajo iniciado ni sustituyen la asignación operativa y autorización de cada parche. La selección no descarta los demás riesgos del registro central.

Los instrumentos de cobertura y preparación previstos en el control anterior —matriz de pruebas existentes/faltantes, plan mínimo de regresión, contratos de integración y comprobaciones externas— deben utilizarse para cerrar tareas concretas con evidencia, sin abrir una nueva auditoría general por defecto.

### Seguimiento LoRA adicional conservado

| Entregable | Criterio de terminado | Estado |
| --- | --- | --- |
| 72 datasets | 15 imágenes válidas por personaje, captions y trigger | Cantidad completada NO VERIFICADA |
| 72 entrenamientos | Modelo base y versión registrados, artefacto por personaje | Cantidad completada NO VERIFICADA |
| 72 validaciones | Casos fuera del dataset: identidad, poses, ropa, expresiones y escenarios | Cantidad aprobada NO VERIFICADA |
| Integración de inferencia | Cada personaje apunta a su perfil/LoRA y genera desde Telegram | PARCIALMENTE IMPLEMENTADO; activación real NO VERIFICADA |
| Costes y capacidad | Coste por generación, latencia, reintentos y límites comprobados | PENDIENTE |

Un perfil registrado, un dataset o un archivo de entrenamiento no acreditan por sí solos un LoRA terminado. No inventar los identificadores o avances de los 72 personajes.

### Política de continuidad y evidencia

- IMPLEMENTADO por inspección significa que existe el flujo, no que está validado integralmente.
- REPORTADO identifica afirmaciones de otro agente o informe; no equivale a prueba independiente.
- ANÁLISIS COMPLETADO no significa defecto corregido.
- El cierre de una corrección requiere parche, prueba pertinente, resultado y revisión; si falta verificación de producción, conservarla como pendiente.
- ChatGPT aporta análisis y planificación sobre la copia; la consolidación local de estos documentos la realiza Codex con autorización.
- Dedicar el esfuerzo posterior a corregir, probar y cerrar tareas; la seguridad de pagos no se omite por cumplir una proporción de tiempo.
- Conservar autor, fecha, archivos, cambio, prueba, resultado y revisor cuando esa evidencia exista. No se añade una corrección ficticia a la plantilla histórica.

## 11. Diferencias documentales y procedencia

- El control anterior marcaba los bloques 7–9 como PENDIENTES y proponía analizarlos a continuación. Esas tareas pasan al historial de análisis completado según el informe nuevo aportado por el usuario.
- PROJECT_STATE.md y PROJECT_RISKS.md aún describen verificaciones pendientes de pruebas, arneses, módulos transversales, CI y entorno. No se modifican en esta operación; el cierre estático reportado sobre el ZIP no equivale a pruebas ejecutadas ni a verificación independiente del repositorio local.
- Los recuentos de nueve pruebas Python y las conclusiones específicas de los bloques 7–9 se conservan como información reportada, no como una nueva comprobación de Codex.
- El objetivo confirmado de lanzamiento es 72 personajes con 72 LoRAs de identidad entrenados, validados e integrados. Los avances reales de datasets y modelos permanecen NO VERIFICADOS.
- S32-03 no autoriza normalizar claves silenciosamente: cualquier solución debe preservar identidad/evidencia y contar con autorización de implementación.
- La Fase 3.2 continúa abierta y congelada. El próximo hito es recomendado, no una autorización implícita.
- En esta actualización solo se crean o modifican este control y TABOO_REALM_BLOQUES_7_8_9_INFORME.md. No se ejecutan pruebas, auditorías adicionales ni cambios de aplicación.
