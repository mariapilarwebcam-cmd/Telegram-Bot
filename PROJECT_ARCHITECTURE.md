> **Estado vigente — 26/11/2026.** Base oficial: e3a1aa8525868416f19740a5a442183c5acf0457; rama release/character-personalities-c. Repositorio: C:/Users/user/TabooRealm-Backups/C-Commit-367d42fd-88ca-4c26-ac19-907ccb1d9d0f/Repository. Documentación aprobada e incorporada al árbol de trabajo, sin staging ni commit; los archivos funcionales permanecen intactos.

## Arquitectura vigente: actualización documental, sin nueva auditoría

El candidato integra Node 22.23.5, Next15.5.29, React/ReactDOM19.3.1, Sharp0.35.5 y SDK Telegram8.0.2; builds y pruebas de compatibilidad aprobados en sus expedientes. Las versiones instaladas y los contratos no se cambian por este documento.

A+B mantienen política común pura de niveles y economía Hook. C añade catálogo de 72 identidades y 5 etapas ES/EN: se compone base+solo etapa activa, con nombre configurado y techo A+B. Chat y los dos consumidores de audio usan ese compositor; recuperación conserva snapshots. Memoria narrativa D y la integración comercial adicional F siguen pendientes de diseño definitivo.

Selección de proveedor exclusiva del servidor; admisión de nueva generación separada de snapshots/replay.72 perfiles de identidad Runware registrados con peso 1.0, entrega real OFF; disponibilidad desconocida no permite fallback Wiro, ni fallos del proveedor. Elusarca separado/OFF; Ruby histórico. Descarga Runware segura y caché privada/autorizada, diagnósticos de retención y audio optimizado de BL23-B1–B4 conservan sus límites aprobados. No hay eliminación automática de R2.

Turso: el candidato requiere los contratos hasta028; E comparó30 archivos (009/013 duplicados por nombre completo). El SQL pendiente vive fuera del repositorio y no se ha instalado remotamente. Las tablas de eventos/proyecciones comerciales existentes se reutilizan para F; no se confunden con recuerdos narrativos.

Recursos principales existentes para pruebas controladas, no servicios duplicados. Configuración externa, seguridad operativa y activaciones quedan sujetas al plan vigente y permisos del propietario.

El texto anterior al presente corte se conserva íntegramente más abajo como **registro histórico**, no como instrucciones operativas actuales. Fechas, main, versiones, “pendiente de auditoría” y “siguiente paso” de aquel registro describen su momento. Prevalecen este encabezado y [la continuidad vigente](docs/CONTINUITY_HANDOFF.md). No repetir auditorías, pruebas ni builds cerrados.

**Secuencia operativa vigente:** completar D y F antes de instalar las migraciones en Turso. Después, el propietario ejecutará y verificará manualmente los bloques autorizados, con respaldo, drenaje y transacción fiable. E permanece preparado, no instalado. Piloto LoRA previsto: 8 imágenes de los mismos 4 personajes en niveles 3 y 4; posteriormente los 68 restantes. Sin autorización de ejecución ni gasto.

---

## Registro histórico íntegro

# Taboo Realm — Arquitectura identificada

Fecha de referencia: 2026-11-13.
Fuente: inspección histórica y contraste documental del commit 91e7ca2 integrado en main. Se conservan las correcciones S32 y se registra la implementacion local autorizada de audio_token 3.3 y sus pruebas. Las demas areas conservan su inspeccion previa, sin nueva auditoria ni acceso a produccion.

Este documento describe código inspeccionado. No acredita funcionamiento, configuración, migraciones aplicadas ni disponibilidad de servicios en producción. Estado y pendientes: PROJECT_STATE.md. Defectos y riesgos: PROJECT_RISKS.md.

## 1. Componentes

Taboo Realm combina una Telegram Mini App con bots de Telegram y personajes de IA.

| Componente | Ubicación | Responsabilidad |
| --- | --- | --- |
| Interfaz Next.js | app/, components/ | Catálogo, chat, tienda, onboarding, ruleta y ajustes |
| API TypeScript | app/api/ | Identidad, funcionalidades, economía y tareas programadas |
| Bot principal | api/bot/ | Onboarding, facturas, recibos de pago y notificaciones |
| Bot de soporte | api/support/ | Comunicación con administradores y revisión Stars |
| Persistencia compartida | lib/turso.ts, lib/db-queries.ts, clientes Python | Acceso a Turso/libSQL |
| IA conversacional y audio | lib/ai.ts | OpenRouter y DeepInfra |
| Imágenes | lib/image-provider*, lib/runware*, lib/wiro* | Selección, composición y transporte |
| Almacenamiento | lib/image-storage.ts, lib/r2-upload.ts | Original y blur en R2 |
| Inventario y regalos | lib/inventory-*, lib/gift-* | Capacidad, consumo, eventos y publicación |
| Esquema incremental | migrations/ | Cambios económicos y ledgers |
| Verificación local | tests/ | Arneses JS/Python y pruebas SQLite |

Los manifiestos declaran Next.js 14.0.4, React 18, TypeScript, Node >=20 y Python >=3.12, con FastAPI y aiogram. Para S32 se comprobó TypeScript 5.9.3 y sharp 0.32.6; el entorno de pruebas utilizado fue Node 26.13.0 Windows x64. Esto no es una comprobación integral de dependencias, Python o plataforma de producción.

