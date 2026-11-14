# TABOO REALM — INFORME DE LOS BLOQUES 7, 8 Y 9

**Tipo:** revisión estática histórica de una copia del repositorio.

**Vigencia posterior (2026-11-13):** S32-01 a S32-06 y su compatibilidad tienen cierre técnico local aprobado e integración en main del original mediante 91e7ca2506947e16414918d93cd4cf504ea92507. Estado y validaciones actuales: PROJECT_STATE.md; riesgos residuales: PROJECT_RISKS.md. Este informe conserva lo observado en el ZIP; sus listas de trabajo originales no reabren tareas cerradas ni certifican producción.

**Estado de la revisión original:** análisis completado; correcciones entonces pendientes. Otras áreas ajenas a S32 siguen abiertas según el registro de riesgos.

**Alcance:** pruebas y calidad, componentes transversales y preparación del MVP.

**Limitaciones:** no se ejecutaron pruebas, compilaciones, migraciones ni verificaciones contra servicios de producción.


> Procedencia: los bloques 7–9 y sus conclusiones se registran según el informe de ChatGPT sobre la copia ZIP proporcionado por el usuario. Codex incorpora ese informe a la continuidad local; no realizó ni reprodujo esos tres análisis, el recuento de nueve pruebas Python ni pruebas de ejecución durante esta actualización. Los bloques 1–6 proceden de los análisis anteriores de Codex. La finalización del análisis estático no sustituye las verificaciones técnicas y externas pendientes de los documentos originales.

## 1. Bloque 7 — Pruebas y calidad

**Estado: ANÁLISIS COMPLETADO (ESTÁTICO).**

### Hallazgos

- Se identificaron 48 archivos `*.test.cjs` y 9 archivos de pruebas Python en la copia revisada.
- Existen pruebas focalizadas de inventario, consumo de tokens, reservas y operaciones de imágenes.
- No se identificó un comando `npm test` definido en `package.json`.
- Las pruebas focalizadas de la Fase 3.2 utilizan funciones auxiliares y simulaciones con SQLite; no constituyen por sí solas pruebas HTTP integrales del endpoint de generación de imágenes.
- Las afirmaciones anteriores de que determinadas suites pasaron correctamente proceden de informes de agentes; no se reprodujeron durante esta revisión.
- No se ha demostrado cobertura suficiente de concurrencia real, recuperación después de errores SQL y fallos de proveedores externos.
- La existencia de pruebas no implica que todos los flujos económicos estén verificados.

### Acciones recomendadas en la copia auditada

Las correcciones y regresiones locales de S32 de esta lista ya se realizaron; E2E HTTP/Telegram y verificaciones remotas siguen pendientes. Se conserva la recomendación original como antecedente:

1. Corregir primero los bloqueantes conocidos de la Fase 3.2.
2. Ejecutar las pruebas focalizadas después de cada parche.
3. Añadir pruebas de regresión que reproduzcan exactamente los errores corregidos.
4. Verificar el comportamiento HTTP completo, la idempotencia y la recuperación ante fallos.
5. Registrar comandos ejecutados, resultados y evidencia en el control MVP.

**Criterio de cierre:** pruebas reproducibles, sin regresiones conocidas y con evidencia de los escenarios críticos.

## 2. Bloque 8 — Componentes transversales

**Estado: ANÁLISIS COMPLETADO (ESTÁTICO).**

### Componentes identificados

- Mecanismos de autenticación y validación de solicitudes de Telegram.
- Limitación de solicitudes o rate limiting.
- Internacionalización y contenido en español e inglés.
- Configuración de observabilidad y herramientas como Sentry y PostHog.
- Dependencias y configuración de ejecución de Next.js y servicios relacionados.

Estos componentes ya tienen implementación. No deben clasificarse automáticamente como funcionalidades inexistentes.

### Riesgos y límites de verificación

- No se acreditó una configuración de integración continua dentro del ZIP revisado. Esto no demuestra que no exista en el repositorio completo o en servicios externos.
- La compatibilidad de dependencias nativas, incluido `sharp`, con el despliegue real de Vercel requiere verificación.
- La existencia de autenticación o rate limiting no demuestra cobertura uniforme en todos los endpoints.
- La configuración de observabilidad no garantiza por sí sola que los errores estén llegando correctamente a los servicios externos.
- Deben revisarse las variables de entorno obligatorias y las diferencias entre pruebas y producción.

### Acciones pendientes

