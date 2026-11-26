> **Estado vigente — 26/11/2026.** Base oficial: e3a1aa8525868416f19740a5a442183c5acf0457; rama release/character-personalities-c. Repositorio: C:/Users/user/TabooRealm-Backups/C-Commit-367d42fd-88ca-4c26-ac19-907ccb1d9d0f/Repository. Documentación aprobada e incorporada al árbol de trabajo, sin staging ni commit; los archivos funcionales permanecen intactos.

## Riesgos vigentes y alcance de las validaciones

- E: faltantes confirmados en las capturas y consolidado local aprobado técnicamente; instalación remota no demostrada. Deben acreditarse respaldo, drenaje, marcadores reales y cliente con parada ante error y rollback misma conexión. Nunca ejecutar todo en un Dashboard que continúe hasta COMMIT tras un fallo.
- No añadir el índice compuesto de conversation_history: el guard estricto de regalos lo rechaza hasta revisión/autorización separada. Trigger alternativo existente de regalos admitido. Índices redundantes de referidos se conservan; índice star_purchases_status tiene cobertura parcial, sin bloqueo de unicidad.
- Validación local Linux/SQLite no certifica Turso3.47, Telegram, R2 privado/consistencia, Redis, Vercel o costes reales. BL23-B5 diferido a staging. Rollback al backend antiguo no aprobado.
- ESLint sigue FAIL: 358 errores / 115 advertencias; excepción temporal de build, nunca lint PASS. Advertencias Sentry y crash históricoWindows 0xC0000005 no reabiertos ni declarados resueltos.
-72 LoRA: configuración común autorizada, validación individual externa pendiente; entregas deshabilitadas, Elusarca separado. Flag de perfiles OFF no es cierre de admisiones. Piloto vigente previsto de 8 imágenes (los mismos 4 personajes en niveles 3 y 4), posteriormente los 68 restantes. Ejecutor preparado sobre f1e61 según el plan anterior de 4 imágenes, cero inferencias registradas; adaptación y ejecución pendientes de autorización, sin gasto autorizado.
-D/F no implementados. Memoria aislada por usuario/personaje no puede dirigir economía, permisos o presión comercial. Learned_triggers global y user_tag_scores por usuario no sustituyen memoria narrativa aislada.

No convertir automáticamente una fila histórica de riesgo en un defecto nuevo del candidato ni repetir pruebas resueltas: usar las evidencias enlazadas y distinguir versión/alcance local/remoto. Si aparece evidencia nueva concreta, elevarla sin correcciones automáticas.

El texto anterior al presente corte se conserva íntegramente más abajo como **registro histórico**, no como instrucciones operativas actuales. Fechas, main, versiones, “pendiente de auditoría” y “siguiente paso” de aquel registro describen su momento. Prevalecen este encabezado y [la continuidad vigente](docs/CONTINUITY_HANDOFF.md). No repetir auditorías, pruebas ni builds cerrados.

**Secuencia operativa vigente:** completar D y F antes de instalar las migraciones en Turso. Después, el propietario ejecutará y verificará manualmente los bloques autorizados, con respaldo, drenaje y transacción fiable. E permanece preparado, no instalado. Piloto LoRA previsto: 8 imágenes de los mismos 4 personajes en niveles 3 y 4; posteriormente los 68 restantes. Sin autorización de ejecución ni gasto.

---

## Registro histórico íntegro

# Taboo Realm — Registro de riesgos y hallazgos

Actualización documental: 2026-11-13.
Repositorio contrastado: proyecto original, main, commit 91e7ca2506947e16414918d93cd4cf504ea92507.
Fuente: auditoría histórica más correcciones, ejecuciones locales observadas e integración S32. Las demás áreas conservan sus hallazgos históricos; no se reauditaron ni se consideran resueltas por este cierre.

## Prioridad vigente de seguimiento

Primero finalizar audio 3.3: entrega audio_token y privacidad terminadas y aprobadas localmente; commit local autorizado el 2026-11-14, sin habilitar produccion. APP-03/MED-03 con alcance parcial corregido; APP-04 y VIP/gemas legacy siguen abiertos. Despues, fase independiente de auditoria y mejora de aprendizaje comercial, venta contextual y pool de fotos ya parcialmente implementados. Auditoria de consumo Cloudflare R2 al final de los pendientes actuales.

No se ha auditado ni modificado la fase comercial en este bloque. Su revision futura debe comprobar preferencias e historial, repeticion/enganos/insistencia, identidad personaje-LoRA-foto, derechos de acceso/compras, doble cobro y regeneracion innecesaria; definir medicion de conversion, satisfaccion, reutilizacion y costes antes de experimentos. Son criterios de analisis futuros, no vulnerabilidades nuevas demostradas ni cambios de reglas autorizados. Detalle de alcance y diseno de audio: PROJECT_STATE.md, secciones 6/7. Los demas riesgos siguen abiertos; diferir la auditoria de consumo R2 no difiere las decisiones de seguridad de acceso/almacenamiento de audio.

## Convenciones

- V-L: corrección cerrada y validada localmente; no acredita producción.
- PARCIAL: una limitación histórica tiene evidencia nueva de resolución parcial; permanece trabajo explícito.
- P-IE: pendiente con evidencia de inspección estática.
- P-HP: hipótesis/riesgo condicionado pendiente de reproducción o contexto.
- P-OV: observación o decisión operativa pendiente.

La gravedad de S32 es la de su diagnóstico original, no un bloqueo local aún abierto. Los recuentos y momentos de las validaciones están centralizados en PROJECT_STATE.md. Las referencias antiguas de líneas fuera de S32 pueden haberse desplazado.

## 1. S32 — Correcciones cerradas y límites

| ID | Gravedad original | Evidencia de implementación integrada | Riesgo corregido | Estado |
| --- | --- | --- | --- | --- |
| S32-01 | BLOQUEANTE | app/api/generate-image/route.ts: recoverConsumedPhotoToken y recuperación exterior; 7bb616f ya en la base de main | Excepción después de consumo confirmado dejaba token/operación sin resolver. Resolución idempotente y clave original, sin devolución ciega tras intento externo. | V-L |
| S32-02 | BLOQUEANTE | Ruta de imágenes y releaseFailedTokenImageQuota en lib/inventory-operations-http.ts | El fallo de limpieza podía saltarse resolución/reembolso. Limpieza aislada y posterior al cierre económico confirmado. | V-L |
| S32-03 | ALTA | consumeForOperation y prepareTokenImageOperation | Claves no reservables bloqueaban tokens válidos posteriores. Se omiten sin alterarlas; stock solo inválido bloquea y stock vacío conserva fallback. | V-L |
| S32-04 | MEDIA | intentFingerprint y lookupTokenImageOperation | Nivel/outfit mutable invalidaba replays; contexto omitido permitía reutilización indebida. Huella v2 de intención/contexto y replay desde persistencia antes de nueva selección. | V-L |
| S32-05 | ALTA | lib/image-request-client.ts, página de chat y app/api/image-operations/reconcile/route.ts | Reintentos sin ID y anexado duplicado podían repetir trabajo. Pendiente por sesión, consulta separada y deduplicación por message_id. | V-L para imágenes |
| S32-06 | MEDIA | recoverStaleTokenImageOperation, releaseFailedTokenImageQuota y admisión condicional en la ruta | Recuperación/cuota sin vínculo y carreras con peticiones pausadas. Recuperación demostrablemente segura bajo transacción; cuota solo atribuible y reembolsada. | V-L en el alcance seguro |

S32 está integrado en main del original por avance rápido al commit 91e7ca2, sin modificar dependencias o esquemas. El cierre aceptado es local, no un cierre del lanzamiento.

### Compatibilidad del endpoint y reversión

La base anterior main@4d70649 interpretaba action=reconcile_operation en /api/generate-image como generación normal. Se reprodujo en memoria con consumo VIP y proveedor simulados. La versión corregida usa exclusivamente POST /api/image-operations/reconcile para consultar/reconciliar; autentica la firma Telegram directamente, verifica usuario/personaje y responde no-store.

Ante endpoint ausente, redirección, fallo de autenticación/red o respuesta ambigua, el cliente conserva el ID y no envía un POST económico sustituto. Generación rechaza el protocolo intermedio antiguo con 410. El endpoint puede ejecutar únicamente la recuperación segura S32-06 existente, sin iniciar proveedor ni nuevos consumos.

TypeScript y las pruebas enfocadas de cliente/endpoint/propiedad/recuperación pasaron tras la integración; ver PROJECT_STATE.md para resultados separados por entorno. Esto no acredita navegador/Telegram real ni un despliegue mixto de producción.

### Riesgos residuales y operación manual