Vercel está configurado localmente para funciones TypeScript/Python y cuatro cron. No se verificó despliegue ni ejecución remota.

## 2. Cliente, identidad y autenticación

app/layout.tsx compone PostHog, UserProvider y TonProviderClient; carga Telegram WebApp e incluye navegación global.

UserContext obtiene initData del SDK, lo conserva mediante telegram-fetch y consulta /api/me; recurre a /api/init-user si es necesario. tgFetch incorpora Authorization: tma <initData>.

El backend verifica HMAC-SHA256 con Web Crypto, rechaza claves duplicadas y valida usuario y auth_date. La antigüedad predeterminada es 24 horas, con tolerancia futura de 60 segundos.

El middleware establece x-telegram-id-validated y lenguaje a partir de la firma. No debe considerarse initDataUnsafe una credencial.

Excepciones del middleware: health, debug, grupos bot/cron/support y manifest TON. Sus controles propios deben evaluarse individualmente. Los endpoints de pagos y webhooks inspeccionados sí tienen autenticación propia.

Upstash limita por IP cuando está configurado; su ausencia o error permite continuar.

Referencias: middleware.ts:68,142; lib/validate-telegram.ts:65; lib/UserContext.tsx:132; lib/telegram-fetch.ts:18.

## 3. Persistencia

TypeScript utiliza un cliente compartido @libsql/client:

- query, queryOne y execute ejecutan sentencias independientes.
- transaction usa un batch de escritura.
- Los núcleos económicos también abren db.transaction('write') directamente.

db-queries.ts reúne usuarios, personajes, historial, compras, comisiones, VIP, pases, cuotas y preferencias. No es el único escritor: varias rutas ejecutan SQL directamente.

Python utiliza HTTP v2 de Turso con una sentencia y cierre por llamada. Sus helpers son síncronos; no componen una transacción entre llamadas.

Entidades principales:

- users: identidad, gemas, gemas compradas, saldo de mensajes, onboarding y cuotas.
- user_characters y conversation_history.
- subscriptions, star_purchases y gem_transactions.
- referrals, referral_commissions y notificaciones.
- user_inventory, gacha_history y gacha_outfits.
- generated_images, photo_offers e historial de visualización.
- Facturas, recibos y ledgers específicos Stars/VIP.
- Reservas de consumo, resultados de operaciones y eventos de regalo.

El README no es un esquema base completo ni un procedimiento suficiente para crear una base nueva. No se verificó un ejecutor o registro de migraciones.

## 4. Economía

gems es saldo general; purchased_gems distingue gemas compradas. En los flujos inspeccionados, bonus_gems representa mensajes de chat.

Reglas comprobadas:

- Chat: coste base de 1 mensaje.
- Mensajes de 601–750 caracteres: requieren aceptar un mensaje adicional; más de 750 se rechaza.
- Diario: 3 mensajes cada 24 horas.
- Hook: constante de 5 mensajes.
- Referidos: 15 mensajes tras 10 mensajes del referido.
- Intercambio: 2 gemas por 3 mensajes.
- Renombrado: 3 gemas.
- VIP: cupo diario de 200 mensajes; cuotas multimedia separadas.

No confundir cuotas guardadas en users con objetos audio_token/photo_token del inventario.

Los niveles usados para generación avanzan a los 0/5/15/40/90 mensajes. Precios por nivel: imágenes 15/20/30/40/50; audio 10/10/15/20/25. constants.ts contiene además otra tabla de relación: no sustituir una por otra sin comprobar sus consumidores.

Referencias: lib/constants.ts:939,951,1176; lib/levels.ts:20.

## 5. Personajes y conversación

La selección controla acceso VIP y posesión gacha. Lista, detalle, chat y renombrado usan identidad de usuario y propiedad del personaje.

start-chat produce una apertura desde plantillas. Comprueba conversación existente, cobra e inserta el mensaje en una transacción.

El chat ordinario sigue esta secuencia:

1. Identidad, usuario, mensaje y propiedad.
2. Control de arquetipo VIP.
3. Consumo: pase; cupo VIP; mensajes fuera de cupo; o saldo/hook para no VIP.
4. Historial, nivel, personalidad, reglas de género y preferencias.
5. Generación OpenRouter.
6. Persistencia de pareja usuario/asistente.
7. Recompensa de referido y señales para ofrecer fotos.
8. Respuesta con IDs y saldos.

Las compensaciones del chat ordinario no tienen las mismas garantías que la apertura; sus defectos están registrados por separado.

## 6. Pagos Stars y VIP

### Stars de gemas y mensajes

La Mini App y el bot solicitan una factura con términos derivados del catálogo servidor. Se guarda un snapshot stars_v1 antes de emitir el enlace o factura Telegram.

El webhook autentica la actualización y persiste el recibo antes del handler. Python envía hechos del pago al procesador TypeScript; no acredita directamente esa compra.

El procesador exige factura y recibo compatibles. El núcleo agrupa compra, saldo, asiento cuando corresponde, comisión y resolución del recibo. Los duplicados requieren evidencia de entrega, no solo existencia de un cargo.

Los paquetes de mensajes Stars no usan el mismo asiento de gemas que otros paquetes: no asumir un ledger uniforme para todos los recursos.

### VIP

