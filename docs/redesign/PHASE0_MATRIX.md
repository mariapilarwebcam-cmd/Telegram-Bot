# Fase 0 — Matriz de regresión y aceptación

**Fuente estructurada:** `tests/fixtures/redesign-phase-0/regression-matrix-v1.json`
**Estado:** actualizada tras la auditoría final y sus correcciones focalizadas (19/12/2026).
**Base original de la matriz:** `53a5899b1cbc38992aeb14778bd4e873208038d2`.

## Cómo leer la matriz

- **`accepted`** — el defecto histórico está corregido y una prueba ejecutable del candidato verifica el comportamiento aceptado.
- **`baseline_guard`** — guarda de línea base: G0-01 conserva la captura histórica de fase 0; G0-02 verifica la captura candidata con 042/043/044.
- **`known_regression` / `pending_acceptance`** — estados retirados de esta matriz: las trece filas están cubiertas por `accepted` o `baseline_guard`.

## Estado actual

| ID | Escenario | Estado | Evidencia ejecutable |
| --- | --- | --- | --- |
| R0-01 | Oferta seguida de reapertura / historial comercial | `accepted` | `tests/chat-turn-presentation-focused.test.cjs` |
| R0-02 | Corrección de preferencia con cambio de atributo | `accepted` | `tests/conversation-projection-focused.test.cjs` |
| R0-03 | Alta manual de memoria («Recordar») | `accepted` | `tests/conversation-projection-focused.test.cjs` |
| R0-04 | D ausente seguido de evidencia válida | `accepted` | `tests/conversation-learning-focused.test.cjs` (off/compare/active) y recuperación en `known-regressions.test.cjs` |
| R0-05 | Replay tras interrupción con estado comercial | `accepted` | `tests/chat-turn-presentation-focused.test.cjs` |
| R0-06 | Desaparición de escena por `feedbackFloor` | `accepted` | `tests/conversation-projection-focused.test.cjs` |
| R0-07 | Trabajo diferido semántico fuera de orden | `accepted` | `tests/conversation-learning-focused.test.cjs` |
| R0-08 | Revocación o borrado con trabajo pendiente | `accepted` | `tests/conversation-projection-focused.test.cjs` |
| R0-09 | Nivel alto con historial frío o mínimo | `accepted` | `tests/conversation-projection-focused.test.cjs` |
| R0-10 | Vínculo alto ante una negativa o límite | `accepted` | `tests/conversation-projection-focused.test.cjs` |
| R0-11 | Oferta espontánea, publicación y aceptación posterior | `accepted` | `tests/spontaneous-photo-focused.test.cjs` |
| G0-01 | Línea base histórica de fase 0 | `baseline_guard` | `tests/redesign-phase-0/baseline.test.cjs` (hash congelado) |
| G0-02 | Captura final con 042/043/044 y consentimiento activo | `baseline_guard` | `tests/redesign-phase-0/phase4-candidate.test.cjs` |

Los nombres exactos de los tests y los criterios están en el JSON versionado. `tests/redesign-phase-0/matrix.test.cjs` comprueba que cada fila apunte a un test ejecutable y que R0-04 cubra sus tres modos. El manifiesto reproducible y sus recuentos están en `tests/redesign-phase-0/run-final-validation.ps1`, `tests/fixtures/redesign-phase-0/final-validation-manifest-v1.json` y `final-validation-report-v1.json`.

## Capturas

- `tests/fixtures/redesign-phase-0/baseline-v1.json`: **histórica, sin modificar**; 141 039 bytes y SHA-256 `c3b18f10e2e97eed484f81ddbb0096796d6058ab99971462f3a48e999cc2782c`.
- `tests/fixtures/redesign-phase-0/baseline-phase2-candidate-v1.json`: candidato con 042/043 y memoria consentida en los seis casos; comparación determinista y tiempos locales sintéticos, sin resta de contadores.
- `tests/fixtures/redesign-phase-0/baseline-phase4-candidate-v1.json`: captura final con 042/043/044 y aprendizaje activo.

Resultado del manifiesto final: 13 suites integradas con **77/77** pruebas y 3 suites económicas con **70/70**, sin `todo`; matriz 2/2. El detalle reproducible está en `final-validation-report-v1.json` y en `REDESIGN_PROGRESS.md`.
