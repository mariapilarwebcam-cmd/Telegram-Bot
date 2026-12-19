# Fase 0 — Contratos técnicos del rediseño conversacional

**Base congelada:** `53a5899b1cbc38992aeb14778bd4e873208038d2`
**Rama:** `work/conversational-core-redesign`
**Estado:** contratos de aceptación de la fase 0. No implementan comportamiento productivo; las fases 1, 2, 3A y 4A los harán cumplir.

Este documento fija el vocabulario y las invariantes comprobables del plan definitivo aprobado. Las referencias de código describen el SHA base y sirven para distinguir el comportamiento actual de la aceptación futura.

## 1. Turno canónico, presentación y efectos

1. **Diálogo canónico inmutable.** Un turno publicado son las filas de `conversation_history` enlazadas por `chat_operations.user_message_id` y `chat_operations.assistant_message_id`. Una vez publicadas, su texto y sus identificadores no se modifican. Un reintento con el mismo `request_id` devuelve la misma operación, el mismo diálogo y el mismo consumo.
2. **La presentación vive aparte del diálogo.** Tarjetas, acciones, invitaciones y recordatorios generados por el servidor se vinculan a la operación y al mensaje. Se publican como elementos separados y quedan fuera de la evidencia narrativa. El diagnóstico es interno.
3. **El mensaje publicado fija lo dicho por el personaje.** El texto que forma parte de su mensaje permanece idéntico en la reapertura y en el historial cuando se recupera ese turno. Una invitación escrita por el personaje que compromete una oferta exige su publicación atómica con la tarjeta. La invitación generada por el servidor se conserva en la presentación. El modelo recibe el estado comercial tipado cuando sea relevante.
4. **Lectura sin mutación.** Las proyecciones de historial (selección, formato inmersivo, escena, recuperación) son funciones de lectura. Pueden normalizar la representación, pero no pueden eliminar un hecho visible del turno ni convertir una invitación visible en ausencia de evidencia.
5. **Un solo consumo.** La reserva, el débito y la publicación siguen siendo idempotentes por `request_id` y por la transacción de `chat_operations`. Una interrupción en cualquier punto converge al mismo diálogo, saldo, operación y presentación; nunca a un doble débito ni a una segunda respuesta.

### Casos que fijan este contrato

- `G0-01`: la ruta normal de chat y su consumo quedan congelados en la línea base.
- `R0-01`: hoy la oportunidad comercial añade texto visible a `conversation_history` y la lectura inmersiva lo elimina del prompt siguiente. Debe dejar de ocurrir.
- `R0-05`: hoy un replay posterior a la publicación recupera el diálogo y no duplica el débito, pero pierde la presentación comercial. Debe recuperar ambos.

## 2. Orden canónico, generaciones y fencing

Cada hecho o campo derivado tiene un **origen canónico** y una **generación de consentimiento**.

- **Orden de fuente:** el identificador entero de la fuente publicada (`user_message_id` o `assistant_message_id`) es monótono dentro de la conversación. Un desempate por fecha de admisión no puede sustituir una fuente más nueva por una más vieja.
- **Generación:** la época de consentimiento (`narrative_memories.epoch` y las generaciones equivalentes de las proyecciones que se creen) identifica la permisión vigente. Revocar, pausar, borrar o reconsentir invalida los trabajos de generaciones anteriores.
- **Revisión:** toda proyección tiene una revisión optimista que avanza en cada escritura. Una escritura debe comparar la revisión que leyó con la revisión vigente dentro de la misma transacción.
- **Trabajo diferido:** un trabajo durable guarda como mínimo `operation_id`, `job_id`, usuario, personaje, `source_id`, generación de consentimiento, revisión esperada, tipo, estado, intentos y vencimiento. El trabajo se consume una vez; un duplicado o reintento devuelve el resultado ya aplicado o lo declara obsoleto.
- **Aplicación con fencing:** en la misma transacción que aplica un cambio se comprueba que la generación es la vigente, que la fuente no es anterior a la última fuente aplicada al campo afectado, que no existe una barrera de corrección/olvido más reciente y que la revisión coincide. Si falla, el trabajo se marca `stale`/`rejected` y no puede reintentarse para reactivar el valor viejo.
- **Barreras de olvido y corrección:** corregir o borrar un hecho avanza su fuente lógica/el orden de edición y deja una barrera que impide que trabajos anteriores lo resuciten. Una respuesta tardía de un turno antiguo no puede pisar una escena, preferencia, límite, relación o estado visual más reciente.
- **Publicación tardía:** si dos operaciones se publican fuera de orden, la proyección conserva la fuente más reciente por orden canónico; el turno antiguo se archiva sin retroceder estado (la prueba actual de escena es el precedente).
- **Correcciones deterministas:** una declaración clara, corrección o límite verificable debe estar disponible para el turno siguiente sin esperar a la cola semántica. El trabajo semántico es dirigido por candidatos relevantes; no es un muestreo aleatorio ni una dependencia de un recibo ausente.