VIP usa vip_invoices, vip_payment_inbox y vip_processed_payments. El núcleo verifica factura, identidad, método, moneda e importe; modifica suscripción y ledger en una transacción y comprueba foreign_keys en ese stream.

Las renovaciones extienden desde el máximo entre ahora y el vencimiento vigente. En Stars conservan plan/precio anteriores de la fila de suscripción; el ledger conserva los términos del pago.

El cron VIP procesa recibos Stars pendientes con claims y backoff. Su presencia no prueba ejecución remota.

### Revisión administrativa

El soporte usa secreto propio, administrador permitido, chat y mensaje del bot. La previsualización crea una confirmación de cinco minutos. La confirmación se consume junto con la operación económica y la auditoría.

Ante resultado incierto, la interfaz ofrece consultar estado y no reintenta automáticamente la confirmación.

## 7. TON y cripto

Hay dos verificaciones diferentes:

- Gemas: referencia generada sin snapshot persistido en el handler, catálogo actual y acciones resumidas de eventos TonAPI.
- VIP: factura persistida, descubrimiento paginado y verificación de transacciones BOC y mensajes.

El verificador VIP deriva la wallet USDT del destinatario, comprueba éxito y vínculos, y usa el hash de la transacción receptora como identidad. TonAPI es su autoridad; no es un light client independiente.

ton-pay/create-transfer construye el payload solicitado. No acredita pagos ni sustituye la firma de la wallet.

El cliente consulta por referencia para confirmar cripto. No se encontró recuperación automática equivalente para gemas cripto en los cron inspeccionados.

## 8. Imágenes y almacenamiento

La ruta de imágenes distingue estáticos R2, pool y generación nueva. El uso de photo_token exige generación nueva.

La fábrica selecciona Runware o Wiro. Un perfil de identidad habilitado utiliza la rama Turbo; no todo Runware es Turbo. Los perfiles dependen de flags, allowlist y registro servidor. El único perfil inspeccionado tiene entrega deshabilitada en el registro.

Runware correlaciona taskUUID, limita respuesta y host de salida; Wiro separa inicio y espera. No se comprobaron permisos remotos ni comportamiento interno del SDK.

storeGeneratedImage descarga, convierte a WebP y produce original y blur. En modo legacy devuelve URL publica; el modo privado comercial de la seccion 13 devuelve una referencia autenticada. Almacenamiento y catalogacion no forman parte de la transaccion economica.

La publicación de fotos con operación agrupa imagen, oferta, mensaje y resolución de operación/reserva. No abarca las escrituras R2 ni toda la vida de image_generations.

## 9. Inventario y operaciones persistidas

user_inventory conserva unidades disponibles. Con el gate de activación presente, capacidad suma disponibles y reservas pendientes: 25 combinaciones tipo/clave, 10 unidades por categoría de token, 5 outfits por clave y compensación de 40 mensajes por premio excesivo; gacha_character no ocupa esos espacios. Son reglas existentes, no cambios de precios o límites por S32.

La activación requiere la fila id=1 de inventory_limits_activation. Instalar 007/008/009 no la crea; no se verificó el estado remoto.

El flujo S32 de photo_token:
1. Identifica intención/contexto y busca una operación/replay antes de recalcular la selección mutable.
2. Crea operación y consume/reserva una unidad elegible en una transacción. Omite claves inválidas según 008 sin modificarlas; diferencia stock solo inválido de stock vacío.
3. Admite cuota con una comprobación condicional de operación pending y sin intento. El placeholder nuevo lleva pending:operation:<id>.
4. Confirma el inicio del proveedor antes de invocarlo. No mantiene una transacción SQL durante la generación ni durante R2.
5. Registra generación/almacenamiento y publica imagen, oferta, mensaje y resultado/reserva de forma atómica.
6. Reconstruye replay desde los campos persistidos. La recuperación exterior y el aislamiento del DELETE evitan que los fallos S32-01/02 omitan la resolución.

Estados de operación: pending/succeeded/failed/review. Estados de reserva: pending/succeeded/refunded.

POST /api/image-operations/reconcile autentica la firma Telegram y consulta por usuario, personaje y UUID. No importa ni ejecuta la ruta de generación. Puede recuperar una operación existente antigua sin evidencia externa mediante las reglas S32-06, pero no crea una nueva ni consume recursos. Proveedor iniciado o evidencias inciertas permanecen para revisión, sin devolver ni liberar cuota automáticamente.

La recuperación bajo demanda usa el umbral existente de 900 s y respeta un claim activo. Resolver status y cercar admisión/inicio evita que una solicitud pausada arranque trabajo después de la recuperación. La limpieza de cuota es posterior al reembolso confirmado y solo elimina placeholders vinculados y compatibles con la operación/reserva; conserva los históricos no atribuibles.

El cliente de imágenes guarda ID y body pendientes por usuario/personaje en sessionStorage, bloquea simultáneos y deduplica por message_id. Mientras haya incertidumbre solo consulta el endpoint separado, sin acciones ni flags económicos; 404 y redirecciones no se convierten en una generación. La ruta de generación rechaza el action antiguo con 410.

La idempotencia persistida del servidor no cubre todos los caminos legacy de gemas/VIP/pases. operation_unknown no habilita un reintento económico automático. La persistencia por sesión no garantiza continuidad tras borrar el almacenamiento ni entre dispositivos.

