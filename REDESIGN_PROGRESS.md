## Incidencia P0 multimedia en producción

En el último corte de Turso oficial, el 21 de diciembre de 2026 a las 00:53:09 UTC, desde el despliegue de `37c28f4` constan dos solicitudes multimedia, ambas de Maya. La foto 19 sigue en revisión con 40 gemas retenidas. El audio 20 falló antes de DeepInfra y restituyó sus 20 gemas con un recibo único. El cron notificó la foto a soporte y la consulta posterior de estado a Runware devolvió HTTP 401. La generación de esa foto sigue indeterminada.

El candidato local mantiene la identidad de cada solicitud, consulta el intento original de Runware con espera acotada, verifica los archivos privados antes de publicar y restituye solo rechazos definitivos corroborados. Se prepara 045 para recuperar una foto ya en revisión con resultado verificable pero sin manifiesto local. Los estados de revisión y restitución se muestran en la Mini App. La intervención creativa queda suspendida. [Diagnóstico y procedimiento](docs/redesign/P0_MULTIMEDIA_RECOVERY.md)

Validación local con Node 22. Pasaron TypeScript, 56 pruebas de cliente y transporte, seis casos SQLite de recuperación y restitución y 43 casos de derechos, oferta y proyección. Se reprodujeron cinco fallos en el SHA publicado, dos de preparación de audio, dos de pool fotográfico y uno de la prueba de migración 032. Las comprobaciones remotas de inferencia siguen pendientes.

### Continuación del P0 con registros de producción

Vercel confirmó HTTP 409 en ambas operaciones. Para el audio 20, BaseTen terminó la frase y el parser rechazó su formato. Se aceptan envoltorios inequívocos sin cambiar proveedor, modelo, voz o temperatura. La foto 19 permanece indeterminada con 40 gemas pendientes. Se identificó el camino de revisión posterior al débito y se añadió telemetría por etapa para nuevos intentos.

045 valida el DDL de 032 en la instalación y el verify. La recuperación de R2 conserva el manifiesto, las huellas y la identidad, crea solo objetos ausentes y verifica el contenido recuperado antes de publicar. Los dos casos de pool y los dos de fidelidad de audio se corrigen dentro de multimedia. La quinta prueba ejecuta 032 con finales LF y conserva el diagnóstico de preflight original. La prueba real autorizada quedó bloqueada por credenciales y el gasto nuevo fue USD 0.

## Revisión y cierre de las correcciones finales

Revisión focalizada de `c6479d89fa29cfd7e0fc8f0f92e5a0865f3bd260..069ade1a4236dd659c9ddd2e657a1e43119c5f75`. Se reprodujeron y corrigieron tres bloqueos. Una reafirmación conserva ahora la fuente nueva frente a un trabajo semántico intermedio (A-01). Los recibos ausentes quedan pendientes aun con otra generación posterior y una ventana de más de 96 fuentes. Off y compare recuperan después la fuente original por la ruta HTTP y active conserva su procesamiento individual (A-02). La familiaridad solo cuenta fuentes cuyo texto coincide con la operación publicada y pasa privacidad y consentimiento (A-03).

Pasaron 28/28 en las suites de memoria, 4/4 en la aceptación fotográfica con débito pagado único, la integración de foto y chat, 5/5 en matriz e integridad, la recaptura de 4B y TypeScript. El reencolado concurrente es de transición única y un trabajo revocado no transmite su cita. Se cotejaron los 16 archivos del manifiesto con las 147 pruebas acreditadas, 77 integradas y 70 económicas. Se reutilizó esa tanda documental y se ejecutaron de nuevo los casos focalizados. El procedimiento de respaldo, publicación en el bot oficial y reversión queda en `docs/redesign/FINAL_PUBLICATION.md`. B-01 y el escalado de capacidad siguen pospuestos.

## Fase 4B — cierre técnico local

