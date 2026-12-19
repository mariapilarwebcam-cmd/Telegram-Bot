# Fase 2 — Memoria consentida y proyección conversacional

`043_conversation_projection.sql` se prepara después de 029 y 042. Se aplica en una transacción de escritura del operador. La existencia de 043 selecciona el nuevo escritor para el chat inmersivo. Durante un cambio de versión se mantienen todos los escritores del mismo worktree en la misma versión.

La fila existente de `narrative_memories` sigue siendo la autoridad para consentimiento, revisión, preferencias, límites y recuerdos consultables. La proyección complementa esa fila con escena, campos visuales, ánimo y estado del plan más reciente. Su clave es usuario y personaje. La transacción de publicación aplica los cambios de proyección y asocia el resultado a la reserva económica existente. Una falla de escritura conserva la respuesta guardada para que el reenvío o el reconciliador vuelva a publicar sin otra inferencia ni otro débito.

El ordinal de admisión es persistente. La aplicación verifica operación, referencias de mensajes, propietario, personaje, generación vigente, revisión y fuente posterior. Una operación antigua que publica tarde conserva su diálogo y se marca obsoleta para la proyección. La pausa, revocación, corrección y borrado invalidan las aplicaciones de generaciones anteriores. `feedbackFloor` sigue acotando valoraciones. El historial ordinario sigue accesible para el usuario bajo las reglas existentes.

La memoria básica acepta declaraciones claras y recuerdos manuales. Se conserva la distinción entre lo propuesto, acordado, cumplido y cancelado. El vínculo usa sucesos con confirmación y acuerdos aceptados, y su lectura comprueba las fuentes publicadas. El ánimo caduca y se reinicia con un cambio de escena. La imagen usa el lugar compartido cuando existe consentimiento. La memoria avanzada y sus campos visuales adicionales siguen sujetos a los derechos vigentes. El máximo de historial recurrente pasa a cuatro intercambios con un presupuesto de 224 tokens estimados y conserva el intercambio más reciente completo si supera el presupuesto.

Los registros históricos conservan sus formatos. El lector importa recibos compatibles de la misma generación antes de la primera escritura. El diálogo nuevo conserva recibos de escena para la lectura anterior durante la reversión. Las correcciones y borrados también rotan la generación de la fila que usa esa versión. La reversión operativa conserva las tablas y requiere coordinar qué versión escribe.

## Comparación sintética

La comparación habilitó el consentimiento en los seis casos, incluido el perfil gratuito recurrente. Los 18 turnos conservaron el modelo, el modo de financiación, las unidades por operación, el saldo de gemas de bonificación y una única llamada simulada por turno. Los tokens son estimaciones. Las consultas SQL son las del arnés.

| Caso | Tokens estimados de entrada T1/T2/T3, fase 0 → fase 2 | Diferencia SQL por conversación, lecturas/escrituras/transacciones |
| --- | --- | --- |
| ES gratuito recurrente | 1275/1312/1347 → 1195/1272/1306 | +41/+13/+4 |
| EN gratuito recurrente | 1148/1183/1218 → 1074/1146/1181 | +41/+13/+4 |
| ES adquirido y ES VIP | 1414/1495/1529 → 1334/1411/1446 | +27/+12/+3 |
| EN adquirido y EN VIP | 1287/1364/1399 → 1213/1286/1321 | +27/+12/+3 |

La muestra usa transporte simulado y respuestas fijas sin apéndices. La latencia, la calidad conversacional, la disponibilidad del proveedor y el coste real quedan pendientes de una validación autorizada.

## Entrada para la fase 3A

Cuando se autorice la fase 3A, convertir R0-04 en la primera prueba de aceptación. Usar dos fuentes canónicas de la misma conversación, con un recibo ausente en la primera y evidencia válida en la siguiente. La segunda debe aplicarse sin cerrar de forma silenciosa la primera. Fijar el caso contra la proyección de 043 antes de implementar el trabajador.

La identidad del trabajo debe incluir operación, usuario, personaje, mensaje fuente, ordinal de admisión, generación y revisión esperada. El escritor debe revalidar la cita literal, la privacidad y la barrera del campo dentro de la misma transacción que aplica el resultado. Los estados pendientes, agotados y obsoletos deben ser consultables. La fase 2 conserva los apéndices vigentes y el comportamiento de R0-04 para la extracción avanzada anterior. Queda pendiente medir el volumen de registros por turno y el coste de los accesos adicionales con carga real autorizada.

## Inventario de archivos por bloque

### Correcciones de fase 0

- `PROJECT_STATE.md`
- `REDESIGN_PROGRESS.md`
- `docs/redesign/PHASE0_BASELINE.md`
- `docs/redesign/PHASE0_CONTRACTS.md`
- `docs/redesign/PHASE0_MATRIX.md`
- `tests/fixtures/redesign-phase-0/regression-matrix-v1.json`
- `tests/helpers/chat-commercial-turn-fixture.cjs`
- `tests/helpers/phase0-baseline-harness.cjs`
- `tests/redesign-phase-0/known-regressions.test.cjs`
- `tests/redesign-phase-0/matrix.test.cjs`

### Fase 1

- `PROJECT_STATE.md`
- `REDESIGN_PROGRESS.md`
- `app/api/character/[id]/route.ts`
- `app/api/chat/operations/reconcile/route.ts`
- `app/api/chat/route.ts`
- `app/chat/[id]/page.tsx`
- `lib/chat-operations.ts`
- `lib/chat-turn-presentation.ts`
- `lib/commercial-audio.ts`
- `lib/commercial-followups.ts`
- `lib/commercial-opportunities.ts`
- `migrations/042_chat_turn_presentation.sql`
- `tests/chat-turn-presentation-focused.test.cjs`
- `tests/helpers/chat-commercial-turn-fixture.cjs`
- `tests/helpers/chat-operations-harness.cjs`
- `tests/helpers/phase0-baseline-harness.cjs`
- `tests/helpers/photo-rights-harness.cjs`
- `tests/redesign-phase-0/baseline.test.cjs`

### Fase 2

- `PROJECT_STATE.md`
- `REDESIGN_PROGRESS.md`
- `app/api/chat/route.ts`
- `app/api/narrative-memory/route.ts`
- `components/NarrativeMemoryPanel.tsx`
- `docs/redesign/PHASE2_PROJECTION.md`
- `lib/ai.ts`
- `lib/character-personalities.ts`
- `lib/chat-mode-context.ts`
- `lib/chat-operations.ts`
- `lib/chat-resource-policy.ts`
- `lib/conversation-projection-schema.ts`
- `lib/conversation-projection.ts`
- `lib/immersive-scene-storage.ts`
- `lib/multimedia-context.ts`
- `lib/narrative-feedback.ts`
- `lib/narrative-learning.ts`
- `lib/narrative-memory-policy.ts`
- `lib/narrative-memory.ts`
- `lib/turbo-visual-context.ts`
- `lib/visual-context-state.ts`
- `migrations/043_conversation_projection.sql`
- `tests/conversation-projection-focused.test.cjs`
- `tests/helpers/phase0-baseline-harness.cjs`
- `tests/redesign-phase-0/baseline.test.cjs`