| Referencia | Límite que sigue vigente | Tratamiento permitido / pendiente |
| --- | --- | --- |
| R-S32-01 | La cobertura persistida es photo_token; no todos los consumos legacy de gemas, cuota VIP o pases son idempotentes por request_id. | operation_unknown no demuestra ausencia de consumo. Conservar la pendiente y reconciliar; no repetir automáticamente ni ampliar cobertura en silencio. |
| R-S32-02 | Proveedor iniciado, referencia externa, evidencia de generación/almacenamiento/publicación o datos incoherentes pueden implicar un resultado incierto. | Mantener reserva/consumo y cuota; review y reconciliación manual autorizada. No reembolso ni liberación automática por timeout o por error HTTP. |
| R-S32-03 | Cuotas históricas sin vínculo verificable, artefactos R2 no publicados y tokens legacy inválidos siguen existiendo. | No eliminar por parecido de fecha/tag ni reescribir claves. La limpieza o reparación histórica necesita evidencia y un bloque propio; MED-01 sigue abierto para R2. |
| R-S32-04 | sessionStorage no sobrevive a su borrado ni garantiza continuidad entre sesiones/dispositivos. No hay expiración económica automática ni barrido cron S32 activado. | Preservar IDs; umbral existente de 900 s y leases solo habilitan el análisis seguro. No descartar incertidumbre ni crear otro ID como recuperación automática. |
| R-S32-05 | Esquemas y activación reales no comprobados; el gate de inventario no lo activa por instalar archivos SQL. | Verificar operativamente 007/008/009 y la fila id=1 antes de habilitar; no se han ejecutado migraciones remotas. |
| R-S32-06 | Sharp validado en Windows local no garantiza artefacto Linux/Vercel. next.config.js externaliza sharp y excluye sus archivos del tracing (MED-08). | Verificar el artefacto de destino y las DLL/bibliotecas apropiadas. No copiar node_modules/binarios del clon ni declarar despliegue válido por una prueba local. |
| R-S32-07 | JavaScript intermedio ya servido con la consulta insegura no puede parchearse retroactivamente; huellas antiguas no contienen toda la identidad v2. | Promover la versión corregida conjuntamente con el endpoint. Una reversión conserva registros/IDs y rechaza consultas no soportadas, sin restaurar saldos ni borrar reservas. |
| R-S32-08 | Las pruebas son locales con servicios simulados, no E2E remoto ni cobertura universal del MVP. | Fase 3.5 y verificación de proveedores/operación siguen pendientes, con autorización independiente. |

La revisión manual debe contrastar operación, reserva, mensaje/artefacto y evidencia del proveedor antes de decidir. Ni una respuesta perdida, ni stock actualmente ausente, ni un registro sin publicación prueban por sí solos que corresponda devolver recursos. Los mecanismos auditados existentes no se ejecutaron ni se convirtieron en políticas nuevas durante la documentación.

### Dependencias de esquema y despliegue

- 007_inventory_gift_ledger.sql proporciona el ledger base que comparten inventario/regalos.
- 008_inventory_consumption_reservations.sql proporciona reservas, restricciones de claves y activación/capacidad. S32-03 respeta sus restricciones; no hizo backfill ni migración.
- 009_inventory_operation_results.sql proporciona resultados, inicio de proveedor, fases, claims y resultados de audio/imagen. Presencia del archivo no acredita esquema aplicado ni coherencia de datos reales.
- Aplicar IF NOT EXISTS no valida objetos preexistentes diferentes; la activación y los gates DDL deben contrastarse por contenido. Existe además 009_stars_payment_inbox.sql: identificar por nombre/contenido, no asumir un único archivo por prefijo. Q-04/Q-05 e INV-04 siguen abiertos.
- S32 no añadió variables de entorno ni migraciones. El endpoint reutiliza TELEGRAM_BOT_TOKEN y los controles existentes; no se inspeccionaron valores reales.
- El despliegue requiere autorización específica, comprobación de esquema/activación, artefacto nativo, autenticación y servicios de destino. No se han realizado push o despliegues.
- Para una reversión futura usar historial Git revisado y una referencia previa conocida; no reset destructivo, restauración de balances o eliminación de operaciones. No promover versiones intermedias con el protocolo de consulta inseguro.

## 1b. Audio 3.3 - Resultado y riesgos residuales

Entrega local audio_token: UUID/huella, reserva exacta, snapshot/frase/TTS, R2, publicacion y replay, endpoints de generacion/consulta separados y cliente con pendientes/reproduccion. TypeScript y 207/207 pruebas tras corregir privacidad: PROJECT_STATE.md, seccion 7. No es certificacion de produccion.

| Referencia | Estado y tratamiento |
| --- | --- |
| R-S33-01 | V-L solo para audio_token con gate activo. VIP/gemas y gate inactivo siguen legacy: sin idempotencia persistida nueva, mismas reglas de cobro/refund. No extender afirmaciones por usar el coordinador cliente. |
| R-S33-02 | P-OV: 012_audio_operation_details.sql requiere 007/008/009 y gate existente; solo probada en fixtures locales. Verificar esquema/activacion antes de desplegar. No ejecutada en base real, sin backfill ni activacion automatica. |
| R-S33-03 | P-OV: frase/TTS iniciados o subida incierta conservan consumo para review; no reembolso ni proveedor nuevo automaticos. Un objeto subido sin confirmacion SQL/payload perdido puede exigir revision manual. Publicacion SQL de stored confirmado si es recuperable. |
| R-S33-04 | V-L: nueva entrega de audio privada en aplicacion, bucket dedicado AUDIO_R2_*, firma y propiedad antes de GET, Blob y no-store. No hay fallback a imagenes/URLs publicas. Pendiente operativo: provisionar/verificar realmente privado; no se han consultado ni alterado buckets reales, ni revocado objetos publicos anteriores si existieran. |
| R-S33-05 | P-OV: sessionStorage y clientes antiguos sin request_id estable no garantizan continuidad universal. Cliente nuevo usa entrada versionada; 404/reversion no recurre a generacion legacy ni permite ignorar audio_token_only. |
| R-S33-06 | P-OV: WAV/cabeceras/tamano y servicios simulados probados; formato real TTS, navegador/Telegram, R2 y artefacto remoto siguen sin verificar. No se cambio seleccion de voz por genero (APP-10). |

Privacidad autorizada: el hallazgo previo de descarga publica/predecible se corrige localmente. Configuracion incompleta bloquea antes de consumir; otro usuario o clave/asociacion incorrectos no llegan a R2. Base64 legacy sigue autenticado y local. Claves publicas historicas pendientes no se publican como privadas; requieren importacion autorizada, sin regeneracion/reembolso automaticos. No se han modificado reglas economicas ni configuracion publica de imagenes. Variables y limites en PROJECT_STATE.md.

El umbral 900s de queued sin evidencia sirve para cercar un trabajador pausado y restituir una vez bajo transaccion, no para expirar derechos. Claims activos y cualquier evidencia externa impiden ese reembolso. No se activa cron, reemplazo de buena fe ni nueva politica VIP/gemas.

## 2. Pagos, suscripciones y referidos