La captura final versiona seis casos reproducibles sobre 042/043/044, con 18 inferencias conversacionales simuladas, acceso avanzado según perfil y financiación y unidades idénticas al cierre de fases 1/2. La matriz vincula los trece casos originales a pruebas ejecutadas. Quedaron acreditadas 43 comprobaciones integradas y 9/9 económicas focalizadas. Una terminación nativa en paralelo de la captura de fase 2 (`0xC0000005`) se recuperó al repetir ambas capturas secuencialmente (3/3). TypeScript, el manifiesto, preflight/verify de 044 y la integridad histórica correctos. La calidad real y la decisión de activar extracción y ofertas siguen pendientes de auditoría y validación autorizada en Telegram. Ver `docs/redesign/PHASE4B_VALIDATION.md`.

## Fase 4A — composición fotográfica provisional

Se publican diálogo y composición por separado. La composición valida la escena actual y los derechos y termina en una transacción de tarjeta y texto. Pasaron 9/9 en la tanda final, incluidas caducidad, revocación, reapertura, rechazo de trabajos tardíos y dos escritores concurrentes. Se conservaron las 12 pruebas F y las dos de presentación canónica. TypeScript correcto. La modalidad queda apagada por defecto. Siguiente bloque, validación integrada 4B.

## Fase 3B — aperturas e iniciativa

En ES/EN las aperturas proponen un inicio sin atribuir acciones ni cercanía al usuario. La identidad, los intereses y los niveles se conservan. El director respeta peticiones de cambiar de tema y expresiones de incomodidad aunque haya vínculo alto. Pasaron 780/781 pruebas, incluyendo variantes de las 72 identidades, inicio e historial y los cinco niveles. La huella antigua de operaciones de chat ya falla en `7f7e7f1`. TypeScript correcto. La evaluación ciega de respuestas reales sigue pendiente. Siguiente bloque, 4A.

## Fase 3A — aprendizaje semántico selectivo

Implementación validada con 044, cola por fuente canónica y tarea auxiliar posterior a la recuperación económica. En modo de comparación se registran resultados sin incorporar recuerdos. En modo activo se retira D. R0-04 procesa evidencia posterior sin perder el primer trabajo y la memoria básica recupera una preferencia aprendida en un turno VIP. Pasaron 12 pruebas de cierre más las 8 de proyección; TypeScript correcto. La suite operativa dio 26/27. El fallo de 032 se reprodujo en `85deac9`. La activación queda deshabilitada hasta evaluar calidad y rendimiento reales. Siguiente bloque, voz y aperturas de fase 3B.

## Bloque 1 — cierre técnico de las fases 1 y 2

Base de trabajo `ac409b534909b5c333995a9c560fe8c68166b751`. Se completaron las correcciones de recuperación ordenada, autoridad y escritura únicas, privacidad de fuentes, importación verificable, acuerdos simultáneos, validez comercial y esquemas 042/043. La admisión publicada es el registro durable del trabajo pendiente y el ejecutor puede recuperarla incluso si falla el registro del backoff. La captura de fase 0 conserva su hash. Las seis filas con tokens, SQL y tiempos están en `docs/redesign/PHASE2_PROJECTION.md`.

Validación final con Node 22: 31/31, incluida la recaptura de los seis casos y las huellas de integridad. TypeScript y `git diff --check` correctos. Pasaron 3/3 pruebas dirigidas de audio y 64/69 en la tanda amplia, incluido el escritor productivo de recordatorios. Los cinco fallos se reprodujeron con las fuentes exactas de `ac409b5` y SQLite sintético: Turbo (`generate` frente a `pool`) y cuatro casos cuyo cargador no resuelve `./acquired-messages`. Siguiente bloque: 3A, cola de candidatos canónicos en modo de comparación y prueba de aceptación de R0-04.

# REDESIGN_PROGRESS — Rediseño del núcleo conversacional

## Correcciones de fases 1 y 2 — Bloques B/C — 19/12/2026

Implementadas sobre `a3fb872901815280813b43b671a16b9a8b588448`. Detalle F-01 a F-12 en `docs/redesign/PHASE2_CORRECTIONS.md`; fase 1 corregida en `docs/redesign/PHASE1_CORRECTIONS.md`.

