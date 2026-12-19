# Fase 4B — validación integrada del rediseño conversacional

## Alcance local

La matriz `tests/fixtures/redesign-phase-0/regression-matrix-v1.json` vincula los trece casos originales a pruebas ejecutables. Los recorridos finales reutilizan la ruta real de chat, SQLite sintético y los tres perfiles de acceso en español e inglés. La prueba integrada de oferta usa también los escritores reales de proyección y presentación, el procesamiento de un candidato y el replay de ese turno. Se conserva el mismo modelo. Ni las respuestas ni la extracción de prueba usan un proveedor real.

| Caso | Fase 0 (tokens · SQL · ms) | Cierre de fases 1/2 | Fase 4B con aprendizaje activo |
| --- | --- | --- | --- |
| ES gratuito recurrente | 1275/1312/1347 · 128/33/14 · 937.728 | 1195/1272/1306 · 174/49/21 · 741.798 | 1195/1272/1306 · 180/49/21 · 551.822 |
| EN gratuito recurrente | 1148/1183/1218 · 128/33/14 · 687.579 | 1074/1146/1181 · 174/49/21 · 725.830 | 1074/1146/1181 · 180/49/21 · 377.540 |
| ES adquirido | 1414/1495/1529 · 148/37/15 · 561.207 | 1976/2053/2088 · 189/52/21 · 984.007 | 1837/1914/1949 · 195/52/21 · 369.014 |
| EN adquirido | 1287/1364/1399 · 148/37/15 · 645.188 | 1855/1928/1963 · 189/52/21 · 742.037 | 1716/1789/1824 · 195/52/21 · 356.215 |
| ES VIP | 1414/1495/1529 · 148/31/15 · 507.663 | 1976/2053/2088 · 189/46/21 · 653.576 | 1837/1914/1949 · 195/46/21 · 400.231 |
| EN VIP | 1287/1364/1399 · 148/31/15 · 579.606 | 1855/1928/1963 · 189/46/21 · 629.965 | 1716/1789/1824 · 195/46/21 · 388.924 |

Los tokens de entrada son estimaciones por turno. El SQL cuenta lecturas, escrituras y transacciones de los tres turnos de cada caso. Cada captura hace 18 llamadas síncronas simuladas. En el perfil adquirido, la unidad da acceso a memoria avanzada. El débito de la conversación sigue el orden de financiación vigente y usa bono en estos fixtures. Los seis casos conservan exactamente el modo de financiación y las unidades del cierre anterior. Frente al cierre de fases 1 y 2 hay seis lecturas adicionales por caso y 139 tokens estimados menos por turno avanzado al retirar D. Los guiones de la línea base usan declaraciones deterministas. El recorrido separado de 4A aporta la verificación con oferta, llamadas auxiliares y replay. Las muestras de tiempo se conservan con sus valores observados y se excluyen del cotejo reproducible.

La captura final está en `tests/fixtures/redesign-phase-0/baseline-phase4-candidate-v1.json`. Conserva la medida, el contrato de financiación y una huella de los prompts efectivos y demás campos estables. Se reproduce con el Node 22 local y `node tests/redesign-phase-0/capture-phase4-candidate.cjs`. Los artefactos de fase 0 y del cierre de fases 1/2 quedan disponibles para comparación.

La cifra histórica «43 integradas / 9 económicas» no tenía un manifiesto que la reprodujera. Tras la auditoría final se sustituye por `tests/redesign-phase-0/run-final-validation.ps1`, que ejecuta exactamente las suites listadas en `tests/fixtures/redesign-phase-0/final-validation-manifest-v1.json` y escribe `final-validation-report-v1.json`. El resultado ejecutado es **13 suites integradas · 77/77 pruebas** y **3 suites económicas · 70/70**, sin `todo`; sólo se acredita lo contado por ese runner. La captura de fase 2 terminó con `0xC0000005` en una de las tandas simultáneas. Las capturas 042/043 y 042/043/044 pasaron juntas al repetirlas secuencialmente (3/3). TypeScript y la verificación de integridad quedaron correctos.

