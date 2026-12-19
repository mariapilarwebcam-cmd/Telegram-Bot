# Fase 0 — Línea base de la ruta normal de chat

**SHA base:** `53a5899b1cbc38992aeb14778bd4e873208038d2`
**Rama:** `work/conversational-core-redesign`
**Captura versionada:** `tests/fixtures/redesign-phase-0/baseline-v1.json` (141 039 bytes, 6 casos × 3 turnos)
**Reproducir:** `node tests/redesign-phase-0/capture-baseline.cjs` (comprueba) o `node tests/redesign-phase-0/capture-baseline.cjs --write` (regenera)
**Prueba:** `node tests/redesign-phase-0/baseline.test.cjs`

## Qué se ejecutó

Cada caso parte de una base SQLite sintética nueva, con las migraciones locales ya existentes (`001`, `009`, `010`, `017`, `029`; `038` en el turno adquirido), y llama a `POST /api/chat` con el handler real y los módulos reales de prompt, política de recursos, memoria narrativa, escena y parseo auxiliar. El `fetch` simulado recibe el cuerpo de la petición y devuelve una respuesta fija. El arnés compartido también sustituye la consulta inicial de suscripción, varias lecturas auxiliares y las dependencias comerciales. La reserva vuelve a comprobar la suscripción en SQLite. El cargador bloquea el acceso externo.

Las seis combinaciones son `ES/EN × {gratuito recurrente, turno con unidades adquiridas, VIP}`. Se llama al perfil `recurring_free` según la clasificación real de `economicProfile` (cuenta de 30 días, sin compras), al turno adquirido como el mismo perfil económico con un débito de `acquired_message_balance` que activa memoria avanzada y a VIP con una suscripción activa sintética. Cada conversación tiene tres turnos:

1. `Hola. Ahora estamos en la biblioteca. Me gusta el jazz.` / su equivalente EN.
2. `¿Qué te parece la novela que estoy leyendo?` / EN.
3. `¿Qué recuerdas de mí?` / EN.

La respuesta sintética es `*Sonrío despacio.* Claro, Alex. Te escucho con calma.` en ES y `*I smile slowly.* Of course, Alex. I'm listening.` en EN. No contiene apéndices D/F/V. El retardo del productor simulado es de 15 ms por llamada; es una latencia artificial, no una medición del proveedor.

## Resultados por perfil

Valores de la captura versionada. `prompt` es el system prompt efectivo; `hist.` son filas de historial enviadas además del mensaje actual; los tokens son la estimación del proyecto `ceil(bytes UTF-8 / 3)` con la sobrecarga de mensajes, no tokens facturados. `SQL` cuenta llamadas a `execute` sobre el cliente instrumentado y sus transacciones. Incluye un `INSERT OR IGNORE` del arnés por turno VIP y excluye las consultas reemplazadas por los dobles, las consultas de inspección posteriores y las sentencias internas de SQLite. Los contadores describen este recorrido sintético. `request_to_response` mide hasta que el handler devuelve la respuesta, `response_to_json` mide su lectura y `sql_ms` acumula el tiempo de las llamadas SQL instrumentadas. Los 15 ms del proveedor son un retardo configurado. La duración hasta la respuesta ya incluye esa espera y no se suma de nuevo. Los tiempos locales son informativos y quedan fuera de la comparación de reproducibilidad.

