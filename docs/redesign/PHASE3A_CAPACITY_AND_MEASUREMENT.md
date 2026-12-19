# Fase 3A — capacidad, saturación y medición separada

Este documento describe el comportamiento efectivo del ejecutor existente. No cambia la arquitectura ni activa la extracción auxiliar: `CONVERSATION_SEMANTIC_LEARNING` sigue sin valor por defecto.

## Límite efectivo

- `runConversationLearning` procesa como máximo **3 jobs por invocación** (`lib/conversation-learning-jobs.ts`, bucle `index<3`; como máximo tres llamadas al extractor).
- La lane `conversation_learning` es `afterCore` y solo se ejecuta desde `runRecovery` en `app/api/cron/payment-reconciliation/route.ts`.
- Esa ruta tiene programación **`*/5 * * * *`** en `vercel.json`: una invocación cada cinco minutos, no cada minuto.
- Tras una ejecución correcta, `finishJob` programa la siguiente ejecución de la lane para `now+60 s`. El siguiente tick del cron ya está a cinco minutos, por lo que el límite superior teórico es:

  **3 jobs / 5 min = 36 jobs/hora = 864 jobs/día**, sólo si cada tick se ejecuta, el presupuesto deja al menos un segundo después de las lanes núcleo y las tres extracciones terminan dentro del presupuesto de ocho segundos.

El límite real puede ser menor por latencia del proveedor, terminaciones del ejecutor, trabajos diferidos por intentos fallidos o lane núcleo que agote el tiempo. La captura sintética **no** acredita este rendimiento real.

Con más de 36 fuentes candidatas por hora de forma sostenida la cola crece. No hay descarte silencioso: cada fila pendiente permanece en `conversation_learning_jobs`; `conversationLearningHealth` informa `pending`, `oldest_seconds`, `exhausted`, `age_alert` a partir de 1800 s y el cron registra `candidate_age_exceeded`.

## Saturación, antigüedad e intentos

- Un job nuevo entra `pending` con `next_at=0`. La selección atiende primero correcciones/límites (`priority`) y, a partir de diez minutos, prioriza los más antiguos por `source_id`.
- Un trabajo diferido (`next_at` futuro) no impide seleccionar otro job que sí esté vencido.
- Cada intento incrementa `attempts` antes de llamar al extractor. Ante una excepción se programa `next_at=epoch(60×2^(attempts−1))`, es decir, aproximadamente 60 s, 120 s y 240 s tras los tres primeros fallos. El cuarto fallo deja `status='exhausted'`, `finished_at` y `attempts=4`; no se borra ni se oculta.
- La programación de éxito es de 60 s a nivel de lane; el cron de cinco minutos domina el límite efectivo indicado arriba.
- Los contadores de salud y el cron incluyen `exhausted`; además de `candidate_age_exceeded`, el cron registra `candidates_exhausted` si hay algún candidato agotado. El historial canónico y la fila de job conservan la trazabilidad, pero no citas en la cola.

## Recuperación segura de un candidato agotado

No existe ruta pública de administración. Un operador con acceso interno controlado puede llamar a `requeueExhaustedConversationLearning(db, operationId)` desde un proceso de mantenimiento (no desde el chat):

```ts
const { requeueExhaustedConversationLearning } = await import('./lib/conversation-learning-jobs')
if (!await requeueExhaustedConversationLearning(db, operationId)) throw new Error('not_exhausted')
```

La función cambia únicamente un job `exhausted` a `pending`, reinicia `attempts`, `next_at`, `lease`, `finished_at` y sus contadores de resultado. No modifica el texto canónico ni el `mode`, `epoch`, `source_id` o `admitted_order`. En la siguiente ejecución `sourceForJob` vuelve a verificar publicación, contenido canónico, admisión aplicada, consentimiento habilitado/no pausado, generación vigente y redacción/supresión. Un job que ya no es válido termina `stale` o `rejected`; nunca se aplica por copiar datos de la cola. No se debe reintentar con SQL ad hoc ni reactivar un `mode` distinto sin revisar el entorno.

## Medición separada para la validación real

La captura de fase 4B contabiliza **18 inferencias conversacionales simuladas** (tres por cada uno de los seis casos). No ejecuta el trabajador auxiliar, por lo que las extracciones auxiliares son **0 en esa captura** y no deben sumarse a los 18 como si fueran conversacionales. El coste auxiliar sólo aparece cuando el trabajador procesa jobs.

Para la validación autorizada futura:

1. **Conversacional:** contar las operaciones de chat publicadas y su `metadata_json.text_usage`/usage registrado; una llamada por turno. Excluir explícitamente los registros `[conversation-learning-usage]`.
2. **Auxiliar:** `lib/ai.ts` emite ahora `[conversation-learning-usage]` con `kind:'auxiliary'`, modelo, latencia y `onUsage` del extractor. Contar esas entradas por job/attempt; no incluir sus tokens en la estimación de conversación.
3. **Cola:** usar `conversationLearningHealth` (candidates, seen, verified, legacy, overlap, promoted, pending, exhausted, oldest_seconds, p95_seconds, age_alert) y los estados de `conversation_learning_jobs` (attempts, status, next_at, promoted).
4. Registrar las tres métricas por separado y por perfil: inferencias conversacionales, inferencias auxiliares y jobs encolados/procesados/agotados. La activación de `active` queda desaconsejada si la demanda supera de forma sostenida el límite de 36 jobs/hora sin ampliar capacidad o cambiar la frecuencia con aprobación explícita.
