# TABOO REALM — CONTROL DEL MVP

Actualización: 2026-11-13. Proyecto original: C:/Users/user/Telegram-Bot, rama main.
Este control resume hitos; PROJECT_STATE.md es la fuente de ejecución/validaciones y PROJECT_RISKS.md la de riesgos. No duplica sus escenarios completos.

**Regla:** ANALIZADO no significa CORREGIDO; PROBADO LOCALMENTE no significa DESPLEGADO.

## 1. Estado de hitos

| Hito | Estado actual | Evidencia y límite |
| --- | --- | --- |
| Auditoría inicial y bloques 1–6 | Análisis histórico completado | Procedencia conservada en Git y PROJECT_ARCHITECTURE.md; no repetidos en esta actualización |
| Bloques 7–9 | Análisis estático reportado sobre copia ZIP | TABOO_REALM_BLOQUES_7_8_9_INFORME.md; no certificación del repositorio o producción |
| S32-01 a S32-06 | CERRADOS CON EVIDENCIA LOCAL | Aprobación del propietario, implementación revisada y validaciones registradas en PROJECT_STATE.md |
| Compatibilidad/reversión S32 | CERRADA LOCALMENTE para la versión corregida | Endpoint de reconciliación separado, firma Telegram y cliente que conserva pendientes ante 404/ambigüedad |
| Integración S32 en original | COMPLETADA LOCALMENTE | main: 91e7ca2506947e16414918d93cd4cf504ea92507; 15 archivos, avance rápido sin conflictos |
| Despliegue S32 | NO REALIZADO / NO CERTIFICADO | No push, Vercel, Turso ni migraciones reales durante estos bloques |
| Fase 3.3 - Audio persistido | IMPLEMENTACION LOCAL TERMINADA Y APROBADA | Commit local unico autorizado 2026-11-14; R2 privado, migraciones y E2E pendientes antes de produccion. VIP/gemas legacy |
| Fase 3.4 — Cliente | PARCIAL: imágenes completadas en S32 | Audio y otros flujos autorizados pendientes; no idempotencia económica universal |
| Fase 3.5 — Integración/E2E del conjunto | PENDIENTE | Las matrices locales de S32 no certifican Telegram, proveedores reales ni todo el MVP |

S32-01 ya estaba en la base de main (7bb616f); el commit 91e7ca2 incorpora el resto de los cambios y la corrección de compatibilidad, sin volver a aplicar ese commit.

## 2. Registro de correcciones S32

| ID | Resultado | Estado | Fuente verificable |
| --- | --- | --- | --- |
| S32-01 | Recuperación tras consumo confirmado y excepción posterior | CERRADO LOCAL | Ruta de imágenes, historial 7bb616f y regresiones de consumo |
| S32-02 | Limpieza SQL no bloquea ni revierte resolución económica | CERRADO LOCAL | Ruta y helper de liberación de cuota |
| S32-03 | Selección ignora claves no reservables sin modificarlas; bloqueo solo-inválidos y fallback vacío conservados | CERRADO LOCAL | consumeForOperation y preparación HTTP |
| S32-04 | Huella de intención/contexto y replay independiente de selección mutable | CERRADO LOCAL | Ruta y lookupTokenImageOperation |
| S32-05 | ID pendiente, consulta en endpoint separado y deduplicación por message_id | CERRADO LOCAL PARA IMÁGENES | Coordinador cliente, página de chat y nuevo endpoint |
| S32-06 | Recuperación demostrablemente segura; retención de incertidumbre | CERRADO LOCAL EN SU ALCANCE | Reconciliación, transacciones y cuotas vinculadas |

Implementación y revisión de estos bloques: Codex; aprobación: propietario del proyecto. No se atribuye una nueva auditoría independiente ni verificación de producción.

## 3. Funcionalidades del MVP

| Funcionalidad | Estado acreditado | Pendiente |
| --- | --- | --- |
| Chat con personajes IA | Implementación existente | Riesgos económicos y concurrencia CHAT-01 a CHAT-05 |
| Pagos/gemas/VIP | Implementación existente | Riesgos ECO y verificación operativa; sin cierre global por S32 |
| Ruleta e inventario | Implementación existente; reserva de foto S32 validada | Idempotencia de tiradas, otros escritores y casos legacy residuales |
| Regalos/outfits | Implementación existente, circuito B1 separado | Recuperación, activación y riesgos abiertos; is_gift_photo legacy sigue suspendido |
| Imágenes | Operaciones S32 cerradas e integradas localmente | Proveedores, acceso/limpieza R2, activación y despliegue |
| Audio | Entrega 3.3 audio_token con R2 privado, descarga autenticada, Blob, replay y reconciliacion | Bucket privado real/configuracion y E2E pendientes; VIP/gemas legacy no ampliados |
| LoRAs de identidad | Integración técnica parcial | 72 entrenados, validados, registrados e integrados; avance real NO VERIFICADO |
| Infraestructura/producción | Configuración existente | Esquema, CI, artefactos nativos, servicios, E2E y autorización de lanzamiento |

