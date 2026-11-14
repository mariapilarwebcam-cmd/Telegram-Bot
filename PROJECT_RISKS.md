# Taboo Realm — Registro de riesgos y hallazgos

Fecha: 2026-11-13.
Fuente: auditoría inicial y seis bloques de inspección estática, contrastados por el principal.

Registro historico: las resoluciones locales S32 se actualizan abajo; ver PROJECT_STATE.md para evidencia y limites. Los demas hallazgos siguen pendientes.

## Convenciones

Estado de cada entrada:

- V-L: implementado y validado localmente; sin certificacion de produccion.
- P-IE: pendiente; evidencia por inspección estática.
- P-HP: pendiente; hipótesis o riesgo condicionado que requiere pruebas/contexto.
- P-OV: pendiente; observación o decisión operativa por verificar.

La auditoria inicial fue estatica. Las validaciones locales posteriores de S32 se documentan en PROJECT_STATE.md; las referencias historicas pueden haberse desplazado.

## 1. Fase 3.2 y operaciones de inventario

| ID | Gravedad | Evidencia | Escenario / consecuencia | Estado |
| --- | --- | --- | --- | --- |
| S32-01 | BLOQUEANTE original | PROJECT_STATE.md: validacion previa y prueba inventory-consumption actualizada | Recuperacion exterior tras consumo confirmado, con devolucion unica de la clave original. | V-L |
| S32-02 | BLOQUEANTE original | app/api/generate-image/route.ts; PROJECT_STATE.md | La limpieza no impide resolver la operacion ni revierte un reembolso confirmado. Aprobado por usuario. | V-L |
| S32-03 | ALTA original | lib/inventory-operations.ts; lib/inventory-operations-http.ts | Se omiten claves invalidas sin alterarlas; inventario exclusivamente invalido bloquea economia y proveedor. Aprobado por usuario. | V-L |
| S32-04 | MEDIA original | app/api/generate-image/route.ts; lib/inventory-operations-http.ts | Huella v2 de intencion/contexto; replay anterior a seleccion mutable. Fingerprints historicos no se reinterpretan sin evidencia; reconciliacion por ID disponible. | V-L |
| S32-05 | ALTA original | lib/image-request-client.ts; app/api/image-operations/reconcile/route.ts; app/chat/[id]/page.tsx | ID pendiente por sesion y deduplicacion; reconciliacion exclusiva por endpoint firmado separado, 404/redirect sin fallback economico. Servidor mantiene photo_token_only; legacy ambiguo bloqueado. | V-L; compatibilidad corregida |
| S32-06 | MEDIA original | lib/inventory-operations-http.ts; app/api/generate-image/route.ts | Recuperacion segura bajo demanda con transaccion y fencing de cuota/proveedor. Intentos inciertos y cuotas historicas no vinculadas quedan retenidos para revision. Sin expiracion economica automatica ni cron activado. | V-L; reconciliacion residual |

### Compatibilidad de reversion S32 (2026-11-13)