### Casos que fijan este contrato

- `R0-07`: ejecución fuera de orden y reintento tardío de trabajos diferidos (aceptación pendiente de las fases 2/3A).
- `R0-08`: revocación, pausa o borrado mientras hay trabajo pendiente (aceptación pendiente de las fases 2/3A).
- `R0-04`: un recibo D ausente bloquea hoy todo lo posterior; el contrato exige traza y reintento acotado sin saltar ni omitir el resto.

## 3. Proyección única y propiedad de escritura durante la transición

**Objetivo:** una sola proyección activa por usuario y personaje, con un único responsable de escritura para memoria, escena, relación y campos visuales. Las estructuras actuales quedan como lectura de migración y compatibilidad; se retiran después de cerrar la ventana de reversión.

### Inventario del SHA base

| Dato | Escritor(es) actuales | Lector(es) principales | Observación de transición |
|---|---|---|---|
| Diálogo canónico | `publishChat`; hoy también `commercial-opportunities`, `commercial-followups` y `chatPresentation` escriben presentación/sufijos | `getModeChatHistory`, `immersiveTurnText`, rutas de historial | La fase 1 separa presentación y hace de la publicación del diálogo el único camino de escritura del mensaje. |
| Memoria y hechos | `consolidateLearning`, `mutateMemory` (altas manuales), `consolidateFeedback`; `applyBatch` conserva compatibilidad | `readMemory`, `selectChatMemory`, `modeMemoryText`, panel de memoria | La proyección unificada de la fase 2 será la única escritura activa; los escritores históricos quedan detrás de una bandera y solo leen/importan. |
| Escena narrativa | `storeChatResponse` guarda `metadata_json.narrative_scene`; `makeSceneReceipt` calcula el recibo; la ruta reconstruye desde historial | `readNarrativeScene`, `projectImmersiveContext`, `historical...` | La escena se migra a la proyección única; la lectura actual de recibos es compatibilidad. |
| Relación y ánimo | `applyRelationship`; `forgetRelationship` al corregir/borrar | `readRelationship`, `modeRelationshipContext`, `relationshipInstruction` | El ánimo transitorio queda separado del vínculo; la fase 2 migra el estado corroborado y retira la selección de intimidad por contador. |
| Estado visual | `applyVisualDelta`, `preserveVisualAfterAdditiveLearning` | `readVisualState`, `modeVisualContext` | Debe compartir la ubicación confirmada con narrativa y medios; no es una cuarta fuente permanente. |
| Oportunidad y tarjeta comercial | `prepareCommercialOpportunity`, eventos comerciales, `commercial-followups`, `chatPresentation` | `readOpportunity`, respuesta de chat, Mini App | Se enlaza al turno; no modifica el diálogo fuera de la publicación atómica. |
| Trabajo diferido | Hoy no hay cola durable: la consolidación se ejecuta después de publicar en la misma petición | Recuperación operativa y cron existentes (cada 5 minutos) | La fase 3A reutiliza la tabla de operaciones y el ejecutor de recuperación; no crea un orquestador ni un servicio nuevos. |