- **F-01/F-09:** `narrative_memories` es la única autoridad (`memory_json` + `conversation_json`, una revisión). 043 ya no crea `conversation_projections`; se eliminó su lectura, se cachearon verificaciones de esquema/memoria y se reutiliza la operación publicada al procesar el trabajo.
- **F-02:** todas las ediciones manuales rotan generación; `add`/`confirm` materializan y conservan el documento, corrección/olvido/pausa/desactivación lo limpian. Un turno antiguo en vuelo queda `stale` y no pisa la edición.
- **F-03:** importación única de escena, visual y familiaridad relacional legados si generación y memoria lo autorizan; la primera escritura unificada materializa `conversation_json` y las tablas legadas dejan de leerse.
- **F-04:** publicación canónica + débito + fila `cu_*` en `recovery_jobs` en la transacción de publicación; la proyección se aplica en otra transacción. Un fallo deja el turno publicado, el débito único y el trabajo con backoff; la lane de recuperación existente lo reintenta.
- **F-05:** planes múltiples simultáneos; cumplir/cancelar el anterior no descarta la propuesta nueva del mismo turno y la aceptación posterior se registra.
- **F-06:** 042 y 043 tienen preflight/verify y verificación runtime completa por hash; 043 exige 042 y `recovery_jobs` y rechaza tablas/triggers parciales.
- **F-10:** matriz actualizada a `accepted`/`baseline_guard`; pruebas de aceptación en `tests/phase2-corrections-focused.test.cjs`, `tests/chat-turn-presentation-corrective-focused.test.cjs`, captura candidata y línea base histórica congelada por SHA-256.
- **F-11/F-12:** la ruta unificada no depende de `visualSchema` legado; la API añade `source_excerpt` y el panel muestra fuente y extracto.

Validación local con Node 22: `phase2-corrections-focused` 8/8; `conversation-projection-focused` 8/8; `chat-turn-presentation-corrective-focused` 5/5; `chat-turn-presentation-focused` 2/2; `baseline.test.cjs` 1/1 (hash histórico); `candidate.test.cjs` 2/2; `matrix.test.cjs` 2/2 y 2 `todo`; `static-boundaries.test.cjs` 3/3; `known-regressions.test.cjs` 7/7; `narrative-memory-chat-focused` 12/12. TypeScript sin errores. La suite visual preexistente conserva sus cinco fallos históricos ya documentados en la fase 2 y no forma parte de este alcance.

Captura candidata versionada: `tests/fixtures/redesign-phase-0/baseline-phase2-candidate-v1.json` (042/043, consentimiento activo en los seis casos, sin resta artificial de contadores; tiempos locales sintéticos). La captura histórica `baseline-v1.json` no se modificó. El detalle de tokens/SQL y sus diferencias está en `docs/redesign/PHASE2_PROJECTION.md`; R0-04 permanece como regresión conocida de 3A y no se inició 3A.

## Correcciones de fase 1 — Bloque A — 19/12/2026

Implementadas sobre `a3fb872901815280813b43b671a16b9a8b588448` dentro de la rama actual. Ver `docs/redesign/PHASE1_CORRECTIONS.md`.

- **F-06 (042):** la migración tiene comprobación previa, verificación final y archivos `.preflight.sql`/`.verify.sql`; `chatTurnPresentationInstalled` verifica por hash la tabla y el trigger de inmutabilidad y exige las cuatro columnas. Una tabla parcial falla cerrada.
- **F-07:** el replay revalida la disponibilidad final mediante `activeCommercialState` para foto y `activeCommercialAudio` para audio; si la oferta ya no está disponible se retira la tarjeta pero se conservan diálogo y texto de presentación.
- **F-08:** las referencias anafóricas ES/EN recuperan hasta las tres ofertas recientes con estado tipado, sin inyectar la invitación literal; un mensaje no relacionado no recibe contexto comercial.
- **F-10:** nueva cobertura de esquema 042, disponibilidad, referencias contextuales y persistencia/recuperación de oferta de audio, recordatorio y seguimiento en presentación canónica separada.

Validación del bloque: `tests/chat-turn-presentation-corrective-focused.test.cjs` 5/5; `chat-turn-presentation-focused` 2/2; `conversation-projection-focused` 8/8; TypeScript sin errores. No se modifica la línea base histórica de fase 0.

## Fase 2 — Memoria básica y proyección única

Implementación local completada y verificada. La migración aditiva 043 registra el orden de admisión, la generación y la proyección por conversación. La escritura determinista se integra con la publicación canónica. El control existente permite activar, pausar, corregir y borrar memoria básica. La capa de financiación avanzada conserva las comprobaciones anteriores. La vista visual utiliza el mismo lugar confirmado que la escena y la dirección distingue ánimo, experiencias corroboradas y acuerdos del nivel de producto.