1. Verificar cobertura de autenticación y límites en los endpoints críticos.
2. Comprobar compilación y despliegue con las dependencias reales.
3. Confirmar observabilidad y registro de errores sin exponer datos sensibles.
4. Revisar configuración de entorno y procesos de recuperación.
5. Evitar reconstruir módulos que ya existen; corregir solamente deficiencias demostradas.

## 3. Bloque 9 — Preparación del MVP

**Estado: ANÁLISIS COMPLETADO (ESTÁTICO).**

### Componentes identificados

- Configuración de despliegue en Vercel.
- Tareas programadas o cron.
- Migraciones SQL del proyecto.
- Rutas para chat, imágenes, audio, pagos, VIP, ruleta, inventario y regalos.
- Integración técnica parcial para proveedores de generación de imágenes y perfiles LoRA.

### Hallazgos

- Se identificaron 12 archivos de migración SQL en la copia revisada.
- No se verificó qué migraciones están realmente aplicadas en Turso.
- La existencia de tareas cron no demuestra su ejecución correcta ni ausencia de duplicados.
- La recuperación de operaciones económicas sigue siendo una prioridad.
- No se verificaron las credenciales, configuración ni disponibilidad real de proveedores externos.
- La integración de LoRAs está parcialmente implementada, pero no se ha demostrado que existan 72 perfiles listos para producción.
- Se identificó un perfil de identidad registrado para `female_best_friends_gf`, con entrega deshabilitada en la copia revisada.
- La ruta `/api/runware/upload-lora` está deshabilitada y responde HTTP 410 según la revisión estática.
- El objetivo obligatorio del MVP es disponer de **72 personajes y 72 LoRAs entrenados, validados e integrados**.
- No se debe confundir la integración técnica de LoRAs con la finalización del entrenamiento de todos los modelos.

### Verificaciones pendientes antes del lanzamiento

1. Confirmar migraciones aplicadas en el entorno correspondiente.
2. Validar operaciones económicas, recuperación e idempotencia.
3. Ejecutar pruebas de integración para los flujos de pago, inventario y generación.
4. Verificar tareas cron, proveedores y configuración de producción.
5. Confirmar que los 72 LoRAs estén entrenados, registrados, validados y habilitados.
6. Realizar pruebas de extremo a extremo desde Telegram.
7. Preparar un procedimiento de recuperación y despliegue seguro.

## 4. Hallazgos críticos heredados de la Fase 3.2

Los siguientes son diagnósticos históricos de la revisión original. **S32-01, S32-02 y S32-03 están ahora cerrados localmente**, junto con S32-04 a S32-06, según PROJECT_STATE.md. No son defectos pendientes de reimplementación ni prueba de que producción esté corregida.

### S32-01 — Error después de consumir un token de imagen

Existe un escenario identificado en el que una consulta posterior al consumo del token puede lanzar una excepción fuera del mecanismo de recuperación previsto.

**Riesgo:** operación pendiente y token no recuperado correctamente.

**Acción:** garantizar recuperación segura, registrar el estado persistente y añadir una prueba de regresión que fuerce el error.

**Estado en la revisión original:** PENDIENTE. **Estado actual:** CERRADO LOCAL; S32-01 ya estaba en la base de main mediante 7bb616f. Ver PROJECT_STATE.md para la secuencia posterior de validación e integración, sin despliegue.

### S32-02 — Error durante la limpieza SQL

Una operación de eliminación en `image_generations` puede fallar antes de ejecutar correctamente la recuperación o el reembolso.

**Riesgo:** estado inconsistente tras un error del proveedor o del procesamiento.

**Acción:** aislar el fallo de limpieza, preservar la recuperación económica y probar la excepción.

**Estado en la copia auditada:** PENDIENTE. **Estado actual:** CERRADO LOCAL en main; ver PROJECT_STATE.md y PROJECT_RISKS.md para corrección y límites.

### S32-03 — Tokens antiguos incompatibles

Los tokens heredados con `item_key` nulo, vacío o compuesto por espacios pueden interferir con las restricciones de la migración 008 y bloquear operaciones posteriores.

**Acción propuesta en la revisión:** definir compatibilidad y añadir regresiones. La solución aprobada posterior omite claves inválidas sin reescribirlas, conserva exactamente las válidas y distingue stock inválido de vacío; no se implementó normalización.