El runner reintenta una sola vez, en un proceso nuevo, exclusivamente la terminación nativa de Node `0xC0000005` (código `-1073741819`) sin salida TAP; nunca reintenta un fallo de prueba. Esta condición se observó intermitentemente también al repetir la captura candidata. B-01 permanece pospuesto.

## Verificación de migraciones y vuelta atrás

042 y 043 validan prerequisitos y esquema de presentación y proyección. 044 añade la cola de aprendizaje mediante su propio preflight, instalación y verificación. En una base local se reproducen esquemas ausentes, incompatibles e instalación válida. El modo apagado conserva el diálogo, las correcciones y el modelo anterior de extracción. El apagado de las ofertas espontáneas detiene nuevas publicaciones de esa modalidad y conserva la vía explícita y los derechos adquiridos. Los casos de expiración, recuperación y competencia se comprueban antes de habilitar ambas modalidades.

La capacidad efectiva, la saturación, el agotamiento y la medición separada de inferencias conversacionales y auxiliares se detallan en `PHASE3A_CAPACITY_AND_MEASUREMENT.md`. El límite superior actual es 3 jobs por tick de un cron de cinco minutos (36/hora); no debe activarse escritura real por encima de esa demanda sin revisar el presupuesto o la frecuencia.

## Protocolo para una validación autorizada en Telegram

1. Usar un entorno de validación autorizado con cuentas de prueba, copias controladas e inventario de prueba. Registrar SHA, preflight y verify de 042/043/044, idioma, perfil, configuración y muestra de arranque. Mantener apagada la oferta espontánea.
2. Comparar a ciegas la respuesta del candidato y la base con guiones equivalentes para las 72 identidades en ES/EN. Cubrir primer saludo, preguntas directas, tema no relacionado con el personaje, cambio de tema, actividad compartida, relación fría en nivel alto y límites ante vínculo alto. Puntuar identidad, naturalidad, repetición, iniciativa, continuidad, consentimiento y prominencia comercial. Identificar el personaje y el tramo de diálogo cuando se proponga ajustar una voz.
3. Activar primero extracción en comparación. Etiquetar las declaraciones esperadas y cruzar por fuente las omisiones, promociones incorrectas, cobertura, precisión y recall. Revisar llamadas auxiliares por turno, antigüedad, agotados y p95 de cola. Verificar el objetivo inicial de diez minutos y la señal a treinta minutos. Pasar a escrituras solo después de evaluar ese resultado con la aprobación de activación correspondiente.
4. En cada perfil, editar una preferencia con otra del mismo tema, olvidar un tramo, pausar y reactivar, y reproducir un trabajo pendiente. Comprobar en Telegram que solo permanece la evidencia vigente, que el diálogo reabierto es idéntico y que el inventario, gemas y derechos siguen el contrato. Usar identificadores de operación y datos de prueba para reconciliar las observaciones.
5. Validar la foto explícita con la función espontánea apagada. Después, en el entorno de prueba, verificar una llegada elegible, stock ausente o agotado, preferencias revocadas, caducidad, reenvío y aceptación simultánea. Comparar el diálogo con la foto y la tarjeta visibles. Verificar que el precio, el derecho y el débito quedan asociados al único resultado. Repetir la reapertura después de desactivar y de expirar la oferta.
6. Medir tiempos reales de respuesta, tokens informados por el proveedor, SQL, cola auxiliar y costes por perfil. Registrar resultados y el modo aprobado de cada interruptor. Conservar apagada la opción espontánea si falla coherencia, elegibilidad, privacidad o idempotencia. Conservar la extracción en comparación mientras falten resultados satisfactorios.

## Bloque de publicación

El cierre técnico local prepara el candidato para la auditoría independiente. La calidad real de las conversaciones, la calibración de la extracción, el coste del proveedor y la experiencia en Telegram siguen pendientes. Se conservan como evidencia histórica los fallos comerciales reproducidos en `ac409b5`, el fallo de entorno de la prueba atómica de 032 reproducido en `85deac9` y la huella antigua de la suite de personalidades reproducida en `7f7e7f1`.