Pasaron 8/8 pruebas finales de fase 2, incluida la novena valoración, la recuperación tras una falla transaccional y una negativa con el máximo vínculo corroborado. En dos tandas de regresión hubo 65/70 y 62/62 aprobadas. Los cinco fallos de la primera tanda se reprodujeron con las fuentes del SHA oficial, cuatro respuestas 202 frente a 200 y un sufijo V incompleto visible. TypeScript y la comprobación del diff finalizaron sin errores. La comparación de los seis recorridos con consentimiento activo, las migraciones y el contrato siguiente se documentan en `docs/redesign/PHASE2_PROJECTION.md`.

La fase 3A queda pendiente. Su primera comprobación será convertir R0-04 en una prueba sobre dos fuentes canónicas, para que una evidencia válida posterior pueda aplicarse sin dar por resuelto un recibo ausente.

## Fase 1 — Canon, presentación y recuperación

La migración local aditiva `042_chat_turn_presentation.sql` crea un registro por turno publicado y protege sus dos filas canónicas frente a mutaciones. Las oportunidades de foto y audio, los recordatorios y el seguimiento guardan su presentación en la misma transacción que sus efectos comerciales. El replay reconstruye la presentación persistida, y el historial devuelve su texto por separado. Los turnos históricos siguen usando su representación anterior. Se aplicó 042 exclusivamente en SQLite sintético.

La aceptación focalizada usa dos conexiones que compiten por una oferta, una interrupción antes de completar la presentación, reenvío HTTP, reapertura del historial, caducidad y rechazo. También verifica que un escritor que llega después del cierre de recuperación revierte sus efectos y que una única reserva financia el turno. El modelo recibe estados comerciales tipados para referencias a fotos o audio.

Comparación con la captura de fase 0. Se conservaron los prompts efectivos, el historial, el modelo, los tokens estimados y las dieciocho llamadas simuladas de los seis recorridos. Cada conversación de tres turnos añade 12 lecturas, 3 escrituras y 3 transacciones en el arnés. Las cifras y la calidad de conversación real deben validarse con el despliegue autorizado correspondiente.

Node 22: 2/2 pruebas de fase 1; 12/12 comprobaciones de transacciones y oportunidades F; 39/39 casos de audio; 8/8 en la comparación y las reproducciones de fase 0; 35/36 en operaciones de chat. Persiste la prueba histórica que espera 500 y recibe 200. La prueba 038 que reportaba EPERM pasó. TypeScript y comprobación del diff sin errores.

## Correcciones de la fase 0

La revisión independiente aprobó la fase 0 con correcciones. Se precisaron el alcance de los contadores SQL, los dobles del arnés y la diferencia entre el retardo configurado y los tiempos locales. Se retiró la segunda copia del cuerpo enviado al proveedor. El contrato separa las invitaciones de presentación del diálogo publicado y sitúa la aceptación después de publicar.

R0-01 y R0-05 usan la reserva, la publicación y el escritor de oportunidades reales en SQLite. La reapertura conserva una oferta activa mientras el prompt omite el sufijo histórico. La recuperación omite la tarjeta persistida y conserva un solo débito. Pasaron 2/2 reproducciones focalizadas con Node 22 y 2/2 comprobaciones de matriz con cuatro pendientes. Se reutilizó la captura de la fase 0. Los fallos históricos de `chat-operations-focused` conservan la clasificación de la revisión.

Siguiente bloque autorizado. Implementar en fase 1 la separación de la presentación, la recuperación y la compatibilidad histórica, usando este mismo fixture para los criterios de aceptación.

## Fase 0 — Entorno y línea base

**Estado:** Fase 0 implementada, revisada y corregida. Fase 1 pendiente al cerrar las correcciones.
**Fecha:** 2026-12-19
**Worktree:** `C:\Users\user\TabooRealm-Conversational-Redesign`
**Rama:** `work/conversational-core-redesign`
**SHA base:** `53a5899b1cbc38992aeb14778bd4e873208038d2`
**Commit de fase 0:** el commit local que contiene este archivo; era el único commit de fase 0 al cerrar.

