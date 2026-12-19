# Fase 2 — Memoria consentida y proyección conversacional

Estado: cierre técnico tras la revisión de `ac409b534909b5c333995a9c560fe8c68166b751`.

## Una sola autoridad

La fila de `narrative_memories` es la única autoridad activa por usuario y personaje. `memory_json` conserva consentimiento, elementos, supresiones, olvidos y preferencias; `conversation_json` (añadido por `043_conversation_projection.sql`) conserva escena, campos visuales, ánimo, plan(es) y fuentes de orden. La revisión de la fila es la revisión de toda la proyección.

`043` ya no crea `conversation_projections`. La tabla histórica de esa versión candidata no se usa; la migración exige 029, 042 y `recovery_jobs`, y dispone de `.preflight.sql` y `.verify.sql`. `conversationProjectionInstalled` verifica por hash la definición unificada de `narrative_memories`, la tabla de admisiones y el trigger de reembolso, además del esquema 042. Cualquier forma parcial lanza `conversation_projection_schema_invalid`.

Hay un único escritor, `saveMemory` en `lib/narrative-memory.ts`; la aplicación de una publicación, las ediciones manuales y cualquier limpieza pasan por él. Las tablas `visual_context_states`, `relationship_context_states` y los recibos `narrative_scene` solo se consultan una vez para importar estado histórico válido cuando `conversation_json` aún es nulo. La primera escritura unificada materializa el documento y desde entonces las estructuras legadas no participan en la lectura activa.

## Publicación independiente y trabajos durables

`publishChat` confirma diálogo y débito único en la transacción canónica. La admisión ya persistida queda pendiente y, junto con la publicación, constituye el registro durable. El trabajo se aplica en otra transacción. Las fuentes de usuario y asistente se verifican y se procesa primero la admisión anterior ya publicada de la misma generación. Las admisiones aplicadas u obsoletas se cierran de manera transaccional. Si falla la proyección, el ejecutor reintenta desde las admisiones publicadas pendientes, incluso si falló el registro auxiliar de backoff `cu_*`.

`processPendingConversationUpdate` es idempotente: cada trabajo se aplica una sola vez dentro de una transacción con comparación de revisión. Una corrección, olvido, pausa o desactivación rota la generación; un trabajo anterior no puede aplicar ni resucitar el dato. Además, toda edición manual (`add`, `confirm`, `correct`, `forget`, `pause`, `enabled`, `clear`) avanza la generación para expulsar turnos antiguos en vuelo; `add` y `confirm` materializan/preservan el documento derivado, mientras corrección/olvido/pausa/desactivación lo limpian.

## Relación, acuerdos y visual

- La familiaridad se construye con experiencias respaldadas por fuentes publicadas y corroboración del usuario. El valor escalar legado carece de autoridad. Una revocación o un olvido efectivo retiran la evidencia; el vínculo no procede del contador de nivel.
- `conversation_json.plans` conserva propuestas y acuerdos simultáneos. Cerrar un acuerdo cumple el plan anterior sin descartar una propuesta nueva del mismo turno; una aceptación posterior actualiza el plan nuevo. `settledPlanSources` permite excluir de la recuperación los acuerdos ya cumplidos o cancelados.
- La proyección visual avanzada ya no depende de `visual_context_states`: la ruta lee el documento unificado sin invocar `visualSchema`. El estado visual y el relacional legados se importan una sola vez si el consentimiento y la memoria vigente los autorizan.
- La API de memoria añade `source_excerpt` a los elementos con `source>0` para que el panel muestre un extracto verificable; las altas manuales (`source=0`) no lo tienen.

## Captura versionada del candidato

`tests/fixtures/redesign-phase-0/baseline-phase2-candidate-v1.json` se obtiene con la ruta real, SQLite sintético, transporte simulado, migraciones 042/043 y consentimiento activo en los seis casos. La captura histórica `baseline-v1.json` no se modifica ni se ajusta: su hash se comprueba en `tests/redesign-phase-0/baseline.test.cjs`.