- Riesgo demostrado: el servidor base main@4d70649 interpreta action=reconcile_operation sobre /api/generate-image como nueva generacion; reproducido en arnes aislado con consumo VIP y proveedor sinteticos.
- Corregido: cliente usa exclusivamente POST /api/image-operations/reconcile para pendientes, sin action/flags economicos y sin redirecciones. Ausencia del endpoint, errores de red/autenticacion o respuesta ambigua preservan ID y no producen POST economico. El servidor S32 rechaza el action antiguo con 410.
- Autenticacion: firma Telegram directa y middleware privado existente; propietario/personaje comprobados por el reconciliador real. No cambian consumos ni reembolsos aprobados.
- Evidencia local: TypeScript exit 0; cinco archivos enfocados, 112/112, exit 0. Pruebas de reversion/servidor antiguo, reintentos, 404 HTML, restauracion, firma real sintetica y propiedad en SQLite. No ejecucion de servicios reales.
- Residual: clientes intermedios que ya tengan servido el protocolo inseguro no pueden corregirse retroactivamente; no desplegar esas versiones. La version corregida falla de forma cerrada ante un servidor antiguo. No se amplia la idempotencia legacy ni se garantiza persistencia tras borrar sessionStorage.
- Estado: V-L, bloqueante de compatibilidad previo a integracion resuelto localmente. Produccion y su empaquetado/plataforma siguen pendientes de verificacion autorizada; sin despliegue realizado.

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
| APP-03 | ALTA | app/api/generate-audio/route.ts:64,104,132,190,206,232 | Audio conserva cobro, proveedor, asiento y compensación separados, sin intento persistido. Timeout/cierre puede dejar consumo sin resultado o devolución tras desenlace externo incierto. Deuda de Fase 3.3, no corrección autorizada. | P-HP |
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
| MED-03 | ALTA | lib/ai.ts:495,585,788 | Chat/audio sin timeout o señal propios; modelos secuenciales pueden agotar función antes de fallback/compensación. Consecuencia efectiva requiere pruebas. | P-HP |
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
| Q-01 | MEDIA | package.json:5; tests/image-route-operations-focused.test.cjs:12 | Node >=20 permite un runtime sin node:sqlite, requerido por el arnés. Separar mínimo de aplicación y de pruebas. | P-IE |
| Q-02 | ALTA | tests/image-route-operations-focused.test.cjs:38,328,385 | Suite focalizada carga helpers, no POST; doble envío es secuencial y rollback falla antes de insertar. No acredita integración, concurrencia ni rollback parcial. Otros arneses/stubs siguen pendientes. | P-IE |
| Q-03 | MEDIA | package.json:8; inventario de tests del bloque 1 | Sin script test declarado; batería completa, CI y resultados independientes no revisados. Rangos de dependencias no acreditan versiones instaladas ni vulnerabilidades. | P-OV |
| Q-04 | ALTA | migrations/002_gem_purchase_records.sql:32; 004_gem_purchase_commission_decision.sql:18; 005_gem_purchase_commission_referrer.sql:19; 011_stars_admin_review.sql:2 | Mezcla de cambios one-shot y reaplicables. Sin runner/esquema base completo acreditados, aplicar parcialmente o repetir puede fallar. Dos prefijos 009 requieren conocer identificación del ejecutor. | P-OV |
| Q-05 | MEDIA | migrations/001_vip_payment_records.sql:4,113; 003_referral_commission_uniqueness.sql:33,62; 009_inventory_operation_results.sql:71 | FK requieren activación efectiva; triggers de comisión no reparan duplicados históricos; 009 no impone toda coherencia de fases. Verificar base aislada antes de aplicar. | P-OV |
| Q-06 | BAJA | tsconfig.json:25; inventario b1-review | Include amplio puede incorporar artefactos TypeScript ajenos al código operativo. No se verificó alcance efectivo del compilador. No leer logs como si fueran código. | P-HP |
| Q-07 | MEDIA | README.md:10,62,156; lib/ai.ts:470; lib/db-queries.ts:41 | README diverge de modelos y columnas utilizadas. No usarlo solo para bootstrap ni tratar comentarios de autorizaciones/pruebas como verificación independiente. | P-IE |

## 9. Precisiones e hipótesis descartadas

- getSeenR2Indices, getUserTopTags y saveContentTags absorben sus errores. No son ejemplos de excepción propagada para S32-01. El bloqueo sigue sustentado por getActiveSubscription y SQL directo.
- report_stars_payment captura excepciones ordinarias. Se retira la hipótesis de que esas excepciones impidan llegar al cierre de sesión del webhook. Cancelación o terminación del proceso no quedan verificadas.
- La factoría distingue Runware legacy/Turbo/Wiro; no todo Runware usa LoRA.
- El callback de generación no conectado en outfits/equip no elimina el worker de regalos: entrega y procesamiento son rutas distintas.
- No se demostró acreditación doble en el camino transaccional normal de ruleta, publicación SQL parcial de regalos ni bypass de los cuatro endpoints internos de pagos.
- No se acredita ausencia de regresiones por no haber identificado otra falla estática.
- Lecturas con exit 0 no son pruebas de aplicación aprobadas.

## 10. Verificaciones pendientes, sujetas a autorización

1. Fallos y commits inciertos en consumo/inicio/publicación de Fase 3.2.
2. Claves legacy NULL/vacías/espacios con tokens válidos posteriores.
3. POST real, rollback después de cada inserción y dos conexiones independientes.
4. Intercalados de débito/reembolso de chat, último saldo, pase y cupo VIP.
5. Pagos cripto fallidos/salientes/incompletos, primera compra concurrente y cambios de catálogo.
6. Referidos parciales/concurrentes y cancelación de VIP futuro.
7. Regalos: claim competidor, lease vencido, respuesta perdida y almacenamiento parcial.
8. Desbloqueos expirados y referencias a imágenes inexistentes.
9. Cron con más de 5000 filas, usuario reactivado y entrega incierta.
10. Esquema base, FK, formatos de fecha, runner y aplicación parcial de migraciones.
11. Revisión de arneses, lockfile, CI, módulos transversales y regresión legacy.

No ejecutar estas verificaciones ni corregir hallazgos sin autorización expresa. Registrar evidencia de implementación y verificación antes de cerrar una entrada.