| ID | Gravedad | Evidencia | Escenario / consecuencia | Estado |
| --- | --- | --- | --- | --- |
| ECO-01 | ALTA | app/api/check-crypto-payment/route.ts:177,197,289 | Gemas cripto acepta coincidencia de acción/comentario/master/importe sin exigir explícitamente éxito, finalización o destinatario. Si el feed contiene acción fallida/saliente coincidente, continúa hacia crédito. No se comprobó evento explotable real. | P-IE |
| ECO-02 | ALTA | lib/constants.ts:886; app/api/check-crypto-payment/route.ts:222,289; lib/db-queries.ts:1638 | Paquete cripto inicial existe. Dos referencias pagadas pueden superar simultáneamente historial vacío; guard transaccional de primera compra solo se aplica con recibo Stars. | P-IE |
| ECO-03 | ALTA | app/api/subscription/route.ts:269; lib/db-queries.ts:2190,2237 | Cancelar cambia a cancelled y la consulta exige active: se pierde acceso inmediato pese a prometer conservarlo hasta expiración. | P-IE |
| ECO-04 | ALTA | api/bot/telegrabot.py:1064,1077; app/api/referral/route.ts:46,56; lib/db-queries.ts:1083 | INSERT referral y UPDATE usuario separados; si falla el segundo, bot/API retornan en reintento sin reparar. Comisión puede omitirse por referred_by nulo. | P-IE |
| ECO-05 | ALTA | app/api/referral/route.ts:56,62; lib/db-queries.ts:519 | API ignora false al insertar duplicado. Carrera entre referentes A/B puede dejar referrals=A y users.referred_by=B, fuente de comisiones. | P-IE |
| ECO-06 | MEDIA | api/bot/telegrabot.py:1478; lib/vip-payments.ts:141 | Precheckout VIP aprueba solo por prefijo; factura/identidad/importe se validan tras cobrar. Factura incompatible puede terminar en revisión sin beneficio inmediato. | P-HP |
| ECO-07 | MEDIA | app/api/bot/stars-invoices/route.ts:22,39; lib/db-queries.ts:1642 | Factura de bienvenida emitida elegible; otra compra se aplica antes de precheckout. Snapshot pasa pero crédito final se rechaza por historial. Cobro seguido de revisión, sin doble bonus. | P-IE |
| ECO-08 | MEDIA | api/bot/telegrabot.py:136,143,1403 | LIMIT antes de UNION y límites duplicados invalidan consulta SQLite; catch devuelve False. Tienda puede mostrar oferta inicial improcedente; backend vuelve a validar. | P-IE |
| ECO-09 | MEDIA | app/api/create-crypto-invoice/route.ts:104; app/api/check-crypto-payment/route.ts:108,197 | Gemas cripto no conserva snapshot de emisión. Cambios de catálogo pueden modificar beneficios, impedir confirmación o alterar la prueba de duplicado. | P-IE |
| ECO-10 | MEDIA | app/api/create-crypto-invoice/route.ts:13; app/api/check-crypto-payment/route.ts:22 | Emisión y verificación usan variables de wallet diferentes; configuración divergente puede dirigir un pago que no se reconozca. Valores reales desconocidos. | P-HP |
| ECO-11 | MEDIA | api/bot/telegrabot.py:229,271; api/bot/stars_inbox.py:62 | Tres esperas de 20 s y pausas exceden presupuesto de 60 s, sin contar SQL/alertas. Inbox preserva evidencia; no se encontró barrido automático de crédito Stars no VIP en crons revisados. | P-HP |
| ECO-12 | BAJA | lib/vip-subscription.ts:6,21; app/api/subscription/route.ts:188 | Confirmación histórica devuelve estructura con active desde ledger; pago histórico y vigencia actual son distintos. GET de suscripción sí consulta vigencia; no se demostró acceso indebido en tienda. | P-OV |
| ECO-13 | MEDIA | lib/db-queries.ts:84,98,110; api/bot/telegrabot.py:158 | Alta de usuario, registro seen y concesión inicial no forman transacción conjunta y toleran fallos de seen. No asumir evidencia fiable de primera creación o historial completo. | P-IE |

## 3. Chat y consumo de mensajes

| ID | Gravedad | Evidencia | Escenario / consecuencia | Estado |
| --- | --- | --- | --- | --- |
| CHAT-01 | ALTA | app/api/chat/route.ts:311,475,529 | A/B leen 10, descuentan 1 y reciben 9/8. B falla y devuelve 2; si ambos fallan puede terminar en 11. Reembolso usa diferencia de saldos, no débito propio. | P-IE |
| CHAT-02 | ALTA | app/api/chat/route.ts:223,474,528 | VIP agota cupo y paga bonus; falla IA o persistencia. Compensaciones exigen !isVip y no devuelven ese saldo. | P-IE |
| CHAT-03 | ALTA | app/api/chat/route.ts:290,311,333 | Dos solicitudes leen el último mensaje. Perdedor del UPDATE queda sin cobrar, con hook agotado, pero continúa hacia IA. | P-IE |
| CHAT-04 | ALTA | app/api/chat/route.ts:204,233,321,348,470,702 | Falla asiento o consulta después de consumir saldo/pase y antes del try de IA: error exterior sin compensación. | P-IE |
| CHAT-05 | ALTA | app/api/chat/route.ts:201,209,215,519; lib/db-queries.ts:2655 | Sin reserva atómica del último slot VIP ni límite condicional de pase: solicitudes concurrentes pueden exceder cupo o usar el mismo último slot. | P-IE |
| CHAT-06 | BAJA | app/api/start-chat/route.ts:101,105,201 | Apertura dice consumir slot VIP, pero cuenta solo user e inserta assistant: no aumenta ese contador. Prioridad VIP/pase también difiere del chat ordinario. | P-OV |

## 4. Aplicación, audio y desbloqueos

| ID | Gravedad | Evidencia | Escenario / consecuencia | Estado |
| --- | --- | --- | --- | --- |
| APP-01 | MEDIA | app/api/select-character/route.ts:31,76,87 | No valida pertenencia de arquetipo al catálogo; desactiva antes de crear/activar sin transacción conjunta. Fallo intermedio deja sin personaje activo. | P-IE |
| APP-02 | MEDIA | app/api/onboarding/route.ts:55; lib/db-queries.ts:182; app/onboarding/page.tsx:36; lib/UserContext.tsx:85 | Interest directo completa onboarding sin edad/género; página y provider usan criterios distintos y pueden redirigir en bucle. APIs inspeccionadas no constituyen un gate general de onboarding. | P-IE |
| APP-03 | ALTA original | app/api/generate-audio/route.ts; lib/audio-operations.ts | Audio_token activo ya usa reserva/resultado persistidos y review sin devolucion ciega. VIP/gemas y gate inactivo siguen con cobro/proveedor/asiento/compensacion separados. | PARCIAL; deuda legacy abierta |
| APP-04 | MEDIA | lib/db-queries.ts:2534,2556,2584,2603; app/api/generate-audio/route.ts:81 | Recarga de audio con lectura/escritura separadas puede competir con consumo; fallos pueden devolver cuota optimista. | P-HP |
| APP-05 | MEDIA | lib/unlock-engine.ts:72,101,135 | Estado expired no se rechaza y pasa al cobro/desbloqueo. | P-IE |
| APP-06 | ALTA | lib/unlock-engine.ts:92,176,190 | Solo comprueba image_id no nulo antes del cobro. Si imagen no existe, puede confirmar cobro y devolver image_disappeared. Depende de datos/restricciones reales; fallo de lectura postcommit también puede producir error recuperable por replay. | P-HP |
| APP-07 | MEDIA | app/chat/[id]/page.tsx:844,855,925,1122 | Controles cliente exigen premium/saldo sin considerar tokens de inventario aceptados por backend. Un propietario de token puede no usarlo por esos controles. | P-IE |
| APP-08 | MEDIA | app/shop/page.tsx:40,221,432 | Polling async sin guardia puede solaparse; referencia/cursor en React se pierden al navegar o recargar. No demuestra doble crédito. | P-IE |
| APP-09 | BAJA | app/api/referral/route.ts:41,67; lib/constants.ts:953 | paid:true se deriva del vínculo, no del pago de recompensa; texto promete 3 mensajes pero regla real exige 10. | P-IE |
| APP-10 | BAJA | lib/ai.ts:780,796 | generateAudio recibe gender pero no lo utiliza en la solicitud al proveedor. | P-OV |

## 5. Multimedia, proveedores y almacenamiento

| ID | Gravedad | Evidencia | Escenario / consecuencia | Estado |
| --- | --- | --- | --- | --- |
| MED-01 | ALTA | lib/image-storage.ts:26,32,39; lib/r2-upload.ts:5; app/api/generate-image/route.ts:914 | Una subida termina y otra falla: no compensación y caller sin claves. También quedan artefactos si falla registro/publicación posterior. No se acreditó limpieza externa. | P-IE |
| MED-02 | ALTA | lib/image-storage.ts:26; app/api/generate-image/route.ts:1029; lib/unlock-engine.ts:190 | Original y blur comparten UUID. Desde URL blur se deduce orig; si original es público, puede evitarse paywall. Predictibilidad confirmada; política efectiva R2 no verificada. | P-HP |
| MED-03 | ALTA original | lib/ai.ts; lib/audio-operations.ts | Audio persistido recibe senal compartida de 45s y no inicia otro modelo tras aborto. Chat y audio legacy sin senal conservan el riesgo anterior; abortar no prueba cancelacion remota. | PARCIAL |
| MED-04 | MEDIA | lib/ton-vip-verifier.ts:95,129,165; app/api/subscription/route.ts:17 | Timeout por GET, hasta 64 nodos secuenciales y sin deadline global: una traza puede superar tiempo de función. | P-HP |
| MED-05 | MEDIA | lib/r2-upload.ts:86 | Descarga completa a memoria sin límite explícito de bytes ni validación local de host/tipo. No se demostró entrada explotable para SSRF. | P-HP |
| MED-06 | MEDIA | lib/runware.ts:87,111; app/api/generate-image/route.ts:911 | taskUUID queda en transporte y no se persiste como referencia: limita reconciliación de review. | P-IE |
| MED-07 | MEDIA | lib/wiro.ts:38,66; lib/wiro-image-provider.ts:19 | Señal local no prueba cancelación remota ni soporte efectivo del SDK instalado. Respuestas/contratos remotos no verificados. | P-HP |
| MED-08 | MEDIA | next.config.js:19,31; lib/image-storage.ts:2,15 | sharp se ejecuta en runtime, pero está externalizado y excluido del tracing. Revisar artefacto; no se demostró fallo en Vercel. | P-HP |
| MED-09 | BAJA | lib/runware-turbo-pool.ts:9 | Clave no incluye appearance; cambiar apariencia sin aumentar versión puede reutilizar pool anterior. | P-HP |