### Regla de transición

1. Durante la fase 1 y 2 solo se añaden estructuras compatibles; las lecturas antiguas siguen disponibles.
2. Una bandera de activación decide qué versión escribe. **Nunca hay dos escritores activos del mismo dato** para un usuario-personaje: el escritor nuevo escribe la proyección nueva y los antiguos se apagan para esa cohorte; los lectores antiguos leen en modo compatibilidad.
3. Las correcciones y revocaciones deben ser efectivas en ambas generaciones durante la ventana de reversión. Una reversión no puede reactivar lo borrado.
4. Las estructuras antiguas pasan a solo lectura de migración cuando la proyección nueva sea la fuente activa. Su retirada se decide al cerrar la ventana de reversión, no en la fase 0.

## 4. Ciclo de vida de una oferta fotográfica

La oferta puede originarse en una petición explícita (vía P0, determinista) o en una oportunidad espontánea (P1, previa al lanzamiento y sujeta a decisión propia). Ambas comparten el mismo contrato de publicación atómica y aceptación; la espontánea no se activa sin superar las pruebas de coherencia, naturalidad, disponibilidad y seguridad económica.

### Estados

| Estado | Quién lo crea | Qué significa | Salidas permitidas |
|---|---|---|---|
| `none` | Servidor | No existe oferta para este turno. | `preauthorized` si el servidor concede una opción; o `none` para siempre. |
| `preauthorized` | Servidor | Concesión verificable ligada a usuario, personaje, operación/turno, tipo de medio, precio/derechos, versión de preferencias y consentimiento, vencimiento y la intención que la originó. Aún **no** es visible para el usuario. | `published` (consumo y publicación atómica); `discarded` por caducidad, revocación, negativa, indisponibilidad, conflicto de concurrencia o pérdida de la concesión. |
| `published` / `open` | Transacción de publicación | El diálogo canónico que contiene la invitación (si la hay), la fila de la oferta y la tarjeta ya están comprometidos juntos. La oferta puede presentarse al usuario y aceptarse. | `accepted`; `rejected`; `expired`; `revoked`; `failed` por un fallo de adquisición ya iniciado (si aplica). |
| `accepted` | Aceptación del usuario | La aceptación revalidó derechos, precio, saldo/consentimiento, disponibilidad e inventario y creó o reanudó la operación de adquisición de forma idempotente. | `consumed` por la operación de adquisición existente; una revocación posterior sigue las reglas de esa operación, nunca resucita otra oferta. |
| `rejected` | Usuario o personaje | El usuario o el personaje declinó; no hay tarjeta operativa ni promesa vigente. | Estado terminal para esta oferta. |
| `expired` | Servidor/TTL | La ventana de presentación o aceptación venció. | Estado terminal. |
| `revoked` | Servidor | Cambio de consentimiento, preferencia, límite, seguridad o retirada del catálogo invalidó la oferta. | Estado terminal. |
| `discarded` | Servidor | La preautorización o composición provisional no llegó a publicarse. **No debe quedar texto visible prometiéndola.** | Estado terminal; requiere nueva concesión para otra oferta. |

### Invariantes de autorización y publicación