Audio 3.3 conecta esos helpers desde lib/audio-operations.ts para audio_token con gate activo. 012 conserva snapshot, frase y estados TTS. Generacion, consulta y descarga autenticada usan endpoints separados. El replay audio del helper compartido devuelve referencia interna, sin alterar el replay de imagenes. VIP/gemas siguen legacy. Detalle: PROJECT_STATE.md, seccion 7.

## 10. Ruleta, outfits y regalos

Ruleta cuesta 50 gemas compradas, salvo elegibilidad VIP semanal gratuita. Débito, premio y registro comparten transacción. El pity garantiza épico o superior tras nueve tiradas sin ese nivel.

Los outfits tienen catálogo explícito y compatibilidad por género. Una unidad disponible es distinta del outfit ya entregado al armario de un personaje.

Con regalos habilitados, la entrega agrupa consumo, armario, equipamiento, agradecimiento y gift_event. Alternar uno ya entregado no consume otra unidad.

La foto se procesa mediante /api/gifts/process:

- Identidad autenticada y evento del usuario/personaje.
- Claim con token y lease.
- Generación y almacenamiento fuera de transacción.
- Publicación de imagen, mensaje y ready dentro de transacción.
- Claims vencidos no pueden publicar.

Estados: pending/generating/ready/failed. Garantiza publicación cercada; no una sola generación externa después de una caída.

La suspensión del antiguo is_gift_photo no elimina este subsistema. Su gate exige compatibilidad DDL y flag. No se verificó activación efectiva.

## 11. Audio, desbloqueos y tareas auxiliares

Audio conserva prioridad audio_token > cuota VIP > gemas y sus precios. Con gate activo, audio_token usa request_id/huella, reserva y snapshot transaccionales, frase persistida antes de TTS, WAV en R2 privado y publicacion de resultado/mensaje. lib/audio-r2.ts usa el SDK instalado con bucket/credenciales AUDIO_R2_* exclusivos; no importa uploadToR2 ni modifica el bucket publico de imagenes. /api/audio-operations/generate autentica directamente y delega en la ruta existente; /reconcile solo consulta/publica stored o resuelve queued nunca iniciado, sin llamar al proveedor. Si el endpoint versionado falta al revertir, el cliente no usa la ruta legacy. GET /api/audio-operations/content valida firma, propiedad de operacion/mensaje/personaje y clave interna antes de GetObject. Devuelve bytes privados/no-store, sin redireccion o URL R2. loadAuthorizedAudio y PrivateAudio descargan con tgFetch y reproducen Blob local. Resultado existente se reproduce gratis; uno nuevo exige otro gesto. La primera respuesta incluye base64 para clientes antiguos y referencia interna/message_id para replay. VIP/gemas y gate inactivo conservan flujo legacy, sin promesa de idempotencia ni cambio de recarga/refund. Resultado externo incierto permanece para revision en el flujo persistido; metadatos nuevos requieren 012. No hay servicios reales verificados ni buckets creados. Configuracion privada ausente: rechazo seguro, sin subida publica. Base64 legacy compatible; objetos publicos anteriores, si existieran, requieren importacion autorizada. No hay migracion adicional por privacidad.

El desbloqueo verifica propietario de oferta y agrupa cobro/cuota, estado y asientos en una transacción. La lectura final de imagen ocurre después del commit.

Cron inspeccionados:

- VIP: procesamiento de recibos Stars VIP.
- Referidos Python: entrega de notificaciones, no acreditación económica.
- Mantenimiento: expiraciones, decaimiento y promoción de imágenes.
- Proactivo: selección y envío de mensajes Telegram.

Los cron inspeccionados no ejecutan recuperación S32. Existe recuperación bajo demanda en el endpoint autenticado de reconciliación de imágenes; no se activó un barrido programado ni una expiración de derechos.

Reacciones alimentan learned_triggers. Reportes se guardan en cola; el texto de revisión en 48 horas no acredita un proceso operativo de atención.

## 12. Límites de esta documentación

Se contrastó el código integrado y se registraron las ejecuciones locales ya observadas en PROJECT_STATE.md. La batería histórica del clon y las validaciones posteriores del original tienen momentos y alcances distintos. No se ejecutaron nuevas pruebas en esta consolidación.

Siguen sin verificarse producción, valores de entorno/secretos, migraciones realmente aplicadas, activación, respuestas actuales de proveedores, comportamiento remoto del SDK Wiro, CI y E2E global. La prueba nativa sharp local no verifica su tracing o empaquetado Vercel (MED-08). No hay certificación de todos los módulos ni del lanzamiento.

Los diagnósticos de riesgo y la secuencia pendiente se mantienen en PROJECT_RISKS.md y PROJECT_STATE.md, respectivamente. No reabrir S32 ni repetir el análisis integral por referencias de la auditoría histórica. La entrega audio_token 3.3 y su privacidad estan terminadas y aprobadas localmente; commit unico autorizado el 2026-11-14. Configuracion privada R2, migraciones y E2E siguen pendientes antes de produccion. VIP/gemas legacy no estan cubiertos. Despues se auditara y perfeccionara el sistema comercial de fotografias ya existente; auditoria de consumo R2 al final de los pendientes actuales. Diseno, alcance y decisiones centralizados en PROJECT_STATE.md, secciones 6/7.

## 13. Contratos comerciales de fotografia - etapa 1 local

Implementado sobre main f512138, sin activar ni desplegar. Detalle de pruebas, permisos y siguiente tarea en PROJECT_STATE.md seccion 9.