## 6. Ruleta, regalos y capacidad

| ID | Gravedad | Evidencia | Escenario / consecuencia | Estado |
| --- | --- | --- | --- | --- |
| INV-01 | MEDIA | app/gacha/page.tsx:342; app/api/gacha/spin/route.ts:42,340 | Sin clave de solicitud: respuesta perdida tras commit y reintento producen otra tirada y posible cobro. | P-HP |
| INV-02 | BAJA | app/api/gacha/spin/route.ts:175,328,342; app/gacha/page.tsx:357 | Premio de mensajes no retorna/actualiza bonus_gems en cliente. Su auditoría queda en gacha_history; no hay asiento positivo equivalente en gem_transactions en ese camino. | P-IE |
| INV-03 | MEDIA | lib/gift-events.ts:273,299; migrations/007_inventory_gift_ledger.sql:23 | Failed/lease vencido permiten generar otra vez sin tope de intentos. Resultado externo incierto puede multiplicar coste; publicación permanece cercada. Limitación reconocida, no promesa incumplida de generación única. | P-HP |
| INV-04 | MEDIA | lib/gift-events.ts:94,100,153 | Gate de DDL exacto rechaza objetos nuevos sobre tablas vigiladas: una futura migración/índice puede deshabilitar regalos. No se demostró incompatibilidad actual. | P-HP |
| INV-05 | MEDIA | migrations/007_inventory_gift_ledger.sql:127; migrations/008_inventory_consumption_reservations.sql:121; lib/inventory-capacity.ts:112 | Tracking y evidencia no equivalen a integración de todos sus escritores. No documentar límite de recepciones vitalicias ni primera creación como garantías operativas verificadas. | P-OV |

## 7. Operación, diagnóstico y moderación

| ID | Gravedad | Evidencia | Escenario / consecuencia | Estado |
| --- | --- | --- | --- | --- |
| OPS-01 | MEDIA | app/api/cron/maintenance/route.ts:70 | Repite primer lote de 5000 triggers hasta cinco veces; con 6000 positivos los últimos 1000 pueden quedar intactos. | P-IE |
| OPS-02 | MEDIA | app/api/cron/proactive/route.ts:67; lib/db-queries.ts:2062 | Claim omite actividad, bloqueo y otras condiciones de selección. Usuario reactivado entre SELECT y claim puede recibir mensaje. | P-IE |
| OPS-03 | MEDIA | app/api/cron/proactive/route.ts:222,240,287; api/bot/telegrabot.py:654 | Proactivos y notificaciones pueden repetirse tras entrega aceptada y respuesta/registro perdido. Proactivo tampoco acota fetch o retry_after al tiempo restante. No duplica comisión económica. | P-HP |
| OPS-04 | MEDIA | app/api/health/route.ts:15 | Secreto administrativo admitido por query: puede quedar en historial/logs si se utiliza esa vía. No se verificó filtración. | P-HP |
| OPS-05 | BAJA | app/api/health/route.ts:49; app/api/debug/route.ts:41 | Health fatal responde 200; diagnósticos mantienen requisitos Supabase/Wiro desalineados. Monitores basados solo en HTTP o esas listas pueden equivocarse. | P-IE |
| OPS-06 | MEDIA | api/support/support_bot.py:27,68,81 | Falla guardar asociación, se confirma envío y después el administrador no puede responder mediante el bot. Respuestas ordinarias autorizan por chat, no allowlist individual. | P-IE |
| OPS-07 | MEDIA | app/api/report/route.ts:30,71,85 | IDs no contrastados y COUNT/INSERT separados permiten atribuciones falsas y superar límite concurrente. No devuelve contenido ajeno. Atención en 48 h no acreditada operativamente. | P-IE |
| OPS-08 | MEDIA | app/api/react/route.ts:27,56 | Misma reacción positiva repetida aumenta pesos globales; retirar no compensa. Puede distorsionar aprendizaje sin nueva reacción. | P-IE |
| OPS-09 | MEDIA | lib/ai.ts:521,542,598; api/bot/turso_client.py:107 | Errores incorporan cuerpos/respuestas upstream a logs o excepciones. Posible contenido privado; no se leyeron logs ni se encontraron valores secretos concretos. | P-HP |
| OPS-10 | MEDIA | api/bot/turso_client.py:91,94,124; api/support/turso_client.py:67,70,100 | HTTP síncrono puede bloquear handlers async; sin transacción entre llamadas. Respuesta 200 inesperada se convierte en resultado vacío/cero, susceptible de confundirse con ausencia real. | P-IE |
| OPS-11 | MEDIA | app/api/cron/maintenance/route.ts:41; app/api/gacha/spin/route.ts:61; app/api/report/route.ts:58 | Comparaciones de texto/epoch/ISO requieren esquema y formatos reales. No afirmar funcionamiento correcto o fallo de cuotas por esos campos sin contrastarlos. | P-HP |
| OPS-12 | BAJA | middleware.ts:59,135; app/api/cron/maintenance/route.ts:15; app/api/cron/proactive/route.ts:115 | Rate limiting falla abierto; mantenimiento/proactivo permiten acceso sin secreto fuera de producción. Documentar y verificar entorno, sin atribuir bypass de producción. | P-OV |

## 8. Pruebas, migraciones y continuidad técnica

| ID | Gravedad | Evidencia | Escenario / consecuencia | Estado |
| --- | --- | --- | --- | --- |
| Q-01 | MEDIA | package.json: engines; PROJECT_STATE.md: entorno de pruebas | Node >=20 de aplicación no garantiza node:sqlite para los arneses. Se validó localmente con Node 26.13.0; mínimo y configuración CI deben verificarse por separado. | P-IE |
| Q-02 | ALTA original | tests/image-route-operations-focused.test.cjs; tests/image-reconciliation-endpoint-focused.test.cjs; PROJECT_STATE.md | La limitación histórica de cargar solo helpers queda superada para S32: POST real transpilado, autenticación y SQLite con dos conexiones están probados localmente. Sigue pendiente E2E HTTP/Telegram, proveedores remotos y cobertura global. | PARCIAL; cierre local S32 acreditado |
| Q-03 | MEDIA | package.json: scripts; PROJECT_STATE.md: matrices y procedencia | No hay script npm test declarado. Existen validaciones locales documentadas, pero no acreditan CI ni todas las suites. Lockfile/instalación comprobados para S32 no prueban ausencia de vulnerabilidades o compatibilidad de todo el conjunto. | P-OV |
| Q-04 | ALTA | migrations/002_gem_purchase_records.sql:32; 004_gem_purchase_commission_decision.sql:18; 005_gem_purchase_commission_referrer.sql:19; 011_stars_admin_review.sql:2 | Mezcla de cambios one-shot y reaplicables. Sin runner/esquema base completo acreditados, aplicar parcialmente o repetir puede fallar. Dos prefijos 009 requieren conocer identificación del ejecutor. | P-OV |
| Q-05 | MEDIA | migrations/001_vip_payment_records.sql:4,113; 003_referral_commission_uniqueness.sql:33,62; 009_inventory_operation_results.sql:71 | FK requieren activación efectiva; triggers de comisión no reparan duplicados históricos; 009 no impone toda coherencia de fases. Verificar base aislada antes de aplicar. | P-OV |
| Q-06 | BAJA | tsconfig.json:25; inventario b1-review | Include amplio puede incorporar artefactos TypeScript ajenos al código operativo. No se verificó alcance efectivo del compilador. No leer logs como si fueran código. | P-HP |
| Q-07 | MEDIA | README.md:10,62,156; lib/ai.ts:470; lib/db-queries.ts:41 | README diverge de modelos y columnas utilizadas. No usarlo solo para bootstrap ni tratar comentarios de autorizaciones/pruebas como verificación independiente. | P-IE |

## 9. Precisiones e hipótesis descartadas

