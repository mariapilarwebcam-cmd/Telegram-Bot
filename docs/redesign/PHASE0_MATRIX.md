# Fase 0 — Matriz de regresión y aceptación

**Fuente estructurada:** `tests/fixtures/redesign-phase-0/regression-matrix-v1.json`
**Estado:** actualizada tras las correcciones de fases 1 y 2 (19/12/2026).
**Base original de la matriz:** `53a5899b1cbc38992aeb14778bd4e873208038d2`.

## Cómo leer la matriz

- **`accepted`** — el defecto histórico está corregido y una prueba ejecutable del candidato verifica el comportamiento aceptado.
- **`known_regression`** — sigue reproduciéndose un defecto conocido fuera del alcance corregido (R0-04, fase 3A).
- **`pending_acceptance`** — requiere una fase posterior (R0-07 de extracción semántica durable y R0-11 de preautorización de oferta).
- **`baseline_guard`** — guarda de línea base: G0-01 conserva la captura histórica de fase 0; G0-02 verifica la captura candidata con 042/043.

## Estado actual

| ID | Escenario | Estado | Evidencia ejecutable |
| --- | --- | --- | --- |
| R0-01 | Oferta seguida de reapertura / historial comercial | `accepted` | `tests/chat-turn-presentation-focused.test.cjs` |
| R0-02 | Corrección de preferencia con cambio de atributo | `accepted` | `tests/conversation-projection-focused.test.cjs` |
| R0-03 | Alta manual de memoria («Recordar») | `accepted` | `tests/conversation-projection-focused.test.cjs` |
| R0-04 | D ausente seguido de evidencia válida | `known_regression` | `tests/redesign-phase-0/known-regressions.test.cjs` (fase 3A) |
| R0-05 | Replay tras interrupción con estado comercial | `accepted` | `tests/chat-turn-presentation-focused.test.cjs` |
| R0-06 | Desaparición de escena por `feedbackFloor` | `accepted` | `tests/conversation-projection-focused.test.cjs` |
| R0-07 | Trabajo diferido semántico fuera de orden | `pending_acceptance` | criterio en el JSON; la fencing durable de la proyección ya está cubierta |
| R0-08 | Revocación o borrado con trabajo pendiente | `accepted` | `tests/conversation-projection-focused.test.cjs` |
| R0-09 | Nivel alto con historial frío o mínimo | `accepted` | `tests/conversation-projection-focused.test.cjs` |
| R0-10 | Vínculo alto ante una negativa o límite | `accepted` | `tests/conversation-projection-focused.test.cjs` |
| R0-11 | Oferta entre preautorización y publicación atómica | `pending_acceptance` | criterio y subcasos en el JSON (fase 4A) |
| G0-01 | Línea base histórica de fase 0 | `baseline_guard` | `tests/redesign-phase-0/baseline.test.cjs` (hash congelado) |
| G0-02 | Captura candidata con 042/043 y consentimiento activo | `baseline_guard` | `tests/redesign-phase-0/candidate.test.cjs` |

Los nombres exactos de los tests y los criterios están en el JSON versionado. Las pruebas ejecutables de las filas `accepted` viven en la suite indicada; `tests/redesign-phase-0/matrix.test.cjs` comprueba que cada fila apunte a un test existente y deja como `todo` únicamente las dos aceptaciones pendientes.

## Capturas

- `tests/fixtures/redesign-phase-0/baseline-v1.json`: **histórica, sin modificar**; 141 039 bytes y SHA-256 `c3b18f10e2e97eed484f81ddbb0096796d6058ab99971462f3a48e999cc2782c`.
- `tests/fixtures/redesign-phase-0/baseline-phase2-candidate-v1.json`: candidato con 042/043 y memoria consentida en los seis casos; comparación determinista y tiempos locales sintéticos, sin resta de contadores.

Resultados del cierre: matriz 2/2 con 2 `todo`; prueba histórica 1/1; captura candidata 2/2; correcciones de fase 1 5/5; correcciones de fase 2 8/8; proyección 8/8. El detalle de validación está en `REDESIGN_PROGRESS.md`.