- Catalogo canonico y aliases en tablas asociadas de 013; no se cambia generated_images ni su DDL vigilado por regalos. Namespace distingue almacenamiento fisico; SHA-256 de bytes finales deduplica identidad dentro de personaje. No se presupone identidad por similitud visual ni se heredan derechos solo por seleccion.
- photo_access_grants conserva acceso autorizado al resultado; photo_offers sigue siendo el contrato economico y fuente del precio. Etapa 2 implementa comprobacion y concesion transaccionales para contenido existente verificable; ver seccion 14. No implica idempotencia global de generacion legacy.
- Clasificacion historica gradual mediante funciones puras: curated static verificado conserva categoria reutilizable, evidencia exclusiva/privada la restringe y ausencia de evidencia queda pendiente. No hay backfill ni conversion remota automatica. Publico legacy no equivale a protegido aunque sea reutilizable.
- Nuevo almacenamiento PHOTO_R2_* dedicado con confirmacion privada explicita, subida original/preview por separado y referencia /api/photos/content?photo_id=<uuid>&variant=original|preview. No se serializan claves ni credenciales nuevas. Acceso via firma Telegram y pruebas SQL de derechos, oferta, operacion S32 o regalo. Bloqueada permite exclusivamente preview; errores no regeneran ni cobran. No hay fallback al bucket publico.
- GET /api/photos/offers devuelve precio/estado persistidos al propietario y permite rehidratar una oferta desbloqueada. Cliente descarga referencias privadas via tgFetch y Blob; consultas y reproduccion son solo GET. Los objetos historicos publicos conservan su condicion legacy hasta la transicion autorizada.
- Gate apagado por defecto. Gate activo exige protocolo 1 y preflight de configuracion/esquema anterior a efectos economicos. Replay publicado precede preflight; la consulta no inicia generacion. El coordinador mantiene pendientes ambiguas y no cae al endpoint de generacion al faltar reconciliacion.
- Pool privado exige categoria reutilizable, identidad visual y namespace compatibles; legacy apagado no consume entradas privadas. Ranking contextual, compras canonicas entre ofertas, eventos y recordatorios quedan en etapas 2-5. La eleccion existente aun ocurre despues de la invitacion generica; no se afirma completado el rediseño comercial.
- Flujos objetivo separados: contenido ya disponible admite seleccion e invitacion verificable sin proveedor; propuesta de contenido nuevo no afirma disponibilidad y solo comienza tras gesto compatible con la modalidad. Ningun fallback de consulta inicia otra generacion ante ambiguedad.

Reutilizacion y coste estimado se incorporaran al ranking tras filtros de seguridad/relevancia, no cambiaran precios o modalidades que prometen novedad. Recordatorios se mediran por compras incrementales y fatiga, con limites, rechazo y cese por desbloqueo/expiracion; aun pendientes.
## 14. Derechos canonicos y pool - etapa 2 local

photo-rights.ts es un adaptador SQL sin cliente remoto propio ni proveedor. Trabaja dentro de la transaccion del llamador y reutiliza el contrato minimo InventoryOperationTx. Usa exclusivamente las tablas asociadas 013. Ausencia completa mantiene legacy; instalacion parcial se rechaza. No activa 008 ni modifica esquemas vigilados.

unlockOffer conserva su motor y prioridades. Antes de consumo comprueba identidad/personaje y derechos por usuario/fotografia; pago, oferta y nuevo derecho comparten commit. Evidencias historicas verificadas pueden convertirse en derecho dentro de esa transaccion; no se concede propiedad por atribucion o texto de chat. Replay sin nuevos ledgers ni aprendizaje duplicado.

photo-pool-delivery.ts selecciona estaticos/pool antes de la ruta economica y revalida bajo escritura. Agrupa consumo aplicable, mensaje, derecho y registro del resultado; reutiliza callbacks de cuota VIP y escritores existentes con tx opcional. No se abre una transaccion SQL durante proveedor/R2. Una perdida de confirmacion SQL no inicia generacion alternativa.

findReusablePhoto limita por catalogo verificado, identidad, nivel, outfit y namespace; Turbo requiere poolKey exacta. Excluye derechos, ofertas previas y primera atribucion de usuario. Desconocido no se vuelve compartible automaticamente. No se introdujo ranking aprendido ni cambio de precios. El catalogo compartido no concede acceso a originales a quien no tiene derecho.

Publicacion: registerPublishedPhoto integra alias y derecho del primer receptor en el commit de mensaje/operacion S32, regalo o resultado legacy. Solo una publicacion desbloqueada concede original; preview no. La categoria privada/exclusiva del producto se preserva. El coste externo y los debitos anteriores del generador legacy NO pasan a ser globalmente atomicos por añadir este hook.

Consulta de oferta: GET /api/photos/offers proyecta derechos ya existentes sin writes. La referencia privada usa photo_assets.id y no depende del UUID fisico del archivo. Cambios de nivel o outfit no eliminan derechos adquiridos. Una generacion nueva sigue siendo una intencion nueva, no una recuperacion economica.

No hay nueva migracion ni variable de configuracion en etapa 2. Aplicar 013 habilita controles aun con PHOTO_PRIVATE_DELIVERY_ENABLED apagado; preparar stock/aliases y probar rollout antes de produccion. Una reversion a escritores que ignoren esos derechos requiere pausa operativa o mantener adaptadores compatibles. Resultados y limites de cobertura: PROJECT_STATE.md seccion 10.
## 15. Comercial etapa 3 - eventos y preferencias (local)