- getSeenR2Indices, getUserTopTags y saveContentTags absorben sus errores. No fueron ejemplos de excepción propagada para S32-01; el diagnóstico histórico usó getActiveSubscription y SQL directo. Ese defecto tiene cierre local en la sección 1.
- report_stars_payment captura excepciones ordinarias. Se retira la hipótesis de que esas excepciones impidan llegar al cierre de sesión del webhook. Cancelación o terminación del proceso no quedan verificadas.
- La factoría distingue Runware legacy/Turbo/Wiro; no todo Runware usa LoRA.
- El callback de generación no conectado en outfits/equip no elimina el worker de regalos: entrega y procesamiento son rutas distintas.
- No se demostró acreditación doble en el camino transaccional normal de ruleta, publicación SQL parcial de regalos ni bypass de los cuatro endpoints internos de pagos.
- No se acredita ausencia de regresiones por no haber identificado otra falla estática.
- Lecturas con exit 0 no son pruebas de aplicación aprobadas.

## 10. Verificaciones pendientes, sujetas a autorización

Los escenarios locales S32-01 a S32-06 ya tienen cierre y no deben reaparecer como bloqueantes pendientes ni motivar una repetición de auditorías generales.

1. Revision del cierre audio_token 3.3; schema/operacion/E2E pendientes. APP-03 residual y APP-04 siguen abiertos para VIP/gemas/legacy; no repetir los escenarios locales ya validados para declarar cierre global.
2. Reconciliación manual de desenlaces externos inciertos y tratamiento de cuotas/stock históricos no atribuibles, sin devoluciones o limpieza ciegas.
3. E2E HTTP/cliente/Telegram y comportamiento remoto de proveedores; no sustituidos por el POST transpilado y SQLite local ya probados.
4. Intercalados de débito/reembolso de chat, último saldo, pase y cupo VIP.
5. Pagos cripto fallidos/salientes/incompletos, primera compra concurrente y cambios de catálogo.
6. Referidos parciales/concurrentes y cancelación de VIP futuro.
7. Regalos: claim competidor, lease vencido, respuesta perdida y almacenamiento parcial, en el alcance pendiente fuera de S32.
8. Desbloqueos expirados y referencias a imágenes inexistentes.
9. Cron con más de 5000 filas, usuario reactivado y entrega incierta.
10. Esquema base, FK, formatos de fecha, runner, dos prefijos 009 y aplicación parcial de migraciones; activación de inventario y artefacto sharp de destino.
11. CI, regresión global y restantes arneses/módulos transversales; las validaciones locales S32 no cierran todo el repositorio.

No ejecutar estas verificaciones ni corregir otros hallazgos sin autorización expresa. Esta actualización documenta el cierre local aprobado y conserva los demás riesgos; no habilita producción ni nuevas políticas económicas.

## 11. Fase comercial - etapa 1 local

Este bloque no cierra riesgos generales por aprobar S32/audio. Implementacion en main sobre f512138, sin commit ni activacion. Validacion y matriz exacta: PROJECT_STATE.md seccion 9.

| ID | Estado local | Riesgo y limite |
| --- | --- | --- |
| COM-01 / MED-02 | Mitigado para NUEVOS resultados del modo privado; historico abierto | Original/preview separados, bucket privado dedicado y acceso autenticado por derecho/oferta/operacion/regalo. No se privatizan ni revocan URLs publicas/caches historicas; configuracion real y E2E no comprobados. Gate sigue desactivado. |
| COM-02 | Contrato preparado; tratamiento historico pendiente | Canonicalidad por objeto/namespace y hash, aliases y clasificacion gradual. No se desactivo stock real ni se presupuso privado todo contenido conversacional. Importacion/revision y traslado de stock protegido requieren validacion posterior. |
| COM-03 | MITIGADO LOCALMENTE en etapa 2 para identidad/adquisicion verificables; residuales en seccion 12 | Una misma fotografia puede tener multiples ofertas/registros historicos. La comprobacion canonica transaccional anterior al debito esta implementada para contenido existente verificable. Replay por oferta y S32 se conservan; VIP/gemas legacy no ganan idempotencia global. No confundir adquisicion canonica con idempotencia global de generacion. |
| COM-04 | Mitigado localmente | Cliente obtiene price_gems persistido por consulta autenticada; no usa nivel actual para el precio historico. Falta de metadatos no inicia desbloqueo y permite reintentar consulta. Verificacion HTTP/Telegram real pendiente. |
| COM-05 / MED-01 | ABIERTO | R2 y catalogo no comparten transaccion con el pago/publicacion. Upload parcial, SQL fallido o bytes duplicados pueden dejar objetos huerfanos. Sin borrado ni reembolso automatico nuevo; no inferir ausencia de efecto de un timeout. |
| COM-06 | ABIERTO, gate de activacion | Se necesita esquema comercial base real, 007/008/009 y 013 compatibles; 012 se probo en coexistencia, no es dependencia de fotografia. No hay runner ni backfill remoto ejecutado. Tablas asociadas mantienen gate DDL de regalos en fixtures. |
| COM-07 | ABIERTO, reversion | Versiones previas no conocen almacenamiento privado ni precio consultado. Mantener un lector compatible y pausar nuevos escritores privados antes de reversion; no retirar bucket/esquema mientras haya derechos o operaciones pendientes. Respuestas ambiguas no autorizan regeneracion. |
| COM-08 | ABIERTO para etapas 3-5 | Atribucion fiable, aislamiento de preferencias, ranking por relevancia/coste y medicion de recordatorios/fatiga aun pendientes. No interpretar silencio, falta de saldo o fallo como rechazo. Invitaciones genericas y seguimiento actual no se consideran corregidos aqui. |

PHOTO_R2_PRIVATE_CONFIRMED es una declaracion operativa explicita, no una comprobacion remota de permisos. No activar el gate sin verificar acceso publico denegado y descargar como propietario/no propietario en E2E autorizado. Las pruebas usan credenciales sinteticas y servicios simulados.

No se modificaron precios, beneficios VIP, inventario ni politicas de reembolso. Casos externos inciertos y deuda legacy conservan las restricciones anteriores. Auditoria general de consumo/costes Cloudflare R2 permanece al final de pendientes.
## 12. Cierre local comercial etapa 2

COM-03: implementados derechos canonicos por usuario y comprobacion dentro del mismo bloqueo SQL que consumo/publicacion de contenido existente. Pruebas locales cubren dos ofertas, filas legacy/Turbo equivalentes, estaticos duplicados y dos conexiones SQLite con trabajadores competidores. No se presenta como proteccion global de cualquier flujo economico.

| Riesgo | Estado y frontera |
| --- | --- |
| Cobro repetido entre ofertas verificables | Mitigado localmente con 013: derecho antes de gemas/VIP, grant y ledger atomicos; replay sin nuevos asientos. |
| Primer receptor y aislamiento | Mensaje y derecho atomicos en publicacion S32, regalos y resultados nuevos. Ofertas bloqueadas no conceden original. Privado/exclusivo no se vende a otro destinatario ni entra en pool compartido. |
| Historicos incompletos | ABIERTO: no inferir compra de first_user_id ni de Markdown; diferentes objetos sin hash/alias verificado no se fusionan. Datos sin evidencia suficiente requieren revision. No se repararon ni eliminaron filas reales. |
| Clasificacion/volumen de stock | ABIERTO operativo: con 013 el nuevo selector comparte solo stock catalogado y verificado. Preparar clasificacion gradual antes de rollout para evitar misses y mayor uso del proveedor. No desactivar ni convertir masivamente el historico ambiguo; mantener utilidad del stock verificado. |
| Generacion nueva y resultados externos | Fuera de la garantia de fotografia existente: hash final desconocido antes de proveedor. No hay idempotencia global VIP/gemas ni nueva politica de reembolso ante incertidumbre o duplicacion externa. Se conservan modalidades y deuda legacy. |
| Respuesta perdida legacy | Derecho/resultado existente recuperable por oferta/contenido publicado; request_id de generadores VIP/gemas puede seguir sin registro. Cliente conserva ambiguedad y no inicia otra generacion automaticamente. |
| Despliegue/reversion | ABIERTO: 013 presente habilita controles independientemente del gate privado. Revertir a un escritor antiguo que ignore derechos puede reintroducir cargos duplicados; pausar escritores o mantener controles compatibles. No borrar grants/aliases al revertir codigo. |
| Infraestructura y privacidad historica | COM-01/MED-02 y COM-05 permanecen: URLs/caches publicas antiguas no revocadas; R2 fuera de SQL, posibles huerfanos, configuracion/bucket/esquema/E2E reales pendientes. |
| Efectos postpago y aprendizaje | Etapa 3 pendiente: spend_state/rewardUserTags todavia pueden perderse despues del commit. Replay canonico no debe inventar otra compra ni sumar etiquetas para reparar a ciegas. |

313/313 pruebas enfocadas y TypeScript exit 0 en este bloque; no sustituye validacion de produccion. No hubo nuevas migraciones, precios, activacion real, credenciales, commits ni despliegues. S32/audio conservan su cobertura y limites anteriores. Auditoria general de consumo R2 diferida.
## 13. Comercial etapa 3 - integridad y riesgos residuales