La prueba de sharp pasó en el original con sus dependencias existentes. Eso no acredita su empaquetado en Vercel ni su compatibilidad en otra plataforma. No se trasladaron binarios Windows ni node_modules.

## 4. Validaciones de referencia

Las validaciones y su momento exacto están en PROJECT_STATE.md, sección 4. Para este hito se acreditan:
- Original tras integrar: TypeScript exit 0; 112/112 pruebas enfocadas; 1/1 conversión nativa sharp; git diff --check exit 0.
- Clon antes de la corrección posterior de compatibilidad: 339/339 en la batería ampliada de aquel momento. No equivale a una ejecución de esa matriz exacta sobre el commit final ni a todas las pruebas del repositorio.
- Conservación de los 370 archivos sin seguimiento originales, comprobada por hashes antes/después de integrar. No son contenido del commit.

Esta consolidación no ejecuta pruebas y no suma recuentos de matrices distintas para presentar una cobertura mayor.

## 5. Orden confirmado y siguiente bloque

### Prioridades confirmadas por el propietario

1. Finalizar Fase 3.3 de audio. Entrega audio_token y privacidad terminadas y aprobadas localmente; VIP/gemas sin cobertura nueva. Produccion requiere R2 privado, migraciones y E2E.
2. Despues del cierre de audio, iniciar una fase independiente de auditoria y mejora del aprendizaje comercial, venta contextual y pool de fotografias. Primero contrastar la implementacion real: el sistema ya existe parcialmente; no reconstruirlo desde cero.
3. Mantener la auditoria de consumo de Cloudflare R2 al final de los pendientes actuales.

El alcance comercial futuro se centraliza en PROJECT_STATE.md, seccion 6: preferencias e historial, ofertas naturales, catalogo personaje/LoRA, reutilizacion y permisos, metricas y experimentos controlados. Primero auditar lo existente; no se ha iniciado ese bloque.

La implementacion, decisiones aprobadas y resultados de audio estan en PROJECT_STATE.md, seccion 7: TypeScript exit 0 y 207/207 pruebas enfocadas con servicios simulados. No se ha ejecutado otra vez la bateria 339 ni validado produccion. No repetir la auditoria S32 ni iniciar la fase comercial; esperar revision/autorizacion. Migracion 012 solo aplicada en fixtures; privacidad no requiere otra migracion. Configuracion AUDIO_R2_* documentada sin valores; sin crear buckets, sin fallback al publico y sin cambiar imagenes.

Fase 3.4 conserva su cierre parcial de imagenes y Fase 3.5 sigue pendiente. Los riesgos altos de chat/pagos, los 72 LoRAs y la verificacion operativa de esquemas/proveedores/artefactos siguen siendo condiciones de lanzamiento; esta prioridad no los da por resueltos ni inicia trabajos paralelos. La auditoria diferida de consumo R2 permanece ultima y separada de las necesidades de almacenamiento de audio.

## 6. Objetivo obligatorio de LoRAs

MVP: **72 personajes con 72 LoRAs de identidad** entrenados, validados e integrados.

Por personaje controlar identificador, dataset revisado, captions/trigger, entrenamiento/versionado, validación fuera de muestra, perfil registrado, entrega habilitada y generación verificada. La estrategia prevista de 15 imágenes por personaje (5 primeros planos, 5 medios y 5 completos) equivale a 1.080 imágenes mínimas antes de descartes. Es planificación, no cantidad realizada.

No hay inventario verificado en este bloque de datasets, entrenamientos, LoRAs aprobados ni costes/capacidad de inferencia. Un perfil registrado no prueba un modelo terminado.

## 7. Continuidad y responsabilidades

Las asignaciones históricas a otros agentes eran planificación, no trabajo realizado ni autorización vigente. La siguiente implementación se asignará al autorizar el bloque; la revisión crítica y el despliegue requieren evidencia y aprobación propias.

No repetir los nueve análisis generales ni rediseñar módulos existentes sin una necesidad concreta. Actualizar estado y riesgos tras cada bloque aprobado, conservar evidencia e identificar si es inspección, ejecución observada o informe de terceros.

Origen de los controles anteriores: documentación y revisión ZIP aportadas por el usuario. Su historia permanece en Git. Los diagnósticos históricos se conservan en el informe 7–9, con su actualización explícita de vigencia.

El bloque documental S32 solo actualizo documentos y quedo confirmado en b70f92e. La entrega posterior audio_token 3.3 modifica implementacion/pruebas y prepara 012; su cierre local esta aprobado y tiene autorizacion de un unico commit el 2026-11-14, sin dependencias/configuraciones reales modificadas ni alteracion de los 370 archivos preexistentes. No se han creado documentos nuevos ni comenzado la fase comercial.