Actualiza los pendientes de eventos de secciones 13/14. La decision del propietario sobre la copia de pruebas prevalece sobre la inferencia historica de etapa 2: con 014 activa no se acredita propiedad ni aprendizaje con filas anteriores a la cohorte.

commercial-events.ts es adaptador SQL sin conexion propia. Descubre ausencia completa (compatibilidad), parcial (error) o esquema completo 014. commercial_epoch fija cortes de IDs y token de metadatos; commercial_events es ledger inmutable de hechos nuevos; commercial_preferences guarda muestras por usuario/personaje/etiqueta/modalidad; commercial_event_receipts permite reprocesar sin duplicar. No hay backfill ni importacion de scores/triggers historicos.

Desbloqueo y entrega del pool agregan eventos dentro de la transaccion existente de consumo/derecho/publicacion. Nuevos debitos/reembolsos legacy usan escritor transaccional con el ledger existente; consumo/restauracion VIP registra el hecho en su propia transaccion. No se mantiene SQL abierto durante proveedor/R2, ni se añade idempotencia global a generadores legacy. Publicacion S32/regalo conserva su commit y marca primer receptor; audio no participa en eventos comerciales de fotografia.

commercial-observations.ts separa ACK de oferta/preview/entrega, rechazo explicito e interes de los efectos economicos. POST /api/photos/events autentica Telegram, verifica contexto/propiedad y permite recuperacion limitada al personaje propio. commercial-client.ts observa visibilidad >=60% y decode, deduplica durante sesion; el servidor deduplica entre sesiones. El transporte de observacion no contiene fallback de generacion. Intentos de desbloqueo y vista previa consultada no son compras ni exposicion acreditada.

Metadatos nuevos reutilizan content_tags y escena/outfit solo de cohorte verificable. Las preferencias son proyeccion recuperable postcommit, no un nuevo selector. commercialMetrics diferencia gemas, modalidades, conversion por oferta, recurrencia madura y cobertura de coste; dinero real/beneficio desconocidos son null. reminder_prepared/reminder_shown requieren futuras publicaciones estructuradas, no se infieren del prompt LLM.

Orden manual y comparacion de esquema real en PROJECT_STATE.md seccion 11. 013_image_generation_operation_link es reparacion de prerequisito S32 detectado, one-shot con PRAGMA; 013 catalogo/014 son reejecutables. Ninguna migracion aplicada a produccion. Plan de rollout/reversion conserva lectores privados/derechos y cohorte; retroceder escritores requiere pausa o compatibilidad. Etapa 4 y auditoria general R2 siguen pendientes.

## 16. Comercial etapa 4 - oportunidades persistidas y recordatorios

commercial-opportunities.ts usa SQL del llamador, filtros compartidos listReusablePhotos y hechos 014. 015 agrega cuatro sidecars con marcador al final. Ausencia completa desactiva invitaciones automaticas; esquema parcial impide aceptar nuevas oportunidades. Chat conserva su flujo economico y publica ofertas solo tras una seleccion/contexto verificable.

prepareCommercialOpportunity serializa por transaccion: consentimiento/frecuencia -> busqueda contextual -> modalidad/fotografia canonica -> invitacion persistida + opportunity_detected + mensaje. Contexto prioriza el ultimo turno explicito del usuario y luego historial de usuario persistido; nunca aprende de afirmaciones del asistente. Ranking acotado exige relevancia antes de desempatar por coste conocido/reutilizacion; no hay nuevo modelo ni precios nuevos.

Aceptacion tiene ruta propia /api/photos/opportunities/accept, autenticacion Telegram y cuerpo reconstruido. Reutiliza generate-image y deliverExistingPhoto, con beforeDelivery para revalidar dentro del bloqueo y onPublication para persistir resultado en el MISMO commit. Camara directa y modos S32/regalos no cambian. Si el inventario cambia, no se sustituye un producto nuevo por stock; si el derecho ya existe, entrega gratuita.

Generacion propuesta se marca started con request_id antes de efectos; no cambia a pool al aceptarla. Reconciliacion separada devuelve el resultado o delega recuperacion S32 existente, nunca inicia otro proveedor. Legacy sin resultado persistido suficiente permanece pendiente/revision. Cliente image-request-client conserva su pendiente de sesion y usa endpoints de oportunidad solo para esa intencion; 404/rollback no vuelve al generador economico.

Recordatorios son publicaciones persistidas, no ordenes libres al LLM. commercial_reminders limita uno por oferta; commercial_controls aplica bloqueo/frecuencia. Cliente observa el bloque y envia reminder_shown; servidor revalida vigencia, bloqueo, estado locked y ausencia de compra/rechazo. GET personaje recupera invitacion/recordatorios propios al recargar. Limites y pruebas exactos: PROJECT_STATE.md seccion 12; riesgos residuales: PROJECT_RISKS.md seccion 14.

Orden manual: verificar 007/008 -> 009/012 -> PRAGMA y 013_image_generation_operation_link one-shot si falta columna -> 013_photo_catalog_rights -> 014 -> 015. No confundir ambos 013. Solo fixtures SQLite locales; activacion, E2E y reversion compatible pendientes. Etapa 5 no implementada.

