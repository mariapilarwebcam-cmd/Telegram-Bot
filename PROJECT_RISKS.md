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
