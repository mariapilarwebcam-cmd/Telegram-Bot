# Fase 0 — Matriz de regresión y aceptación

**Fuente estructurada:** `tests/fixtures/redesign-phase-0/regression-matrix-v1.json`
**Fixtures ejecutables:** `tests/redesign-phase-0/known-regressions.test.cjs`, `tests/redesign-phase-0/baseline.test.cjs`
**SHA base:** `53a5899b1cbc38992aeb14778bd4e873208038d2`

## Cómo leer la matriz

- **`known_regression`** — el test ejecutable **pasa porque reproduce el defecto actual**. No significa que el comportamiento sea aceptable; es la evidencia congelada que las fases posteriores deben hacer fallar (y actualizar) al corregirlo.
- **`pending_acceptance`** — el escenario exige el rediseño y todavía no existe la infraestructura necesaria para probarlo de extremo a extremo. El criterio de aceptación queda escrito en el JSON para la fase indicada.
- **`baseline_guard`** — comportamiento actual que la fase 0 congela para detectar cambios no revisados.

## Matriz mínima

| ID | Escenario | Estado en el SHA base | Fase que lo cierra | Evidencia ejecutable |
|---|---|---|---|---|
| R0-01 | Oferta seguida de reapertura / historial comercial | `known_regression`: la preparación persiste una oferta activa y deja un sufijo en el historial que `immersiveTurnText` excluye al reabrir | 1 | `known regression R0-01…` |
| R0-02 | Corrección de preferencia con cambio de atributo | `known_regression`: «café con azúcar» y «café sin azúcar» quedan ambos confirmados y en el prompt | 2 | `known regression R0-02…` |
| R0-03 | Alta manual de memoria («Recordar») | `known_regression`: el alta manual con `source:0` se guarda pero el selector inmersivo solo admite el límite | 2 | `known regression R0-03…` |
| R0-04 | D ausente seguido de evidencia válida | `known_regression`: la primera fuente sin recibo completo bloquea el cursor y la evidencia válida posterior no se aplica | 3A | `known regression R0-04…` |
| R0-05 | Replay tras interrupción con estado comercial | `known_regression`: conserva diálogo y débito único mientras la recuperación omite la invitación y tarjeta de la oferta persistida | 1 | `known regression R0-05…` |
| R0-06 | Desaparición de escena por `feedbackFloor` | `known_regression`: la novena valoración con capacidad recurrente 8 avanza el piso y borra la ubicación recuperada | 2 | `known regression R0-06…` |
| R0-07 | Trabajo diferido fuera de orden | `pending_acceptance`: no existe todavía cola durable ni fencing de trabajos | 2 y 3A | criterio en el JSON |
| R0-08 | Revocación o borrado con trabajo pendiente | `pending_acceptance`: no existe cola durable; `applyBatch` cubre solo su compatibilidad antigua | 2 y 3A | criterio en el JSON |
| R0-09 | Nivel alto con historial frío o mínimo | `known_regression`: con 89 mensajes neutros antiguos y sin historial asistente, el nivel 5 añade «Vínculo profundo» y avance de etapa | 2 y 3A | `known regression R0-09…` |
| R0-10 | Vínculo alto ante una negativa o límite | `pending_acceptance`: falta el vínculo nuevo separado del contador; no se puede validar aún la negativa con vínculo alto persistente | 2 y 3A | criterio en el JSON |
| R0-11 | Oferta entre preautorización y publicación atómica | `pending_acceptance`: no hay reserva verificable ni publicación atómica de invitación y tarjeta; la oportunidad se prepara después de publicar | 1 y 4A | criterio y subcasos en el JSON |
| G0-01 | Seis recorridos sintéticos de línea base | `baseline_guard`: ruta real, seis combinaciones, prompt/historial/tokens/SQL/tiempos capturados | 0 | `phase 0 baseline…` |

Los nombres completos de test y los criterios de aceptación de cada fila están en el JSON versionado. `R0-11` incluye los subcasos de caducidad, revocación/negativa y aceptación concurrente entre autorización y publicación.

## Resultado ejecutado en la fase 0

```text
node tests/redesign-phase-0/known-regressions.test.cjs
# tests 7 / pass 7 / fail 0

node tests/redesign-phase-0/baseline.test.cjs
# tests 1 / pass 1 / fail 0

node tests/redesign-phase-0/capture-baseline.cjs
deterministic baseline fields match the checked-in snapshot
```

Siete regresiones conocidas reproducidas con proveedor simulado; una guarda de línea base aprobada. **Las cuatro filas de aceptación pendiente no se declaran aprobadas**: se implementan y prueban en las fases 1, 2, 3A y 4A. La fase 0 no corrige ninguna de las regresiones conocidas porque eso cambiaría comportamiento productivo.

## Cómo usar la matriz al cerrar una fase posterior

1. Hacer que el fixture de la fila falle contra el comportamiento defectuoso (o convertir el criterio pendiente en un test de aceptación con su fixture real).
2. Implementar el cambio mínimo del contrato correspondiente.
3. Actualizar el test para afirmar el comportamiento aceptado y cambiar el estado de la fila a `accepted`/`baseline_guard` en el JSON, conservando el escenario y su trazabilidad.
4. Revisar el diff de la línea base si cambió prompt, modelo, política, SQL o presupuesto.
5. Si un test de regresión existente cambia, justificar el cambio con el contrato y no limitarse a actualizar la expectativa.