Estado local validado; este apartado actualiza el pendiente de aprendizaje/eventos de COM-08 y seccion 12. No equivale a activacion real.

- Mitigado localmente: evento financiero omitido despues de pago SQL, doble contabilizacion por replay canonico, preferencias perdidas tras commit y mezcla de modalidades. Eventos economicos comparten transaccion con su escritor; recibos y contadores de preferencias se recuperan atomicamente. 344/344 pruebas enfocadas y TypeScript exit 0; no prueba E2E real.
- Historico de referencia declarado fallido: excluido por cohorte 014, sin backfill de derechos/metricas/preferencias ni borrado de datos. No aplicar esta politica a un catalogo comercial legitimo sin revisar su procedencia. Mantener saldos y consumos legacy no representa reconocer compras de prueba; no se autorizo limpieza economica. Stock anterior al corte queda no elegible en el nuevo camino y requiere reposicion/revision operativa antes de activar, para evitar falta de ofertas o mayor generacion.
- Esquema real pendiente: referencia tiene 007/008, carece de 009/012/013 y de image_generations.inventory_operation_id. Prerequisito manual 013_image_generation_operation_link es one-shot tras PRAGMA; no correr ambos 013 con un runner ciego. 014 requiere 013 completa; partial failclosed. Aplicacion manual autorizada, pausa de escritores y verificacion de gate de regalos pendientes.
- Idempotencia: hechos nuevos por ledger/canonico y publicaciones S32 se deduplican; UUID de intento y ACK del cliente no convierten VIP/gemas legacy en operaciones globalmente idempotentes. Ante proveedor/commit ambiguo conservar reconciliacion; no inventar otro pago para recuperar aprendizaje ni modificar compensaciones legacy.
- Observaciones: ACK autenticado acredita render/decode declarado por cliente, no demuestra atencion humana. Descarga privada no acredita oferta vista. Silencio/falta de saldo/error no son rechazo. Nuevos clientes no emiten nada si falta gate; 404 de observacion nunca cae a generacion. Ventanas de cliente cerrado pueden dejar visualizaciones sin observar; no inferirlas retrospectivamente.
- Preferencias son muestras factuales por modalidad/personaje, no scores nuevos ni ranking activo. Recuperacion por lotes autenticados/hooks best effort deja backlog durable durante fallos; programacion operativa y supervision pendientes. No se leen preferencias legacy contaminadas cuando 014 esta activa.
- Costes/ingresos: costes desconocidos y beneficio monetario permanecen null. Gemas no son caja ni margen. Atribucion de ingreso real, cotizaciones fiables, costes de almacenamiento/egreso y evaluacion de rentabilidad pendientes; auditoria general R2 al final. No producir ROI ficticio.
- Recordatorios: eventos preparados, sin productor estructurado de reminder_prepared ni nuevo limite de frecuencia. Prompt LLM no prueba exposicion; medicion de incremento/fatiga y politica contextual pertenecen a etapa 4, sin implementacion aqui.
- Privacidad: eventos identificados por usuario/personaje son datos personales; no guardan texto de chat, URLs ni credenciales. Retencion/exportacion/borrado requiere diseno operativo compatible con inmutabilidad del ledger (sin nueva politica implementada). No desplegar un endpoint publico de metricas o reutilizar datos entre usuarios. URLs publicas historicas siguen sin revocacion retroactiva.
- Rollback: mantener lectores privados, derechos, marcador y escritores que respeten cohorte/eventos; pausar generacion/ventas si se revierte a codigo que ignora 013/014. No borrar sidecars ni liberar recursos automaticamente por ausencia de telemetria. R2 permanece fuera de transaccion SQL; huerfanos/reconciliacion y E2E privado siguen abiertos.

No se modificaron precios, reglas VIP/gemas, permisos comerciales ni politicas de reembolso. No hubo conexion a Turso/Vercel ni alteracion de la base original.

## 14. Comercial etapa 4 - seleccion y fatiga (local)

Actualiza los pendientes de contexto/recordatorios de COM-08 y seccion 13: seleccion persistida, invitaciones veraces y recordatorios instrumentados implementados localmente. No representa resultados de conversion reales ni rollout.

| Riesgo | Cobertura y limite |
| --- | --- |
| Imagen inexistente o invitacion contradictoria | Mitigado con modalidad persistida antes de invitacion; pool verificado frente a propuesta nueva explicita. Revalidacion de personaje, outfit, nivel, perfil Turbo, alias, escena y cohorte dentro de entrega. Si algo cambia, conflicto sin sustitucion/cobro. Disponibilidad fisica del objeto R2 aun requiere E2E/operacion real. |
| Fatiga, negaciones y rechazos | Bloqueo persistente ES/EN; ofertas 6 mensajes+1h; recordatorios maximo uno por oferta y por personaje/24h, con vigencia y cese por compra/rechazo. Contexto/negacion usa lexicos acotados y puede omitir matices, sarcasmo o idiomas adicionales; no se presenta como comprension semantica completa. No interpreta silencio o error como rechazo. |
| Seleccion y preferencias | Solo nuevas etiquetas/verificacion 014 y preferencias propias; filtros estrictos y 100 candidatos maximo. Ranking determinista y conservador, sin nuevo modelo. Puede no hallar stock relevante fuera del limite o vocabulario; no garantiza optimo comercial ni mejoras de conversion. Costes desconocidos no se sustituyen por cero. |
| Inventario sobrevenido | Invitacion pool rechazada si aparece token/pase antes de aceptarla; no consume inventario ni cambia silenciosamente prioridad. Modalidades que prometen novedad siguen generacion nueva. |
| Concurrencia/replay pool | Resultado, mensaje, derecho y oferta quedan en la misma tx. Otra oferta adquirida produce replay gratuito. No se extiende la afirmacion a cualquier generador legacy. |
| Generacion incierta | started impide reinicio automatico y conserva request_id. S32 reconcilia con sus garantias previas. Legacy VIP/gemas no obtiene idempotencia global; publicacion seguida de fallo al finalizar oportunidad y claims con preflight posterior fallido pueden exigir revision manual conservadora. No hay reembolso/liberacion nuevos por telemetria incompleta. |
| Reversion/cliente abierto | Aceptacion y reconciliacion usan endpoints independientes autenticados. 404 no cae a generacion; pendiente por sesion permanece. Conservar lectores/derechos/esquema/controles compatibles o pausar escritores al revertir. No borrar sidecars para desbloquear solicitudes ambiguas. |
| Migracion/servicios ausentes | Sin 015 o privado no listo se suprime invitacion automatica no verificable, sin romper historial/chat; acciones previas mantienen gates. Orden manual de ambos 013, 014 y 015, configuracion privada y E2E siguen pendientes. No activar con migracion parcial. |
| Privacidad/medicion | ACK de visibilidad no prueba atencion humana ni causalidad comercial. Retencion/borrado y accesos operativos siguen por definir; no se almacena texto conversacional en oportunidades (solo escena/contexto acotado e invitacion). Las URLs publicas historicas conservan riesgos anteriores. |

396/396 pruebas enfocadas, TypeScript y diff check correctos; revision independiente estatica sin bloqueantes adicionales. No se modificaron precios, beneficios VIP, gemas, S32, regalos ni politicas de reembolso. Etapa 5 no iniciada; auditoria de costes R2 al final.

## 15. Comercial etapa 5 - aprendizaje y medicion (local)

Actualiza el pendiente de optimizacion de secciones 13/14. Implementacion local y 424/424 pruebas enfocadas; no mejora de conversion/rentabilidad acreditada con usuarios reales.

