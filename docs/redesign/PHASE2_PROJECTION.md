# Fase 2 — Memoria consentida y proyección conversacional

Estado: bloque B corregido sobre `a3fb872901815280813b43b671a16b9a8b588448`, pendiente de revisión independiente.

## Una sola autoridad

La fila de `narrative_memories` es la única autoridad activa por usuario y personaje. `memory_json` conserva consentimiento, elementos, supresiones, olvidos y preferencias; `conversation_json` (añadido por `043_conversation_projection.sql`) conserva escena, campos visuales, ánimo, plan(es) y fuentes de orden. La revisión de la fila es la revisión de toda la proyección.

`043` ya no crea `conversation_projections`. La tabla histórica de esa versión candidata no se usa; la migración exige 029, 042 y `recovery_jobs`, y dispone de `.preflight.sql` y `.verify.sql`. `conversationProjectionInstalled` verifica por hash la definición unificada de `narrative_memories`, la tabla de admisiones y el trigger de reembolso, además del esquema 042. Cualquier forma parcial lanza `conversation_projection_schema_invalid`.

Hay un único escritor, `saveMemory` en `lib/narrative-memory.ts`; la aplicación de una publicación, las ediciones manuales y cualquier limpieza pasan por él. Las tablas `visual_context_states`, `relationship_context_states` y los recibos `narrative_scene` solo se consultan una vez para importar estado histórico válido cuando `conversation_json` aún es nulo. La primera escritura unificada materializa el documento y desde entonces las estructuras legadas no participan en la lectura activa.

## Publicación independiente y trabajos durables

`publishChat` publica el turno, el débito único y su `result_json` en su transacción canónica. Antes de confirmar, deja una fila `cu_<hash>` en `recovery_jobs` con `cursor=operation_id` y el conteo de usuario del turno. Después intenta el procesamiento en otra transacción:

- si la proyección se aplica, actualiza la admisión a `applied` y borra el trabajo en la misma transacción;
- si el estado, la generación o el orden ya no son vigentes, la admisión queda `stale`, el trabajo se borra y el diálogo publicado se conserva;
- si la escritura de memoria o proyección falla, el turno y el débito quedan confirmados y el trabajo permanece con `failures`, `next_at` y backoff. El replay, la reconciliación y el ejecutor operativo existente lo reintentan; la lane de chat existente incluye trabajos `cu_*` vencidos.

`processPendingConversationUpdate` es idempotente: cada trabajo se aplica una sola vez dentro de una transacción con comparación de revisión. Una corrección, olvido, pausa o desactivación rota la generación; un trabajo anterior no puede aplicar ni resucitar el dato. Además, toda edición manual (`add`, `confirm`, `correct`, `forget`, `pause`, `enabled`, `clear`) avanza la generación para expulsar turnos antiguos en vuelo; `add` y `confirm` materializan/preservan el documento derivado, mientras corrección/olvido/pausa/desactivación lo limpian.

## Relación, acuerdos y visual

- La familiaridad combina evidencia corroborada de fuentes publicadas con la familiaridad histórica importada cuando su generación coincide. Una revocación o un olvido efectivo retiran la evidencia; el vínculo no procede del contador de nivel.
- `conversation_json.plans` conserva propuestas y acuerdos simultáneos. Cerrar un acuerdo cumple el plan anterior sin descartar una propuesta nueva del mismo turno; una aceptación posterior actualiza el plan nuevo. `settledPlanSources` permite excluir de la recuperación los acuerdos ya cumplidos o cancelados.
- La proyección visual avanzada ya no depende de `visual_context_states`: la ruta lee el documento unificado sin invocar `visualSchema`. El estado visual y el relacional legados se importan una sola vez si el consentimiento y la memoria vigente los autorizan.
- La API de memoria añade `source_excerpt` a los elementos con `source>0` para que el panel muestre un extracto verificable; las altas manuales (`source=0`) no lo tienen.

## Captura versionada del candidato

`tests/fixtures/redesign-phase-0/baseline-phase2-candidate-v1.json` se obtiene con la ruta real, SQLite sintético, transporte simulado, migraciones 042/043 y consentimiento activo en los seis casos. La captura histórica `baseline-v1.json` no se modifica ni se ajusta: su hash se comprueba en `tests/redesign-phase-0/baseline.test.cjs`.

| Caso | Tokens estimados T1/T2/T3 | SQL lecturas/escrituras/transacciones | Diferencia frente a fase 0 |
| --- | --- | --- | --- |
| ES gratuito recurrente | 1195/1272/1306 | 165/52/21 | +37/+19/+7 |
| EN gratuito recurrente | 1074/1146/1181 | 165/52/21 | +37/+19/+7 |
| ES adquirido y ES VIP | 1976/2053/2088 | 177/55/21 (adquirido), 177/49/21 (VIP) | +29/+18/+6 |
| EN adquirido y EN VIP | 1855/1928/1963 | 177/55/21 (adquirido), 177/49/21 (VIP) | +29/+18/+6 |

Los perfiles avanzados incluyen ahora el protocolo visual y su contexto sin requerir la tabla legada 031; eso explica el aumento de tokens respecto de la captura histórica que omitía esa ruta. Las cifras SQL frente a la primera versión corregida de fase 2 eliminaron consultas redundantes: se dejó de leer `conversation_projections`, se cachearon las verificaciones de esquema por conexión/transacción y se reutiliza la operación publicada al procesar el trabajo. El trabajo durable añade sus propias escrituras y transacción; el detalle queda en la captura y no se ajusta artificialmente. No se midió latencia real del proveedor, calidad ni coste real.

## Entrada para la fase 3A

R0-04 sigue siendo una regresión conocida de la extracción avanzada anterior: un recibo D ausente bloquea el cursor de aprendizaje semántico. No forma parte del alcance corregido de las fases 1/2 y no se inicia aquí. La base unificada deja el orden de admisión, la generación, la revisión y el documento por fuente listos para que 3A convierta R0-04 en aceptación sin mantener otra autoridad.

## Inventario de archivos

- Fase 1 corregida: `docs/redesign/PHASE1_CORRECTIONS.md`, `lib/chat-turn-presentation.ts`, `lib/chat-operations.ts`, `app/api/chat/route.ts`, `app/api/chat/operations/reconcile/route.ts`, `migrations/042_*`, `tests/chat-turn-presentation-focused.test.cjs`, `tests/chat-turn-presentation-corrective-focused.test.cjs`.
- Fase 2 corregida: `docs/redesign/PHASE2_CORRECTIONS.md`, `lib/narrative-memory.ts`, `lib/narrative-memory-schema.ts`, `lib/conversation-projection.ts`, `lib/conversation-projection-schema.ts`, `lib/visual-context-state.ts`, `lib/chat-mode-context.ts`, `lib/operational-recovery-lanes.ts`, `app/api/chat/route.ts`, `app/api/narrative-memory/route.ts`, `components/NarrativeMemoryPanel.tsx`, `migrations/043_*`, `tests/phase2-corrections-focused.test.cjs`, `tests/conversation-projection-focused.test.cjs`.
- Captura y matriz: `tests/helpers/phase0-baseline-harness.cjs`, `tests/helpers/phase2-unified-fixture.cjs`, `tests/redesign-phase-0/capture-phase2-candidate.cjs`, `tests/redesign-phase-0/candidate.test.cjs`, `tests/redesign-phase-0/baseline.test.cjs`, `tests/fixtures/redesign-phase-0/baseline-v1.json`, `tests/fixtures/redesign-phase-0/baseline-phase2-candidate-v1.json`, `tests/fixtures/redesign-phase-0/regression-matrix-v1.json`.