### 1. Entorno verificado

- El worktree existe en la ruta autorizada, está en la rama correcta y HEAD coincidía con el SHA oficial antes de empezar. El árbol versionado estaba limpio y no había commit de fase 0.
- Node local verificado: `v22.24.0` en `.local-test-tmp/node22/extracted/node-v22.24.0-win-x64/node.exe`.
- Dependencias raíz del lockfile y `jsdom` 26.1.0 de `tests/tooling` ya estaban instalados. **No se repitieron instalaciones ni auditorías.**
- Se reutilizaron los helpers y fixtures existentes de `tests/helpers` (SQLite libSQL local, transporte simulado, loader TypeScript, fixture de aprendizaje, esquema económico). El detalle está en `docs/redesign/PHASE0_FIXTURES.md`.
- No se usaron credenciales, bases remotas, proveedores reales, generación multimedia, migraciones remotas, push ni despliegue.

### 2. Artefactos de la fase 0

- `docs/redesign/PHASE0_CONTRACTS.md`: contratos de turno canónico, presentación, propiedad única durante la transición, orden/fencing, ciclo de vida de oferta y memoria/relación/consentimiento.
- `docs/redesign/PHASE0_BASELINE.md`: metodología, resultados y límites de los seis recorridos.
- `docs/redesign/PHASE0_MATRIX.md`: lectura de la matriz de regresión y aceptación.
- `docs/redesign/PHASE0_FIXTURES.md`: inventario de fixtures existentes reutilizados y nuevos.
- `tests/helpers/phase0-baseline-harness.cjs`: captura por la **ruta real `POST /api/chat`** con transporte simulado, SQLite sintético, instrumentación SQL y tiempos por turno.
- `tests/redesign-phase-0/capture-baseline.cjs`: script de comprobación/regeneración.
- `tests/fixtures/redesign-phase-0/baseline-v1.json`: captura completa de los seis casos (prompts, historial, tokens estimados, llamadas, operaciones, SQL, tiempos).
- `tests/redesign-phase-0/baseline.test.cjs`: reproducibilidad de la línea base.
- `tests/redesign-phase-0/known-regressions.test.cjs`: siete defectos actuales reproducidos.
- `tests/fixtures/redesign-phase-0/regression-matrix-v1.json`: matriz estructurada de regresión y aceptación.
- `tests/redesign-phase-0/matrix.test.cjs`: contrato de cobertura de la matriz; las aceptaciones pendientes se reportan como `todo`.
- `tests/redesign-phase-0/static-boundaries.test.cjs` y `tests/fixtures/redesign-phase-0/protected-files-v1.json`: prueba de que ningún archivo productivo/configuración/migración cambió respecto del SHA base.
- `PROJECT_STATE.md`: actualizado al finalizar el bloque.

### 3. Línea base capturada

Se ejecutaron **6 conversaciones sintéticas × 3 turnos** por la ruta normal de chat: ES/EN × gratuito recurrente / turno con unidades adquiridas / VIP. Resultado completo y reproducibilidad en `docs/redesign/PHASE0_BASELINE.md` y `tests/fixtures/redesign-phase-0/baseline-v1.json`.

- Llamadas simuladas: 3 por conversación, 18 en total; una por turno; ninguna llamada real.
- Modelo solicitado en los 18 turnos: `deepseek/deepseek-v4-flash-0731`, `reasoning.enabled=false`, `provider.sort=price`, `allow_fallbacks=false`, `temperature=0.85`.
- Estilo: `immersive` en todos los turnos. Perfil/evidencia: `recurring_free/no_purchase_history` en gratuito y adquirido; `vip/existing_active_subscription` en VIP.
- Tokens de entrada estimados (T1/T2/T3): 1275/1312/1347 (ES gratuito), 1148/1183/1218 (EN gratuito), 1414/1495/1529 (ES adquirido), 1287/1364/1399 (EN adquirido), 1414/1495/1529 (ES VIP), 1287/1364/1399 (EN VIP). Son estimaciones por bytes UTF-8 / 3, no facturación.
- SQL por caso (lecturas/escrituras/transacciones): gratuito 128/33/14; adquirido 148/37/15; VIP 148/31/15 en ambos idiomas.
- Memoria avanzada: solo adquirido y VIP; ambos guardan `Me gusta el jazz.`/`I like jazz.` confirmado y lo recuperan en el turno 3. Gratuito recurrente no la lee ni la escribe.
- Los tiempos locales están en el JSON como muestra informativa; el retardo del proveedor simulado es 15 ms por llamada y no representa al proveedor real.