- Integridad mitigada: fuente compartida de proyeccion/ranking/informes excluye historico de pruebas y valida propietario/alias/derecho/ledger. No usar contadores huerfanos como preferencia; proyeccion atrasada/inconsistente se informa y solo hechos verificados influyen. No reparar balances, conceder derechos o limpiar datos para corregir telemetria.
- Sobreajuste mitigado por confianza gradual, minimo 3 contenidos independientes y pesos separados por modalidad; etiquetas/exposiciones repetidas no fabrican evidencia. Interes explicito tiene mas peso que observacion; descargas/silencio/errores no son rechazo. Pesos son heuristicas versionadas, aun requieren evaluar sesgo, vocabulario y calidad con datos nuevos consentidos.
- Renovacion de estilo: las senales explicitas siguen deduplicadas por oferta. Un nuevo click de interes sobre la MISMA oferta despues de rechazo posterior no crea una intencion nueva; renovacion requiere otra evidencia explicita nueva verificable. No prometer un toggle reversible ni reenviar una senal vieja para superar veto. No se redisenaron IDs de senales sin consenso.
- Atribucion mitigada: exposicion debe preceder compra aun en mismo segundo. Compras/rechazos de una oferta compartida por varias oportunidades tienen atribucion unica. El diagnostico de excluidos no representa ventas ni preferencias del historico.
- Rentabilidad incompleta: gasto en gemas no es ingreso monetario; coste original es hundido y no sirve como coste de entrega. Sin cotizacion fiable de reutilizacion/generacion, null. No existe margen/ROI real calculable con datos actuales; costes R2/egreso y atribucion monetaria siguen pendientes, auditoria general R2 al final.
- Experimentos OFF y manuales: solo copy-v1/reminder-holdout-v1, allowlist <=100 y tres variables explicitas, sin auto-promocion. Mantener esquema 015 completo. Decisiones persistidas no cambian por replay/reversion ni al apagar configuracion; solo futuras asignaciones cambian. Ningun brazo altera precios, derechos, beneficios o aumenta presion/frecuencia.
- Estadistica: asociacion temporal de recordatorios no prueba incremento. Holdout aleatorizado se mide por elegibilidad, no solo quienes vieron el recordatorio; diferencia tras minimo 20 usuarios distintos maduros/brazo sin solapamiento sigue requiriendo revision estadistica, ventanas/segmentos/sesgos y pruebas adicionales. No desplegar ganador automaticamente ni afirmar significancia por ese umbral.
- Informes internos sin endpoint nuevo. Llamadores operativos deben usar transaccion de lectura para snapshot coherente; cargas/latencia SQL sobre servicio real, acceso administrativo, retencion/borrado y E2E pendientes. No compartir preferencias entre personajes/usuarios ni registrar texto de chat/URLs/credenciales como aprendizaje.
- Garantias previas se conservan: filtros del pool, seleccion persistida, derechos/replay, S32, regalos/audio y limites. VIP/gemas legacy no tienen idempotencia global; huecos de publicacion/finalizacion y resultado externo incierto permanecen para reconciliacion/revision, sin reembolso/liberacion nuevos.

Sin migracion adicional ni cambios economicos. Orden manual y pruebas exactas: PROJECT_STATE.md seccion 13. Produccion/configuracion privada/migraciones/reversion siguen pendientes; no activados por la entrega local.

## 16. Auditoria final comercial: riesgos residuales

Correcciones/validaciones: PROJECT_STATE.md seccion 14. TypeScript salida 0, 773/773 en 34 archivos; revision estatica independiente sin bloqueantes locales finales. APTO para preparar despliegue condicionado, NO produccion validada.

- Altos corregidos: relajacion de privacidad por hash, precio invalido/transaccion abierta, carrera de seleccion pool, identidad canonica confundida con objeto fisico. Oferta unlocked sin adquisicion verificable exige reconciliacion; gate privado incompleto bloquea consumo/proveedor.
- Medios corregidos: esquema parcial por columnas, aprendizaje/recomendacion contaminados por historicos, N+1 de etiquetas, presupuesto/limitador de accept. No se cambiaron reglas economicas.
- Privacidad operativa: PHOTO_R2_PRIVATE_CONFIRMED es declaracion del operador, no inspeccion de Cloudflare. Verificar bucket sin r2.dev/dominios. Copias publicas/cacheadas/descargadas no se revocan; derechos previos se conservan al restringir clasificacion.
- Stock: identidad verificable no inspecciona semanticamente pixeles. Historico ambiguo no se comparte/aprende/otorga derechos; revisar procedencia/etiquetas/outfit/modalidad/LoRAs. No hubo limpieza de saldos/spend_state/contadores economicos historicos.
- Economia residual: contenido conocido con derecho canonico tiene replay gratuito. Generacion NUEVA puede producir mismo contenido tras consumo legacy VIP/gemas. No hay garantia universal de novedad, compensacion nueva ni idempotencia global legacy. Estados iniciados, resultado externo incierto o hueco publicacion/finalizacion requieren reconciliacion manual sin reembolso automatico.
- Rendimiento: indices cubren derechos/eventos/personaje; generated_images.r2_key hace SCAN y pool usa ordenacion temporal. Limite de 100 candidatos/48 consultas requiere medicion remota/canary. Sin indice/migracion especulativa que altere gate de regalos.
- Preexistente fuera de comercio: /api/audio-operations/generate usa limite generico 150/min frente a legacy audio 10/min. Revisar antes de activar audio. Upstash ausente/con fallo mantiene fail-open previo: verificar gateway/limitador operativo.
- Copia offline no acredita schema/latencia Turso real. Ambos 013 requieren orden y ALTER condicional; verificar aplicacion parcial con escritores pausados. Sin migraciones reales.
- Metricas sin coste/ingreso fiable mantienen null. Observacion no prueba causalidad; experimentos OFF sin autopromocion. Minimo de 20 usuarios maduros por brazo no prueba significancia. Costes generales R2 siguen pendientes al final.
- Reversion: false en PHOTO_PRIVATE_DELIVERY_ENABLED conduce a legacy publico, no es kill-switch. Pausar escritores y mantener lectores privados/derechos/tablas. Restaurar respaldo previo despues de nuevas transacciones puede perder saldos/derechos; exige reconciliacion, no rollback ciego.

E2E, configuracion privada, catalogo y controles operativos siguen pendientes. Sin acceso a produccion, secretos, commit o despliegue.

## 17. R2 compartido con proxy publico restrictivo: estado local

Se habilita como ALTERNATIVA a bucket separado solo con Worker public-assets-v1, acceso directo publico deshabilitado y confirmaciones explicitas. No se retiraron autenticacion, derechos ni rechazo del bucket audio. Configuracion/activacion reales pendientes. Sustituye prohibicion absoluta previa de compartir bucket; no autoriza bucket publicamente accesible.

- Manifiesto exacto evita exponer orig/blur/generated, *_1..4, private-photos/private-audio o claves desconocidas. 111 claves previstas por codigo; existencia/contenido reales sin verificar. Una clave publica sobreescrita con contenido privado lo publicaria: preservar finalidad de esas claves.
- Confirmaciones de infraestructura no son prueba automatica. R2.dev, dominios directos, otros Workers/aliases y cache previa pueden eludir el proxy. Verificacion real y purga obligatorias ANTES de escribir privados; CORS/prefijos no protegen objetos.
- Corte de dominio puede interrumpir servicio; enlaces historicos a orig/blur/generated y fotos estaticas no estan permitidos. No eliminar objetos ni abrir prefijos completos para repararlo. Requiere revision/transicion con identidad y derechos antes de declarar continuidad. Sin backfill de pruebas fallidas.
- Mismo bucket implica credenciales de servidor con alcance sobre contenido publico y privado; Worker no recibe S3 secrets pero binding accede al bucket. El control de codigo/manifiesto y todos los otros publicadores es parte de la frontera de seguridad. Sin aislamiento fisico por prefijo.
- Host de plantilla tomado de next.config.js, bucket placeholder/routes vacias. Revisar base publica/subrutas y configuracion efectiva; no hay Wrangler build ni E2E remoto. Pruebas simuladas no acreditan configuracion Cloudflare.
- Normalizacion URL puede ocurrir antes del Worker. La garantia es lookup R2 en whitelist exacta; no prometer que se conserva el raw original de todos los clientes/proxies.
- Reversion nunca debe restaurar acceso directo publico tras almacenar privados. Pausar escritores, conservar lectores/derechos y corregir proxy. Audio no cambia; experimentos OFF.

Validacion: 56 casos nuevos, matriz 376/376 en 12 archivos y TypeScript salida 0. Procedimiento manual: workers/public-assets/README.md; estado: PROJECT_STATE.md seccion 15. Costes R2 fuera de este bloque.

## 18. Nuevo pool vacio y exclusion total del stock historico

Regla definitiva sustituye elegibilidad comercial gradual del catalogo antiguo: ningun objeto ya existente entra automaticamente al nuevo pool. Preservar fisicamente contenido/referencias y derechos verificables; la transicion de acceso historico es independiente, nunca sembrar membership desde ella.

016 crea sidecars vacios; activacion transaccional persistente antes del proveedor y membresia solo por INSERT nuevo, ticket backend e identidad/hash/claves/procedencia generated/reusable. No confiar en fecha, prefijo ni metadatos copiados. Colision de hash fuera del pool vigente se rechaza antes de mutar/publicar; no es una promesa de novedad del proveedor y puede dejar coste/objetos huerfanos. No nueva compensacion/reembolso ni idempotencia global VIP/gemas.

Con016 instalado, flag privado false bloquea nuevas generaciones principales/regalos y no reabre raw/static. Sin016+gateoff existe legacy previo: NO es el nuevo pool ni debe habilitarse como sustituto. Membership no revoca derechos/replay adquiridos. Algunas salidas explicitamente unclassified nunca entran hasta una decision funcional distinta; no promocionar para llenar stock.