| Caso | Fase 0 (tokens · SQL · ms) | Correcciones DeepSeek `ac409b5` | Candidato de cierre |
| --- | --- | --- | --- |
| ES gratuito recurrente | 1275/1312/1347 · 128/33/14 · 937.728 | 1195/1272/1306 · 165/52/21 · 559.474 | 1195/1272/1306 · 174/49/21 · 741.798 |
| EN gratuito recurrente | 1148/1183/1218 · 128/33/14 · 687.579 | 1074/1146/1181 · 165/52/21 · 387.317 | 1074/1146/1181 · 174/49/21 · 725.830 |
| ES adquirido | 1414/1495/1529 · 148/37/15 · 561.207 | 1976/2053/2088 · 177/55/21 · 463.998 | 1976/2053/2088 · 189/52/21 · 984.007 |
| EN adquirido | 1287/1364/1399 · 148/37/15 · 645.188 | 1855/1928/1963 · 177/55/21 · 367.772 | 1855/1928/1963 · 189/52/21 · 742.037 |
| ES VIP | 1414/1495/1529 · 148/31/15 · 507.663 | 1976/2053/2088 · 177/49/21 · 394.081 | 1976/2053/2088 · 189/46/21 · 653.576 |
| EN VIP | 1287/1364/1399 · 148/31/15 · 579.606 | 1855/1928/1963 · 177/49/21 · 381.979 | 1855/1928/1963 · 189/46/21 · 629.965 |

Cada celda muestra los tokens estimados por turno, lecturas/escrituras/transacciones SQL acumuladas y tiempo local total. Frente a `ac409b5` se conservan tokens y transacciones; hay tres escrituras menos por caso y 9 o 12 lecturas más al comprobar el esquema en vivo y las fuentes canónicas. Con respecto a fase 0, el contexto visual explica el aumento de tokens en perfiles avanzados. Los tiempos son muestras locales no comparables como medición de rendimiento. Cada captura usa 18 respuestas simuladas; la calidad, la latencia y el coste del proveedor requieren validación real.

## Entrada para la fase 3A

R0-04 sigue siendo una regresión conocida de la extracción avanzada anterior: un recibo D ausente bloquea el cursor de aprendizaje semántico. No forma parte del alcance corregido de las fases 1/2 y no se inicia aquí. La base unificada deja el orden de admisión, la generación, la revisión y el documento por fuente listos para que 3A convierta R0-04 en aceptación sin mantener otra autoridad.

## Inventario de archivos

- Fase 1 corregida: `docs/redesign/PHASE1_CORRECTIONS.md`, `lib/chat-turn-presentation.ts`, `lib/chat-operations.ts`, `app/api/chat/route.ts`, `app/api/chat/operations/reconcile/route.ts`, `migrations/042_*`, `tests/chat-turn-presentation-focused.test.cjs`, `tests/chat-turn-presentation-corrective-focused.test.cjs`.
- Fase 2 corregida: `docs/redesign/PHASE2_CORRECTIONS.md`, `lib/narrative-memory.ts`, `lib/narrative-memory-schema.ts`, `lib/conversation-projection.ts`, `lib/conversation-projection-schema.ts`, `lib/visual-context-state.ts`, `lib/chat-mode-context.ts`, `lib/operational-recovery-lanes.ts`, `app/api/chat/route.ts`, `app/api/narrative-memory/route.ts`, `components/NarrativeMemoryPanel.tsx`, `migrations/043_*`, `tests/phase2-corrections-focused.test.cjs`, `tests/conversation-projection-focused.test.cjs`.
- Captura y matriz: `tests/helpers/phase0-baseline-harness.cjs`, `tests/helpers/phase2-unified-fixture.cjs`, `tests/redesign-phase-0/capture-phase2-candidate.cjs`, `tests/redesign-phase-0/candidate.test.cjs`, `tests/redesign-phase-0/baseline.test.cjs`, `tests/fixtures/redesign-phase-0/baseline-v1.json`, `tests/fixtures/redesign-phase-0/baseline-phase2-candidate-v1.json`, `tests/fixtures/redesign-phase-0/regression-matrix-v1.json`.