## 17. Comercial etapa 5 - evidencia compartida, ranking gradual y experimentos

commercial-events.ts exporta commercialEvidenceSQL: CTE verificadas/evidence reutilizadas por recuperacion, commercialMetrics, commercial-learning y commercial-analytics. Filtros 014, identidad/alias, derecho y ledger (gems) preceden a cualquier muestra o conversion; adquisicion canonica se deduplica. Las funciones son de lectura/proyeccion, no introducen un motor economico nuevo.

commercial-learning.ts produce evidencia por usuario/personaje/etiqueta: interes/rechazo explicitos, modalidades separadas y exposiciones. commercial_preferences sigue siendo proyeccion recuperable, contrastada con hechos, no fuente de compras por si sola. Afinidad versionada usa contenidos independientes, shrinkage y pesos de seleccion (sin tocar importes); contexto y veto preceden afinidad/coste. Multiples tags no suman confianza. Coste de reutilizacion exige importe y base fiable distintos del coste hundido de generacion.

commercial-opportunities persiste decision (version, afinidad, preferencia explicita, calidad de proyeccion y experimento) dentro del contexto JSON/evento ya existentes. Validadores separan metadatos de decision de identidad visual: replay mantiene fotografia/modalidad/invitacion/variante originales. UI de interes de estilo usa el endpoint autenticado existente y no desbloquea.

commercial-analytics.ts ofrece funciones INTERNAS, sin endpoint publico, para rendimiento y experimentos. Conversion usa exposicion anterior por ID/tiempo; atribucion experimental es ultima exposicion elegible por oferta, unica para compra/rechazo. Recurrencia y ventanas de recordatorio esperan madurez. Caja/beneficio desconocidos quedan null. Usar transaccion de lectura del llamador para informe coherente.

Experimentos default OFF: configuracion explicita enabled/id/allowlist <=100. copy-v1 varia solo texto/CTA; reminder-holdout-v1 registra elegibilidad y asignacion inmutable de omitir/enviar unico recordatorio permitido. No se amplia frecuencia ni cambia economia. Asignacion por hash estable de experimento/version/usuario/personaje. Informes holdout usan intencion de tratar; no hay aprendizaje de modelos, proveedor nuevo, base vectorial ni auto-promocion de variantes.

No requiere nueva migracion: JSON de 014/015 admite decision/asignacion, sin alterar eventos existentes. Orden manual de ambos 013/014/015 y condiciones de activacion en PROJECT_STATE.md seccion 13. Limites y riesgos estadisticos/legacy/privacidad en PROJECT_RISKS.md seccion 15. Implementacion comercial cerrada localmente, produccion y auditoria general R2 aun pendientes.

## 18. Contratos de integracion comercial auditados

Estado/operacion: PROJECT_STATE.md seccion 14. Riesgos: PROJECT_RISKS.md seccion 16.

- photo_assets.id es identidad logica independiente de r2_key/UUID fisico. Almacenamiento entrega referencia canonica privada conservada por HTTP, mensaje, preview y replay. Lectura autenticada verifica derechos; no reconstruir identidad del path.
- Hash verificado solo restringe clasificacion: exclusive > private > reusable/unclassified. Conserva objetos/derechos previos, sin presumir revocacion de copias historicas.
- Adquisicion pool revalida seleccion bajo transaccion con outfit/personaje/perfil/nivel/clasificacion. Derecho existente precede coste; unlocked sin adquisicion verificable bajo 014 requiere reconciliacion.
- Gates requieren columnas/marcadores completos; privacidad sin derechos validos bloquea proveedor/token. Metricas opcionales fallidas suprimen recomendacion sin interrumpir chat o volver a historico contaminado.
- Ranking agrupa etiquetas y excluye learned_triggers legacy en comercio activo. Recomendacion VIP exige evidencia nueva para gastos de imagen, sin modificar reglas/contadores economicos. 100 candidatos/48 SQL en SQLite, latencia remota pendiente.
- Accept comercial usa limite imagen 5/min y nodejs/maxDuration=60; reconciliacion independiente. Rate-limit remoto conserva politica fail-open previa.
- Orden: 007 -> 008 -> 009 -> 012 -> 013 enlace condicional -> 013 catalogo -> 014 -> 015. Sin migracion adicional ni backfill de historicos durante auditoria.
- Reversion compatible mantiene esquema/epoca/derechos/lectura privada y pausa escritores. Flag privado false no es rollback seguro. No se declara idempotencia global VIP/gemas ni novedad garantizada del proveedor al generar.

## 19. Worker publico R2 y bucket compartido opcional

workers/public-assets implementa taboo-realm-public-assets mediante binding PUBLIC_ASSETS_BUCKET, sin credenciales S3 ni lectura desde navegador del endpoint de bucket. Manifiesto public-assets-v1 de 111 claves exactas publicas (72 avatares, 32 variantes outfit, 7 iconos). Host/metodo/query restringidos; ningun lookup fuera de whitelist, ni fetch fallback, redirects o metadata arbitraria. Resto denegado, incluidos orig/blur/generated y fotos comerciales estaticas.