Migracion016 requiere cadena hasta015 y aplicacion manual con escritores pausados; no correr en produccion en esta entrega. Desplegar codigo completo y mantener DB/epoch/members en rollback; volver a build pre016 puede reabrir historico. Respaldo consistente con operaciones/R2; no restaurar DB vieja tras nuevas compras. Privacidad real Worker/directURL/alias/caches, continuidad de historico y E2E siguen pendientes. getPoolStats legacy cuenta historico y no debe presentarse como tamano del nuevo pool; nueva membresia es su fuente.

Pruebas y archivos: PROJECT_STATE.md seccion16. Ningun aprendizaje/modelo nuevo, cambio de precio/saldo ni activacion de infraestructura.

## 19. Cierre R2/pool: pendientes operativos y producto

- Corregido riesgo de cobrar oferta historica cuya URL bloquea Worker: desde016 unlock no privado falla409 antes de consumo, sin revocar grants. Recuperar mensajes/replays adquiridos con URL legacy requiere decision de producto/entrega autenticada aparte; no ampliar whitelist ni importar al pool. Recursos dinamicos publicos fuera catalogo conocido necesitan inventario manual, no estan acreditados por lectura del codigo.
- Dedup previa a PUT valida snapshots/epoch/provenance bajo bloqueo de registro. Evita uploads conocidos innecesarios/historicos, pero carreras, fallo parcial y SQL/aborto tras PUT aun pueden dejar huerfanos. Sin borrado, retry pagado ni compensacion nueva. Proveedor puede haber trabajado; VIP/gemas legacy no adquieren idempotencia global.
- Wrangler ausente localmente: pendiente empaquetado/dry-run en entorno autorizado, sin instalar dependencias durante auditoria.485/485, TypeScript y SQLite local no acreditan acceso Cloudflare, DNS/caches, permisos efectivos, Vercel o latencia real.
- No hay defaults verdaderos en confirmaciones. La evidencia real para PRIVATE_CONFIRMED/policy/direct-access-disabled corresponde al operador. Cerrar r2.dev y TODOS los otros origins/aliases/publicadores; probar objeto protegido existente y purgar caches. El Worker no puede demostrar desde su codigo que otro publicador no exista.
- Procedimiento de migracion/activacion y rollback en README final. Escritores pausados,016 despues015, primer013 condicional. No downgrade a build pre016 ni apertura publica/restauracion DB antigua tras operaciones nuevas. Mantener audio independiente, pool inicialmente vacio y experimentos OFF. Sin auditoria economica completa R2 ni produccion activada.

## 20. Entrega hibrida sin Workers: riesgos y activacion pendiente

El diseno vigente retira la dependencia operativa del Worker y conserva sus archivos historicos. La implementacion local esta validada; produccion no.

- Los 111 recursos publicos estan recuperados y verificados localmente (95 fuentes, 26.720.652 bytes de descarga; 29.331.009 bytes publicos). Disponibilidad HTTPS externa y referencias Runware aun pendientes. NEXT_PUBLIC_ASSETS_BASE_URL debe configurarse ANTES del push a main, que puede desplegar automaticamente; falta de valor conserva rutas locales en interfaz pero bloquea Runware antes de HTTP. No cambiar NEXT_PUBLIC_R2_PUBLIC_URL: participa en identidades y entregas legacy.
- Firmas GET de 120 segundos solo para reutilizables autorizadas: son bearer compartibles, sin revocacion individual inmediata. Un Blob descargado sigue disponible al vencer. Privados/exclusivos conservan auth en cada descarga HTTP. No hay idempotencia global nueva para VIP/gemas.
- Confirmaciones privadas obligatorias globalmente; configuracion antigua bloquea tambien el proxy. Verificar una clave protegida existente por S3 sin firma, r2.dev, dominios, aliases y caches. CORS no es autorizacion. No se inspeccionaron servicios reales.
- Proxy/uploads de fotos limitados a 4 MiB. Un privado anterior mayor puede requerir recuperacion manual, sin borrar, comprar ni regenerar automaticamente. No hay transformaciones Next automaticas; preparar publicos optimizados. Sin Next build/E2E real.
- Sentry/PostHog filtran tokens y reducen replay/red/performance/debug/trazas; Analytics manual, autocapture, flags y SQL permanecen. Loggers externos necesitan verificacion manual.
- Cuotas publicadas: R2 Standard 10 GB-mes, 1 M A y 10 M B; Vercel Hobby 100 GB transferencia, 10 GB origen, 1 M invocaciones, 4 h CPU y 360 GB-h; Turso Free 5 GB, 500 M filas leidas y 10 M escritas. Cuotas compartidas, plan vigente y resto de servicios impiden garantizar $0. Fuentes/procedimiento en docs/photo-delivery-hybrid.md; no se consultaron consumos reales.
- Final 558/558 y TS 0; hubo un fallo concurrente inicial no reproducido aislada ni en la matriz final. Causa no confirmada: conservar caso/diagnostico y verificar carga real antes de usuarios.

Sin nueva migracion ni ejecucion real. Pool 016 conserva inicio vacio y exclusion historica. Rollback solo compatible/read-only con schema/derechos/bucket privado; no reabrir publico ni restaurar DB antigua tras operaciones posteriores.

### Separacion publica local (2026-11-15)

Staging de recuperacion conservado y excluido de Git/Vercel; 370 archivos ajenos fuera de alcance. Copiar recursos publicos no acredita privacidad real de R2 ni compatibilidad de todos los historicos con bucket privado. No publicar variantes, originales, previews comerciales o audio como solucion. Pendiente auditoria independiente R2-Turso para referencias a objetos eliminados, sin borrar registros ni alterar derechos o economia. No nuevas migraciones ni activacion de variables reales. Coste cero no garantizado; estaticos agregan 29.331.009 bytes al repositorio y transferencia CDN segun uso.

## Gates comerciales y Stars: estado vigente (2026-11-16)

- Usuario comunica migraciones hasta016 instaladas y marcadores13/14/15 presentes, activacion008=0 y pool0/0. No repetir migraciones anteriores ni tomar los apartados historicos como estado remoto actualizado. Este bloque no accedio a produccion.
- Corregido encendido funcional por mera presencia de esquema:COMMERCIAL_PHOTOS_ENABLED defaultOFF; pool exige ademas COMMERCIAL_PHOTO_POOL_ENABLED. Chat, aceptacion, desbloqueo nuevo, seleccion y recordatorios validan autorizacion y R2 privado antes de consumir. PoolOFF oculta incluso recordatorios persistidos de ofertas pool, sin borrar registros. No modificar ni reiniciar marcadores/fronteras14/15/016.
- La disponibilidad comprobada es de configuracion: no verifica existencia/ACL efectiva de objetos, acceso publico alternativo, cuotas ni salud remota del proveedor. Confirmaciones R2 solo deben establecerse tras verificacion humana; servicios pueden fallar despues del preflight y siguen las garantias existentes de error/reconciliacion.
- Los gates no son mantenimiento global ni un kill switch de operaciones ya iniciadas. Derechos adquiridos, replay, publicaciones/reembolsos en vuelo y auditoria financiera siguen disponibles; no liberar cuota ni reembolsar automaticamente resultados inciertos. VIP/gemas legacy no adquieren idempotencia global por estos controles.
- Regalos exclusivos mantienen su gate propio, no activan pool. Sin ticket no se permite que bytes ya catalogados se conviertan en nueva generacion privada/exclusiva; unica reutilizacion acreditada: mismo regalo/evento/usuario/personaje/outfit. Colision falla controladamente, sin regenerar automaticamente ni retirar derechos antiguos.
- Stars pendiente:crash nativo Windows0xC0000005 reproducido con codigo3221225477 ystderr vacio; worker puede caer incluso tras16 asserts aprobados. No identificado el modulo causante(Node26.13.0/libsql0.4.7); ausencia de evidencia en EventViewer no lo descarta. No atribuir a gates ni declarar resuelto por rondas aisladas verdes. Necesita diagnostico nativo/reproduccion controlada en runtime compatible antes de dar verde la bateria de pagos; sin actualizar dependencias en este bloque.
- Inicialmente fallo aceptacion concurrente pool(200/500); exacta causa no capturada. Caso aislado y matrices finales pasan. Se demostro por separado un lector de fixture sin espera ante bloqueo; corregido busy_timeout solo del harness y prueba pasa. No afirmar sin evidencia que explica cualquier500 historico.
- Validacion final:291/291 mas112/112 tras ultimo ajuste(292casos distintos),TypeScript0. No bateria global verde ni E2E remoto. Logs ignorados bajo.local-test-tmp; no incluirlos en Git. Sin cambios economicos, dependencias, credenciales, migraciones ni activacion remota.