### 4. Regresiones conocidas reproducidas

Las siete pruebas de `tests/redesign-phase-0/known-regressions.test.cjs` **pasan porque reproducen el defecto actual**; no son aceptación del producto:

| ID | Defecto actual reproducido | Fase prevista |
|---|---|---|
| R0-01 | La oferta añade sufijo a `conversation_history`, pero la reapertura lo quita del prompt siguiente | 1 |
| R0-02 | «Café con azúcar» y «café sin azúcar» quedan como dos preferencias confirmadas y ambas se inyectan | 2 |
| R0-03 | El alta manual «Recordar» se guarda pero el selector inmersivo solo admite el límite | 2 |
| R0-04 | Un recibo D ausente bloquea el cursor y no se aplica un D válido posterior | 3A |
| R0-05 | El replay conserva diálogo y débito único, pero pierde invitación/tarjeta comercial | 1 |
| R0-06 | La novena valoración avanza `feedbackFloor` y hace desaparecer la ubicación «la biblioteca» | 2 |
| R0-09 | Nivel 5 con historial frío y mínimo añade «Vínculo profundo» y pauta de etapa | 2/3A |

Aceptaciones pendientes, con criterio escrito en el JSON de la matriz y `todo` en el runner: R0-07 (trabajo fuera de orden), R0-08 (revocación pendiente), R0-10 (vínculo alto ante negativa) y R0-11 (caducidad/revocación/concurrencia de oferta entre autorización y publicación). No se declaran aprobadas en fase 0.

### 5. Pruebas y comprobaciones ejecutadas

Comandos con Node 22 local:

```text
node tests/redesign-phase-0/known-regressions.test.cjs      -> 7 pass, 0 fail
node tests/redesign-phase-0/baseline.test.cjs               -> 1 pass, 0 fail
node tests/redesign-phase-0/matrix.test.cjs                 -> 2 pass, 0 fail, 4 todo
node tests/redesign-phase-0/static-boundaries.test.cjs      -> 3 pass, 0 fail
node tests/redesign-phase-0/capture-baseline.cjs            -> deterministic fields match
```

Comprobaciones adicionales:

```text
node node_modules/typescript/bin/tsc --noEmit --incremental false   -> exit 0, sin errores
suite existente narrative-memory-chat-focused.test.cjs             -> 12 pass, 0 fail (con TEMP aislado)
suite existente immersive-phase-b-focused.test.mjs                 -> 7 pass, 0 fail (con TEMP aislado)
suite existente chat-operations-focused.test.cjs                   -> 34 pass, 2 fail preexistentes/ambientales
git diff --check                                                    -> sin errores
```

Los dos fallos de `chat-operations-focused` ocurren en archivos productivos que el manifiesto de protección demuestra idénticos a la base: uno por `spawnSync git` bloqueado con EPERM en este sandbox y otro por una expectativa de la propia prueba (500 frente a 200). No se modificaron ni se ocultaron. ESLint sobre los `.cjs` nuevos reporta las mismas reglas de `require()` y `@typescript-eslint/no-require-imports` que afectan a los tests CommonJS existentes; no se cambió la configuración de lint ni se declara lint limpio. TypeScript sí pasó sin errores.

### 6. Restricciones y bloqueos

- **Bloqueos reales:** ninguno para cerrar la fase 0.
- Sin cambios en `app`, `api`, `components`, `lib`, `migrations`, `workers`, `public`, `scripts`, `CONFIG`, dependencias ni configuración del modelo; el manifiesto de 549 archivos protegidos se comprueba por hash.
- Sin inferencias pagadas, generación multimedia, llamadas externas, migraciones remotas, push ni despliegues.
- Limitaciones asumidas: la línea base es una muestra determinista con proveedor simulado; no acredita calidad narrativa, cumplimiento real de apéndices, latencia ni coste del proveedor. Los tiempos excluidos de la comparación son solo informativos.
- Las cuatro aceptaciones pendientes y las siete regresiones conocidas son deuda planificada de fases posteriores, no bloqueos de la fase 0.

