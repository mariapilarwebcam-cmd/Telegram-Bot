# Fase 0 — Inventario de fixtures y evidencia

**Entorno local verificado:** Node `v22.24.0` en `.local-test-tmp/node22/extracted/node-v22.24.0-win-x64/node.exe`; dependencias raíz del lockfile y `jsdom` de `tests/tooling` ya instalados. No se repitieron instalaciones.

## Fixtures existentes reutilizados

| Fixture existente | Uso en fase 0 |
|---|---|
| `tests/helpers/chat-operations-harness.cjs` | `setup`/`route` reales sobre SQLite sintético y transporte simulado; base de los seis recorridos y de R0-01, R0-05 y R0-09. |
| `tests/helpers/crypto-invoice-harness.cjs`, `tests/helpers/stars-local-sqlite.cjs` y `tests/helpers/ton-gem-integration.test.cjs` | Esquema económico, conexión libSQL local aislada, cierre controlado y prohibición de otra red. Reutilizados indirectamente por `chat-operations-harness`. |
| `tests/helpers/phase2-learning-fixture.cjs` | Base SQLite con migraciones 018/029/033 y `publish`/`activate`; usada por R0-02 a R0-06. |
| `tests/helpers/narrative-memory-harness.cjs` | Loader TypeScript/CommonJS en memoria para módulos reales; `fetch` lanza por defecto. |
| `tests/helpers/phase2-integrated-fixture.cjs` / `tests/helpers/narrative-memory-harness.cjs` (`loader`, `fixture`) | No se creó un runtime nuevo: los módulos productivos se cargan con el loader ya existente. |
| `tests/helpers/commercial-disabled.cjs`, `tests/helpers/content-policy.cjs`, `tests/helpers/character-catalog.cjs` | Dobles ya disponibles; no se añadieron nuevos dobles productivos. |
| `tests/tooling/package.json` (`jsdom` 26.1.0) | Herramienta aislada ya instalada para pruebas de UI; la fase 0 no necesita DOM para sus fixtures nuevos y no añade dependencias. |

No se modificó ninguno de esos archivos existentes.

## Fixtures y artefactos nuevos

| Archivo | Propósito |
|---|---|
| `tests/helpers/phase0-baseline-harness.cjs` | Ejecuta la ruta real `POST /api/chat` con los seis casos y el stub de transporte; instala migraciones locales de prueba, instrumenta SQL y tiempos por turno. No contiene lógica productiva. |
| `tests/redesign-phase-0/capture-baseline.cjs` | Comprueba o regenera la captura versionada. |
| `tests/fixtures/redesign-phase-0/baseline-v1.json` | Línea base histórica congelada de fase 0: prompts, historial, tokens estimados, modelo/modo, operaciones publicadas, contadores SQL y tiempos locales por turno. |
| `tests/fixtures/redesign-phase-0/baseline-phase2-candidate-v1.json` | Captura candidata con 042/043 y consentimiento activo en los seis casos; no sustituye ni altera la captura histórica. |
| `tests/helpers/phase2-unified-fixture.cjs` | Fixture de aceptación con autoridad unificada, migraciones 042/043, recuperación y opción de tablas legadas para importación. |
| `tests/redesign-phase-0/baseline.test.cjs` | Prueba ejecutable de reproducibilidad e invariantes de los seis casos. |
| `tests/redesign-phase-0/known-regressions.test.cjs` | Siete pruebas ejecutables que reproducen los defectos actuales R0-01, R0-02, R0-03, R0-04, R0-05, R0-06 y R0-09. |
| `tests/fixtures/redesign-phase-0/regression-matrix-v1.json` | Matriz estructurada de regresión y aceptación con estado, fase, fixture y criterio. |
| `tests/redesign-phase-0/matrix.test.cjs` | Valida el contrato de la matriz, la cobertura mínima y marca las aceptaciones pendientes como `todo`. |
| `tests/redesign-phase-0/static-boundaries.test.cjs` | Comprueba que el candidato corregido conserva por hash todos los archivos productivos, de configuración y migraciones revisados. |
| `docs/redesign/PHASE0_CONTRACTS.md` | Contratos definitivos: canon, propiedad, orden, oferta y memoria/relación. |
| `docs/redesign/PHASE0_BASELINE.md` | Informe reproducible de la línea base. |
| `docs/redesign/PHASE0_MATRIX.md` | Lectura de la matriz. |
| `docs/redesign/PHASE0_FIXTURES.md` | Este inventario. |
| `REDESIGN_PROGRESS.md` | Estado verificable de la fase 0 y siguiente acción. |

## Aislamiento y seguridad de los fixtures

- Cada ejecución usa SQLite sintético en un temporal dentro del repositorio (`.local-test-tmp`). No se usan credenciales ni bases reales.
- El proveedor es un `fetch` simulado que devuelve una respuesta fija y cuenta exactamente una llamada por turno. El loader existente lanza `Network forbidden` si algún módulo intenta otra red. No se ejecutaron inferencias reales ni se llamó a generación multimedia.
- Las pruebas y la captura no crean derechos de foto, no consumen gemas reales, no envían mensajes ni ejecutan migraciones remotas.
- En la línea base, el saldo sintético y los modos de financiación quedan reflejados en la captura. Los dosificadores de tiempo son locales y las latencias del proveedor son un retardo simulado de 15 ms por turno.
- La prueba de reproducibilidad ignora solo los tiempos y la latencia simulada; cualquier otro cambio de prompt, historial, tokens, operaciones o contadores SQL hace fallar la prueba.

## Cómo ejecutar las comprobaciones de fase 0

Con el binario de Node 22 indicado arriba (o el mismo Node 22 en `PATH`):

```powershell
node tests/redesign-phase-0/known-regressions.test.cjs
node tests/redesign-phase-0/baseline.test.cjs
node tests/redesign-phase-0/matrix.test.cjs
node tests/redesign-phase-0/static-boundaries.test.cjs
node tests/redesign-phase-0/capture-baseline.cjs
```

Los archivos `.test.cjs` usan `node:test` y se ejecutan directamente; en este entorno el runner con aislamiento por proceso hijo (`node --test`) no es necesario y puede estar restringido por el sandbox. Para una comprobación de las regresiones preexistentes relacionadas se pueden ejecutar además, de forma focalizada, las pruebas existentes citadas en `REDESIGN_PROGRESS.md`.