| Caso | Perfil / evidencia | Memoria avanzada | Prompt T1/T2/T3 (chars) | Hist. T1/T2/T3 (filas) | Tokens est. T1/T2/T3 | Máx. visible T1/T2/T3 | Llamadas | SQL lect./escrit./tx | ms totales |
|---|---|---:|---|---|---|---:|---:|---|---:|
| ES gratuito recurrente | `recurring_free` / `no_purchase_history` | No | 3685 / 3672 / 3672 | 0 / 2 / 4 | 1275 / 1312 / 1347 | 220 / 143 / 143 | 3 | 128 / 33 / 14 | 937.728 |
| EN gratuito recurrente | `recurring_free` / `no_purchase_history` | No | 3376 / 3360 / 3360 | 0 / 2 / 4 | 1148 / 1183 / 1218 | 220 / 143 / 143 | 3 | 128 / 33 / 14 | 687.579 |
| ES turno con unidades adquiridas | `recurring_free` / `no_purchase_history` | Sí (unidades) | 4103 / 4220 / 4220 | 0 / 2 / 4 | 1414 / 1495 / 1529 | 220 / 143 / 143 | 3 | 148 / 37 / 15 | 561.207 |
| EN turno con unidades adquiridas | `recurring_free` / `no_purchase_history` | Sí (unidades) | 3794 / 3903 / 3903 | 0 / 2 / 4 | 1287 / 1364 / 1399 | 220 / 143 / 143 | 3 | 148 / 37 / 15 | 645.188 |
| ES VIP | `vip` / `existing_active_subscription` | Sí | 4103 / 4220 / 4220 | 0 / 2 / 4 | 1414 / 1495 / 1529 | 650 / 423 / 423 | 3 | 148 / 31 / 15 | 507.663 |
| EN VIP | `vip` / `existing_active_subscription` | Sí | 3794 / 3903 / 3903 | 0 / 2 / 4 | 1287 / 1364 / 1399 | 650 / 423 / 423 | 3 | 148 / 31 / 15 | 579.606 |

En los cuatro casos con memoria avanzada, el turno 1 deja exactamente el hecho `Me gusta el jazz.` / `I like jazz.` confirmado y el turno 3 lo incluye en el prompt. En gratuito recurrente no hay lectura ni escritura de memoria avanzada: el hecho no se guarda y el prompt no lo contiene. Esto refleja el comportamiento actual, no el objetivo de la fase 2.

## Petición efectiva al modelo

En los 18 turnos la petición capturada es equivalente en configuración:

- endpoint: `https://openrouter.ai/api/v1/chat/completions`;
- modelo solicitado: `deepseek/deepseek-v4-flash-0731` (sin fallback en el stub);
- estilo conversacional: `immersive`;
- `temperature`: `0.85`;
- `reasoning.enabled`: `false`;
- proveedor solicitado: `sort=price`, `allow_fallbacks=false`;
- `max_tokens` y `max_visible_chars`: los calcula la ruta para el perfil y la longitud (ver JSON por turno);
- `provider_reported_input`/`provider_reported_output`: `null`, porque el stub no inventa `usage`; `reported_cost_usd` es `null`.

El JSON versionado guarda para cada turno el system prompt completo, el historial exacto de mensajes del proveedor, su hash SHA-256, longitudes, tokens estimados, respuesta, identificadores de operación y mensajes, estado de la operación, modo de financiación, política de recursos, estado de aprendizaje, contadores SQL por tipo y desglose de tiempos locales. El hash del prompt y los mensajes son deterministas: la captura usa UUID de operación/nonces deterministas de fixture y la prueba compara todos los campos estables.

## Reproducibilidad y límites

- **Comprobación ejecutada:** `node tests/redesign-phase-0/capture-baseline.cjs` → los campos deterministas coinciden con el JSON versionado; `node tests/redesign-phase-0/baseline.test.cjs` → 1/1 prueba aprobada.
- Los tiempos y la latencia simulada son informativos. La prueba no los compara para evitar falsos negativos por la carga de la máquina.
- La línea base acredita el contrato de la ruta y los textos exactos del prompt en este SHA con transporte simulado. **No** mide calidad narrativa, cumplimiento real de D/F/V, tokens facturados, latencia del proveedor ni coste real.
- La captura no crea ofertas comerciales ni invoca generación multimedia. El importe de la reserva y los saldos quedan registrados en el JSON (`remaining_bonus_gems`, modo, unidades y perfil); no se usaron credenciales ni servicios externos.
- La prueba de la línea base usa una base nueva por caso y limpia sus conexiones al terminar. Cualquier cambio futuro de prompt, modelo, política, memoria o SQL debe venir acompañado de una revisión explícita del diff de esta captura.