- Una oferta espontánea solo puede entrar en la inferencia principal si una **reserva verificable** (concesión con versión, vencimiento y uso único) se sostiene hasta la publicación atómica de invitación y tarjeta. Si la infraestructura no ofrece esa garantía, el diálogo principal sale por su vía habitual sin promesa alguna y la oferta se compone por separado.
- La composición separada es **provisional** hasta que el servidor puede publicar en una misma transacción el mensaje asociado y la tarjeta. Si la concesión caduca, se revoca, el usuario niega o entra en conflicto con una operación concurrente, se descarta la invitación y no se muestra ni se guarda como promesa.
- La transacción de publicación comprueba de nuevo: estado y versión de la concesión, vencimiento, revocaciones/negativas/límites, preferencias, consentimiento, disponibilidad de catálogo/generación, derechos, precio y que no exista una oferta o turno duplicado. Solo entonces cambia `preauthorized` a `published` y publica el mensaje y la tarjeta.
- La aceptación conserva las comprobaciones vigentes de derechos, precio, saldo, disponibilidad, inventario e idempotencia. La oferta no concede por sí sola un derecho de generación o entrega.
- **Concurrencia:** aceptación, revocación, caducidad y consumo se serializan sobre la misma oferta. Si la revocación o caducidad se compromete antes, la aceptación se rechaza; si la aceptación se compromete antes, sigue el flujo existente y el servidor no crea una segunda oferta. Una invitación descartada nunca puede quedar en el diálogo canónico.
- **Evidencia:** el estado visible de la oferta se puede recuperar por el `operation_id`/`message_id` del turno al reabrir; si el usuario la menciona después, el contexto recibe el hecho tipado correspondiente (mostrada, rechazada, aceptada o caducada), sin copiar texto privado innecesario.

### Casos que fijan este contrato

- `R0-11`: caducidad, revocación/negativa o publicación concurrente durante la preautorización. La aceptación solo es válida tras la publicación y compite entonces con la revocación o la caducidad; aceptación pendiente de las fases 1/4A.
- `R0-01` y `R0-05`: textos visibles, tarjeta y estado deben sobrevivir a reapertura y replay.

## 5. Memoria básica, relación y consentimiento

Estas reglas son criterios de aceptación de las fases 2/3A que nacen de los contratos anteriores:

- La memoria básica, cuando el usuario la activa, está disponible para todos los perfiles y no depende de que un turno concreto se financie con VIP o unidades adquiridas. La capa avanzada amplía capacidad, recuperación y frecuencia bajo los derechos vigentes.
- Todo recuerdo incorporado automáticamente es visible con su fuente, corregible y borrable desde el control existente. Alta manual, corrección manual y borrado funcionan en el modo inmersivo vigente.
- Preferencias contradictorias se resuelven por tema, atributo y alcance; una corrección sustituye el valor vigente. Las experiencias corroboradas y los acuerdos abiertos tienen evidencia y no se confunden con propuestas.
- El nivel conserva techo de contenido, elegibilidad y economía. No selecciona por sí solo la intimidad, el tono romántico ni la iniciativa. La relación usa experiencias corroboradas y el ánimo transitorio va aparte.
- Un nivel alto con historial frío no induce afecto ni iniciativa romántica. Un vínculo alto nunca prevalece sobre una negativa, un límite o el consentimiento.
- La extracción semántica es dirigida por candidatos (no por muestreo aleatorio). La promoción automática exige declaración directa y evidencia validada por reglas del servidor; la confianza declarada por el extractor no concede permiso para guardar. Los candidatos pendientes, fallidos y agotados son trazables.
- El procesamiento durable reutiliza la infraestructura de operaciones y recuperación existente: capacidad acotada, sin interferir con tareas económicas, objetivo p95 hasta 10 minutos en carga nominal, alerta a 30 minutos, cobertura y antigüedad medidas. Las correcciones deterministas están disponibles en el turno siguiente.

### Casos asociados

- `R0-02` (corrección de preferencia), `R0-03` (alta manual), `R0-06` (`feedbackFloor` y escena), `R0-09` (nivel alto e historial frío), `R0-10` (vínculo alto y negativa) y `R0-08` (revocación pendiente).

## 6. Fuera de alcance de la fase 0

No se modifican rutas, prompts, esquemas de producción, tarifas, modelos, consentimiento ni multimedia. No se implementan el canon de la fase 1, la memoria básica de la fase 2, la cola durable de la fase 3A, la edición de voces de la fase 3B ni la reserva/composición de ofertas de la fase 4A. Este documento y sus fixtures son la referencia para que esas fases demuestren el cambio.