### 7. Siguiente acción exacta para Codex

1. Revisar de forma independiente el diff completo del único commit de fase 0 respecto de `53a5899b1cbc38992aeb14778bd4e873208038d2` (sin modificar archivos durante la revisión).
2. Ejecutar con Node 22 los cinco comandos de la sección 5 y comprobar que `protected-files-v1.json` sigue coincidiendo.
3. Verificar que los contratos, la matriz y la línea base son coherentes con el plan definitivo y que no hay cambios productivos.
4. Si la revisión es conforme, autorizar e iniciar la **Fase 1: canon, presentación y recuperación** usando `PHASE0_CONTRACTS.md` y las filas R0-01/R0-05/R0-11 como entrada. No iniciar fases posteriores sin autorización.

**Tiempo empleado en esta continuación:** aproximadamente 30 minutos de reloj local (19/12/2026, 09:50–10:20 -04:00), incluyendo verificación, implementación, pruebas y revisión del diff. No incluye la interrupción previa por el workspace ni la preparación de entorno ya realizada.
## Correcciones focalizadas tras auditoría final — 19/12/2026

Base auditada `c6479d89fa29cfd7e0fc8f0f92e5a0865f3bd260`. No se inició la fase 5 ni se cambiaron modelo, precios, derechos económicos, flags por defecto, migraciones remotas o despliegues.

- **A-01:** `checkedSelection` ordena por `span.start`; `applySemanticLearning` recorre en orden canónico y `applyQuote` impide que un `start` anterior del mismo `source` sustituya a uno posterior. Prueba nueva: extractor devuelve `[1,0]` para dos preferencias contradictorias en el mismo mensaje y persiste la corrección posterior; la prueba fallaba antes de la corrección.
- **A-02:** `consolidateLearning` ya no termina el bucle ante un recibo D ausente: registra `blocked`, devuelve los `pending` y conserva el cursor antes del primer hueco recuperable, pero sigue aplicando evidencia posterior válida. `prepareLearning` puede reofrecer el hueco y un recibo de puesta al día verificado lo resuelve. Aceptación parametrizada en `off`, `compare` y `active`, más una prueba de recuperación que avanza el primer límite sin perder el resto.
- **A-03:** la familiaridad histórica se calcula sólo desde experiencias directas confirmadas y verificadas contra su mensaje canónico de usuario publicado; se materializa en la primera escritura unificada con `support:[source]`. Se comprobaron importación, conversión, revocación (oculta), reconsentimiento, olvido y corrección, sin contadores de mensajes.
- **B-02:** manifiesto y runner reproducibles (`tests/redesign-phase-0/run-final-validation.ps1`, `final-validation-manifest-v1.json`, `final-validation-report-v1.json`). Resultado ejecutado: **13 suites integradas, 77/77 pruebas; 3 económicas, 70/70; 0 fallos, 0 `todo`**. Se retira la cifra histórica 43/9 sin manifiesto.
- **B-03:** nueva aceptación posterior a la publicación de la oferta espontánea con el escritor real `deliverExistingPhoto`, dos hilos concurrentes, una concesión, una generación, sin débito duplicado, replay idempotente y rechazo por caducidad o revocación sin consumo.
- **Capacidad:** el cron de reconciliación es `*/5` y `runConversationLearning` procesa como máximo tres jobs por tick; el techo efectivo es 36 jobs/hora (864/día) con las condiciones indicadas en `docs/redesign/PHASE3A_CAPACITY_AND_MEASUREMENT.md`. La saturación conserva jobs pendientes, alerta antigüedad, `exhausted` se registra y alerta, y `requeueExhaustedConversationLearning` ofrece recuperación con revalidación. La medición separa la inferencia conversacional de la auxiliar mediante `[conversation-learning-usage]`.

Validación adicional: TypeScript sin errores. B-01 (optimización SQL) queda pospuesta por autorización; no se modificó B-01. El resto de pendientes es la validación real autorizada en Telegram, calidad/coste reales y la evaluación antes de activar extracción u oferta espontánea.