**Precisión de continuidad:** no normalizar silenciosamente ni alterar la identidad original de las claves. Cualquier tratamiento debe diseñarse y autorizarse explícitamente, preservando la evidencia y la correspondencia con la unidad consumida.

**Estado en la copia auditada:** PENDIENTE. **Estado actual:** CERRADO LOCAL en main; ver PROJECT_STATE.md y PROJECT_RISKS.md para corrección y límites.

## 5. Otras áreas abiertas

Los hallazgos anteriores de pagos, TON, VIP, chat, ruleta, regalos, imágenes y audio permanecen registrados en `PROJECT_RISKS.md`.

No deben duplicarse aquí como si fueran hallazgos nuevos.

Distinguir entre:

- Error confirmado.
- Riesgo condicionado.
- Hipótesis pendiente de reproducción.
- Verificación externa pendiente.
- Mejora que puede realizarse después del MVP.

## 6. Orden recomendado vigente

Los primeros pasos de corrección y cierre de Fase 3.2 de la revisión original están cumplidos localmente. No volver a ejecutarlos por esta lista histórica.

Prioridad posterior confirmada por el propietario: terminar audio 3.3; despues auditar y perfeccionar, en una fase independiente, aprendizaje comercial, venta contextual y pool de fotografias existentes; auditoria de consumo Cloudflare R2 al final de los pendientes actuales. La entrega audio_token de 3.3 y su privacidad estan terminadas y aprobadas localmente, con un unico commit local autorizado el 2026-11-14. R2 privado, migraciones y E2E pendientes antes de produccion; cobertura legacy VIP/gemas no ampliada. Contratos, decisiones y alcance futuro: PROJECT_STATE.md, secciones 6/7. La parte de imagenes de 3.4 ya se completo en S32-05; su resto y E2E de 3.5 siguen pendientes, sin autorizar desvios de audio.

Los riesgos de chat, pagos, VIP y regalos, las migraciones/operación y los 72 LoRAs siguen abiertos donde no hay evidencia de cierre. Son condiciones de lanzamiento y requieren autorización propia; ver el orden detallado en PROJECT_STATE.md. Esta recomendación no inicia implementación ni despliegue.

## 7. Responsables de la revisión y planificación histórica

Las asignaciones siguientes pertenecen a la fuente inicial; no acreditan autoría de los parches S32 posteriores. Codex implementó y revisó los bloques autorizados S32, aprobados por el propietario. La siguiente fase no está asignada ni autorizada por esta lista.


- Bloques 1–6: Codex, análisis anteriores.
- Bloques 7–9: ChatGPT, revisión estática del ZIP.
- Implementación: Cline + Sol Medium o Cline + DeepSeek, según dificultad y disponibilidad.
- Revisiones independientes de alto riesgo: Codex cuando se justifique.
- Autorización de cambios y despliegues: propietario del proyecto.

## 8. Conclusión

Los nueve bloques están **analizados**, pero no significa que todos los riesgos estén resueltos.

La prioridad pasa a ser corregir, probar y cerrar hallazgos concretos, evitando nuevas auditorías generales sin una razón técnica demostrable.

## 9. Consistencia con la continuidad local

- PROJECT_STATE.md y PROJECT_RISKS.md se han actualizado con el cierre local y la integración S32. Las observaciones de este informe sobre la copia siguen siendo históricas; no sustituyen esa evidencia ni las verificaciones externas pendientes.
- La Fase 3.2 / S32 está CERRADA TÉCNICAMENTE EN LOCAL e integrada; producción no verificada. El orden recomendado no autoriza iniciar otra fase, pruebas, migraciones o despliegues.
- Audio 3.3 conecta operaciones persistidas para audio_token con gate activo y privacidad corregida: R2 dedicado, descarga firmada/propiedad y Blob local. 012 preparada sin cambios adicionales por privacidad; TypeScript exit 0 y 207/207 pruebas locales. VIP/gemas legacy y verificacion remota siguen pendientes. La evidencia actual esta centralizada en PROJECT_STATE.md.
- El objetivo confirmado es lanzar con 72 personajes y sus 72 LoRAs de identidad. La cantidad de datasets, entrenamientos y validaciones realmente completados no está verificada.
- Las observaciones sobre ZIP, CI, dependencias y proveedores se limitan a esa instantánea. No se trasladan automáticamente al estado efectivo del repositorio local o de producción.
- Solo se registran como cerrados los hallazgos S32 ya implementados, probados y aprobados. No se cierran otros hallazgos por documentarlos.