PHOTO_R2_PRIVATE_CONFIRMED sigue obligatorio. Si PHOTO_R2_BUCKET_NAME coincide con R2_BUCKET_NAME: cuenta identica y confirmaciones PHOTO_R2_SHARED_BUCKET_POLICY=public-assets-v1 y PHOTO_R2_DIRECT_PUBLIC_ACCESS_DISABLED_CONFIRMED=true. No infiere privacidad de carpetas ni hereda secretos; bucket audio continua rechazado. Lectura privada por derechos y categoria comercial no se modifica. Reutilizable no significa publico.

Bucket compartido solo seguro si no existen vias publicas directas/alternativas y dominio sirve exclusivamente este proxy. La declaracion operativa no sustituye prueba manual. Esta opcion actualiza la exigencia absoluta de bucket separado de secciones anteriores; privacidad/audio permanecen independientes. Sin activar variables reales.

wrangler.toml sin rutas y placeholder de bucket; Workers.dev/preview deshabilitados. Migracion de dominio, purga cache, aliases y continuidad de historico pendientes: README del Worker. No privatiza automaticamente objetos/URLs historicos ni migra derechos. Sin nueva migracion/dependencia. Resultados y limites en PROJECT_STATE.md seccion 15 y PROJECT_RISKS.md seccion 17.

## 20. Pool comercial16: admision nueva, nunca importacion historica

photo_pool_epochs singleton16 se activa en preflight privado transaccional antes de proveedor/consumo; photo_pool_members empieza vacia. Migracion016 crea schema, no activa ni carga stock. Identidad UUID persistente y membresias inmutables sobreviven despliegues/reintentos/reaplicacion.

Ticket backend con epoch/generationId/previewId llega a storeGeneratedImage, que crea esos objetos. registerPrivatePhoto admite miembro solo por INSERT realmente nuevo + categoria reusable + procedencia generated y snapshots de claves/hash/namespace. Colision fuera del pool vigente aborta sin reclasificar/devolver historico. Catalogo historico y derechos existen aparte: no confundir clasificacion reusable antigua con admision nueva.

listReusablePhotos filtra membresia/epoch/snapshots y alias exacto, ademas de restricciones existentes. Instalacion016 inhabilita importacion static/raw; flagoff no reabre publicacion legacy en generador principal/regalos. Sin016/gateoff sigue modo legacy previo, no nuevo pool. Lectura de derechos/replay no exige membership.

Esta politica sustituye propuestas anteriores de reutilizar stock historico clasificado. No backfill ni migracion de objetos como admision. Orden manual: cadena anterior hasta015 ->016_fresh_commercial_pool.sql; ninguna migracion real aplicada. Estado/pruebas en PROJECT_STATE.md seccion16 y riesgos en PROJECT_RISKS.md seccion18.

## 21. Cierre R2: compatibilidad y preflight de entrega

111 claves exactas sin ampliacion; no se encontraron omisiones publicas demostradas en MiniApp/endpoints/bot. Dinamica de catalogos externos queda para inventario manual. Worker no sirve historico comercial; continuidad de ese acceso es distinta de admision al pool.

registerPhoto comparte camino transaccional para registro y reusePrivatePhoto(existingOnly): esta ultima nunca crea un asset y resuelve hashes existentes antes de PUT con mismas restricciones/snapshots. Catalogo vigente duplicado no necesita objetos nuevos; conflicto fuera del pool no publica historico. Carreras/errores posteriores conservan limitaciones documentadas, sin eliminaciones.

Con016, unlockOffer no privado revierte409 antes de consumo o URL, incluso si existe derecho: grant se preserva para futura recuperacion autenticada, no se ofrece entrega publica inexistente. Replay S32/lectura historica sin nuevo cobro puede seguir conteniendo URL legacy no entregable; no se declara continuidad total.

Estado485/485/TypeScript/migraciones locales y limites Wrangler/Cloudflare: PROJECT_STATE.md seccion17. Procedimiento definitivo del unico bucket existente: workers/public-assets/README.md seccion final. Riesgos: PROJECT_RISKS.md seccion19.

## 22. Transporte hibrido: Next estatico y R2 completamente privado

Sin dependencia operativa de Workers; archivos anteriores conservados como historial. lib/public-assets.ts contiene 111 claves generales y rutas public/{key}, actualmente todas faltantes. La base HTTPS de Next conserva avatares, outfits, gacha y referencias Runware. No publicar historico comercial como estatico ni incorporarlo al pool.

POST /api/photos/delivery reutiliza Telegram y derechos canonicos dentro del snapshot de categoria, membresia 016, namespace y claves/hash. Devuelve GET firmado de 120 segundos solo para reutilizables autorizadas o referencia al proxy autenticado. No acepta key/URL/TTL cliente ni realiza operaciones economicas. Firma Smithy en servidor; descarga sin credenciales, Blob y renovacion acotada de consulta. SQL/historial/S32 mantienen referencias canonicas.

Proxy y nuevos uploads protegidos de hasta 4 MiB. Next unoptimized y retirada de patrones R2/S3 impiden cache publica del optimizador para privados. Sentry/PostHog filtran firmas y desactivan replay/red/performance/debug/trace headers, preservando Analytics manual y SQL. Politica global private-bucket-v1 y confirmaciones explicitas, sin activacion automatica. No cambian compras, audio, migraciones ni reglas 016.

Procedimiento/limites: docs/photo-delivery-hybrid.md. Resultados 558/558 y TypeScript 0: PROJECT_STATE.md seccion 18. Riesgos: PROJECT_RISKS.md seccion 20.
